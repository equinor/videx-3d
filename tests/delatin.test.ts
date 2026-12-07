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
// A mesh's vertices on one side, by their position along it, with their heights.
function side(d: Delatin, which: 'w' | 'e' | 's' | 'n') {
  const last = d.width - 1;
  const found = new Map<number, number>();
  for (let i = 0; i < d.coords.length; i += 2) {
    const x = d.coords[i];
    const y = d.coords[i + 1];
    const on =
      which === 'w'
        ? x === 0
        : which === 'e'
          ? x === last
          : which === 's'
            ? y === 0
            : y === last;
    if (on) found.set(which === 'w' || which === 'e' ? y : x, d.heightAt(x, y));
  }
  return found;
}

describe('Delatin.lockBorder', () => {
  it('keeps its border to the points it seeds, however fine it refines', () => {
    const free = new Delatin(grid(0, 0, 33), 33);
    free.run(0.01);
    const locked = new Delatin(grid(0, 0, 33), 33);
    locked.lockBorder(8);
    locked.run(0.01);
    const seeded = [0, 4, 8, 12, 16, 20, 24, 28, 32];
    for (const which of ['w', 'e', 's', 'n'] as const)
      expect([...side(locked, which).keys()].sort((a, b) => a - b)).toEqual(
        seeded,
      );
    // Unlocked, the refinement picks border points of its own.
    expect(side(free, 'w').size).toBeGreaterThan(seeded.length);
    // Inside, it refines as far.
    expect(locked.getMaxError()).toBeLessThanOrEqual(0.01);
  });

  it('meets a neighbour along their side, and one half as wide at every other point', () => {
    // Two grids side by side, and one a level finer (half the width, nodes half as far apart)
    // beside the second's top half, its own data a little off: heights by position agree.
    const a = new Delatin(grid(0, 0, 33), 33);
    a.lockBorder(8);
    a.run(0.5);
    const b = new Delatin(grid(32, 0, 33), 33);
    b.lockBorder(8);
    b.run(0.5);
    expect(side(b, 'w')).toEqual(side(a, 'e'));

    const fine = grid(64, 16, 33, 0.5).map(h => h + 3);
    const c = new Delatin(fine, 33);
    c.lockBorder(8, (x, y) => surface(64 + x * 0.5, 16 + y * 0.5));
    c.run(0.5);
    const coarse = side(b, 'e');
    const finer = side(c, 'w');
    const shared: [number, number | undefined][] = [];
    const between: number[] = [];
    for (const [at, height] of finer) {
      const there = 16 + at * 0.5;
      if (at % 8 === 0) shared.push([height, coarse.get(there)]);
      else if (coarse.has(there)) between.push(there);
    }
    expect(shared.length).toBe(5);
    expect(
      Math.max(...shared.map(([h, other]) => Math.abs(h - (other ?? NaN)))),
    ).toBeLessThan(1e-4);
    expect(between).toEqual([]);
  });

  it('refuses segments that do not divide its sides, or a second call', () => {
    const d = new Delatin(grid(0, 0, 33), 33);
    expect(() => d.lockBorder(5)).toThrow('do not divide');
    d.lockBorder(4);
    expect(() => d.lockBorder(4)).toThrow('call it once');
  });
});

describe('Delatin.meshes', () => {
  it('keeps a mesh at each error, finer as the error falls, the border as locked', () => {
    const d = new Delatin(grid(0, 0, 65), 65);
    d.lockBorder(16);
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
      d.lockBorder(8);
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
