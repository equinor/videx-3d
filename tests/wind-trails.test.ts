import { Matrix3, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { earthFrame } from '../src/components/Scenery/scenery-ground';
import { WindTrails } from '../src/sdk/layers/wind-trails';
import { geoFrameAt } from '../src/sdk/projection/geo-frame';
import { Globe } from '../src/sdk/projection/globe';

const HEIGHT = 1000;

function scene(position: [number, number, number], target: Vector3) {
  const globe = new Globe();
  globe.setFrame(geoFrameAt(2, 58));
  const camera = new PerspectiveCamera(50, 1.5, 10, 1e8);
  camera.position.set(...position);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const toEarth = earthFrame(globe, new Matrix3());
  return { camera, globe, toEarth, height: HEIGHT, delta: 1 / 60 };
}

/** The trails drawn: where on screen each starts, how high, and how far it is from the camera. */
function drawn(trails: WindTrails, view: ReturnType<typeof scene>) {
  const toWorld = view.toEarth.clone().transpose();
  const all = [];
  for (let i = 0; i < trails.count; i++) {
    const reach = trails.looks.getX(i);
    if (reach === 0) continue;
    const at = new Vector3()
      .fromBufferAttribute(trails.starts, i)
      .applyMatrix3(toWorld)
      .multiplyScalar(view.globe.radius + trails.looks.getY(i))
      .add(view.globe.centre);
    const far = at.distanceTo(view.camera.position);
    all.push({ reach, at, far, screen: at.clone().project(view.camera) });
  }
  return all;
}

describe('WindTrails', () => {
  it('start evenly over the view, on the near side of the Earth, from space and close by', () => {
    for (const [position, target] of [
      [[0, 9e6, 13e6], new Vector3(0, -6371000, 0)],
      [[0, 8000, 0], new Vector3(100, 0, 0)],
      [[0, 8000, 0], new Vector3(3000, 0, 40000)],
    ] as [[number, number, number], Vector3][]) {
      const view = scene(position, target);
      const trails = new WindTrails(20000);
      expect(trails.update(view)).toBe(true);
      const all = drawn(trails, view);
      expect(all.length).toBeGreaterThan(2000);
      const { centre } = view.globe;
      const eye = view.camera.position;
      // On its near side: the way to the camera leads up from the ground there.
      const lowest = Math.min(
        ...all.map(({ at }) => at.clone().sub(centre).dot(eye.clone().sub(at))),
      );
      expect(lowest).toBeGreaterThan(-1);
      const widest = Math.max(
        ...all.flatMap(({ screen }) => [
          Math.abs(screen.x),
          Math.abs(screen.y),
        ]),
      );
      expect(widest).toBeLessThan(1.151);
      // Within the middle half of the view, as many in each quarter.
      const quarters = [0, 0, 0, 0];
      for (const { screen } of all)
        if (Math.abs(screen.x) < 0.25 && Math.abs(screen.y) < 0.25)
          quarters[(screen.x > 0 ? 1 : 0) + (screen.y > 0 ? 2 : 0)]++;
      // Where the sky fills its upper half, as many to the left as to the right.
      const parts =
        quarters[2] + quarters[3] > 0 ? quarters : quarters.slice(0, 2);
      expect(Math.max(...parts) / Math.min(...parts)).toBeLessThan(1.35);
    }
  });

  it('travel as fast on screen from any height', () => {
    for (const altitude of [2000, 200000, 8000000]) {
      const view = scene([0, altitude, 0], new Vector3(1, 0, 0));
      const trails = new WindTrails(4000);
      trails.update(view);
      const near = drawn(trails, view)
        .filter(({ screen }) => Math.hypot(screen.x, screen.y) < 0.1)
        .map(({ reach, far }) => {
          // A second at 10 m/s, across the view, in pixels.
          const metres = reach * 10 * view.globe.radius;
          return (
            (metres * HEIGHT) /
            (2 * far * Math.tan((view.camera.fov * Math.PI) / 360))
          );
        });
      expect(near.length).toBeGreaterThan(5);
      expect(Math.min(...near)).toBeGreaterThan(29);
      expect(Math.max(...near)).toBeLessThan(31);
    }
  });

  it('start anew oldest first, a life round the ring, and only those are sent', () => {
    const view = scene([0, 1e6, 1e6], new Vector3());
    const trails = new WindTrails(1000);
    trails.update(view);
    const before = trails.starts.array.slice();
    const oldest = trails.uniforms.uTrailRing.value.x;
    let sent = 0;
    for (let i = 0; i < 60; i++) {
      trails.starts.updateRanges.length = 0;
      trails.update(view);
      for (const { count } of trails.starts.updateRanges) sent += count / 4;
    }
    // A second of a life of four.
    expect(sent).toBeGreaterThan(245);
    expect(sent).toBeLessThan(255);
    expect(trails.uniforms.uTrailRing.value.x).toBe((oldest + sent) % 1000);
    // Every one of those seen on the Earth, and none of the others.
    const wrong = [];
    for (let i = 0; i < 1000; i++) {
      const anew = trails.starts.getW(i) !== before[4 * i + 3];
      if (anew !== i < sent && !(i < sent && trails.looks.getX(i) === 0))
        wrong.push(i);
    }
    expect(wrong).toEqual([]);
  });

  it('fill a view that moves sooner, and one that jumps at once', () => {
    const view = scene([0, 1e6, 1e6], new Vector3());
    const trails = new WindTrails(1000);
    const born = () => {
      trails.starts.updateRanges.length = 0;
      trails.update(view);
      return trails.starts.updateRanges.reduce((n, r) => n + r.count / 4, 0);
    };
    expect(born()).toBe(1000);
    expect(born()).toBeLessThan(6);
    view.camera.position.x += 20000;
    view.camera.updateMatrixWorld();
    const moved = born();
    expect(moved).toBeGreaterThan(8);
    expect(moved).toBeLessThan(126);
    view.camera.position.set(3e6, 5e5, 1e6);
    view.camera.lookAt(3e6, -8e5, 0);
    view.camera.updateMatrixWorld();
    expect(born()).toBe(1000);
  });

  it('none are drawn looking past the Earth, nor from under the sea', () => {
    const view = scene([0, 1e6, 0], new Vector3(0, 3e6, 1));
    const trails = new WindTrails(500);
    trails.update(view);
    expect(drawn(trails, view)).toHaveLength(0);
    const under = scene([0, -500, 0], new Vector3(0, -900, 1));
    expect(trails.update(under)).toBe(false);
  });

  it('lie on a flat Earth too', () => {
    const view = scene([0, 1e5, 1e5], new Vector3());
    view.globe.enabled = false;
    const trails = new WindTrails(500);
    expect(trails.update(view)).toBe(true);
    let live = 0;
    for (let i = 0; i < 500; i++) if (trails.looks.getX(i) > 0) live++;
    expect(live).toBeGreaterThan(350);
  });
});
