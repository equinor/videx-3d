import { Delatin } from './delatin';
import {
  buildGeoReliefTile,
  sampleGeoReliefLine,
  type ReliefLayersSource,
  type ReliefReader,
  type ReliefTile,
} from './relief-tiles';
import { geoTileRegion } from '../tiles/geo-tile-keys';
import { tileDepth } from '../tiles/tile-keys';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

/** Cells along a data tile's side its heights are read at, densely: its meshes' grid. */
export const DATA_TILE_CELLS = 128;
/** Its nodes per cell of a relief tile's patch (`ReliefTile.detail`): as the relief's tiles are read. */
export const DATA_TILE_DETAIL = 2;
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

/** A data tile's part: its relief, the grid it is shaded (and a map drawn) from. */
export const DATA_TILE_RELIEF = 1;
/** A data tile's part: its meshes, made from its relief, for the relief's drawing. */
export const DATA_TILE_MESHES = 2;
/** Both of a data tile's parts. */
export const DATA_TILE_PARTS = DATA_TILE_RELIEF | DATA_TILE_MESHES;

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

/**
 * A geographic tile of a relief's data, made into meshes ({@link buildDataTile}); or its relief
 * alone, for what needs no meshes (a map), its mesh fields empty ({@link buildDataTileRelief}),
 * meshes built onto it as they are wanted ({@link buildDataTileMeshes}).
 */
export type DataTile = {
  key: number;
  depth: number;
  /** what it holds: {@link DATA_TILE_RELIEF}, and {@link DATA_TILE_MESHES} once meshed */
  parts: number;
  /** it holds all the data there is: never split */
  final: boolean;
  /** the finest data under it, metres between its points (the read layers' spacing) */
  spacing: number;
  min: number;
  max: number;
  /** its coarsest mesh's error, metres; NaN without meshes */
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
  /** per vertex, where it lies on the border: 0 inside; else 1 + its side (west, east, north, south) */
  border: Uint8Array;
  /**
   * per side (west, east, north, south), metres its skirt hangs below its edge: enough to close
   * the crack to a neighbour drawn up to `SKIRT_COARSER` levels coarser or `SKIRT_FINER` finer
   * (`dataTileSkirtDepth`). Its meshes all share its border, so one skirt serves them all
   */
  skirt: Float32Array;
  /** coarsest first; a final tile's down to `DATA_TILE_ERROR_FLOOR` */
  meshes: DataTileMesh[];
  /**
   * the tile as the relief's tiles hold it (`buildGeoReliefTile`, `DATA_TILE_CELLS` cells at
   * `DATA_TILE_DETAIL`): its heights, normals (the data's slopes, smooth across its cells) and the
   * layer each node came from, a border of one about its nodes. Shaded per pixel from them as
   * today's tiles are, whatever mesh is drawn; its meshes are made from its heights
   */
  relief: ReliefTile;
};

/** The bytes a {@link DataTile} holds. */
export function dataTileBytes(tile: DataTile): number {
  let bytes =
    tile.coords.byteLength +
    tile.heights.byteLength +
    tile.coarser.byteLength +
    tile.border.byteLength +
    tile.skirt.byteLength +
    tile.relief.heights.byteLength +
    tile.relief.normals.byteLength +
    tile.relief.layers.byteLength;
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
/** Levels coarser a neighbour may be drawn and a skirt still close the crack to it. */
export const SKIRT_COARSER = 4;
/** Levels finer a neighbour may be drawn and a skirt still close the crack to it. */
export const SKIRT_FINER = 3;
// Metres a skirt hangs below the deepest crack it closes.
const SKIRT_MARGIN = 1;

/**
 * How deep a side's skirt must hang, metres: from `heights`, read by position at
 * `DATA_TILE_BORDER_SEGMENTS × fine + 1` points evenly along the side (`line`: its first point's
 * longitude and latitude and the side's change in each, degrees), every `fine`-th of them the
 * tile's own. A neighbour drawn coarser has every 2^k-th of the tile's points, its edge straight
 * between them: where the tile's points lie above that edge, the crack is under the tile's own;
 * a neighbour drawn finer has the points between them: where they lie below the tile's edge, so
 * is it. Each tile's skirt closes the cracks on its own side; its neighbour's, the rest.
 */
export function dataTileSkirtDepth(
  heights: ArrayLike<number>,
  line: [number, number, number, number],
  fine: number,
): number {
  const last = heights.length - 1;
  const [lon0, lat0, dLon, dLat] = line;
  const at = (j: number) => {
    const lat = (lat0 + (dLat * j) / last) * DEG;
    const lon = (lon0 + (dLon * j) / last) * DEG;
    const r = EARTH_RADIUS + heights[j];
    return [
      r * Math.cos(lat) * Math.cos(lon),
      r * Math.cos(lat) * Math.sin(lon),
      r * Math.sin(lat),
    ];
  };
  // The height over the sphere of the straight edge between points a and b, at point j.
  const edge = (a: number, b: number, j: number) => {
    const s = (j - a) / (b - a);
    const pa = at(a);
    const pb = at(b);
    return Math.hypot(...pa.map((v, k) => v + (pb[k] - v) * s)) - EARTH_RADIUS;
  };
  let deepest = 0;
  // Finer neighbours: their points under the tile's edge.
  for (let a = 0; a < last; a += fine)
    for (let j = a + 1; j < a + fine; j++)
      deepest = Math.max(deepest, edge(a, a + fine, j) - heights[j]);
  // Coarser neighbours: the tile's points over their edges.
  for (let k = 1; k <= SKIRT_COARSER; k++) {
    const length = fine * 2 ** k;
    if (length > last) break;
    for (let a = 0; a < last; a += length)
      for (let j = a + fine; j < a + length; j += fine)
        deepest = Math.max(deepest, heights[j] - edge(a, a + length, j));
  }
  return deepest + SKIRT_MARGIN;
}
/** A {@link DataTile}'s meshes and what goes with them: what {@link buildDataTileMeshes} adds to its relief. */
export type DataTileMeshPart = Pick<
  DataTile,
  'error' | 'coords' | 'heights' | 'coarser' | 'border' | 'skirt' | 'meshes'
>;

/**
 * A geographic tile of `source`, made into meshes: its relief ({@link buildDataTileRelief}),
 * then its meshes ({@link buildDataTileMeshes}).
 */
export async function buildDataTile(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
): Promise<DataTile> {
  const tile = await buildDataTileRelief(reader, source, key);
  return dataTileWithMeshes(
    tile,
    await buildDataTileMeshes(reader, source, key, tile.final, tile.relief),
  );
}

/**
 * A geographic tile of `source`'s relief alone ({@link DATA_TILE_RELIEF}): its heights read
 * densely (`DATA_TILE_CELLS` a side) as the relief's tiles hold them, with a border of one, their
 * normals and the layer each came from, and what choosing it reads (`final`, its spacing, its
 * heights' range, its cell); its mesh fields empty.
 */
export async function buildDataTileRelief(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
): Promise<DataTile> {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const nodes = cells + 3;
  // As the relief's tiles hold it: its heights, a border of one around them, their normals (smooth
  // across the data's cells) and the layer each came from.
  const dense = await buildGeoReliefTile(
    reader,
    source,
    key,
    cells,
    false,
    DATA_TILE_DETAIL,
  );
  // The finest data under it, and whether a mesh of FINAL_CELLS would be twice as dense.
  let across = 0;
  let spacing = Infinity;
  for (const read of dense.reads ?? []) {
    across = Math.max(across, read.across);
    spacing = Math.min(spacing, read.spacing);
  }
  let min = Infinity;
  let max = -Infinity;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const h = dense.heights[(y + 1) * nodes + x + 1];
      if (h < min) min = h;
      if (h > max) max = h;
    }
  const span = geoTileRegion(key)[2];
  return {
    key,
    depth: tileDepth(key),
    parts: DATA_TILE_RELIEF,
    final: across * (cells / FINAL_CELLS) <= 0.5,
    spacing,
    min,
    max,
    error: NaN,
    // Metres between its grid's nodes along a meridian.
    cell: (span * DEG * EARTH_RADIUS) / cells,
    coords: new Uint16Array(0),
    heights: new Float32Array(0),
    coarser: new Float32Array(0),
    border: new Uint8Array(0),
    skirt: new Float32Array(0),
    meshes: [],
    relief: dense,
  };
}

/** `tile` with its meshes ({@link buildDataTileMeshes}): both its parts. */
export function dataTileWithMeshes(
  tile: DataTile,
  meshes: DataTileMeshPart,
): DataTile {
  return { ...tile, ...meshes, parts: tile.parts | DATA_TILE_MESHES };
}

/**
 * A data tile's meshes, made from its relief's heights (`relief`, {@link buildDataTileRelief};
 * `final` as it says): its border locked (`DATA_TILE_BORDER_SEGMENTS` points a side, each
 * point's height read by its position alone, so tiles of any depth meet), meshes refined from
 * two of its cells' error, halving down to half a cell (`DATA_TILE_ERROR_FLOOR` where it is
 * `final`), on its heights less the sphere's drop, its inside seeded; and its skirts.
 */
export async function buildDataTileMeshes(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
  final: boolean,
  relief: Pick<ReliefTile, 'heights'>,
): Promise<DataTileMeshPart> {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const nodes = cells + 3;
  const grid = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      grid[y * n + x] = relief.heights[(y + 1) * nodes + x + 1];
  // The border by position: each side's points read alone, at the data's finest levels, and as
  // many as a neighbour SKIRT_FINER levels finer holds (every fine-th of them its own).
  const segments = DATA_TILE_BORDER_SEGMENTS;
  const [west, north, span] = geoTileRegion(key);
  const fine = 2 ** SKIRT_FINER;
  const step = span / (segments * fine);
  const along = segments * fine + 1;
  // West, east, north, south: each from its north or west end.
  const sides = await Promise.all([
    sampleGeoReliefLine(reader, source, [west, north], [0, -step], along),
    sampleGeoReliefLine(
      reader,
      source,
      [west + span, north],
      [0, -step],
      along,
    ),
    sampleGeoReliefLine(reader, source, [west, north], [step, 0], along),
    sampleGeoReliefLine(reader, source, [west, north - span], [step, 0], along),
  ]);
  const every = cells / segments;
  const borderHeight = (x: number, y: number) =>
    y === 0
      ? sides[2][(x / every) * fine]
      : y === cells
        ? sides[3][(x / every) * fine]
        : x === 0
          ? sides[0][(y / every) * fine]
          : sides[1][(y / every) * fine];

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
    border[i] = 1 + side;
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
  // Each side's skirt, from its points and its finer neighbours'.
  const skirt = Float32Array.from(sides, (heightsAlong, side) =>
    dataTileSkirtDepth(
      heightsAlong,
      side < 2
        ? [west + (side === 1 ? span : 0), north, 0, -span]
        : [west, north - (side === 3 ? span : 0), span, 0],
      fine,
    ),
  );

  return {
    error: meshes[0].error,
    coords,
    heights,
    coarser,
    border,
    skirt,
    meshes,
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

/** The triangle of a mesh over a point ({@link dataTileMeshTriangles}): its vertices and their weights there. */
export type DataTileTriangleAt = {
  /** its index in the mesh's triangles */
  triangle: number;
  a: number;
  b: number;
  c: number;
  wa: number;
  wb: number;
  wc: number;
};

/**
 * The triangle of a mesh over any point of its tile's grid (x east, y south, in cells; null off
 * it or where none is), its vertices and their weights there: its triangles sorted into
 * buckets, the one over the point found among a few. Written into `target` where given.
 */
export function dataTileMeshTriangles(
  coords: ArrayLike<number>,
  triangles: ArrayLike<number>,
): (
  x: number,
  y: number,
  target?: DataTileTriangleAt,
) => DataTileTriangleAt | null {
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

  return (x, y, target) => {
    if (!(x >= 0 && y >= 0 && x <= DATA_TILE_CELLS && y <= DATA_TILE_CELLS))
      return null;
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
      const found = target ?? ({} as DataTileTriangleAt);
      found.triangle = t;
      found.a = a;
      found.b = b;
      found.c = c;
      found.wa = wa;
      found.wb = wb;
      found.wc = wc;
      return found;
    }
    return null;
  };
}

/**
 * A mesh's surface at any point of its tile's grid (x east, y south, in cells; NaN off it),
 * exact: on the triangle over the point (`dataTileMeshTriangles`). What a descendant's
 * vertices, which fall between the grid's nodes, start from when a swap blends from the tile.
 */
export function dataTileMeshLocator(
  { coords, heights }: DataTileVertices,
  triangles: ArrayLike<number>,
): (x: number, y: number) => number {
  const triangleAt = dataTileMeshTriangles(coords, triangles);
  const found = {} as DataTileTriangleAt;
  return (x, y) => {
    const t = triangleAt(x, y, found);
    return t
      ? t.wa * heights[t.a] + t.wb * heights[t.b] + t.wc * heights[t.c]
      : NaN;
  };
}
