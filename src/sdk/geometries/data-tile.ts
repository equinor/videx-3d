import { DataUtils } from 'three';
import { Delatin } from './delatin';
import {
  buildGeoReliefTile,
  sampleGeoReliefLine,
  type ReliefLayersSource,
  type ReliefReader,
} from './relief-tiles';
import { geoTileRegion } from '../tiles/geo-tile-keys';
import { tileDepth } from '../tiles/tile-keys';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

/** Cells along a data tile's side its heights are read at, densely: its meshes' grid. */
export const DATA_TILE_CELLS = 128;
/** Points along each side its border is locked to, at every depth (a parent's every other one of its children's). */
export const DATA_TILE_BORDER_SEGMENTS = 16;
/** The least error a mesh is refined to, metres: past it, a tile only follows the data's interpolation. */
export const DATA_TILE_ERROR_FLOOR = 0.5;
/**
 * A tile holds all the data there is (`final`) once a mesh of this many cells along its side
 * would be twice as dense as its finest data: it is never split, and is drawn finer than its
 * own error only with its finer meshes.
 */
const FINAL_CELLS = 32;

/**
 * One of a {@link DataTile}'s meshes: the tile's first `count` vertices, its triangles, its
 * largest error. A finer mesh's vertices are a coarser one's and more (Delatin only adds points),
 * so the vertices are the tile's, shared; its triangles are its own (not nested in the coarser
 * one's, which would keep Delatin from flipping and leave half of them slivers).
 */
export type DataTileMesh = {
  error: number;
  count: number;
  triangles: Uint16Array;
};

/** A geographic tile of a relief's data, made into meshes ({@link buildDataTile}). */
export type DataTile = {
  key: number;
  depth: number;
  /** it holds all the data there is: never split */
  final: boolean;
  /** the finest data under it, metres between its points (the read layers' spacing) */
  spacing: number;
  min: number;
  max: number;
  /** its coarsest mesh's error, metres */
  error: number;
  /**
   * metres between its grid's nodes along a meridian: what the choice judges a tile not final
   * by (split once its cells span more than so many pixels), its meshes refined to half of it
   */
  cell: number;
  /**
   * its meshes' vertices on its grid (`DATA_TILE_CELLS` cells a side, x east, y south from its
   * north-west corner), x and y: a mesh's first, then the ones each finer mesh adds
   */
  coords: Uint16Array;
  heights: Float32Array;
  /**
   * per vertex, the surface there of the mesh before the one that adds it, as drawn on the
   * globe (the coarsest's own heights): drawn with a mesh, the vertices it adds (from the
   * previous mesh's `count` on) blend toward it as the tile is drawn farther, so it turns into
   * nearly that mesh before the swap (the two not nested: within twice its error)
   */
  coarser: Float32Array;
  /**
   * per vertex, where it lies on the border: 0 inside; else 1 + 2 × side (west, east, north,
   * south) + 1 where it lies between the points a tile a level coarser holds along that side,
   * which a neighbour drawn so snaps it onto
   */
  border: Uint8Array;
  /**
   * per vertex, its height drawn beside a tile a level coarser across its side (`border`'s
   * last bit): between that tile's points, on its edge (straight between them); its own
   * elsewhere
   */
  snap: Float32Array;
  /** coarsest first; a final tile's down to `DATA_TILE_ERROR_FLOOR` */
  meshes: DataTileMesh[];
  /**
   * its grid's heights as half floats, `DATA_TILE_CELLS + 3` a side (its nodes and a border of
   * one, rows from the north): its colour, and where it lies under the sea (below 0), the coast
   */
  grid: Uint16Array;
  /**
   * per node of `grid`, its normal's east and south parts, each as `(n + 1) / 2 × 255`: the
   * data's slopes, smooth across its cells (`buildGeoReliefTile`'s normals), shaded per pixel
   */
  normals: Uint8Array;
};

/** The bytes a {@link DataTile} holds. */
export function dataTileBytes(tile: DataTile): number {
  let bytes =
    tile.coords.byteLength +
    tile.heights.byteLength +
    tile.coarser.byteLength +
    tile.border.byteLength +
    tile.snap.byteLength +
    tile.grid.byteLength +
    tile.normals.byteLength;
  for (const mesh of tile.meshes) bytes += mesh.triangles.byteLength;
  return bytes;
}

const EARTH_RADIUS = 6_371_000;
const DEG = Math.PI / 180;
// Parts of a side the inside of a mesh is seeded at (`Delatin.lockBorder`'s `inner`).
const INNER_SEED = 4;

/**
 * How far the sphere drops below the plane touching it at a tile's middle, metres, at a point of
 * its grid (x east, y south, in cells; any between the nodes): what a flat triangle between
 * points on the globe sags by. Its meshes are refined against their heights less it, so they
 * follow the curve as they follow the data (a tile of 90° drawn as a few flat triangles sagged
 * 1 870 km).
 */
export function dataTileDrop(key: number): (x: number, y: number) => number {
  const [west, north, span] = geoTileRegion(key);
  const lat0 = (north - span / 2) * DEG;
  const lon0 = (west + span / 2) * DEG;
  const cos0 = Math.cos(lat0);
  return (x, y) => {
    const lat = (north - (y / DATA_TILE_CELLS) * span) * DEG;
    const lon = (west + (x / DATA_TILE_CELLS) * span) * DEG;
    const a =
      Math.sin((lat - lat0) / 2) ** 2 +
      cos0 * Math.cos(lat) * Math.sin((lon - lon0) / 2) ** 2;
    // 1 − cos θ, as 2 sin²(θ / 2): exact however small.
    return 2 * EARTH_RADIUS * a;
  };
}
/**
 * A geographic tile of `source`, made into meshes: its heights read densely
 * (`DATA_TILE_CELLS` a side), its border locked (`DATA_TILE_BORDER_SEGMENTS` points a side, each
 * point's height read by its position alone, so tiles of any depth meet), meshes refined from
 * two of its cells' error, halving down to half a cell (`DATA_TILE_ERROR_FLOOR` where it is
 * `final`), on its heights less the sphere's drop, its inside seeded; and its grid's heights and
 * normals to shade it from.
 */
export async function buildDataTile(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
): Promise<DataTile> {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const nodes = cells + 3;
  // Its heights, a border of one around them, and their normals: smooth across the data's cells.
  const dense = await buildGeoReliefTile(reader, source, key, cells, false, 1);
  const grid = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      grid[y * n + x] = dense.heights[(y + 1) * nodes + x + 1];

  // The finest data under it, and whether a mesh of FINAL_CELLS would be twice as dense.
  let across = 0;
  let spacing = Infinity;
  for (const read of dense.reads ?? []) {
    across = Math.max(across, read.across);
    spacing = Math.min(spacing, read.spacing);
  }
  const final = across * (cells / FINAL_CELLS) <= 0.5;

  // The border by position: each side's points read alone, at the data's finest levels.
  const segments = DATA_TILE_BORDER_SEGMENTS;
  const [west, north, span] = geoTileRegion(key);
  const step = span / segments;
  const [northSide, southSide, westSide, eastSide] = await Promise.all([
    sampleGeoReliefLine(reader, source, [west, north], [step, 0], segments + 1),
    sampleGeoReliefLine(
      reader,
      source,
      [west, north - span],
      [step, 0],
      segments + 1,
    ),
    sampleGeoReliefLine(
      reader,
      source,
      [west, north],
      [0, -step],
      segments + 1,
    ),
    sampleGeoReliefLine(
      reader,
      source,
      [west + span, north],
      [0, -step],
      segments + 1,
    ),
  ]);
  const every = cells / segments;
  const borderHeight = (x: number, y: number) =>
    y === 0
      ? northSide[x / every]
      : y === cells
        ? southSide[x / every]
        : x === 0
          ? westSide[y / every]
          : eastSide[y / every];

  // Refined on its heights less the sphere's drop (`dataTileDrop`): a flat triangle then strays
  // from the globe's surface no more than from the data's.
  const drop = dataTileDrop(key);
  const lowered = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      lowered[y * n + x] = grid[y * n + x] - drop(x, y);
  const delatin = new Delatin(lowered, n, NaN);
  delatin.lockBorder(
    segments,
    (x, y) => borderHeight(x, y) - drop(x, y),
    INNER_SEED,
  );
  // Metres between its grid's nodes along a meridian. Its meshes from two of them, halving: a
  // final tile's to the floor, another's to half a cell, as fine as it is drawn before it splits.
  const cell = (span * DEG * EARTH_RADIUS) / cells;
  const least = final
    ? DATA_TILE_ERROR_FLOOR
    : Math.max(cell / 2, DATA_TILE_ERROR_FLOOR);
  const errors = [2 * cell];
  while (errors[errors.length - 1] / 2 >= least)
    errors.push(errors[errors.length - 1] / 2);
  const built = delatin.meshes(errors);
  const finest = built[built.length - 1];
  const count = finest.coords.length / 2;
  const coords = Uint16Array.from(finest.coords);
  const flat = new Float32Array(count);
  const heights = new Float32Array(count);
  const border = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    flat[i] = delatin.heightAt(x, y);
    heights[i] = flat[i] + drop(x, y);
    const side =
      x === 0 ? 0 : x === cells ? 1 : y === 0 ? 2 : y === cells ? 3 : -1;
    if (side < 0) continue;
    // On the border, the height read by its position, exactly: the same in every tile holding it.
    heights[i] = borderHeight(x, y);
    const along = side < 2 ? y : x;
    const between = (along / every) % 2 === 1 ? 1 : 0;
    border[i] = 1 + 2 * side + between;
  }
  // Under each vertex a mesh adds, the mesh before's surface as drawn (flat between its
  // vertices, less the drop): its own vertices, and the new ones on it.
  const coarser = heights.slice();
  const meshes: DataTileMesh[] = [];
  for (const { coords: own, triangles, error } of built) {
    const previous = meshes[meshes.length - 1];
    const added = own.length / 2;
    if (previous) {
      const surface = dataTileMeshSurface(
        { coords, heights: flat },
        previous.triangles,
      );
      for (let i = previous.count; i < added; i++) {
        const x = coords[2 * i];
        const y = coords[2 * i + 1];
        coarser[i] = surface[y * n + x] + drop(x, y);
      }
    }
    meshes.push({
      error,
      count: added,
      triangles: Uint16Array.from(triangles),
    });
  }
  // A border point between a coarser tile's: on that tile's edge, straight in space between its two.
  const snap = heights.slice();
  const atBorder = new Map<number, number>();
  for (let i = 0; i < count; i++)
    if (border[i] > 0) atBorder.set(coords[2 * i + 1] * n + coords[2 * i], i);
  for (let i = 0; i < count; i++) {
    if (border[i] === 0 || (border[i] - 1) % 2 === 0) continue;
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    const [dx, dy] = x === 0 || x === cells ? [0, every] : [every, 0];
    const before = atBorder.get((y - dy) * n + x - dx);
    const after = atBorder.get((y + dy) * n + x + dx);
    if (before === undefined || after === undefined) continue;
    // Where the straight edge between them passes over its middle: θ apart on the sphere, at
    // radii ra and rb, it is 2 ra rb cos(θ / 2) / (ra + rb) from the centre.
    const [latA, lonA] = [
      north - ((y - dy) / cells) * span,
      west + ((x - dx) / cells) * span,
    ];
    const [latB, lonB] = [
      north - ((y + dy) / cells) * span,
      west + ((x + dx) / cells) * span,
    ];
    const a =
      Math.sin(((latB - latA) * DEG) / 2) ** 2 +
      Math.cos(latA * DEG) *
        Math.cos(latB * DEG) *
        Math.sin(((lonB - lonA) * DEG) / 2) ** 2;
    const halfAngle = Math.asin(Math.min(Math.sqrt(a), 1));
    const ra = EARTH_RADIUS + heights[before];
    const rb = EARTH_RADIUS + heights[after];
    snap[i] = (2 * ra * rb * Math.cos(halfAngle)) / (ra + rb) - EARTH_RADIUS;
  }

  // Its heights and normals to shade it from, its border of one kept: whole differences at its
  // edges, as its neighbours have them.
  const half = new Uint16Array(nodes * nodes);
  const normals = new Uint8Array(nodes * nodes * 2);
  for (let i = 0; i < nodes * nodes; i++) {
    half[i] = DataUtils.toHalfFloat(dense.heights[i]);
    for (let k = 0; k < 2; k++)
      normals[2 * i + k] = Math.round(
        ((DataUtils.fromHalfFloat(dense.normals[2 * i + k]) + 1) / 2) * 255,
      );
  }
  let min = Infinity;
  let max = -Infinity;
  for (const h of grid) {
    if (h < min) min = h;
    if (h > max) max = h;
  }
  return {
    key,
    depth: tileDepth(key),
    final,
    spacing,
    min,
    max,
    error: meshes[0].error,
    cell,
    coords,
    heights,
    coarser,
    border,
    snap,
    meshes,
    grid: half,
    normals,
  };
}
type DataTileVertices = {
  coords: ArrayLike<number>;
  heights: ArrayLike<number>;
};

/**
 * A mesh's surface at the nodes of its tile's grid: the height of the triangle over each, exact,
 * as the mesh is linear across its triangles. What a vertex a finer mesh adds blends toward,
 * read without searching.
 */
export function dataTileMeshSurface(
  { coords, heights }: DataTileVertices,
  triangles: ArrayLike<number>,
): Float32Array {
  const side = DATA_TILE_CELLS + 1;
  const surface = new Float32Array(side * side).fill(NaN);
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    const ax = coords[2 * a];
    const ay = coords[2 * a + 1];
    const bx = coords[2 * b];
    const by = coords[2 * b + 1];
    const cx = coords[2 * c];
    const cy = coords[2 * c + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const x1 = Math.max(ax, bx, cx);
    const y1 = Math.max(ay, by, cy);
    for (let y = Math.min(ay, by, cy); y <= y1; y++) {
      for (let x = Math.min(ax, bx, cx); x <= x1; x++) {
        const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
        const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
        surface[y * side + x] =
          wa * heights[a] + wb * heights[b] + wc * heights[c];
      }
    }
  }
  return surface;
}

// Buckets a side of a locator: a few triangles each at any mesh.
const LOCATOR_BUCKETS = 16;

/**
 * A mesh's surface at any point of its tile's grid (x east, y south, in cells; NaN off it),
 * exact: its triangles sorted into buckets, the one over the point found among a few. What a
 * descendant's vertices, which fall between the grid's nodes, start from when a swap blends
 * from the tile.
 */
export function dataTileMeshLocator(
  { coords, heights }: DataTileVertices,
  triangles: ArrayLike<number>,
): (x: number, y: number) => number {
  const B = LOCATOR_BUCKETS;
  const size = DATA_TILE_CELLS / B;
  const bucket = (v: number) =>
    Math.min(Math.max(Math.floor(v / size), 0), B - 1);
  const count = triangles.length / 3;
  const range = new Uint8Array(count * 4);
  const starts = new Uint32Array(B * B + 1);
  for (let t = 0; t < count; t++) {
    const a = triangles[3 * t];
    const b = triangles[3 * t + 1];
    const c = triangles[3 * t + 2];
    const x0 = bucket(Math.min(coords[2 * a], coords[2 * b], coords[2 * c]));
    const x1 = bucket(Math.max(coords[2 * a], coords[2 * b], coords[2 * c]));
    const y0 = bucket(
      Math.min(coords[2 * a + 1], coords[2 * b + 1], coords[2 * c + 1]),
    );
    const y1 = bucket(
      Math.max(coords[2 * a + 1], coords[2 * b + 1], coords[2 * c + 1]),
    );
    range[4 * t] = x0;
    range[4 * t + 1] = x1;
    range[4 * t + 2] = y0;
    range[4 * t + 3] = y1;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) starts[y * B + x + 1]++;
  }
  for (let i = 0; i < B * B; i++) starts[i + 1] += starts[i];
  const fill = starts.slice(0, B * B);
  const list = new Uint32Array(starts[B * B]);
  for (let t = 0; t < count; t++)
    for (let y = range[4 * t + 2]; y <= range[4 * t + 3]; y++)
      for (let x = range[4 * t]; x <= range[4 * t + 1]; x++)
        list[fill[y * B + x]++] = t;

  return (x, y) => {
    if (!(x >= 0 && y >= 0 && x <= DATA_TILE_CELLS && y <= DATA_TILE_CELLS))
      return NaN;
    const at = bucket(y) * B + bucket(x);
    for (let i = starts[at]; i < starts[at + 1]; i++) {
      const t = list[i];
      const a = triangles[3 * t];
      const b = triangles[3 * t + 1];
      const c = triangles[3 * t + 2];
      const ax = coords[2 * a];
      const ay = coords[2 * a + 1];
      const bx = coords[2 * b];
      const by = coords[2 * b + 1];
      const cx = coords[2 * c];
      const cy = coords[2 * c + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (area === 0) continue;
      const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
      const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
      const wc = 1 - wa - wb;
      if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
      return wa * heights[a] + wb * heights[b] + wc * heights[c];
    }
    return NaN;
  };
}
