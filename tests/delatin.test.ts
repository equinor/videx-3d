import { describe, expect, it } from 'vitest';
import { Delatin } from '../src/sdk/geometries/delatin';

// A rough surface over the plane, sampled into a grid of `n` × `n` nodes `step` apart from
// (x0, y0).
const surface = (x: number, y: number) =>
  40 * Math.sin(x / 7) * Math.cos(y / 11) + 15 * Math.sin((x + 2 * y) / 3);
function grid(x0: number, y0: number, n: number, step = 1) {
  const data = new Float32Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      data[j * n + i] = surface(x0 + i * step, y0 + j * step);
  return data;
}
// A kept mesh's vertices on one side, by their position along it, with their heights.
function meshSide(
  mesh: { coords: Float64Array },
  data: Float32Array,
  n: number,
  which: 'w' | 'e' | 's' | 'n',
) {
  const last = n - 1;
  const found = new Map<number, number>();
  for (let i = 0; i < mesh.coords.length; i += 2) {
    const x = mesh.coords[i];
    const y = mesh.coords[i + 1];
    const on =
      which === 'w'
        ? x === 0
        : which === 'e'
          ? x === last
          : which === 's'
            ? y === 0
            : y === last;
    if (on) found.set(which === 'w' || which === 'e' ? y : x, data[y * n + x]);
  }
  return found;
}

describe('Delatin, along its border', () => {
  it('meets a grid sharing a side at the same points at each error, and a finer error only adds to them', () => {
    // Side by side, and one above the other: each pair's shared side the same data, their
    // insides not.
    const errors = [8, 4, 2, 1, 0.5];
    for (const [a, b, sideA, sideB] of [
      [grid(0, 0, 33), grid(32, 0, 33), 'e', 'w'],
      [grid(0, 0, 33), grid(0, 32, 33), 'n', 's'],
    ] as const) {
      const meshesA = new Delatin(a, 33).meshes(errors);
      const meshesB = new Delatin(b, 33).meshes(errors);
      let added = 0;
      for (let k = 0; k < errors.length; k++) {
        const along = meshSide(meshesA[k], a, 33, sideA);
        expect(meshSide(meshesB[k], b, 33, sideB)).toEqual(along);
        if (k === 0) continue;
        const before = meshSide(meshesA[k - 1], a, 33, sideA);
        for (const [at, h] of before) expect(along.get(at)).toBe(h);
        added += along.size - before.size;
      }
      // It does refine along the side: points of its own, not only the corners.
      expect(added).toBeGreaterThan(0);
    }
  });
});

describe('Delatin.meshes', () => {
  it('keeps a mesh at each error, finer as the error falls', () => {
    const d = new Delatin(grid(0, 0, 65), 65);
    const meshes = d.meshes([8, 4, 2, 1]);
    expect(meshes.map(m => m.error <= 8 / 2 ** meshes.indexOf(m))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    const counts = meshes.map(m => m.triangles.length);
    expect([...counts].sort((x, y) => x - y)).toEqual(counts);
    expect(counts[3]).toBeGreaterThan(counts[0]);
    // Earlier meshes are copies, untouched by the refinement after them.
    expect(meshes[0].coords.length).toBeLessThan(meshes[3].coords.length);
    expect(() => d.meshes([2, 4])).toThrow('no larger than the last');
  });

  it('nested, keeps each finer mesh inside the coarser one: every triangle within one of its', () => {
    // How many triangles of each finer mesh straddle the coarser mesh's edges.
    const straddling = (nested: boolean) => {
      const d = new Delatin(grid(0, 0, 33), 33);
      const meshes = d.meshes([8, 2], nested);
      const inside = (
        m: { coords: Float64Array; triangles: Uint32Array },
        t: number,
        x: number,
        y: number,
      ) => {
        const [a, b, c] = [0, 1, 2].map(k => m.triangles[t + k]);
        const [ax, ay, bx, by, cx, cy] = [a, b, c].flatMap(v => [
          m.coords[2 * v],
          m.coords[2 * v + 1],
        ]);
        const s = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const w = [
          ((bx - x) * (cy - y) - (by - y) * (cx - x)) / s,
          ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / s,
        ];
        return w[0] >= -1e-9 && w[1] >= -1e-9 && 1 - w[0] - w[1] >= -1e-9;
      };
      let count = 0;
      for (let k = 1; k < meshes.length; k++) {
        const fine = meshes[k];
        const coarse = meshes[k - 1];
        for (let t = 0; t < fine.triangles.length; t += 3) {
          const v = [0, 1, 2].map(j => fine.triangles[t + j]);
          const x = v.map(i => fine.coords[2 * i]);
          const y = v.map(i => fine.coords[2 * i + 1]);
          const mx = (x[0] + x[1] + x[2]) / 3;
          const my = (y[0] + y[1] + y[2]) / 3;
          let holder = -1;
          for (let u = 0; u < coarse.triangles.length && holder < 0; u += 3)
            if (inside(coarse, u, mx, my)) holder = u;
          if (
            holder < 0 ||
            !v.every((_, j) => inside(coarse, holder, x[j], y[j]))
          )
            count++;
        }
      }
      return count;
    };
    expect(straddling(false)).toBeGreaterThan(0);
    expect(straddling(true)).toBe(0);
  });
});
