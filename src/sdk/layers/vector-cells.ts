import type { PlanarPolygonCoordinates } from '../geometries/planar-geometry';
import { geoTileRegion } from '../tiles/geo-tile-keys';

// ⚠️ Free of three.js: built where the generators run.

/**
 * Texels along a vector cells tile's side, its border aside: at most `(size + 2)²` RGBA floats
 * (see {@link buildVectorCells}).
 *
 * @group Layers
 */
export const VECTOR_CELLS_SIZE = 62;

/** Cells along a square's side; twice as many while a cell lists more features than the shader reads, up to {@link VECTOR_CELLS_MAX_GRID}. */
export const VECTOR_CELLS_GRID = 8;

/** The finest grid: its cells' texels leave three quarters of a slot to entries and edges. */
export const VECTOR_CELLS_MAX_GRID = 32;

/**
 * Features a cell lists, at most, and edges an entry lists: the fragment shader's loops
 * (`GEO_VECTOR_MAX_ENTRIES`, `GEO_VECTOR_MAX_EDGES`, geo-polygons-sample.glsl), kept alike.
 */
export const VECTOR_CELLS_MAX_ENTRIES = 32;
export const VECTOR_CELLS_MAX_EDGES = 256;

/**
 * How far a ring may be simplified, across the square: a quarter of a pixel where the square
 * is drawn finest (a relief square of 128 cells at 4 pixels a cell, about 512 pixels across).
 */
export const VECTOR_CELLS_TOLERANCE = 1 / 2048;

/**
 * The most a ring is simplified, across the square, while its edges do not fit a slot: two
 * pixels where the square is drawn finest. Past it, what does not fit is left out.
 */
export const VECTOR_CELLS_MAX_TOLERANCE = 8 / 2048;

/**
 * Half a dot's width, across the square (a shape whose rings all simplified away): about 1.5
 * pixels across where the square is drawn finest, whatever the tolerance.
 */
export const VECTOR_CELLS_DOT = 0.75 / 512;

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
 * Polygons, packed flat so they cross to a worker cheaply (see {@link packGeoShapes}): only
 * those over a square are sent.
 *
 * @group Layers
 */
export type GeoShapes = {
  /** longitude, latitude pairs (degrees), every ring's points one after another */
  coords: Float64Array;
  /** where each ring starts in `coords`, in points; one more at the end */
  rings: Uint32Array;
  /** where each shape's rings start in `rings`; one more at the end */
  shapes: Uint32Array;
  /** each shape's id, what its style is found by */
  ids: Uint32Array;
};

/**
 * Pack polygons (in longitude and latitude) for {@link buildVectorCells}: each with its id, in
 * drawing order. Every ring of a shape, its holes and other parts too, is read even-odd.
 *
 * @group Layers
 */
export function packGeoShapes(
  shapes: { id: number; polygon: PlanarPolygonCoordinates }[],
): GeoShapes {
  let points = 0;
  let rings = 0;
  for (const { polygon } of shapes) {
    for (const part of polygon) {
      for (const ring of part) {
        points += ring.length;
        rings++;
      }
    }
  }
  const packed: GeoShapes = {
    coords: new Float64Array(points * 2),
    rings: new Uint32Array(rings + 1),
    shapes: new Uint32Array(shapes.length + 1),
    ids: new Uint32Array(shapes.length),
  };
  let point = 0;
  let ring = 0;
  shapes.forEach(({ id, polygon }, s) => {
    packed.shapes[s] = ring;
    packed.ids[s] = id;
    for (const part of polygon) {
      for (const r of part) {
        packed.rings[ring++] = point;
        for (const [lon, lat] of r) {
          packed.coords[2 * point] = lon;
          packed.coords[2 * point + 1] = lat;
          point++;
        }
      }
    }
  });
  packed.rings[ring] = point;
  packed.shapes[shapes.length] = ring;
  return packed;
}

/**
 * What polygons are, as a key: their ids and coordinates, in order — every value's bits in two
 * 32-bit hashes of their own, with how many shapes and points there are. The same polygons give
 * the same key, so layers drawing them share what is built from them; a point moved, or the
 * shapes in another order, another.
 *
 * @group Layers
 */
export function geoShapesKey(
  shapes: { id: number; polygon: PlanarPolygonCoordinates }[],
): string {
  const value = new Float64Array(1);
  const words = new Uint32Array(value.buffer);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  let points = 0;
  const add = (x: number) => {
    value[0] = x;
    for (let i = 0; i < 2; i++) {
      a = Math.imul(a ^ words[i], 16777619);
      b = Math.imul(b ^ words[i], 0x85ebca6b);
      b ^= b >>> 13;
    }
  };
  for (const { id, polygon } of shapes) {
    add(id);
    add(polygon.length);
    for (const part of polygon) {
      add(part.length);
      for (const ring of part) {
        add(ring.length);
        for (const [lon, lat] of ring) {
          add(lon);
          add(lat);
          points++;
        }
      }
    }
  }
  return `${shapes.length}:${points}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

/**
 * A geographic square's polygons, for drawing them per pixel (Nehab and Hoppe's
 * random-access vector graphics): RGBA floats read by index (texel `i` at column
 * `i % (size + 2)`, row `i / (size + 2)` of a tile of `size + 2` a side), in the square's own
 * coordinates (0 to 1 east and south across it, `geoTileRegion`):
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
 * `data` holds the texels used and no more (`used` of them): the rest of a slot is never read.
 * A pixel's cell holds every edge between its reference point and the pixel: each feature's
 * inside-ness there is the reference point's, flipped by each of its edges crossed. Worked out
 * on the edges as the GPU holds them (single floats). Rings are simplified to `tolerance` first
 * (the same edges on both sides). A cell listing more features than the shader reads
 * (`VECTOR_CELLS_MAX_ENTRIES`) takes a grid twice as fine, up to `VECTOR_CELLS_MAX_GRID`; past
 * it, the cell keeps its largest features (by their bounds), still in order. Edges that do not
 * fit a slot, or more than an entry reads (`VECTOR_CELLS_MAX_EDGES`), simplify the rings
 * further, up to `VECTOR_CELLS_MAX_TOLERANCE` (`tolerance` says how far in the end); past it,
 * the smallest shapes over the square are left out until the rest fit. Either way `overflow`
 * says so. A ring smaller than the
 * tolerance is left out, and a shape left with none is a dot (`VECTOR_CELLS_DOT`).
 *
 * @group Layers
 */
export type VectorCells = {
  key: number;
  data: Float32Array;
  /** no edge over it: nothing finer to see, it is never split */
  leaf: boolean;
  /** nothing is drawn on it */
  empty: boolean;
  /** the tolerance the rings were simplified to, across the square */
  tolerance: number;
  /** texels used */
  used: number;
  /** some features or edges were left out: too many, even simplified this far */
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

// One shape simplified to a tolerance: its rings' points one after another (closed), where each
// starts (one more at the end), and its bounds across the square.
type Simplified = {
  id: number;
  points: number[];
  starts: number[];
  area: number;
};

type Entry = {
  id: number;
  // Its shape's place among the shapes: the data's order.
  order: number;
  area: number;
  inside: boolean;
  edges: number[];
};

/**
 * Polygons over the geographic square `key`, for drawing per pixel (see {@link VectorCells}):
 * their rings simplified to `tolerance` of the square, each edge listed in the cells of a
 * `grid` it passes within `margin` of, and which features hold each cell's reference point.
 * Costs in proportion to the rings' points and the cells their edges cross.
 *
 * @group Layers
 */
export function buildVectorCells(
  shapes: GeoShapes,
  key: number,
  size = VECTOR_CELLS_SIZE,
  grid = VECTOR_CELLS_GRID,
  tolerance = VECTOR_CELLS_TOLERANCE,
  margin = VECTOR_CELLS_MARGIN,
): VectorCells {
  const [west, north, span] = geoTileRegion(key);
  const capacity = (size + 2) * (size + 2);
  const { coords, rings, ids } = shapes;
  const count = shapes.shapes.length - 1;

  // Every ring across the square, once.
  let longest = 0;
  for (let r = 0; r + 1 < rings.length; r++)
    longest = Math.max(longest, rings[r + 1] - rings[r] + 1);
  const across = new Float64Array(coords.length);
  for (let p = 0; p < coords.length / 2; p++) {
    across[2 * p] = (coords[2 * p] - west) / span;
    across[2 * p + 1] = (north - coords[2 * p + 1]) / span;
  }
  const ring = new Float64Array(Math.max(longest, 5) * 2);
  const keep = new Uint8Array(Math.max(longest, 5));
  const stack: number[] = [];
  const crossings: number[] = [];
  const [rx, ry] = VECTOR_CELLS_REFERENCE.map(Math.fround);

  // Each shape over the square simplified to `at`: rings smaller than it left out, without
  // simplifying them; a shape left with none a dot of its own size (VECTOR_CELLS_DOT).
  const simplifyAll = (at: number): Simplified[] => {
    const out: Simplified[] = [];
    for (let s = 0; s < count; s++) {
      const points: number[] = [];
      const starts: number[] = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let r = shapes.shapes[s]; r < shapes.shapes[s + 1]; r++) {
        const p0 = rings[r];
        const length = rings[r + 1] - p0;
        let rMinX = Infinity;
        let rMinY = Infinity;
        let rMaxX = -Infinity;
        let rMaxY = -Infinity;
        for (let i = 0; i < length; i++) {
          const x = across[2 * (p0 + i)];
          const y = across[2 * (p0 + i) + 1];
          if (x < rMinX) rMinX = x;
          if (x > rMaxX) rMaxX = x;
          if (y < rMinY) rMinY = y;
          if (y > rMaxY) rMaxY = y;
        }
        minX = Math.min(minX, rMinX);
        minY = Math.min(minY, rMinY);
        maxX = Math.max(maxX, rMaxX);
        maxY = Math.max(maxY, rMaxY);
        // Off the square by more than the margin, or smaller than the tolerance: not drawn.
        if (
          length < 3 ||
          rMaxX < -margin ||
          rMaxY < -margin ||
          rMinX > 1 + margin ||
          rMinY > 1 + margin ||
          Math.max(rMaxX - rMinX, rMaxY - rMinY) < at
        )
          continue;
        for (let i = 0; i < length; i++) {
          ring[2 * i] = across[2 * (p0 + i)];
          ring[2 * i + 1] = across[2 * (p0 + i) + 1];
        }
        ring[2 * length] = ring[0];
        ring[2 * length + 1] = ring[1];
        keep.fill(0, 0, length + 1);
        simplify(ring, 0, length, at, keep, stack);
        let left = 0;
        for (let i = 0; i < length; i++) left += keep[i];
        if (left < 3) continue;
        starts.push(points.length);
        // As the GPU holds them: the inside-ness is worked out on the same values.
        for (let i = 0; i <= length; i++)
          if (keep[i])
            points.push(Math.fround(ring[2 * i]), Math.fround(ring[2 * i + 1]));
      }
      if (maxX < minX) continue;
      // Every ring gone: a dot at its middle, if that lies on the square, so a small shape
      // still shows from afar.
      if (starts.length === 0) {
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        if (cx < 0 || cy < 0 || cx > 1 || cy > 1) continue;
        starts.push(0);
        for (const [x, y] of DOT)
          points.push(
            Math.fround(cx + x * VECTOR_CELLS_DOT),
            Math.fround(cy + y * VECTOR_CELLS_DOT),
          );
      }
      starts.push(points.length);
      out.push({
        id: ids[s],
        points,
        starts,
        area: (maxX - minX) * (maxY - minY),
      });
    }
    return out;
  };

  // The simplified shapes over a grid's cells: each cell's entries, in the shapes' order.
  const bin = (simplified: Simplified[], side: number): Entry[][] => {
    const cells: Entry[][] = Array.from({ length: side * side }, () => []);
    // A cell's reference point across the square, as the GPU works it out in single floats.
    const referenceAt = (cell: number, offset: number) =>
      Math.fround(Math.fround(cell + offset) / side);
    simplified.forEach(({ id, points, starts, area }, order) => {
      const entryOf = (cell: number): Entry => {
        const list = cells[cell];
        const last = list[list.length - 1];
        if (last?.order === order) return last;
        const entry: Entry = { id, order, area, inside: false, edges: [] };
        list.push(entry);
        return entry;
      };
      // Each edge in the cells it passes within the margin of.
      for (let k = 0; k + 1 < starts.length; k++) {
        for (let e = starts[k]; e + 2 < starts[k + 1]; e += 2) {
          const ax = points[e];
          const ay = points[e + 1];
          const bx = points[e + 2];
          const by = points[e + 3];
          const i0 = Math.max(
            Math.floor((Math.min(ax, bx) - margin) * side),
            0,
          );
          const i1 = Math.min(
            Math.floor((Math.max(ax, bx) + margin) * side),
            side - 1,
          );
          const j0 = Math.max(
            Math.floor((Math.min(ay, by) - margin) * side),
            0,
          );
          const j1 = Math.min(
            Math.floor((Math.max(ay, by) + margin) * side),
            side - 1,
          );
          for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
              if (
                !segmentInBox(
                  ax,
                  ay,
                  bx,
                  by,
                  i / side - margin,
                  j / side - margin,
                  (i + 1) / side + margin,
                  (j + 1) / side + margin,
                )
              )
                continue;
              entryOf(j * side + i).edges.push(ax, ay, bx, by);
            }
          }
        }
      }
      // Which cells' reference points it holds: even-odd along each row of them, over the
      // same simplified edges the pixels read (half-open in y, as they cross).
      for (let j = 0; j < side; j++) {
        const y = referenceAt(j, ry);
        crossings.length = 0;
        for (let k = 0; k + 1 < starts.length; k++) {
          for (let e = starts[k]; e + 2 < starts[k + 1]; e += 2) {
            const ay = points[e + 1];
            const by = points[e + 3];
            if (ay > y !== by > y) {
              const ax = points[e];
              crossings.push(
                ax + ((points[e + 2] - ax) * (y - ay)) / (by - ay),
              );
            }
          }
        }
        if (crossings.length === 0) continue;
        crossings.sort((a, b) => a - b);
        let c = 0;
        for (let i = 0; i < side; i++) {
          const x = referenceAt(i, rx);
          while (c < crossings.length && crossings[c] < x) c++;
          if (c % 2 === 1) entryOf(j * side + i).inside = true;
        }
      }
    });
    return cells;
  };

  // The finest grid first, while a cell lists more features than the shader reads; then
  // simpler rings, while the edges do not fit: never past VECTOR_CELLS_MAX_TOLERANCE.
  const maxTolerance = Math.max(tolerance, VECTOR_CELLS_MAX_TOLERANCE);
  let at = tolerance;
  let simplified = simplifyAll(at);
  let cells: Entry[][];
  let overflow = false;
  let thinned = false;
  for (;;) {
    cells = bin(simplified, grid);
    let crowded = false;
    for (const list of cells)
      if (list.length > VECTOR_CELLS_MAX_ENTRIES) crowded = true;
    if (crowded && grid < VECTOR_CELLS_MAX_GRID) {
      grid *= 2;
      continue;
    }
    // Still crowded at the finest: each such cell keeps its largest features, in order.
    if (crowded) {
      overflow = true;
      for (let c = 0; c < cells.length; c++) {
        const list = cells[c];
        if (list.length <= VECTOR_CELLS_MAX_ENTRIES) continue;
        const kept = new Set(
          [...list]
            .sort((a, b) => b.area - a.area)
            .slice(0, VECTOR_CELLS_MAX_ENTRIES),
        );
        cells[c] = list.filter(entry => kept.has(entry));
      }
    }
    let used = 1 + grid * grid;
    let long = false;
    for (const list of cells)
      for (const { edges } of list) {
        used += 1 + edges.length / 4;
        if (edges.length / 4 > VECTOR_CELLS_MAX_EDGES) long = true;
      }
    if ((used > capacity || long) && at < maxTolerance) {
      at = Math.min(at * 2, maxTolerance);
      simplified = simplifyAll(at);
      continue;
    }
    // Still too many edges: the smallest shapes over the square left out until the rest fit,
    // rather than cells cut off at the end of the slot.
    if (used > capacity && !thinned) {
      thinned = true;
      overflow = true;
      const cost = new Float64Array(simplified.length);
      for (const list of cells)
        for (const { order, edges } of list)
          cost[order] += 1 + edges.length / 4;
      const smallest = simplified
        .map((_, order) => order)
        .sort((a, b) => simplified[a].area - simplified[b].area);
      const dropped = new Set<number>();
      for (const order of smallest) {
        if (used <= capacity) break;
        used -= cost[order];
        dropped.add(order);
      }
      simplified = simplified.filter((_, order) => !dropped.has(order));
      continue;
    }
    break;
  }

  let entryCount = 0;
  for (const list of cells) entryCount += list.length;
  if (entryCount === 0) {
    return {
      key,
      data: new Float32Array(0),
      leaf: true,
      empty: true,
      tolerance: at,
      used: 1 + grid * grid,
      overflow,
    };
  }

  // The texels used, no more: the entries after the cells, the edges after the entries.
  const head = 1 + grid * grid;
  let total = head + entryCount;
  for (const list of cells)
    for (const { edges } of list) total += edges.length / 4;
  const length = Math.min(total, capacity);
  const data = new Float32Array(length * 4);
  data[0] = grid;
  data[1] = rx;
  data[2] = ry;
  let entry = head;
  let edge = Math.min(head + entryCount, length);
  let edges = 0;
  for (let cell = 0; cell < cells.length; cell++) {
    const start = entry;
    for (const { id, inside, edges: list } of cells[cell]) {
      let edgeCount = list.length / 4;
      if (edgeCount > VECTOR_CELLS_MAX_EDGES) {
        edgeCount = VECTOR_CELLS_MAX_EDGES;
        overflow = true;
      }
      if (entry >= head + entryCount || edge + edgeCount > length) {
        overflow = true;
        break;
      }
      data[4 * entry] = id;
      data[4 * entry + 1] = inside ? 1 : 0;
      data[4 * entry + 2] = edge;
      data[4 * entry + 3] = edgeCount;
      entry++;
      for (let i = 0; i < 4 * edgeCount; i++) data[4 * edge + i] = list[i];
      edge += edgeCount;
      edges += edgeCount;
    }
    data[4 * (1 + cell)] = start;
    data[4 * (1 + cell) + 1] = entry - start;
  }
  return {
    key,
    data,
    leaf: edges === 0,
    empty: false,
    tolerance: at,
    used: length,
    overflow,
  };
}

// A dot's corners about its middle, closed: a diamond.
const DOT: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];
