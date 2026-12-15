import { geoTileRegion } from '../tiles/geo-tile-keys';
import type { OverlayShapes } from './overlay-tiles';

// ⚠️ Free of three.js: built where the generators run.

/**
 * Texels along a vector cells tile's side, its border aside: `(size + 2)²` RGBA floats in all
 * (see {@link buildVectorCells}).
 *
 * @group Layers
 */
export const VECTOR_CELLS_SIZE = 62;

/** Cells along a square's side. */
export const VECTOR_CELLS_GRID = 8;

/**
 * How far a ring may be simplified, across the square: a quarter of a pixel where the square
 * is drawn finest (a relief square of 128 cells at 4 pixels a cell, about 512 pixels across).
 */
export const VECTOR_CELLS_TOLERANCE = 1 / 2048;

/**
 * How far past a cell its edges are listed, across the square: about 6 pixels where the
 * square is drawn finest, for an outline inside a neighbouring cell's edge and its softening.
 */
export const VECTOR_CELLS_MARGIN = 6 / 512;

/**
 * How far into its cell, across it, a cell's reference point lies (east, south): off its
 * middle, so edges on a regular grid (blocks, quadrants, a hole's corner) never pass through
 * it exactly.
 */
export const VECTOR_CELLS_REFERENCE: readonly [number, number] = [
  0.4142, 0.5773,
];

/**
 * A geographic square's polygons, for drawing them per pixel (Nehab and Hoppe's
 * random-access vector graphics): `(size + 2)²` RGBA floats, read by index (texel `i` at
 * column `i % (size + 2)`, row `i / (size + 2)`), in the square's own coordinates (0 to 1
 * east and south across it, `geoTileRegion`):
 *
 * - texel 0: the grid's cells a side, `grid`, and where a cell's reference point lies in it
 *   (`VECTOR_CELLS_REFERENCE`);
 * - texels 1 to `grid²`, a cell each, row by row from the north-west: where its entries start,
 *   and how many;
 * - an entry, a texel, for each feature over a cell (its edges listed there, or its fill
 *   holding the cell's reference point), in the features' order: its id, 1 if the reference
 *   point is inside it (even-odd over all its rings), where its edges start and how many;
 * - an edge, a texel: from (x, y) to (z, w). Listed in every cell it passes within `margin`
 *   of, the same values in each.
 *
 * A pixel's cell holds every edge between its reference point and the pixel: each feature's
 * inside-ness there is the reference point's, flipped by each of its edges crossed. Worked out
 * on the edges as the GPU holds them (single floats). Rings are simplified to `tolerance` first
 * (the same edges on both sides), more while they do not fit (`tolerance` says how far in the
 * end; `overflow`, if even that was not enough and entries were left out).
 *
 * @group Layers
 */
export type VectorCells = {
  key: number;
  data: Float32Array;
  leaf: boolean;
  /** nothing is drawn on it */
  empty: boolean;
  /** the tolerance the rings were simplified to, across the square */
  tolerance: number;
  /** texels used, of `(size + 2)²` */
  used: number;
  /** some entries did not fit, even simplified this far */
  overflow: boolean;
};

// Douglas–Peucker over points[from..to] (pairs), its ends kept: those kept marked.
function simplify(
  points: Float64Array,
  from: number,
  to: number,
  tolerance: number,
  keep: Uint8Array,
  stack: number[],
) {
  const squared = tolerance * tolerance;
  keep[from] = 1;
  keep[to] = 1;
  stack.length = 0;
  stack.push(from, to);
  while (stack.length) {
    const b = stack.pop()!;
    const a = stack.pop()!;
    const ax = points[2 * a];
    const ay = points[2 * a + 1];
    const dx = points[2 * b] - ax;
    const dy = points[2 * b + 1] - ay;
    const length = dx * dx + dy * dy;
    let far = -1;
    let farthest = squared;
    for (let i = a + 1; i < b; i++) {
      const px = points[2 * i] - ax;
      const py = points[2 * i + 1] - ay;
      const t =
        length > 0 ? Math.min(Math.max((px * dx + py * dy) / length, 0), 1) : 0;
      const ex = px - t * dx;
      const ey = py - t * dy;
      const d = ex * ex + ey * ey;
      if (d > farthest) {
        farthest = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push(a, far, far, b);
    }
  }
}

// Whether the segment from (ax, ay) to (bx, by) passes through the box (Liang–Barsky).
function segmentInBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  return (
    clip(-dx, ax - x0) &&
    clip(dx, x1 - ax) &&
    clip(-dy, ay - y0) &&
    clip(dy, y1 - ay)
  );
}

type Entry = { id: number; inside: boolean; edges: number[] };

/**
 * Polygons over the geographic square `key`, for drawing per pixel (see {@link VectorCells}):
 * their rings simplified to `tolerance` of the square, each edge listed in the cells of a
 * `grid` it passes within `margin` of, and which features hold each cell's middle. Costs in
 * proportion to the rings' points and the cells their edges cross.
 *
 * @group Layers
 */
export function buildVectorCells(
  shapes: OverlayShapes,
  key: number,
  size = VECTOR_CELLS_SIZE,
  grid = VECTOR_CELLS_GRID,
  tolerance = VECTOR_CELLS_TOLERANCE,
  margin = VECTOR_CELLS_MARGIN,
): VectorCells {
  const [west, north, span] = geoTileRegion(key);
  const n = size + 2;
  const capacity = n * n;
  const { coords, rings, ids } = shapes;
  const count = shapes.shapes.length - 1;

  // Every ring across the square, once: simplified afresh at each tolerance tried.
  let points = 0;
  for (let r = 0; r + 1 < rings.length; r++)
    points = Math.max(points, rings[r + 1] - rings[r] + 1);
  const across = new Float64Array(coords.length);
  for (let p = 0; p < coords.length / 2; p++) {
    across[2 * p] = (coords[2 * p] - west) / span;
    across[2 * p + 1] = (north - coords[2 * p + 1]) / span;
  }
  const ring = new Float64Array(points * 2);
  const keep = new Uint8Array(points);
  const stack: number[] = [];
  const kept: number[] = [];
  const crossings: number[] = [];
  const [rx, ry] = VECTOR_CELLS_REFERENCE.map(Math.fround);
  // A cell's reference point across the square, as the GPU works it out in single floats.
  const referenceAt = (cell: number, offset: number) =>
    Math.fround(Math.fround(cell + offset) / grid);

  let cells: Entry[][] = [];
  let at = tolerance;
  let used = 0;
  for (let attempt = 0; ; attempt++, at *= 2) {
    cells = Array.from({ length: grid * grid }, () => []);
    let entries = 0;
    let refs = 0;
    for (let s = 0; s < count; s++) {
      const id = ids[s];
      // Its rings simplified, closed (the first point again at the end), one after another.
      kept.length = 0;
      const starts: number[] = [];
      for (let r = shapes.shapes[s]; r < shapes.shapes[s + 1]; r++) {
        const p0 = rings[r];
        const length = rings[r + 1] - p0;
        if (length < 3) continue;
        for (let i = 0; i < length; i++) {
          ring[2 * i] = across[2 * (p0 + i)];
          ring[2 * i + 1] = across[2 * (p0 + i) + 1];
        }
        ring[2 * length] = ring[0];
        ring[2 * length + 1] = ring[1];
        keep.fill(0, 0, length + 1);
        simplify(ring, 0, length, at, keep, stack);
        // Collapsed below the tolerance: too small to show.
        let left = 0;
        for (let i = 0; i < length; i++) left += keep[i];
        if (left < 3) continue;
        starts.push(kept.length);
        // As the GPU holds them: the inside-ness below is worked out on the same values.
        for (let i = 0; i <= length; i++)
          if (keep[i])
            kept.push(Math.fround(ring[2 * i]), Math.fround(ring[2 * i + 1]));
      }
      starts.push(kept.length);
      if (starts.length < 2) continue;

      const entryOf = (cell: number): Entry => {
        const list = cells[cell];
        const last = list[list.length - 1];
        if (last?.id === id) return last;
        const entry: Entry = { id, inside: false, edges: [] };
        list.push(entry);
        entries++;
        return entry;
      };

      // Each edge in the cells it passes within the margin of.
      for (let k = 0; k + 1 < starts.length; k++) {
        for (let e = starts[k]; e + 2 < starts[k + 1]; e += 2) {
          const ax = kept[e];
          const ay = kept[e + 1];
          const bx = kept[e + 2];
          const by = kept[e + 3];
          const i0 = Math.max(
            Math.floor((Math.min(ax, bx) - margin) * grid),
            0,
          );
          const i1 = Math.min(
            Math.floor((Math.max(ax, bx) + margin) * grid),
            grid - 1,
          );
          const j0 = Math.max(
            Math.floor((Math.min(ay, by) - margin) * grid),
            0,
          );
          const j1 = Math.min(
            Math.floor((Math.max(ay, by) + margin) * grid),
            grid - 1,
          );
          for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
              if (
                !segmentInBox(
                  ax,
                  ay,
                  bx,
                  by,
                  i / grid - margin,
                  j / grid - margin,
                  (i + 1) / grid + margin,
                  (j + 1) / grid + margin,
                )
              )
                continue;
              entryOf(j * grid + i).edges.push(ax, ay, bx, by);
              refs++;
            }
          }
        }
      }

      // Which cells' reference points it holds: even-odd along each row of them, over the
      // same simplified edges the pixels read (half-open in y, as they cross).
      for (let j = 0; j < grid; j++) {
        const y = referenceAt(j, ry);
        crossings.length = 0;
        for (let k = 0; k + 1 < starts.length; k++) {
          for (let e = starts[k]; e + 2 < starts[k + 1]; e += 2) {
            const ay = kept[e + 1];
            const by = kept[e + 3];
            if (ay > y !== by > y) {
              const ax = kept[e];
              crossings.push(ax + ((kept[e + 2] - ax) * (y - ay)) / (by - ay));
            }
          }
        }
        if (crossings.length === 0) continue;
        crossings.sort((a, b) => a - b);
        let c = 0;
        for (let i = 0; i < grid; i++) {
          const x = referenceAt(i, rx);
          while (c < crossings.length && crossings[c] < x) c++;
          if (c % 2 === 1) entryOf(j * grid + i).inside = true;
        }
      }
    }
    used = 1 + grid * grid + entries + refs;
    if (used <= capacity || attempt >= 16) break;
  }

  if (used === 1 + grid * grid) {
    return {
      key,
      data: new Float32Array(0),
      leaf: false,
      empty: true,
      tolerance: at,
      used,
      overflow: false,
    };
  }

  const data = new Float32Array(capacity * 4);
  data.set([grid, rx, ry, 0]);
  const entryCount = cells.reduce((sum, list) => sum + list.length, 0);
  let entry = 1 + grid * grid;
  let edge = Math.min(entry + entryCount, capacity);
  let overflow = false;
  for (let cell = 0; cell < cells.length; cell++) {
    const start = entry;
    for (const { id, inside, edges } of cells[cell]) {
      const edgeCount = edges.length / 4;
      if (entry >= capacity || edge + edgeCount > capacity) {
        overflow = true;
        break;
      }
      data.set([id, inside ? 1 : 0, edge, edgeCount], 4 * entry++);
      data.set(edges, 4 * edge);
      edge += edgeCount;
    }
    data[4 * (1 + cell)] = start;
    data[4 * (1 + cell) + 1] = entry - start;
  }
  return {
    key,
    data,
    leaf: false,
    empty: false,
    tolerance: at,
    used: Math.min(used, capacity),
    overflow,
  };
}
