import { Matrix3, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { earthFrame } from '../src/components/Scenery/scenery-ground';
import { FlowTrails } from '../src/sdk/layers/flow-trails';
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
function drawn(trails: FlowTrails, view: ReturnType<typeof scene>) {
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

describe('FlowTrails', () => {
  it('start evenly over the view, on the near side of the Earth, from space and close by', () => {
    for (const [position, target] of [
      [[0, 9e6, 13e6], new Vector3(0, -6371000, 0)],
      [[0, 8000, 0], new Vector3(100, 0, 0)],
      [[0, 8000, 0], new Vector3(3000, 0, 40000)],
    ] as [[number, number, number], Vector3][]) {
      const view = scene(position, target);
      const trails = new FlowTrails(20000);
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
      const trails = new FlowTrails(4000);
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
    const trails = new FlowTrails(1000);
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
    const trails = new FlowTrails(1000);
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

  it('none are drawn looking past the Earth', () => {
    const view = scene([0, 1e6, 0], new Vector3(0, 3e6, 1));
    const trails = new FlowTrails(500);
    trails.update(view);
    expect(drawn(trails, view)).toHaveLength(0);
  });

  /** A camera `altitude` over the sea looking `pitch` degrees up, and trails between two heights. */
  const between = (
    low: number,
    high: number,
    altitude: number,
    pitch: number,
  ) => {
    const slope = Math.tan((pitch * Math.PI) / 180);
    const view = scene(
      [0, altitude, 0],
      new Vector3(1000, altitude + 1000 * slope, 0),
    );
    const trails = new FlowTrails(3000);
    trails.low = low;
    trails.high = high;
    expect(trails.update(view)).toBe(true);
    const all = drawn(trails, view).map(({ at, far }) => ({
      height: view.globe.altitude(at),
      far,
    }));
    return { view, trails, all };
  };

  it('lie at exactly the height asked for, seen from above and from below, over the sea and under it', () => {
    for (const [height, altitude, pitch] of [
      [3000, 20000, -60],
      [3000, 5000, -60],
      [3000, 1000, 60],
      [3000, 1000, 0],
      [-200, 1000, -60],
      [-200, -50, -60],
      [0, -50, 60],
    ]) {
      const { all } = between(height, height, altitude, pitch);
      const label = `${height} m from ${altitude} m, ${pitch}° up`;
      expect(all.length, label).toBeGreaterThan(1000);
      const off = Math.max(...all.map(a => Math.abs(a.height - height)));
      expect(off, label).toBeLessThan(1);
      // None through the Earth: no farther than where both see the horizon.
      const horizon = (h: number) => Math.sqrt(2 * 6.4e6 * Math.abs(h));
      expect(Math.max(...all.map(a => a.far)), label).toBeLessThan(
        1.05 * (horizon(altitude) + horizon(height)) + 1000,
      );
    }
  });

  it('lie at heights of their own between two, all about a camera among them', () => {
    const above = between(500, 3000, 20000, -60).all.map(a => a.height);
    expect(Math.min(...above)).toBeGreaterThan(499);
    expect(Math.min(...above)).toBeLessThan(550);
    expect(Math.max(...above)).toBeLessThan(3001);
    expect(Math.max(...above)).toBeGreaterThan(2950);
    const mean = above.reduce((s, h) => s + h, 0) / above.length;
    expect(Math.abs(mean - 1750)).toBeLessThan(60);
    const among = between(500, 3000, 1500, 0).all.map(a => a.height);
    expect(among.filter(h => h < 1500).length).toBeGreaterThan(300);
    expect(among.filter(h => h > 1500).length).toBeGreaterThan(300);
  });

  it('fill a level view from among them at once too, and sooner as it turns', () => {
    const { trails, view } = between(500, 3000, 1500, 0);
    const born = () => {
      trails.starts.updateRanges.length = 0;
      trails.update(view);
      return trails.starts.updateRanges.reduce((n, r) => n + r.count / 4, 0);
    };
    born();
    expect(born()).toBeLessThan(20);
    view.camera.rotateY(0.02);
    view.camera.updateMatrixWorld();
    const turned = born();
    expect(turned).toBeGreaterThan(30);
    expect(turned).toBeLessThan(400);
    view.camera.position.x += 500000;
    view.camera.position.y = view.camera.position.y - 19000;
    view.camera.rotateY(2);
    view.camera.updateMatrixWorld();
    expect(born()).toBe(3000);
  });

  it('are gone before the camera is up to them, but not where they come down with it', () => {
    const { trails, view, all } = between(0, 0, 1000, -90);
    // Straight down, all as far ahead: gone at a share of that.
    const near = trails.uniforms.uTrailNear.value * trails.looks.getX(0);
    expect(near / 1000).toBeCloseTo(0.15, 2);
    expect(all.length).toBe(3000);
    trails.lowers = true;
    trails.update(view);
    expect(trails.uniforms.uTrailNear.value).toBe(0);
  });

  it('come down with the camera where asked to: the wind’s, and none from under the sea', () => {
    const heights = (altitude: number) => {
      const view = scene([0, altitude, 0], new Vector3(1, 0, 0));
      const trails = new FlowTrails(500);
      trails.low = trails.high = 12000;
      trails.lowers = true;
      trails.update(view);
      return drawn(trails, view).map(({ at }) => view.globe.altitude(at));
    };
    for (const [altitude, height] of [
      [100000, 12000],
      [48000, 12000],
      [5000, 1250],
      [60, 15],
    ])
      expect(
        Math.max(...heights(altitude).map(h => Math.abs(h - height))),
        `from ${altitude} m`,
      ).toBeLessThan(1);
    const under = scene([0, -500, 0], new Vector3(0, -900, 1));
    const trails = new FlowTrails(500);
    trails.lowers = true;
    expect(trails.update(under)).toBe(false);
  });

  it('start only where the flow is', () => {
    const view = scene([0, 1.5e6, 1e5], new Vector3());
    const flow = {
      uniforms: {},
      defines: {},
      covers: (latitude: number, longitude: number) =>
        latitude > 57 && latitude < 60 && longitude > 1 && longitude < 5,
    };
    const trails = new FlowTrails(2000);
    trails.update({ ...view, flow });
    const outside = drawn(trails, view).filter(({ at }) => {
      const { latitude, longitude } = view.globe.geographic(at);
      return !flow.covers(latitude, longitude);
    });
    expect(outside).toHaveLength(0);
    // Tried at more places than one that is everywhere, so a small one is not left bare.
    expect(drawn(trails, view).length).toBeGreaterThan(200);
  });

  it('are placed where they start, in the world, on the disc the field lies flat on too', () => {
    const view = scene([0, 4000, 6000], new Vector3());
    view.globe.setDisc({ centre: [0, 0], radius: 20000 });
    view.toEarth = earthFrame(view.globe, new Matrix3());
    const trails = new FlowTrails(2000);
    trails.low = trails.high = 100;
    trails.update(view);
    const at = new Vector3();
    const toWorld = view.toEarth.clone().transpose();
    let flat = 0;
    let off = 0;
    let turned = 0;
    for (let i = 0; i < trails.count; i++) {
      if (trails.looks.getX(i) === 0) continue;
      at.fromBufferAttribute(trails.places, i).add(trails.anchor);
      off = Math.max(off, Math.abs(view.globe.altitude(at) - 100));
      if (Math.abs(at.y - 100) < 0.01) flat++;
      const way = at.clone().sub(view.globe.centre).normalize();
      const start = new Vector3()
        .fromBufferAttribute(trails.starts, i)
        .applyMatrix3(toWorld);
      turned = Math.max(turned, way.distanceTo(start));
    }
    expect(flat).toBeGreaterThan(1000);
    expect(off).toBeLessThan(1);
    expect(turned).toBeLessThan(1e-6);
  });

  it('are placed as precisely far from the world’s origin, and anew as the camera moves on', () => {
    const view = scene([0, 0, 0], new Vector3());
    const { camera, globe } = view;
    const eye = globe.geodetic(21, -55.5, 2, new Vector3());
    const ahead = globe.geodetic(21.001, -55.499, 0, new Vector3());
    camera.position.copy(eye);
    camera.up.copy(globe.upAt(eye, new Vector3()));
    camera.lookAt(ahead);
    camera.updateMatrixWorld();
    const trails = new FlowTrails(3000);
    const spread = () => {
      trails.update(view);
      const heights = new Set<number>();
      let off = 0;
      let live = 0;
      const at = new Vector3();
      for (let i = 0; i < trails.count; i++) {
        if (trails.looks.getX(i) === 0) continue;
        live++;
        at.fromBufferAttribute(trails.places, i);
        // As the shader has it: about the camera.
        heights.add(at.x);
        at.add(trails.anchor);
        off = Math.max(
          off,
          Math.abs(globe.altitude(at) - trails.looks.getY(i)),
        );
      }
      expect(trails.uniforms.uTrailAnchor.value.length()).toBeLessThan(1100);
      return { live, places: heights.size, off };
    };
    const first = spread();
    // Half a metre apart, a few hundred of them would share each place.
    expect(first.live).toBeGreaterThan(1000);
    expect(first.places).toBeGreaterThan(0.95 * first.live);
    expect(first.off).toBeLessThan(0.05);
    // 20 km on, a hundred metres at a time.
    for (let i = 1; i <= 200; i++) {
      globe.geodetic(21 + i * 0.0009, -55.5, 2, camera.position);
      camera.updateMatrixWorld();
      trails.update(view);
    }
    expect(trails.anchor.distanceTo(eye)).toBeGreaterThan(15000);
    expect(spread().off).toBeLessThan(0.05);
  });

  it('lie on a flat Earth too', () => {
    const view = scene([0, 1e5, 1e5], new Vector3());
    view.globe.enabled = false;
    const trails = new FlowTrails(500);
    expect(trails.update(view)).toBe(true);
    let live = 0;
    for (let i = 0; i < 500; i++) if (trails.looks.getX(i) > 0) live++;
    expect(live).toBeGreaterThan(350);
  });
});
