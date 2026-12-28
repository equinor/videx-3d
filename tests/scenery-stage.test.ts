import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry } from 'three';
import { boundaryOutline } from '../src/sdk/geometries/boundary';
import {
  createSceneryStageOutline,
  createSceneryStagePlane,
  SceneryStageBounds,
} from '../src/components/Scenery/scenery-stage';
import {
  PlanarPolygonCoordinates,
  PlanarPolygonGeometry,
} from '../src/sdk/geometries/planar-geometry';

const bounds: SceneryStageBounds = [-6000, -6000, 6000, 6000];
const REACH = 3e6;

const key = (x: number, z: number) =>
  `${Math.fround(x).toFixed(3)},${Math.fround(z).toFixed(3)}`;

/** The vertices on edges used by exactly one triangle. */
const boundary = (geometry: BufferGeometry) => {
  const index = geometry.getIndex()!.array;
  const p = geometry.getAttribute('position') as BufferAttribute;
  const counts = new Map<string, number>();
  for (let i = 0; i < index.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = index[i + e];
      const b = index[i + ((e + 1) % 3)];
      const k = a < b ? `${a}_${b}` : `${b}_${a}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  const vertices = new Map<string, number>();
  for (const [k, n] of counts) {
    if (n !== 1) continue;
    for (const v of k.split('_').map(Number)) {
      vertices.set(key(p.getX(v), p.getZ(v)), p.getY(v));
    }
  }
  return vertices;
};

const onRectangle = (
  [x, z]: number[],
  [minX, minZ, maxX, maxZ]: SceneryStageBounds,
) => [x - minX, z - minZ, maxX - x, maxZ - z].some(d => Math.abs(d) < 1e-3);

describe('sky stage', () => {
  it('⭐ the plane is one piece, out past where the stage claims the sea: its only edge is its rim', () => {
    const plane = createSceneryStagePlane(REACH);
    plane.computeBoundingBox();
    const { min, max } = plane.boundingBox!;
    const rim: SceneryStageBounds = [min.x, min.z, max.x, max.z];
    for (const side of [-min.x, -min.z, max.x, max.z])
      expect(side).toBeGreaterThan(REACH);
    const edge = boundary(plane);
    expect(edge.size).toBeGreaterThan(0);
    for (const at of edge.keys())
      expect(onRectangle(at.split(',').map(Number), rim)).toBe(true);
  });

  it('⭐ has no large triangle under or near the camera, and few in all: they grow with their distance', () => {
    const plane = createSceneryStagePlane(REACH);
    const index = plane.getIndex()!.array;
    const p = plane.getAttribute('position') as BufferAttribute;
    let worst = 0;
    for (let i = 0; i < index.length; i += 3) {
      const xs = [0, 1, 2].map(k => p.getX(index[i + k]));
      const zs = [0, 1, 2].map(k => p.getZ(index[i + k]));
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      const [z0, z1] = [Math.min(...zs), Math.max(...zs)];
      // How far its box lies from the camera, at the middle, against how large it is.
      const away = Math.hypot(Math.max(x0, -x1, 0), Math.max(z0, -z1, 0));
      worst = Math.max(worst, Math.hypot(x1 - x0, z1 - z0) / (away + 1000));
    }
    expect(worst).toBeLessThan(4);
    expect(index.length / 3).toBeLessThan(700);
  });

  it('runs no edge under the camera, where one over it loses its pixels', () => {
    const plane = createSceneryStagePlane(REACH);
    const index = plane.getIndex()!.array;
    const p = plane.getAttribute('position') as BufferAttribute;
    let along = 0;
    for (let i = 0; i < index.length; i += 3) {
      for (let e = 0; e < 3; e++) {
        const a = index[i + e];
        const b = index[i + ((e + 1) % 3)];
        if (Math.abs(p.getX(a)) < 1e-3 && Math.abs(p.getX(b)) < 1e-3) along++;
        if (Math.abs(p.getZ(a)) < 1e-3 && Math.abs(p.getZ(b)) < 1e-3) along++;
      }
    }
    expect(along).toBe(0);
  });

  it('outlines every occupant, where its offset puts it', () => {
    const square = (size: number) =>
      [
        [
          [
            [0, 0],
            [size, 0],
            [size, size],
            [0, size],
            [0, 0],
          ],
        ],
      ] as PlanarPolygonCoordinates;
    const a = new PlanarPolygonGeometry(square(100));
    const b = new PlanarPolygonGeometry(square(10), [500, 700]);
    const lines = createSceneryStageOutline(
      boundaryOutline(bounds),
      [a, b],
      0,
      -100,
    );
    const position = lines.getAttribute('position') as BufferAttribute;
    // Each ring twice (at the seabed and at the surface), and the stage's once: as segments.
    expect(position.count).toBe(2 * (4 + 4) * 2 + 4 * 2);
    const points = new Set<string>();
    for (let i = 0; i < position.count; i++)
      points.add(key(position.getX(i), position.getZ(i)));
    expect(points.has(key(100, 100))).toBe(true);
    expect(points.has(key(510, 710))).toBe(true);
    expect(points.has(key(10, 10))).toBe(false);
  });
});
