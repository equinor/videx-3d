import type { PlanarPolygonCoordinates } from '../geometries/planar-geometry';
import { GEO_TILE_ROOT_SPAN, geoTileRegion } from '../tiles/geo-tile-keys';
import { tileDepth } from '../tiles/tile-keys';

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
 * (`GEO_VECTOR_MAX_ENTRIES`, `GEO_VECTOR_MAX_EDGES`, geo-vector-sample.glsl), kept alike.
 */
export const VECTOR_CELLS_MAX_ENTRIES = 32;
/**
 * The most edges listed in one cell of a vector tile.
 *
 * @group Layers
 */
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
 * square is drawn finest, for an outline or a line reaching into a neighbouring cell, either
 * side of its edge, and its softening.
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

/** A shape's kind (`GeoShapes.kinds`): a polygon's fill, its inside even-odd over its rings. */
export const GEO_SHAPE_FILL = 0;
/** A line, its parts open: the distance to it alone, no inside. */
export const GEO_SHAPE_LINE = 1;
/** Points, a part each: the distance to the nearest. */
export const GEO_SHAPE_POINT = 2;

/**
 * Shapes — polygons, lines, points — packed flat so they cross to a worker cheaply (see
 * {@link packGeoShapes}): only those over a square are sent.
 *
 * @group Layers
 */
export type GeoShapes = {
  /** longitude, latitude pairs (degrees), every part's points one after another */
  coords: Float64Array;
  /** where each part (a polygon's ring, a line's part, a point) starts in `coords`, in points; one more at the end */
  rings: Uint32Array;
  /** where each shape's parts start in `rings`; one more at the end */
  shapes: Uint32Array;
  /** each shape's id, what its style is found by */
  ids: Uint32Array;
  /** each shape's kind (`GEO_SHAPE_FILL`, `_LINE`, `_POINT`); none: all fills */
  kinds?: Uint8Array;
  /** per point of a line, metres along its part from its start (for dashes); none: no lines */
  along?: Float64Array;
  /**
   * per point of a point shape, the shallowest square it is drawn on (`geoPointLevels`, so
   * points are thinned as the view zooms out); none: every point on every square
   */
  levels?: Uint8Array;
};

/**
 * A shape to pack ({@link packGeoShapes}), in longitude and latitude: a polygon (its parts'
 * rings), lines (their parts), or points, with the id its style is found by. A point's `level`
 * is the shallowest square it is drawn on (`geoPointLevels`); none: on every square.
 *
 * @group Layers
 */
export type GeoShapeInput =
  | { id: number; polygon: PlanarPolygonCoordinates }
  | { id: number; lines: readonly (readonly (readonly number[])[])[] }
  | {
      id: number;
      points: readonly (readonly number[])[];
      levels?: ArrayLike<number>;
    };

const EARTH_RADIUS = 6371000;
// What a line's edge's distance along it is told modulo (buildVectorCells), metres.
const ALONG_FINE = 4096;
const ALONG_COARSE = 2 ** 24;
const DEG = Math.PI / 180;

// A shape's parts, each its points (longitude, latitude), and its kind.
function partsOf(shape: GeoShapeInput): {
  kind: number;
  parts: readonly (readonly (readonly number[])[])[];
} {
  if ('polygon' in shape)
    return { kind: GEO_SHAPE_FILL, parts: shape.polygon.flat() };
  if ('lines' in shape) return { kind: GEO_SHAPE_LINE, parts: shape.lines };
  return { kind: GEO_SHAPE_POINT, parts: shape.points.map(point => [point]) };
}

/**
 * Pack shapes (in longitude and latitude) for {@link buildVectorCells}: each with its id, in
 * drawing order. Every ring of a polygon, its holes and other parts too, is read even-odd; a
 * line's points are measured along it in metres from its part's start, for dashes.
 *
 * @group Layers
 */
export function packGeoShapes(shapes: readonly GeoShapeInput[]): GeoShapes {
  let points = 0;
  let rings = 0;
  const split = shapes.map(partsOf);
  for (const { parts } of split) {
    for (const part of parts) {
      points += part.length;
      rings++;
    }
  }
  const kinds = new Uint8Array(shapes.length);
  let lines = false;
  let dots = false;
  for (let s = 0; s < split.length; s++) {
    kinds[s] = split[s].kind;
    if (kinds[s] === GEO_SHAPE_LINE) lines = true;
    if (kinds[s] === GEO_SHAPE_POINT) dots = true;
  }
  const packed: GeoShapes = {
    coords: new Float64Array(points * 2),
    rings: new Uint32Array(rings + 1),
    shapes: new Uint32Array(shapes.length + 1),
    ids: new Uint32Array(shapes.length),
    kinds,
  };
  if (lines) packed.along = new Float64Array(points);
  if (dots) packed.levels = new Uint8Array(points);
  let point = 0;
  let ring = 0;
  shapes.forEach((shape, s) => {
    packed.shapes[s] = ring;
    packed.ids[s] = shape.id;
    const { kind, parts } = split[s];
    const levels = 'points' in shape ? shape.levels : undefined;
    parts.forEach((part, p) => {
      packed.rings[ring++] = point;
      let along = 0;
      for (let i = 0; i < part.length; i++) {
        const [lon, lat] = part[i];
        packed.coords[2 * point] = lon;
        packed.coords[2 * point + 1] = lat;
        if (kind === GEO_SHAPE_LINE) {
          if (i > 0) {
            const [lon0, lat0] = part[i - 1];
            const east = (lon - lon0) * Math.cos(((lat + lat0) / 2) * DEG);
            along += Math.hypot(east, lat - lat0) * DEG * EARTH_RADIUS;
          }
          packed.along![point] = along;
        }
        if (kind === GEO_SHAPE_POINT)
          packed.levels![point] = levels ? Math.min(levels[p] ?? 0, 255) : 0;
        point++;
      }
    });
  });
  packed.rings[ring] = point;
  packed.shapes[shapes.length] = ring;
  return packed;
}

/**
 * What shapes are, as a key: their ids, kinds and coordinates, in order — every value's bits in
 * two 32-bit hashes of their own, with how many shapes and points there are. The same shapes
 * give the same key, so layers drawing them share what is built from them; a point moved, or the
 * shapes in another order, another. Points' levels are not in it: key them by what made them.
 *
 * @group Layers
 */
export function geoShapesKey(shapes: readonly GeoShapeInput[]): string {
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
  for (const shape of shapes) {
    const { kind, parts } = partsOf(shape);
    add(shape.id);
    add(kind);
    add(parts.length);
    for (const part of parts) {
      add(part.length);
      for (const [lon, lat] of part) {
        add(lon);
        add(lat);
        points++;
      }
    }
  }
  return `${shapes.length}:${points}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

/**
 * Each point's level: the shallowest geographic square (its depth) it is drawn on, so that no two
 * drawn on a square lie closer than `spacing` of the square's side — `spacing` pixels apart
 * where it is drawn finest, at `pixels` across (512, a relief square at 128 cells of 4 pixels).
 * Thinned in `priority` order, higher first (none: the points' own order), each kept at a depth
 * where it lies `spacing` from every point kept before it there: so the points drawn are the same
 * on neighbouring squares of any depth, and more come in as the view zooms in. Distances are
 * measured east by the cosine of the latitude. 255 for a point never far enough from another
 * (one in the same place) by `maxDepth`.
 *
 * @group Layers
 */
export function geoPointLevels(
  points: readonly (readonly number[])[],
  spacing: number,
  {
    priority,
    pixels = 512,
    maxDepth = 24,
  }: {
    priority?: ArrayLike<number>;
    pixels?: number;
    maxDepth?: number;
  } = {},
): Uint8Array {
  const n = points.length;
  const levels = new Uint8Array(n).fill(255);
  const order = Array.from({ length: n }, (_, i) => i);
  if (priority)
    order.sort((i, j) => (priority[j] ?? 0) - (priority[i] ?? 0) || i - j);
  const east = new Float64Array(n);
  const north = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [lon, lat] = points[i];
    east[i] = lon * Math.cos(lat * DEG);
    north[i] = lat;
  }
  const kept: number[] = [];
  for (let depth = 0; depth <= maxDepth; depth++) {
    // The least distance on a square of this depth, degrees of latitude.
    const least = ((GEO_TILE_ROOT_SPAN / 2 ** depth) * spacing) / pixels;
    const grid = new Map<string, number[]>();
    const cellOf = (i: number) => [
      Math.floor(east[i] / least),
      Math.floor(north[i] / least),
    ];
    // Those kept shallower are kept here too, first.
    kept.length = 0;
    for (const i of order) if (levels[i] < depth) kept.push(i);
    const near = (i: number) => {
      const [cx, cy] = cellOf(i);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const list = grid.get(`${cx + dx}:${cy + dy}`);
          if (!list) continue;
          for (const j of list)
            if (Math.hypot(east[i] - east[j], north[i] - north[j]) < least)
              return true;
        }
      return false;
    };
    const add = (i: number) => {
      const [cx, cy] = cellOf(i);
      const key = `${cx}:${cy}`;
      const list = grid.get(key);
      if (list) list.push(i);
      else grid.set(key, [i]);
    };
    for (const i of kept) add(i);
    let left = 0;
    for (const i of order) {
      if (levels[i] < depth) continue;
      if (near(i)) {
        left++;
        continue;
      }
      levels[i] = depth;
      add(i);
    }
    if (left === 0) break;
  }
  return levels;
}
/**
 * A geographic square's shapes — polygons, lines, points — for drawing them per pixel (Nehab and Hoppe's
 * random-access vector graphics): RGBA floats read by index (texel `i` at column
 * `i % (size + 2)`, row `i / (size + 2)` of a tile of `size + 2` a side), in the square's own
 * coordinates (0 to 1 east and south across it, `geoTileRegion`):
 *
 * - texel 0: the grid's cells a side, `grid`, and where a cell's reference point lies in it
 *   (`VECTOR_CELLS_REFERENCE`);
 * - texels 1 to `grid²`, a cell each, row by row from the north-west: where its entries start,
 *   and how many;
 * - an entry, a texel, for each feature over a cell (its items listed there, or its fill
 *   holding the cell's reference point), in the features' order: its id; its kind — a polygon's
 *   1 if the reference point is inside it (even-odd over all its rings), else 0; 2 a line, 3
 *   points — where its items start and how many;
 * - a polygon's edge, a texel: from (x, y) to (z, w). A line's edge, two: from (x, y) to
 *   (z, w), then metres along the line where it starts, modulo 4096 and 2^24, its length in
 *   metres, and which of its ends are the line's own
 *   (1 the first, 2 the second, summed). A point, a texel: (x, y). Listed in every cell it
 *   passes within the margin of, the same values in each.
 *
 * `data` holds the texels used and no more (`used` of them): the rest of a slot is never read.
 * A pixel's cell holds every edge between its reference point and the pixel: each feature's
 * inside-ness there is the reference point's, flipped by each of its edges crossed. Worked out
 * on the edges as the GPU holds them (single floats). Rings are simplified to `tolerance` first
 * (the same edges on both sides). A cell listing more features than the shader reads
 * (`VECTOR_CELLS_MAX_ENTRIES`) takes a grid twice as fine, up to 32 cells along a side; past
 * it, the cell keeps its largest features (by their bounds), still in order. Edges that do not
 * fit a slot, or more than an entry reads (`VECTOR_CELLS_MAX_EDGES`), simplify the rings
 * further, up to two pixels (`tolerance` says how far in the end); past it,
 * the smallest shapes over the square are left out until the rest fit. Either way `overflow`
 * says so. A ring smaller than the
 * tolerance is left out, and a shape left with none is a dot.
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

// One shape simplified to a tolerance: its parts' points one after another (a polygon's rings
// closed), where each starts (one more at the end), a line's points' distance along it, and its
// bounds across the square.
type Simplified = {
  id: number;
  kind: number;
  points: number[];
  starts: number[];
  along: number[];
  area: number;
};

type Entry = {
  id: number;
  kind: number;
  // Its shape's place among the shapes: the data's order.
  order: number;
  area: number;
  inside: boolean;
  // Its items, 4 floats a texel: a fill's edges a texel each, a line's two, a point's one.
  edges: number[];
};

// Floats an item of each kind takes: an edge, a line's edge and its distances and ends, a point.
const STRIDE = [4, 8, 4];

/** What {@link buildVectorCells} takes beside the shapes and the square. */
export type VectorCellsOptions = {
  /** texels along a slot's side, its border aside. Default `VECTOR_CELLS_SIZE` */
  size?: number;
  /** cells along the square's side at first. Default 8 */
  grid?: number;
  /** how far rings and lines are simplified, across the square. Default 1 / 2048 */
  tolerance?: number;
  /**
   * how far past a cell its items are listed, across the square: the widest stroke, casing or
   * point drawn, and its softening. Default `VECTOR_CELLS_MARGIN`
   */
  margin?: number;
};

/**
 * Shapes over the geographic square `key`, for drawing per pixel (see {@link VectorCells}):
 * polygons' rings and lines simplified to the tolerance of the square, each edge listed in the
 * cells of a grid it passes within the margin of, and which polygons hold each cell's reference
 * point; points listed in the cells they lie within the margin of, those whose level
 * (`GeoShapes.levels`) is deeper than the square left out. Costs in proportion to the shapes'
 * points and the cells their edges cross.
 *
 * @group Layers
 */
export function buildVectorCells(
  shapes: GeoShapes,
  key: number,
  options: VectorCellsOptions = {},
): VectorCells {
  const {
    size = VECTOR_CELLS_SIZE,
    tolerance = VECTOR_CELLS_TOLERANCE,
    margin = VECTOR_CELLS_MARGIN,
  } = options;
  let grid = options.grid ?? VECTOR_CELLS_GRID;
  const [west, north, span] = geoTileRegion(key);
  const depth = tileDepth(key);
  const capacity = (size + 2) * (size + 2);
  const { coords, rings, ids, kinds, along: alongs, levels } = shapes;
  const count = shapes.shapes.length - 1;

  // Every part across the square, once.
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
  // Points left out of this square for their level: finer squares draw more.
  let deeper = false;

  // A part's bounds across the square.
  const boundsOf = (p0: number, length: number) => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < length; i++) {
      const x = across[2 * (p0 + i)];
      const y = across[2 * (p0 + i) + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return [minX, minY, maxX, maxY];
  };
  const offSquare = (b: number[]) =>
    b[2] < -margin || b[3] < -margin || b[0] > 1 + margin || b[1] > 1 + margin;

  // Each shape over the square simplified to `at`. A polygon's rings smaller than it are left
  // out, without simplifying them, and a polygon left with none is a dot of its own size
  // (VECTOR_CELLS_DOT); a line's parts keep their ends whatever their size; points stay as they
  // are.
  const simplifyAll = (at: number): Simplified[] => {
    const out: Simplified[] = [];
    deeper = false;
    for (let s = 0; s < count; s++) {
      const kind = kinds ? kinds[s] : GEO_SHAPE_FILL;
      const points: number[] = [];
      const starts: number[] = [];
      const along: number[] = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let r = shapes.shapes[s]; r < shapes.shapes[s + 1]; r++) {
        const p0 = rings[r];
        const length = rings[r + 1] - p0;
        if (length === 0) continue;
        const b = boundsOf(p0, length);
        minX = Math.min(minX, b[0]);
        minY = Math.min(minY, b[1]);
        maxX = Math.max(maxX, b[2]);
        maxY = Math.max(maxY, b[3]);
        if (offSquare(b)) continue;
        if (kind === GEO_SHAPE_POINT) {
          if (levels && levels[p0] > depth) {
            deeper = true;
            continue;
          }
          starts.push(points.length);
          points.push(
            Math.fround(across[2 * p0]),
            Math.fround(across[2 * p0 + 1]),
          );
          continue;
        }
        const closed = kind === GEO_SHAPE_FILL;
        // Off the square by more than the margin, or a ring smaller than the tolerance: not drawn.
        if (
          (closed && length < 3) ||
          (!closed && length < 2) ||
          (closed && Math.max(b[2] - b[0], b[3] - b[1]) < at)
        )
          continue;
        for (let i = 0; i < length; i++) {
          ring[2 * i] = across[2 * (p0 + i)];
          ring[2 * i + 1] = across[2 * (p0 + i) + 1];
        }
        const last = closed ? length : length - 1;
        if (closed) {
          ring[2 * length] = ring[0];
          ring[2 * length + 1] = ring[1];
        }
        keep.fill(0, 0, last + 1);
        simplify(ring, 0, last, at, keep, stack);
        let left = 0;
        for (let i = 0; i <= last; i++) left += keep[i];
        if (closed && left < 4) continue;
        starts.push(points.length);
        // As the GPU holds them: the inside-ness is worked out on the same values.
        for (let i = 0; i <= last; i++) {
          if (!keep[i]) continue;
          points.push(Math.fround(ring[2 * i]), Math.fround(ring[2 * i + 1]));
          if (!closed) along.push(alongs ? alongs[p0 + i] : 0);
        }
      }
      if (maxX < minX) continue;
      // Every ring gone: a dot at its middle, if that lies on the square, so a small shape
      // still shows from afar.
      if (kind === GEO_SHAPE_FILL && starts.length === 0) {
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
      if (starts.length === 0) continue;
      starts.push(points.length);
      out.push({
        id: ids[s],
        kind,
        points,
        starts,
        along,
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
    // The cells within the margin of the box (x0, y0)–(x1, y1).
    const range = (x0: number, y0: number, x1: number, y1: number) => [
      Math.max(Math.floor((x0 - margin) * side), 0),
      Math.max(Math.floor((y0 - margin) * side), 0),
      Math.min(Math.floor((x1 + margin) * side), side - 1),
      Math.min(Math.floor((y1 + margin) * side), side - 1),
    ];
    simplified.forEach(({ id, kind, points, starts, along, area }, order) => {
      const entryOf = (cell: number): Entry => {
        const list = cells[cell];
        const last = list[list.length - 1];
        if (last?.order === order) return last;
        const entry: Entry = {
          id,
          kind,
          order,
          area,
          inside: false,
          edges: [],
        };
        list.push(entry);
        return entry;
      };
      if (kind === GEO_SHAPE_POINT) {
        for (let p = 0; p < points.length; p += 2) {
          const x = points[p];
          const y = points[p + 1];
          const [i0, j0, i1, j1] = range(x, y, x, y);
          for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++)
              entryOf(j * side + i).edges.push(x, y, 0, 0);
        }
        return;
      }
      // Each edge in the cells it passes within the margin of.
      for (let k = 0; k + 1 < starts.length; k++) {
        for (let e = starts[k]; e + 2 < starts[k + 1]; e += 2) {
          const ax = points[e];
          const ay = points[e + 1];
          const bx = points[e + 2];
          const by = points[e + 3];
          const [i0, j0, i1, j1] = range(
            Math.min(ax, bx),
            Math.min(ay, by),
            Math.max(ax, bx),
            Math.max(ay, by),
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
              const edges = entryOf(j * side + i).edges;
              edges.push(ax, ay, bx, by);
              if (kind === GEO_SHAPE_LINE) {
                // Its distances along the line, and which of its ends are the line's.
                const a = e / 2;
                const ends =
                  (e === starts[k] ? 1 : 0) + (e + 4 === starts[k + 1] ? 2 : 0);
                // Where it starts along the line modulo 4096 m and 2^24 m, so single floats
                // hold it to a fraction of a millimetre and a metre (dashes' periods are
                // powers of two metres: the first for those up to 4096 m), and its length.
                edges.push(
                  along[a] % ALONG_FINE,
                  along[a] % ALONG_COARSE,
                  along[a + 1] - along[a],
                  ends,
                );
              }
            }
          }
        }
      }
      if (kind !== GEO_SHAPE_FILL) return;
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
      for (const { kind, edges } of list) {
        used += 1 + edges.length / 4;
        if (edges.length / STRIDE[kind] > VECTOR_CELLS_MAX_EDGES) long = true;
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
      leaf: !deeper,
      empty: true,
      tolerance: at,
      used: 1 + grid * grid,
      overflow,
    };
  }

  // The texels used, no more: the entries after the cells, the items after the entries.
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
  let items = 0;
  for (let cell = 0; cell < cells.length; cell++) {
    const start = entry;
    for (const { id, kind, inside, edges: list } of cells[cell]) {
      const texels = STRIDE[kind] / 4;
      let itemCount = list.length / STRIDE[kind];
      if (itemCount > VECTOR_CELLS_MAX_EDGES) {
        itemCount = VECTOR_CELLS_MAX_EDGES;
        overflow = true;
      }
      if (entry >= head + entryCount || edge + itemCount * texels > length) {
        overflow = true;
        break;
      }
      data[4 * entry] = id;
      data[4 * entry + 1] =
        kind === GEO_SHAPE_FILL
          ? inside
            ? 1
            : 0
          : kind === GEO_SHAPE_LINE
            ? 2
            : 3;
      data[4 * entry + 2] = edge;
      data[4 * entry + 3] = itemCount;
      entry++;
      for (let i = 0; i < 4 * itemCount * texels; i++)
        data[4 * edge + i] = list[i];
      edge += itemCount * texels;
      items += itemCount;
    }
    data[4 * (1 + cell)] = start;
    data[4 * (1 + cell) + 1] = entry - start;
  }
  return {
    key,
    data,
    leaf: items === 0 && !deeper,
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
