import proj4 from 'proj4';
import {
  reliefLevelSize,
  reliefMapToNode,
  reliefNodeToLevel,
  reliefNodeToMap,
} from '../data/relief/relief-window';
import type { ReliefMeta, ReliefWindow } from '../data/types/ReliefMeta';
import { WGS84_A, WGS84_E2 } from '../projection/conformal-sphere';
import { wgs84Def } from '../projection/crs';
import { geoTileRegion } from '../tiles/geo-tile-keys';
import {
  TILE_ROOT_SIZE,
  tileDepth,
  tileKey,
  tileSquare,
} from '../tiles/tile-keys';
import type { Vec2 } from '../types/common';
import { toHalfFloatBits } from '../utils/half-float';
import { chamferDistance } from './chamfer';
import type { GeoFrame } from '../projection/geo-frame';

// ⚠️ Free of three.js: it runs where the generators run.

/**
 * Cells along a relief tile's side (see {@link buildReliefTile}).
 *
 * @group Geometries
 */
export const RELIEF_TILE_CELLS = 32;

/**
 * Values along the side of a block of `relief-values`: the library asks for windows of
 * this many, at a multiple of it (see `ReliefWindow`).
 *
 * @group Geometries
 */
const RELIEF_BLOCK = 128;

// Nodes between the points projected exactly; the rest are interpolated.
const LATTICE = 4;
// Longitudes and latitudes a layer's map must leave as they are to be read without
// projecting: past the antimeridian too, where a map that wraps longitudes would not.
const IDENTITY_PROBES: Vec2[] = [
  [0, 0],
  [10.5, 59.25],
  [-120.25, -33.5],
  [179.75, 80],
  [190, 45],
  [-190, -45],
];
// Values along the side of the coarse level a layer's distance to its edge is measured
// on, and its detail bounded from.
const EDGE_LEVEL_SIZE = 512;
// A layer with data finer than this share of a tile's cell, along its columns or its rows,
// lets the tile be split.
const FINER = 0.75;
// And where its data under the tile crosses the sea's level, with fewer than this many of the
// tile's cells to one of the layer's: the coast, a level through the data, is drawn from the
// tile's nodes, and with fewer of them to a data cell each depth draws it apart. Over five
// coasts of the demo's reliefs, with 1.5 cells to a data cell 1–7 % of the ground fell on the
// wrong side of it, with 3 at most 1 %, with 6 0.2 %. 2.5, not 3: their data cells are 3.03
// of the tiles' cells at a depth. Only there: elsewhere cells finer than the data shade it
// no better (split for them, Volve's seabed drew 5 times the triangles).
const COAST_CELLS = 2.5;
// How a tile's error falls a level down, as `guessGeoReliefTile` guesses it: by 2^this.
const ERROR_FALL = 1.4;

/**
 * One relief data set of a relief, and how it eases in where its data ends.
 *
 * @group Geometries
 */
export type ReliefLayer = {
  /** the relief in the store */
  id: string;
  /** how far its data fades in from where it ends, in scene units. Default 0 */
  feather?: number;
  /**
   * where it has data, it wins over every layer with a lower priority, whatever their
   * resolution. Among layers of one priority the finest wins (its grid's spacing at its
   * middle), and of two as fine the later in the list. Default 0
   */
  priority?: number;
};

/**
 * A layer as plain data, its defaults left out: the same layer gives the same object
 * whatever else it carries, for a source's key and a worker's message.
 *
 * @group Geometries
 */
export function plainReliefLayer({
  id,
  feather,
  priority,
}: ReliefLayer): ReliefLayer {
  const plain: ReliefLayer = { id };
  if (feather) plain.feather = feather;
  if (priority) plain.priority = priority;
  return plain;
}

/**
 * What a relief is merged from: plain data.
 *
 * @group Geometries
 */
export type ReliefLayersSource = {
  /**
   * the data sets: where several have data, the finest wins, unless a `priority` says
   * otherwise (see {@link ReliefLayer.priority})
   */
  layers: ReliefLayer[];
  /** the height where no layer has data, metres above mean sea level (negative: below) */
  base: number;
};

/**
 * What a relief's tiles are built from, in a map: plain data.
 *
 * @group Geometries
 */
export type ReliefTileSource = ReliefLayersSource & {
  /** where the scene lies on the map */
  frame: GeoFrame;
};

/**
 * A relief as something built on it samples it — a zone column's top, say: its tiles'
 * source, and where it lies in that frame. Plain data, so it crosses to a worker. The
 * frame it is built in must be the stage's: the same scene X/Z, and Y along `up`.
 *
 * @group Geometries
 */
export type ReliefSource = ReliefTileSource & {
  /** scene Y of mean sea level: the sea's `level` */
  level: number;
  /** how far above the relief what is built on it lies, in scene units. Default 0 */
  margin?: number;
  /** identifies its content: what is built on it is built again when this changes */
  key: string;
};

/**
 * One tile of a relief: its heights on a grid of `cells + 1` nodes along each side, and a
 * border of one node around it, row by row from the tile's min Z. Drawn with a patch of
 * `cells / detail` cells, a node every `detail` of its own: what is shaded per pixel (its
 * height, slope, coast and contours) reads all of them, what meets it as drawn its
 * triangles (see {@link reliefTileDrawnCells}).
 *
 * @group Geometries
 */
export type ReliefTile = {
  key: number;
  cells: number;
  /** its nodes per cell of the patch it is drawn with. Default 1 */
  detail?: number;
  /** `(cells + 3)²` heights, metres above mean sea level */
  heights: Float32Array;
  /** per node, its normal's X and Z as half floats */
  normals: Uint16Array;
  /** per node, 1 + the index of the layer that gave most of it, or 0 for the base */
  layers: Uint8Array;
  /** the lowest and highest of its own nodes */
  min: number;
  max: number;
  /**
   * how far its surface may stray from the merged data: the largest gap at its half-cell
   * points, or more where a layer holds detail finer than those points read — or, where a
   * layer's data lies between its nodes, how far that data lies off its heights
   */
  error: number;
  /**
   * no layer under it has data finer than the cells it is drawn with, nor, where its data
   * crosses the sea's level, coarser than a few of them: its children would hold no finer
   * data, nor another coast. Its cells' size on screen need not split it; its error still
   * may, as its triangles can miss steep data between them
   */
  leaf: boolean;
  /**
   * the same for its own nodes, finer than the cells it is drawn with by `detail`: it holds
   * all the data there is to shade, so its cells' size on screen need not split it (`leaf`
   * where `detail` is 1). Default `leaf`
   */
  sharp?: boolean;
  /**
   * where a layer finer than its cells ends, or lies wholly between its nodes: shaded apart
   * from what is around it however flat — split by its cells' size on screen, as a coast is
   */
  edge: boolean;
  /** each layer with data under it, as it was read: what made it a leaf or not */
  reads?: ReliefTileRead[];
  /**
   * a geographic tile's: the layers over it with data finer than its own nodes — where each
   * spans (longitudes and latitudes: west, south, east, north) and metres between its nodes
   * (`ReliefLayer`'s resolution): what lies under its descendants, told before they are
   * built (see `reliefTileFinerAt`, `guessGeoReliefTile`)
   */
  spans?: ReliefTileSpan[];
};

/**
 * A layer finer than a tile's own nodes, over it (`ReliefTile.spans`).
 *
 * @group Geometries
 */
export type ReliefTileSpan = {
  bounds: [west: number, south: number, east: number, north: number];
  spacing: number;
  /** its index in the relief's layers (`ReliefTile.layers` holds 1 + it) */
  layer?: number;
};

/**
 * The finest data `spans` hold over the square west…east, south…north (degrees): the least
 * metres between a layer's nodes of those over it, Infinity where none is.
 *
 * @group Geometries
 */
export function reliefTileFinerAt(
  spans: readonly ReliefTileSpan[],
  west: number,
  south: number,
  east: number,
  north: number,
): number {
  let finest = Infinity;
  for (const { bounds, spacing } of spans) {
    if (bounds[0] >= east || bounds[2] <= west) continue;
    if (bounds[1] >= north || bounds[3] <= south) continue;
    finest = Math.min(finest, spacing);
  }
  return finest;
}

/**
 * A layer as a tile read it (`ReliefTile.reads`): whether its data lets the tile be split.
 *
 * @group Geometries
 */
export type ReliefTileRead = {
  /** the layer's index in the relief's layers */
  layer: number;
  /** the level of its data read, 0 its finest */
  level: number;
  /** metres between its nodes there, along its finer axis */
  spacing: number;
  /** the most of its cells one of the tile's cells spans, along the tile's columns or its rows */
  across: number;
  /** the lowest and highest of its data read under the tile, metres over the sea */
  low: number;
  high: number;
  /** of the tile's nodes, its border of one included: how many it gave anything, and how many all of theirs */
  gave: number;
  whole: number;
  /** its data is finer than the tile's cells (`across` over 1 / FINER): the tile is not a leaf */
  finer: boolean;
  /** its data crosses the sea's level with too few of the tile's cells to one of its (COAST_CELLS): the tile is not a leaf */
  coast: boolean;
};

type Read = (
  dataType: string,
  key: string,
  args?: ReliefWindow,
) => Promise<unknown>;

/**
 * How far a layer's data strays from the surface of each of its levels: per value of
 * each level from `base` + 1 up, the most the data at level `base` under it lies off that
 * level's surface (see `reliefDetail`), and the lowest and highest of that data. Finer
 * than `base`, a tile reads the data itself.
 */
type ReliefDetail = {
  base: number;
  /**
   * level `base` + 1 + k at k; `low` and `high` count any data under a value, even where
   * too little of it for the level to hold a value there (Infinity and -Infinity for none)
   */
  levels: {
    size: Vec2;
    detail: Float32Array;
    low: Float32Array;
    high: Float32Array;
  }[];
};

/**
 * Where a layer's data ends, as a prepared layer holds it: metres to its edge, on a coarse
 * level of its grid (see {@link reliefLayerWeight}).
 *
 * @group Geometries
 */
export type ReliefLayerEdge = {
  level: number;
  size: Vec2;
  distance: Float32Array;
  /** for a layer round the Earth, its grid's columns round it (see `reliefWrapColumns`); else 0 */
  wrap?: number;
};

/** A layer made ready for tiles: its record, its map, its distance to its edge, its detail. */
type PreparedLayer = {
  meta: ReliefMeta;
  /**
   * a grid's point — scene X/Z in a frame, or longitude and latitude (degrees) — to the
   * layer's fractional node (column, row from the north), or null
   */
  toNode: (x: number, z: number) => Vec2 | null;
  /** metres to where the data ends, on a coarse level of the grid */
  edge: ReliefLayerEdge;
  /** how far the data strays from each level's surface, or null where none was read */
  detail: ReliefDetail | null;
  /** the level whose single value covers the grid */
  maxLevel: number;
  /** its grid's columns round the Earth, if it goes round it (`reliefWrapColumns`); else 0 */
  wrap: number;
  /**
   * metres between its grid's nodes at its middle (the mean of along its columns and its
   * rows; Infinity where unknown): its resolution, which ranks it among the layers
   */
  spacing: number;
  /** for geographic tiles: the longitudes and latitudes its grid spans (west, south, east, north); else null */
  bounds: [number, number, number, number] | null;
};

/**
 * How many columns of a relief's grid go round the Earth, where it holds every longitude:
 * a grid in longitude and latitude, not turned, 360° across — or 360° and a column more,
 * its first repeated. 0 for any other. Such a layer is read across the antimeridian, its
 * columns taken round: a tile there has data on both sides of it.
 *
 * @group Geometries
 */
export function reliefWrapColumns(meta: ReliefMeta): number {
  const { cell, size, rotation = 0 } = meta.grid;
  if (rotation !== 0 || !(cell[0] > 0)) return 0;
  try {
    const proj = new proj4.Proj(meta.crs) as unknown as { projName?: string };
    if (proj.projName !== 'longlat') return 0;
  } catch {
    return 0;
  }
  for (const columns of [size[0], size[0] - 1])
    if (Math.abs(columns * cell[0] - 360) < cell[0] / 2) return columns;
  return 0;
}

/**
 * Reads relief records and blocks for {@link buildReliefTile}, and keeps them: blocks,
 * least recently used first out, under a budget in bytes.
 *
 * @group Geometries
 */
export class ReliefReader {
  private read: Read;
  private budget: number;
  private metas = new Map<string, Promise<ReliefMeta | null>>();
  // In use order, the most recent last; `bytes` is 0 until a block is in.
  private blocks = new Map<
    string,
    { block: Promise<Float32Array | null>; bytes: number }
  >();
  private layers = new Map<string, Promise<PreparedLayer | null>>();
  private held = 0;

  /**
   * @param read the store's `get`
   * @param budget the most the blocks kept may hold, in bytes. Default 128 MB
   */
  constructor(read: Read, budget = 128 * 1024 * 1024) {
    this.read = read;
    this.budget = budget;
  }

  meta(id: string): Promise<ReliefMeta | null> {
    let meta = this.metas.get(id);
    if (!meta) {
      meta = this.read('relief-meta', id).then(
        record => (record as ReliefMeta | null) ?? null,
      );
      this.metas.set(id, meta);
    }
    return meta;
  }

  /** Block (`bx`, `by`) of `level`: {@link RELIEF_BLOCK}² values, NaN past the level's edge. */
  block(
    id: string,
    level: number,
    bx: number,
    by: number,
  ): Promise<Float32Array | null> {
    const key = `${id}|${level}|${bx}|${by}`;
    const kept = this.blocks.get(key);
    if (kept) {
      this.blocks.delete(key);
      this.blocks.set(key, kept);
      return kept.block;
    }
    const entry = {
      block: Promise.resolve<Float32Array | null>(null),
      bytes: 0,
    };
    entry.block = this.read('relief-values', id, {
      level,
      first: [bx * RELIEF_BLOCK, by * RELIEF_BLOCK],
      count: [RELIEF_BLOCK, RELIEF_BLOCK],
    }).then(values => {
      const array = (values as Float32Array | null) ?? null;
      if (!array) {
        if (this.blocks.get(key) === entry) this.blocks.delete(key);
      } else if (this.blocks.get(key) === entry) {
        entry.bytes = array.byteLength;
        this.held += entry.bytes;
        this.trim();
      }
      return array;
    });
    this.blocks.set(key, entry);
    return entry.block;
  }

  /**
   * A layer made ready for tiles in `frame`, or with `null` for grids in longitude and
   * latitude (degrees, WGS84): geographic tiles.
   */
  layer(id: string, frame: GeoFrame | null): Promise<PreparedLayer | null> {
    const key = `${id}|${frame ? JSON.stringify(frame) : 'geographic'}`;
    let layer = this.layers.get(key);
    if (!layer) {
      layer = this.prepare(id, frame);
      this.layers.set(key, layer);
    }
    return layer;
  }

  /**
   * `level` over columns `i0`–`i1` and rows `j0`–`j1` (inclusive, clamped to the level).
   * With `wrap` (a layer's columns round the Earth, `reliefWrapColumns`) the columns are
   * not clamped but taken round: past the last, the first again.
   */
  async window(
    id: string,
    meta: ReliefMeta,
    level: number,
    i0: number,
    j0: number,
    i1: number,
    j1: number,
    wrap = 0,
  ): Promise<LevelWindow | null> {
    const [w, h] = reliefLevelSize(meta, level);
    if (!wrap) {
      i0 = Math.max(i0, 0);
      i1 = Math.min(i1, w - 1);
    }
    j0 = Math.max(j0, 0);
    j1 = Math.min(j1, h - 1);
    if (i1 < i0 || j1 < j0) return null;
    const width = i1 - i0 + 1;
    const height = j1 - j0 + 1;
    const values = new Float32Array(width * height);
    // The level's column under the window's: round the Earth, a level's columns may not
    // add up to whole ones, so the nearest.
    const period = wrap / 2 ** level;
    const columnOf = (i: number) =>
      wrap ? Math.round(i - period * Math.floor(i / period)) % w : i;
    // Runs of columns that lie side by side in the level: one, but where the window
    // crosses where a layer round the Earth closes.
    const reads: Promise<void>[] = [];
    for (let start = i0; start <= i1; ) {
      const first = columnOf(start);
      let end = start;
      while (end < i1 && columnOf(end + 1) === first + end + 1 - start) end++;
      reads.push(
        this.fill(
          id,
          level,
          values,
          width,
          start - i0,
          first,
          first + end - start,
          j0,
          j1,
        ),
      );
      start = end + 1;
    }
    await Promise.all(reads);
    return new LevelWindow(level, i0, j0, width, height, values);
  }

  // Columns `c0`–`c1` and rows `j0`–`j1` of `level` into `values` (`width` a row), the
  // first at column `at`.
  private async fill(
    id: string,
    level: number,
    values: Float32Array,
    width: number,
    at: number,
    c0: number,
    c1: number,
    j0: number,
    j1: number,
  ) {
    const bx0 = Math.floor(c0 / RELIEF_BLOCK);
    const bx1 = Math.floor(c1 / RELIEF_BLOCK);
    const by0 = Math.floor(j0 / RELIEF_BLOCK);
    const by1 = Math.floor(j1 / RELIEF_BLOCK);
    const reads: Promise<void>[] = [];
    for (let by = by0; by <= by1; by++) {
      for (let bx = bx0; bx <= bx1; bx++) {
        reads.push(
          this.block(id, level, bx, by).then(block => {
            const ci0 = Math.max(c0, bx * RELIEF_BLOCK);
            const ci1 = Math.min(c1, (bx + 1) * RELIEF_BLOCK - 1);
            const cj0 = Math.max(j0, by * RELIEF_BLOCK);
            const cj1 = Math.min(j1, (by + 1) * RELIEF_BLOCK - 1);
            for (let j = cj0; j <= cj1; j++) {
              for (let i = ci0; i <= ci1; i++) {
                values[(j - j0) * width + at + (i - c0)] = block
                  ? block[
                      (j - by * RELIEF_BLOCK) * RELIEF_BLOCK +
                        (i - bx * RELIEF_BLOCK)
                    ]
                  : NaN;
              }
            }
          }),
        );
      }
    }
    await Promise.all(reads);
  }

  private trim() {
    for (const [key, entry] of this.blocks) {
      if (this.held <= this.budget) return;
      if (!entry.bytes) continue;
      this.blocks.delete(key);
      this.held -= entry.bytes;
    }
  }

  private async prepare(
    id: string,
    frame: GeoFrame | null,
  ): Promise<PreparedLayer | null> {
    const meta = await this.meta(id);
    if (!meta) return null;
    let toNode: PreparedLayer['toNode'];
    // Metres between the grid's nodes at (`col`, `row`) and one column or row on.
    let between: (col: number, row: number, dc: number, dr: number) => number;
    if (frame) {
      const converter = proj4(frame.projection, meta.crs);
      const [ox, oy] = frame.origin;
      const [sx, sz] = frame.offset ?? [0, 0];
      toNode = (x, z) => {
        const [mx, my] = converter.forward([x - sx + ox, oy - (z - sz)]);
        if (!Number.isFinite(mx) || !Number.isFinite(my)) return null;
        return reliefMapToNode(meta, mx, my);
      };
      const toScene = (col: number, row: number): Vec2 => {
        const [mx, my] = reliefNodeToMap(meta, col, row);
        const [fx, fy] = converter.inverse([mx, my]);
        return [fx - ox + sx, oy - fy + sz];
      };
      between = (col, row, dc, dr) => {
        const [ax, az] = toScene(col, row);
        const [bx, bz] = toScene(col + dc, row + dr);
        return Math.hypot(bx - ax, bz - az);
      };
    } else {
      const converter = proj4(wgs84Def, meta.crs);
      // A layer in longitude and latitude on WGS84, as the tiles are, needs no projecting
      // (each tile projects its lattice of points per layer: a fifth of its build).
      const same = IDENTITY_PROBES.every(([lon, lat]) => {
        const [x, y] = converter.forward([lon, lat]);
        return Math.abs(x - lon) < 1e-9 && Math.abs(y - lat) < 1e-9;
      });
      toNode = same
        ? (longitude, latitude) => reliefMapToNode(meta, longitude, latitude)
        : (longitude, latitude) => {
            const [mx, my] = converter.forward([longitude, latitude]);
            if (!Number.isFinite(mx) || !Number.isFinite(my)) return null;
            return reliefMapToNode(meta, mx, my);
          };
      between = (col, row, dc, dr) => {
        const a = converter.inverse(reliefNodeToMap(meta, col, row));
        const b = converter.inverse(reliefNodeToMap(meta, col + dc, row + dr));
        return groundMetres(a[0], a[1], b[0], b[1]);
      };
    }

    const [nx, ny] = meta.grid.size;
    // For geographic tiles, the longitudes and latitudes the grid spans: its edges' nodes,
    // every eighth of a side, taken back to longitude and latitude.
    let bounds: PreparedLayer['bounds'] = null;
    if (!frame) {
      const back = proj4(wgs84Def, meta.crs);
      let west = Infinity;
      let south = Infinity;
      let east = -Infinity;
      let north = -Infinity;
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        for (const [col, row] of [
          [t * (nx - 1), 0],
          [t * (nx - 1), ny - 1],
          [0, t * (ny - 1)],
          [nx - 1, t * (ny - 1)],
        ]) {
          const [lon, lat] = back.inverse(reliefNodeToMap(meta, col, row));
          if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
          west = Math.min(west, lon);
          east = Math.max(east, lon);
          south = Math.min(south, lat);
          north = Math.max(north, lat);
        }
      }
      if (west <= east)
        bounds = reliefWrapColumns(meta)
          ? [-180, south, 180, north]
          : [west, south, east, north];
    }
    const maxLevel = Math.max(Math.ceil(Math.log2(Math.max(nx, ny))), 0);
    const level = Math.max(
      Math.ceil(Math.log2(Math.max(nx, ny) / EDGE_LEVEL_SIZE)),
      0,
    );
    const [w, h] = reliefLevelSize(meta, level);
    const coarse = await this.window(id, meta, level, 0, 0, w - 1, h - 1);
    const wrap = reliefWrapColumns(meta);
    // Metres per node along the grid's columns and rows, at its middle.
    const c = (nx - 1) / 2;
    const r = (ny - 1) / 2;
    const step = 2 ** level;
    const alongColumns = between(c, r, 1, 0);
    const alongRows = between(c, r, 0, 1);
    const wx = alongColumns * step || 1;
    const wy = alongRows * step || 1;
    const spacing = Math.sqrt(alongColumns * alongRows);
    const distance = coarse
      ? edgeDistance(coarse.values, w, h, wx, wy, wrap > 0)
      : new Float32Array(w * h);
    // A small layer seen from afar averages away in the levels a tile reads: its detail
    // is bounded once, from the level its edge is measured on.
    const detail = coarse
      ? reliefDetail(coarse.values, w, h, level, maxLevel)
      : null;
    return {
      meta,
      toNode,
      edge: { level, size: [w, h], distance, wrap },
      detail,
      maxLevel,
      wrap,
      spacing: spacing > 0 ? spacing : Infinity,
      bounds,
    };
  }
}

/** A window of one level of a relief, read bilinearly where it holds data. */
class LevelWindow {
  constructor(
    readonly level: number,
    readonly i0: number,
    readonly j0: number,
    readonly width: number,
    readonly height: number,
    readonly values: Float32Array,
  ) {}

  /**
   * The height at fractional value (`col`, `row`) of the level, from the values around it
   * that hold data, into `out[0]`, and how much of the 2 x 2 around it holds data into
   * `out[1]`.
   */
  sample(col: number, row: number, out: Float64Array) {
    const c = col - this.i0;
    const r = row - this.j0;
    const c0 = Math.floor(c);
    const r0 = Math.floor(r);
    const tc = c - c0;
    const tr = r - r0;
    let sum = 0;
    let weight = 0;
    for (let b = 0; b < 2; b++) {
      const y = r0 + b;
      if (y < 0 || y >= this.height) continue;
      for (let a = 0; a < 2; a++) {
        const x = c0 + a;
        if (x < 0 || x >= this.width) continue;
        const value = this.values[y * this.width + x];
        if (value !== value) continue;
        const w = (a ? tc : 1 - tc) * (b ? tr : 1 - tr);
        sum += w * value;
        weight += w;
      }
    }
    out[0] = weight > 0 ? sum / weight : 0;
    out[1] = weight;
  }

  /**
   * The height's slope at fractional value (`col`, `row`) of the level, per value along its
   * columns and along its rows, into `out`: the slope at each of the four values around it,
   * across its neighbours either side, blended bilinearly between them, as the light is read
   * between the nodes of a tile no finer than the data. False where a value it takes lacks
   * data, or lies past the window.
   */
  slope(col: number, row: number, out: Float64Array): boolean {
    const c = col - this.i0;
    const r = row - this.j0;
    const c0 = Math.floor(c);
    const r0 = Math.floor(r);
    const { values, width } = this;
    if (c0 < 1 || r0 < 1 || c0 + 2 >= width || r0 + 2 >= this.height)
      return false;
    const tc = c - c0;
    const tr = r - r0;
    let alongColumns = 0;
    let alongRows = 0;
    for (let b = 0; b < 2; b++) {
      for (let a = 0; a < 2; a++) {
        const k = (r0 + b) * width + c0 + a;
        const sc = (values[k + 1] - values[k - 1]) / 2;
        const sr = (values[k + width] - values[k - width]) / 2;
        if (!(sc === sc && sr === sr)) return false;
        const w = (a ? tc : 1 - tc) * (b ? tr : 1 - tr);
        alongColumns += w * sc;
        alongRows += w * sr;
      }
    }
    out[0] = alongColumns;
    out[1] = alongRows;
    return true;
  }
}

/**
 * Per value of a grid, how far it lies from where the data ends — a value that is NaN,
 * or past the grid's edge — with `wx` and `wy` units between values along X and Y; 0
 * where there is no data. With `wrap`, the grid goes round the Earth: its east and west
 * edges meet, and no data ends there.
 */
function edgeDistance(
  values: Float32Array,
  w: number,
  h: number,
  wx: number,
  wy: number,
  wrap = false,
): Float32Array {
  // A border of no data around it, for the edge; round the Earth, a copy of the grid
  // either side of it instead.
  const left = wrap ? w : 1;
  const pw = wrap ? 3 * w : w + 2;
  const ph = h + 2;
  const mask = new Uint8Array(pw * ph).fill(1);
  for (let j = 0; j < h; j++) {
    for (let x = 0; x < pw; x++) {
      const i = wrap ? (x - left + w) % w : x - left;
      if (i < 0 || i >= w) continue;
      const value = values[j * w + i];
      if (value === value) mask[(j + 1) * pw + x] = 0;
    }
  }
  const padded = chamferDistance(mask, pw, ph, wx, wy);
  const distance = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    distance.set(
      padded.subarray((j + 1) * pw + left, (j + 1) * pw + left + w),
      j * w,
    );
  }
  return distance;
}

const smoothstep = (a: number, b: number, t: number) => {
  const u = Math.min(Math.max((t - a) / (b - a), 0), 1);
  return u * u * (3 - 2 * u);
};

/**
 * How much of a layer a point at its node (`col`, `row`) gets, given the layer's coverage
 * there: the coverage, faded in over `feather` metres from where the layer's data ends
 * (`ReliefLayer.feather`). The tiles merge each layer by it, `h += (layer − h) × weight`
 * over the layers in turn; a bake of the layer weighted by it merges the same way.
 *
 * @param edge the layer's distance to its edge, as {@link ReliefReader.layer} prepares it
 *
 * @group Geometries
 */
function reliefLayerWeight(
  edge: ReliefLayerEdge,
  feather: number,
): (col: number, row: number, coverage: number) => number {
  const [w, h] = edge.size;
  const wrap = edge.wrap ?? 0;
  return (col, row, coverage) => {
    if (coverage <= 0 || feather <= 0) return coverage;
    // Round the Earth: the column the grid holds.
    if (wrap) col -= wrap * Math.floor(col / wrap);
    const [c, r] = reliefNodeToLevel(edge.level, col, row);
    return (
      coverage * smoothstep(0, feather, bilinear(edge.distance, w, h, c, r))
    );
  };
}

const DEG = Math.PI / 180;

/**
 * The WGS84 ellipsoid's radii of curvature at `latitude` (degrees), in metres: along the
 * meridian (north–south) and across it (east–west, before the cosine of the latitude).
 */
function ellipsoidRadii(latitude: number): [number, number] {
  const sin = Math.sin(latitude * DEG);
  const w = 1 - WGS84_E2 * sin * sin;
  const across = WGS84_A / Math.sqrt(w);
  return [(across * (1 - WGS84_E2)) / w, across];
}

// Metres along the ground between two nearby longitudes and latitudes (degrees).
function groundMetres(
  lonA: number,
  latA: number,
  lonB: number,
  latB: number,
): number {
  const [meridian, across] = ellipsoidRadii((latA + latB) / 2);
  const east =
    (((((lonB - lonA + 540) % 360) + 360) % 360) - 180) *
    DEG *
    across *
    Math.cos(((latA + latB) / 2) * DEG);
  return Math.hypot(east, (latB - latA) * DEG * meridian);
}

// Bilinear in a level of `w` x `h` values from those holding data, NaN where none does.
function sampleLevel(
  values: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  let sum = 0;
  let weight = 0;
  for (let b = 0; b < 2; b++) {
    const row = y0 + b;
    if (row < 0 || row >= h) continue;
    for (let a = 0; a < 2; a++) {
      const col = x0 + a;
      if (col < 0 || col >= w) continue;
      const value = values[row * w + col];
      if (value !== value) continue;
      const k = (a ? tx : 1 - tx) * (b ? ty : 1 - ty);
      sum += k * value;
      weight += k;
    }
  }
  return weight > 0 ? sum / weight : NaN;
}

/**
 * The detail of a layer from `values`, its level `base` (`w` x `h`, NaN for no data), up
 * to `maxLevel`: each coarser level built from the one under it as the store's are (the
 * mean of the values under it that hold data, NaN where fewer than half do; counted in
 * `base`'s values), and per value the most its 2 x 2 under it lie off its surface (read
 * bilinearly, as a tile reads it), plus their own. A plane lies on every level's surface,
 * so it has none; a hill narrower than a level's values is all detail there.
 */
function reliefDetail(
  values: Float32Array,
  w: number,
  h: number,
  base: number,
  maxLevel: number,
): ReliefDetail {
  const levels: ReliefDetail['levels'] = [];
  let below = values;
  // The values under each of `below` that hold data, and their mean, unless `below` is `values`.
  let belowMean: Float32Array | null = null;
  let belowValid: Float64Array | null = null;
  let belowLow: Float32Array | null = null;
  let belowHigh: Float32Array | null = null;
  let belowDetail: Float32Array | null = null;
  let bw = w;
  let bh = h;
  for (let level = base + 1; level <= maxLevel; level++) {
    const lw = Math.ceil(bw / 2);
    const lh = Math.ceil(bh / 2);
    const step = 2 ** (level - base);
    const average = new Float32Array(lw * lh);
    const mean = new Float32Array(lw * lh);
    const valid = new Float64Array(lw * lh);
    const low = new Float32Array(lw * lh);
    const high = new Float32Array(lw * lh);
    for (let j = 0; j < lh; j++) {
      for (let i = 0; i < lw; i++) {
        let sum = 0;
        let count = 0;
        let lowest = Infinity;
        let highest = -Infinity;
        for (let b = 0; b < 2; b++) {
          const row = 2 * j + b;
          if (row >= bh) continue;
          for (let a = 0; a < 2; a++) {
            const col = 2 * i + a;
            if (col >= bw) continue;
            const k = row * bw + col;
            const value = belowMean ? belowMean[k] : below[k];
            const n = belowValid ? belowValid[k] : value === value ? 1 : 0;
            if (n <= 0) continue;
            sum += n * value;
            count += n;
            lowest = Math.min(lowest, belowLow ? belowLow[k] : value);
            highest = Math.max(highest, belowHigh ? belowHigh[k] : value);
          }
        }
        const under =
          Math.min(step, w - i * step) * Math.min(step, h - j * step);
        const k = j * lw + i;
        mean[k] = count > 0 ? sum / count : NaN;
        valid[k] = count;
        average[k] = count > 0 && 2 * count >= under ? mean[k] : NaN;
        low[k] = lowest;
        high[k] = highest;
      }
    }
    // Value (col, row) under lies at ((col - 0.5) / 2, (row - 0.5) / 2) of this level.
    const detail = new Float32Array(lw * lh);
    for (let row = 0; row < bh; row++) {
      for (let col = 0; col < bw; col++) {
        const value = below[row * bw + col];
        if (value !== value) continue;
        const surface = sampleLevel(
          average,
          lw,
          lh,
          (col - 0.5) / 2,
          (row - 0.5) / 2,
        );
        if (surface !== surface) continue;
        const off =
          Math.abs(value - surface) +
          (belowDetail ? belowDetail[row * bw + col] : 0);
        const k = (row >> 1) * lw + (col >> 1);
        if (off > detail[k]) detail[k] = off;
      }
    }
    levels.push({ size: [lw, lh], detail, low, high });
    below = average;
    belowMean = mean;
    belowValid = valid;
    belowLow = low;
    belowHigh = high;
    belowDetail = detail;
    bw = lw;
    bh = lh;
  }
  return { base, levels };
}

/**
 * Each value of `level` of a layer's detail over `range` (the grid's columns and rows,
 * fractional), by its index into `entry`'s arrays; none at or under the detail's base.
 * With `wrap` (the grid's columns round the Earth), the columns are taken round.
 */
function forFootprint(
  detail: ReliefDetail,
  level: number,
  range: [number, number, number, number],
  wrap: number,
  visit: (entry: ReliefDetail['levels'][number], index: number) => void,
) {
  const entry = detail.levels[level - detail.base - 1];
  if (!entry) return;
  const [w, h] = entry.size;
  const [i0, j0] = reliefNodeToLevel(level, range[0], range[1]);
  const [i1, j1] = reliefNodeToLevel(level, range[2], range[3]);
  const first = wrap ? Math.floor(i0) : Math.max(Math.floor(i0), 0);
  const last = wrap
    ? Math.min(Math.ceil(i1), first + w - 1)
    : Math.min(Math.ceil(i1), w - 1);
  for (
    let j = Math.max(Math.floor(j0), 0);
    j <= Math.min(Math.ceil(j1), h - 1);
    j++
  ) {
    for (let k = first; k <= last; k++) {
      const i = wrap ? ((k % w) + w) % w : k;
      visit(entry, j * w + i);
    }
  }
}

/**
 * The most detail of `level` over `range` (the grid's columns and rows, fractional): how
 * far the data there may lie off that level's surface. 0 at or under the detail's base.
 */
function footprintDetail(
  detail: ReliefDetail,
  level: number,
  range: [number, number, number, number],
  wrap = 0,
): number {
  let most = 0;
  forFootprint(detail, level, range, wrap, (entry, k) => {
    if (entry.detail[k] > most) most = entry.detail[k];
  });
  return most;
}

/**
 * The lowest and highest data under `range` (the grid's columns and rows, fractional) at
 * `level`: any data, even where too little of it for the level to hold a value. Null
 * where there is none, and at or under the detail's base.
 */
function footprintRange(
  detail: ReliefDetail,
  level: number,
  range: [number, number, number, number],
  wrap = 0,
): [number, number] | null {
  let low = Infinity;
  let high = -Infinity;
  forFootprint(detail, level, range, wrap, (entry, k) => {
    if (entry.low[k] < low) low = entry.low[k];
    if (entry.high[k] > high) high = entry.high[k];
  });
  return low <= high ? [low, high] : null;
}

// Bilinear in a grid of `w` x `h` floats, clamped to it.
function bilinear(
  grid: Float32Array,
  w: number,
  h: number,
  x: number,
  y: number,
): number {
  if (!(x > -1 && y > -1 && x < w && y < h)) return 0;
  const cx = Math.min(Math.max(x, 0), w - 1);
  const cy = Math.min(Math.max(y, 0), h - 1);
  const x0 = Math.min(Math.floor(cx), w - 2 < 0 ? 0 : w - 2);
  const y0 = Math.min(Math.floor(cy), h - 2 < 0 ? 0 : h - 2);
  const x1 = Math.min(x0 + 1, w - 1);
  const y1 = Math.min(y0 + 1, h - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const top = grid[y0 * w + x0] * (1 - tx) + grid[y0 * w + x1] * tx;
  const bottom = grid[y1 * w + x0] * (1 - tx) + grid[y1 * w + x1] * tx;
  return top * (1 - ty) + bottom * ty;
}

/** Where a grid's node (`u`, `v`) lies: scene X/Z in a frame, or longitude and latitude. */
type GridPoint = (u: number, v: number) => Vec2;

// The nodes of `nodes` along an axis the lattice projects exactly: every LATTICE, and
// the last. A single node gets a second one past it, to interpolate between.
function latticeStops(nodes: number): number[] {
  const at: number[] = [];
  for (let k = 0; k < Math.max(nodes - 1, 1); k += LATTICE) at.push(k);
  at.push(Math.max(nodes - 1, 1));
  return at;
}

/**
 * Where a grid's points land on a layer's grid: projected exactly every {@link LATTICE}
 * nodes, and interpolated between.
 */
class Lattice {
  private readonly atU: number[];
  private readonly atV: number[];
  private readonly cols: Float64Array;
  private readonly rows: Float64Array;
  /** the grid's columns and rows the lattice spans, or null where none projects */
  readonly range: [number, number, number, number] | null;
  /** every point projects */
  readonly complete: boolean;

  constructor(
    toNode: (x: number, z: number) => Vec2 | null,
    point: GridPoint,
    nodesU: number,
    nodesV: number,
  ) {
    const atU = latticeStops(nodesU);
    const atV = latticeStops(nodesV);
    this.atU = atU;
    this.atV = atV;
    const n = atU.length;
    const m = atV.length;
    this.cols = new Float64Array(n * m);
    this.rows = new Float64Array(n * m);
    let c0 = Infinity;
    let c1 = -Infinity;
    let r0 = Infinity;
    let r1 = -Infinity;
    let complete = true;
    for (let b = 0; b < m; b++) {
      for (let a = 0; a < n; a++) {
        const [x, z] = point(atU[a], atV[b]);
        const node = toNode(x, z);
        const k = b * n + a;
        this.cols[k] = node ? node[0] : NaN;
        this.rows[k] = node ? node[1] : NaN;
        if (node) {
          c0 = Math.min(c0, node[0]);
          c1 = Math.max(c1, node[0]);
          r0 = Math.min(r0, node[1]);
          r1 = Math.max(r1, node[1]);
        } else complete = false;
      }
    }
    this.range = c0 <= c1 ? [c0, r0, c1, r1] : null;
    this.complete = complete;
  }

  /** The layer's grid node at grid node (`u`, `v`), fractional, into `out`. */
  node(u: number, v: number, out: Float64Array) {
    const { atU, atV } = this;
    const n = atU.length;
    const a = Math.min(Math.floor(u / LATTICE), n - 2);
    const b = Math.min(Math.floor(v / LATTICE), atV.length - 2);
    const tu = (u - atU[a]) / (atU[a + 1] - atU[a]);
    const tv = (v - atV[b]) / (atV[b + 1] - atV[b]);
    const k = b * n + a;
    // ⚠️ Inline: a closure per call here was a tenth of a tile's build (2026-12-01).
    const { cols, rows } = this;
    out[0] =
      (cols[k] * (1 - tu) + cols[k + 1] * tu) * (1 - tv) +
      (cols[k + n] * (1 - tu) + cols[k + n + 1] * tu) * tv;
    out[1] =
      (rows[k] * (1 - tu) + rows[k + 1] * tu) * (1 - tv) +
      (rows[k + n] * (1 - tu) + rows[k + n + 1] * tu) * tv;
  }

  /**
   * How the layer's grid runs along the grid's at grid node (`u`, `v`), into `out`: its
   * columns and rows per grid node along `u`, then along `v` (the lattice's own slope there,
   * {@link node}'s, as it is read between its stops).
   */
  along(u: number, v: number, out: Float64Array) {
    const { atU, atV, cols, rows } = this;
    const n = atU.length;
    const a = Math.min(Math.floor(u / LATTICE), n - 2);
    const b = Math.min(Math.floor(v / LATTICE), atV.length - 2);
    const su = atU[a + 1] - atU[a];
    const sv = atV[b + 1] - atV[b];
    const tu = (u - atU[a]) / su;
    const tv = (v - atV[b]) / sv;
    const k = b * n + a;
    out[0] =
      ((cols[k + 1] - cols[k]) * (1 - tv) +
        (cols[k + n + 1] - cols[k + n]) * tv) /
      su;
    out[1] =
      ((rows[k + 1] - rows[k]) * (1 - tv) +
        (rows[k + n + 1] - rows[k + n]) * tv) /
      su;
    out[2] =
      ((cols[k + n] - cols[k]) * (1 - tu) +
        (cols[k + n + 1] - cols[k + 1]) * tu) /
      sv;
    out[3] =
      ((rows[k + n] - rows[k]) * (1 - tu) +
        (rows[k + n + 1] - rows[k + 1]) * tu) /
      sv;
  }
}

/** One layer made ready to merge onto a grid: where the grid lands on it, and its windows. */
type LayerRead = {
  /** the layer's index in the source */
  index: number;
  lattice: Lattice;
  /** the level read for the grid's nodes, and its window */
  level: number;
  window: LevelWindow;
  /** the level read for the points half a cell apart, and its window */
  halfLevel: number;
  halfWindow: LevelWindow;
  /** with `bound`: how far the data under the grid may lie off `halfLevel`'s surface */
  detail: number;
  /**
   * the lowest and highest data under the grid, from `window`; where the window holds
   * none, any data its level holds too little of to keep (a layer, or a patch of one,
   * under half of a value there), from the layer's detail. Null for none
   */
  data: [number, number] | null;
  /** metres between the layer's own nodes, at the grid's middle */
  spacing: number;
  /** the most of the layer's cells one of the grid's spans, along its columns or its rows, at its middle */
  across: number;
  /** how much of the layer a point gets: its coverage there, faded in over the feather */
  weightAt: (col: number, row: number, coverage: number) => number;
  /**
   * it covers the grid wholly — every point gets all of it — so nothing under it shows:
   * its windows hold data throughout, past where the grid reads, and the grid lies its
   * feather from where the data ends
   */
  covers: boolean;
};

/** A layer placed over a grid, not read yet: where the grid lands on it, and the levels to read. */
type PlacedLayer = {
  spec: ReliefLayer;
  index: number;
  layer: PreparedLayer;
  lattice: Lattice;
  range: [number, number, number, number];
  level: number;
  halfLevel: number;
  spacing: number;
  across: number;
  /** the least of its distance to its edge over the grid (see `footprintEdgeDistance`) */
  clearance: number;
};

// A layer's resolution as it ranks: its spacing's log2 in sixteenths, so two grids alike but
// for rounding rank alike.
const spacingRank = (spacing: number) =>
  Number.isFinite(spacing) ? Math.round(Math.log2(spacing) * 16) : Infinity;

/**
 * The order layers win in, the winner first: the higher `priority`, then the finer, then
 * the later in the list.
 */
function byPrecedence(a: PlacedLayer, b: PlacedLayer): number {
  const priority = (b.spec.priority ?? 0) - (a.spec.priority ?? 0);
  if (priority !== 0) return priority;
  const ra = spacingRank(a.layer.spacing);
  const rb = spacingRank(b.layer.spacing);
  if (ra !== rb) return ra < rb ? -1 : 1;
  return b.index - a.index;
}

/**
 * The least of a layer's distance to its edge (metres, on its coarse level) at the values
 * a bilinear read over `range` (its grid's columns and rows, fractional) takes: no point
 * there lies nearer its edge.
 */
function footprintEdgeDistance(
  edge: ReliefLayerEdge,
  range: [number, number, number, number],
): number {
  const [w, h] = edge.size;
  const wrap = edge.wrap ?? 0;
  const [i0, j0] = reliefNodeToLevel(edge.level, range[0], range[1]);
  const [i1, j1] = reliefNodeToLevel(edge.level, range[2], range[3]);
  const clampI = (i: number) => Math.min(Math.max(i, 0), w - 1);
  const first = wrap ? Math.floor(i0) : clampI(Math.floor(i0));
  const last = wrap
    ? Math.min(Math.ceil(i1), first + w - 1)
    : clampI(Math.ceil(i1));
  let least = Infinity;
  for (
    let j = Math.min(Math.max(Math.floor(j0), 0), h - 1);
    j <= Math.min(Math.max(Math.ceil(j1), 0), h - 1);
    j++
  ) {
    for (let k = first; k <= last; k++) {
      const i = wrap ? ((k % w) + w) % w : k;
      least = Math.min(least, edge.distance[j * w + i]);
    }
  }
  return least;
}

/**
 * Whether a window holds data at every value between its level's columns `i0`–`i1` and rows
 * `j0`–`j1` (inclusive), all of which it reaches: a bilinear read anywhere between them
 * takes data alone.
 */
function windowHolds(
  window: LevelWindow,
  i0: number,
  j0: number,
  i1: number,
  j1: number,
  wrap: number,
): boolean {
  if (window.j0 > j0 || window.j0 + window.height - 1 < j1) return false;
  if (!wrap && (window.i0 > i0 || window.i0 + window.width - 1 < i1))
    return false;
  const { values, width } = window;
  for (let j = j0 - window.j0; j <= j1 - window.j0; j++)
    for (let i = i0 - window.i0; i <= i1 - window.i0; i++) {
      // Round the Earth a window holds its columns side by side from its first.
      const at = j * width + (((i % width) + width) % width);
      if (!(values[at] === values[at])) return false;
    }
  return true;
}

/**
 * Whether a layer's feather leaves all of it to every point of a grid it covers (its data
 * throughout): at every node and with `halves` every point half a cell apart — where its
 * edge distance, read coarse over the grid, cannot tell.
 */
function featherClears(
  lattice: Lattice,
  weightAt: LayerRead['weightAt'],
  nodesU: number,
  nodesV: number,
  halves: boolean,
): boolean {
  const node = new Float64Array(2);
  const steps = halves ? 2 : 1;
  for (let v = 0; v <= (nodesV - 1) * steps; v++) {
    for (let u = 0; u <= (nodesU - 1) * steps; u++) {
      lattice.node(u / steps, v / steps, node);
      if (weightAt(node[0], node[1], 1) < 1 - 1e-6) return false;
    }
  }
  return true;
}

/**
 * The layers of `source` over a grid of `nodesU` x `nodesV` points, lying in `space` (a
 * frame's X/Z, or longitude and latitude with null), each projected onto it with the
 * windows it is read from: at the coarsest of its levels no coarser than the grid's finer
 * spacing (`cellU` metres between its columns, `cellV` between its rows), and with
 * `halves` the level under it too (`halfLevel`; else the same). With `bound`, how far each
 * layer's data may lie off `halfLevel`'s surface (default: with `halves`). In the order
 * they merge, the winner last (see {@link ReliefLayer.priority}); none that lies under one
 * covering the grid wholly, which would not show anywhere on it (read only where the one
 * over it turns out not to).
 */
async function readReliefLayers(
  reader: ReliefReader,
  source: ReliefLayersSource,
  space: GeoFrame | null,
  point: GridPoint,
  nodesU: number,
  nodesV: number,
  cellU: number,
  cellV: number,
  halves: boolean,
  bound = halves,
): Promise<LayerRead[]> {
  const cell = Math.min(cellU, cellV);
  const placed = await Promise.all(
    source.layers.map(async (spec, index): Promise<PlacedLayer | null> => {
      const layer = await reader.layer(spec.id, space);
      if (!layer) return null;
      const { meta } = layer;
      const lattice = new Lattice(layer.toNode, point, nodesU, nodesV);
      const range = lattice.range;
      if (!range) return null;
      const [nx, ny] = meta.grid.size;
      // Round the Earth, every column lies on the layer.
      if (
        range[3] < -1 ||
        range[1] > ny ||
        (!layer.wrap && (range[2] < -1 || range[0] > nx))
      )
        return null;

      // The layer's nodes per metre along its finer axis, at the grid's middle.
      const at = new Float64Array(2);
      const midU = (nodesU - 1) / 2;
      const midV = (nodesV - 1) / 2;
      lattice.node(midU, midV, at);
      const [c0, r0] = at;
      lattice.node(midU + 1, midV, at);
      const dcx = (at[0] - c0) / cellU;
      const drx = (at[1] - r0) / cellU;
      lattice.node(midU, midV + 1, at);
      const dcz = (at[0] - c0) / cellV;
      const drz = (at[1] - r0) / cellV;
      const perCol = Math.hypot(dcx, dcz);
      const perRow = Math.hypot(drx, drz);
      const spacing = 1 / Math.max(perCol, perRow, 1e-12 / cell);
      const across = Math.max(
        Math.hypot(dcx, drx) * cellU,
        Math.hypot(dcz, drz) * cellV,
      );
      const level = Math.min(
        Math.max(Math.floor(Math.log2(cell / spacing)), 0),
        layer.maxLevel,
      );
      const halfLevel = halves ? Math.max(level - 1, 0) : level;
      return {
        spec,
        index,
        layer,
        lattice,
        range,
        level,
        halfLevel,
        spacing,
        across,
        clearance: footprintEdgeDistance(layer.edge, range),
      };
    }),
  );
  const ranked = placed
    .filter((p): p is PlacedLayer => p !== null)
    .sort(byPrecedence);

  const readLayer = async (p: PlacedLayer): Promise<LayerRead | null> => {
    const { layer, range } = p;
    // The values of `atLevel` the grid reads, and one round them.
    const span = (atLevel: number) => {
      const [i0, j0] = reliefNodeToLevel(atLevel, range[0], range[1]);
      const [i1, j1] = reliefNodeToLevel(atLevel, range[2], range[3]);
      return [
        Math.floor(i0) - 1,
        Math.floor(j0) - 1,
        Math.ceil(i1) + 1,
        Math.ceil(j1) + 1,
      ] as const;
    };
    const read = (atLevel: number) => {
      const [i0, j0, i1, j1] = span(atLevel);
      return reader.window(
        layer.meta.id,
        layer.meta,
        atLevel,
        i0,
        j0,
        i1,
        j1,
        layer.wrap,
      );
    };
    const [window, halfWindow] = await Promise.all([
      read(p.level),
      p.halfLevel === p.level ? null : read(p.halfLevel),
    ]);
    if (!window) return null;
    const feather = p.spec.feather ?? 0;
    // Its feather does not reach the grid: a point gets as much as its data covers it.
    const clear = feather <= 0 || p.clearance >= feather;
    // The values a bilinear read over the grid takes: the margin of one read round them never.
    const holds = (atLevel: number, at: LevelWindow) => {
      const [i0, j0, i1, j1] = span(atLevel);
      return windowHolds(at, i0 + 1, j0 + 1, i1 - 1, j1 - 1, layer.wrap);
    };
    const weightAt = clear
      ? (_col: number, _row: number, coverage: number) => coverage
      : reliefLayerWeight(layer.edge, feather);
    const covers =
      p.lattice.complete &&
      holds(p.level, window) &&
      (!halfWindow || holds(p.halfLevel, halfWindow)) &&
      (clear ||
        featherClears(p.lattice, weightAt, nodesU, nodesV, !!halfWindow));
    return {
      index: p.index,
      lattice: p.lattice,
      level: p.level,
      halfLevel: p.halfLevel,
      window,
      halfWindow: halfWindow ?? window,
      detail:
        bound && layer.detail
          ? footprintDetail(layer.detail, p.halfLevel, range, layer.wrap)
          : 0,
      data:
        windowRange(window) ??
        (layer.detail
          ? footprintRange(layer.detail, p.level, range, layer.wrap)
          : null),
      spacing: p.spacing,
      across: p.across,
      weightAt,
      covers,
    };
  };

  // The first layer whose data, by its edge distance, lies over all of the grid past its
  // feather is likely to cover it: it and those over it are read together, the rest only
  // if none of them does after all (a hole finer than the edge distance's level, say).
  const likely = ranked.findIndex(
    p => p.clearance > 0 && p.clearance >= (p.spec.feather ?? 0),
  );
  const first = likely < 0 ? ranked.length : likely + 1;
  const reads = await Promise.all(ranked.slice(0, first).map(readLayer));
  let cover = reads.findIndex(read => read !== null && read.covers);
  if (cover < 0 && first < ranked.length) {
    const rest = await Promise.all(ranked.slice(first).map(readLayer));
    for (const read of rest) {
      reads.push(read);
      if (read && read.covers) {
        cover = reads.length - 1;
        break;
      }
    }
  }
  return reads
    .slice(0, cover < 0 ? reads.length : cover + 1)
    .filter((read): read is LayerRead => read !== null)
    .reverse();
}

/**
 * Per node of a grid, the slope its height takes from the layers read finer than their own
 * values (`LayerRead.across` under 1), per node along its columns (`u`) and its rows (`v`),
 * merged as the heights are; and how much of the height they gave (`own`): the rest of the
 * slope is taken from the merged heights.
 */
type GridSlopes = { u: Float32Array; v: Float32Array; own: Float32Array };

/**
 * Merge one layer onto a grid's `heights` (`nodesU` per row): eased toward the layer by
 * how much of it each node gets. With `layers`, a node more than half the layer's takes
 * its id (1 + its index). With `slopes`, a layer read finer than its own values gives its
 * own slope there ({@link LevelWindow.slope}), eased in alike. Returns how many nodes it gave
 * anything, and how many it gave all of theirs.
 */
function mergeReliefLayer(
  read: LayerRead,
  heights: Float32Array,
  nodesU: number,
  nodesV: number,
  layers?: Uint8Array,
  slopes?: GridSlopes,
): [number, number] {
  const { index, lattice, level, window, weightAt } = read;
  const node = new Float64Array(2);
  const sample = new Float64Array(2);
  const slope = new Float64Array(2);
  const along = new Float64Array(4);
  // reliefNodeToLevel, without a pair per node.
  const step = 2 ** level;
  const half = (step - 1) / 2;
  const finer = !!slopes && read.across < 1;
  let gives = 0;
  let whole = 0;
  for (let v = 0; v < nodesV; v++) {
    for (let u = 0; u < nodesU; u++) {
      lattice.node(u, v, node);
      if (!(node[0] === node[0])) continue;
      const col = (node[0] - half) / step;
      const row = (node[1] - half) / step;
      window.sample(col, row, sample);
      const weight = weightAt(node[0], node[1], sample[1]);
      if (weight <= 0) continue;
      gives++;
      if (weight >= 1) whole++;
      const k = v * nodesU + u;
      heights[k] += (sample[0] - heights[k]) * weight;
      if (layers && weight > 0.5) layers[k] = index + 1;
      if (!slopes) continue;
      const keep = 1 - weight;
      slopes.u[k] *= keep;
      slopes.v[k] *= keep;
      slopes.own[k] *= keep;
      if (!finer || !window.slope(col, row, slope)) continue;
      lattice.along(u, v, along);
      slopes.u[k] +=
        (weight * (slope[0] * along[0] + slope[1] * along[1])) / step;
      slopes.v[k] +=
        (weight * (slope[0] * along[2] + slope[1] * along[3])) / step;
      slopes.own[k] += weight;
    }
  }
  return [gives, whole];
}

// The lowest and highest data in a window, or null where it holds none.
function windowRange(window: LevelWindow): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const value of window.values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? [min, max] : null;
}

/**
 * A regular grid in the scene: node (`col`, `row`) lies at `origin + col × u + row × v`,
 * scene X/Z.
 *
 * @group Geometries
 */
export type ReliefSampleGrid = {
  origin: Vec2;
  /** from one column to the next */
  u: Vec2;
  /** from one row to the next */
  v: Vec2;
  /** columns and rows */
  size: [number, number];
};

/**
 * A relief merged onto any regular grid in the scene, as its tiles are: each layer read
 * at the coarsest of its levels no coarser than the grid's spacing, faded in over its
 * `feather` from where its data ends, and merged over the base in turn, the finest last
 * (see `ReliefLayer.priority`). Row by row,
 * metres above mean sea level. See documents/tiles.md, "Sampling the same ground
 * elsewhere".
 *
 * @group Geometries
 */
export async function sampleReliefSource(
  reader: ReliefReader,
  source: ReliefTileSource,
  grid: ReliefSampleGrid,
): Promise<Float32Array> {
  const [nodesU, nodesV] = grid.size;
  const [ox, oz] = grid.origin;
  const [ux, uz] = grid.u;
  const [vx, vz] = grid.v;
  const point: GridPoint = (a, b) => [
    ox + a * ux + b * vx,
    oz + a * uz + b * vz,
  ];
  const cell = Math.min(Math.hypot(ux, uz), Math.hypot(vx, vz));
  const heights = new Float32Array(nodesU * nodesV).fill(source.base);
  const reads = await readReliefLayers(
    reader,
    source,
    source.frame,
    point,
    nodesU,
    nodesV,
    cell,
    cell,
    false,
  );
  for (const read of reads) mergeReliefLayer(read, heights, nodesU, nodesV);
  return heights;
}

/**
 * The height of a built relief tile at scene X/Z (`x`, `z`), in metres above mean sea
 * level: bilinear between its nodes, as the relief is shaded. A point off the tile takes
 * its nearest edge.
 *
 * @param rootSize the quadtree's roots' width, as the tile was built with
 *
 * @group Geometries
 */
export function reliefTileHeightAt(
  tile: ReliefTile,
  x: number,
  z: number,
  rootSize = TILE_ROOT_SIZE,
): number {
  const [minX, minZ, size] = tileSquare(tile.key, rootSize);
  return tileHeightAt(tile, (x - minX) / size, (z - minZ) / size);
}

/**
 * The height of a built geographic relief tile (`buildGeoReliefTile`) at `longitude`,
 * `latitude` (degrees), in metres above mean sea level: bilinear between its nodes, as the
 * relief is shaded, or with `drawn` on the triangles it is drawn with. A point off the tile
 * takes its nearest edge.
 *
 * @group Geometries
 */
export function geoReliefTileHeightAt(
  tile: ReliefTile,
  longitude: number,
  latitude: number,
  drawn = false,
): number {
  const [west, north, span] = geoTileRegion(tile.key);
  const east = ((((longitude - west + 180) % 360) + 360) % 360) - 180;
  return tileHeightAt(tile, east / span, (north - latitude) / span, drawn);
}

/**
 * Heights on a grid of longitude and latitude (see {@link geoReliefTileGrid}): row by row
 * south from its north-west node, column by column east, `step` degrees apart.
 *
 * @group Geometries
 */
export type GeoReliefGrid = {
  /** `columns × rows` heights, metres above mean sea level */
  heights: Float32Array;
  columns: number;
  rows: number;
  /** the north-west node's longitude and latitude, degrees */
  west: number;
  north: number;
  /** degrees between nodes, along both */
  step: number;
  /** the lowest and highest of its heights */
  min: number;
  max: number;
};

/**
 * Geographic relief tiles of one `depth` (`buildGeoReliefTile`, `cells` along each side)
 * stitched into one {@link GeoReliefGrid} of their nodes: `tileColumns × tileRows` tiles from
 * column `firstColumn` and row `firstRow` (`geoTileRegion`'s), the columns wrapping round the
 * Earth. Where two tiles meet their edge's nodes are taken once; a tile `tileAt` has none
 * of leaves `fill` under it.
 *
 * @group Geometries
 */
export function geoReliefTileGrid(
  tileAt: (key: number) => ReliefTile | null | undefined,
  depth: number,
  firstColumn: number,
  tileColumns: number,
  firstRow: number,
  tileRows: number,
  cells: number,
  fill = 0,
): GeoReliefGrid {
  const columns = tileColumns * cells + 1;
  const rows = tileRows * cells + 1;
  const heights = new Float32Array(columns * rows).fill(fill);
  const around = 2 ** (depth + 1);
  const nodes = cells + 3;
  for (let r = 0; r < tileRows; r++) {
    for (let c = 0; c < tileColumns; c++) {
      const i = (((firstColumn + c) % around) + around) % around;
      const tile = tileAt(tileKey(depth, i, firstRow + r));
      if (!tile) continue;
      if (tile.cells !== cells)
        throw new Error(
          `geoReliefTileGrid: a tile of ${tile.cells} cells, not ${cells}`,
        );
      for (let j = 0; j <= cells; j++) {
        const from = (1 + j) * nodes + 1;
        const to = (r * cells + j) * columns + c * cells;
        heights.set(tile.heights.subarray(from, from + cells + 1), to);
      }
    }
  }
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < heights.length; k++) {
    const h = heights[k];
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const [west, north, span] = geoTileRegion(tileKey(depth, 0, firstRow));
  return {
    heights,
    columns,
    rows,
    west: west + firstColumn * span,
    north,
    step: span / cells,
    min,
    max,
  };
}

/**
 * The tiles a {@link GeoReliefGrid} is stitched from (see {@link buildGeoReliefTileGrid}):
 * `tileColumns × tileRows` geographic tiles of `depth` from column `firstColumn` and row
 * `firstRow` (`geoTileRegion`'s), the columns wrapping round the Earth.
 *
 * @group Geometries
 */
export type GeoReliefGridRequest = {
  depth: number;
  firstColumn: number;
  tileColumns: number;
  firstRow: number;
  tileRows: number;
};

/**
 * The {@link GeoReliefGrid} of a relief's geographic tiles, built where its tiles are (a
 * generator's worker): each tile's heights alone (`buildGeoReliefTile`), stitched by
 * {@link geoReliefTileGrid}. A tile that fails to build is left out, its nodes the fill (0).
 *
 * @group Geometries
 */
export async function buildGeoReliefTileGrid(
  reader: ReliefReader,
  source: ReliefLayersSource,
  request: GeoReliefGridRequest,
  cells = RELIEF_TILE_CELLS,
): Promise<GeoReliefGrid> {
  const { depth, firstColumn, tileColumns, firstRow, tileRows } = request;
  const around = 2 ** (depth + 1);
  const keys: number[] = [];
  for (let r = 0; r < tileRows; r++)
    for (let c = 0; c < tileColumns; c++)
      keys.push(
        tileKey(
          depth,
          (((firstColumn + c) % around) + around) % around,
          firstRow + r,
        ),
      );
  const tiles = new Map<number, ReliefTile>();
  await Promise.all(
    keys.map(key =>
      buildGeoReliefTile(reader, source, key, cells, true).then(
        tile => void tiles.set(key, tile),
        () => undefined,
      ),
    ),
  );
  return geoReliefTileGrid(
    key => tiles.get(key),
    depth,
    firstColumn,
    tileColumns,
    firstRow,
    tileRows,
    cells,
  );
}

/**
 * The cells a relief tile is drawn with along its side: its own over its `detail`.
 *
 * @group Geometries
 */
export function reliefTileDrawnCells(tile: ReliefTile): number {
  return tile.cells / (tile.detail ?? 1);
}

/**
 * A relief tile's height at node (`i`, `j`) of the patch it is drawn with (see
 * {@link reliefTileDrawnCells}): every `detail`-th of its own.
 *
 * @group Geometries
 */
export function reliefTileDrawnNode(
  tile: ReliefTile,
): (i: number, j: number) => number {
  const { heights } = tile;
  const nodes = tile.cells + 3;
  const step = tile.detail ?? 1;
  return (i, j) => heights[(1 + j * step) * nodes + 1 + i * step];
}

// A tile's height at (`u`, `v`), its own nodes from 0 to 1 along each side, clamped:
// bilinear between its nodes, or `drawn` on the triangles it is drawn with (a node every
// `detail` of its own), whose diagonals run from (i + 1, j) to (i, j + 1).
function tileHeightAt(
  tile: ReliefTile,
  fu0: number,
  fv0: number,
  drawn = false,
): number {
  const { heights } = tile;
  const step = drawn ? (tile.detail ?? 1) : 1;
  const cells = tile.cells / step;
  const nodes = tile.cells + 3;
  const u = Math.min(Math.max(fu0 * cells, 0), cells);
  const v = Math.min(Math.max(fv0 * cells, 0), cells);
  const i = Math.min(Math.floor(u), cells - 1);
  const j = Math.min(Math.floor(v), cells - 1);
  const fu = u - i;
  const fv = v - j;
  // Node (i, j), past the border of one.
  const k = (1 + j * step) * nodes + 1 + i * step;
  const h00 = heights[k];
  const h10 = heights[k + step];
  const h01 = heights[k + step * nodes];
  const h11 = heights[k + step * nodes + step];
  if (drawn)
    return fu + fv <= 1
      ? h00 + fu * (h10 - h00) + fv * (h01 - h00)
      : h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
  return (
    (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv
  );
}

/**
 * Build one tile of a relief: each layer of `source` projected onto the tile's nodes and
 * read at the coarsest of its levels no coarser than the tile's cells, faded in over its
 * `feather` from where its data ends, and merged over the base in turn, the finest last
 * (see `ReliefLayer.priority`); a layer under one that covers the tile wholly is not
 * read. See documents/tiles.md, "Relief tiles".
 *
 * @param key the tile (see `tileKey`)
 * @param cells cells along the tile's side
 * @param rootSize the quadtree's roots' width
 * @param detail its nodes per cell of the patch it is drawn with (see `ReliefTile.detail`)
 *
 * @group Geometries
 */
export async function buildReliefTile(
  reader: ReliefReader,
  source: ReliefTileSource,
  key: number,
  cells = RELIEF_TILE_CELLS,
  rootSize = TILE_ROOT_SIZE,
  detail = 1,
): Promise<ReliefTile> {
  const [minX, minZ, size] = tileSquare(key, rootSize);
  const cell = size / cells;
  return buildTile(
    reader,
    source,
    key,
    cells,
    {
      space: source.frame,
      point: (u, v) => [minX + (u - 1) * cell, minZ + (v - 1) * cell],
      cellU: () => cell,
      cellV: cell,
    },
    false,
    detail,
  );
}

/**
 * Build one tile of a relief on the geographic quadtree (see `geoTileRegion`): as
 * {@link buildReliefTile}, its nodes on a grid of longitude and latitude, column by column
 * east and row by row south from its north-west corner. Its normals' X and Z are east and
 * south where each node lies, and its error and cells are in metres: a tile is the same
 * whatever frame the scene is drawn in. See documents/world.md, step 6.
 *
 * @param key the tile (see `geoTileKeyAt`)
 * @param cells cells along the tile's side
 * @param heightsOnly only its heights, lowest and highest (and `leaf`, `edge`): no normals
 * (none), and no error (0), which take most of the work. For what samples the ground
 * without drawing it.
 * @param detail its nodes per cell of the patch it is drawn with (see `ReliefTile.detail`):
 * `cells` is a multiple of it
 *
 * @group Geometries
 */
export async function buildGeoReliefTile(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
  cells = RELIEF_TILE_CELLS,
  heightsOnly = false,
  detail = 1,
): Promise<ReliefTile> {
  const [west, north, span] = geoTileRegion(key);
  const step = span / cells;
  const latitudeAt = (v: number) =>
    Math.min(Math.max(north - (v - 1) * step, -90), 90);
  const [meridian] = ellipsoidRadii(north - span / 2);
  const cellV = step * DEG * meridian;
  const tile = await buildTile(
    reader,
    source,
    key,
    cells,
    {
      space: null,
      point: (u, v) => [west + (u - 1) * step, latitudeAt(v)],
      cellU: v => {
        const latitude = latitudeAt(v);
        const [, across] = ellipsoidRadii(latitude);
        // At a pole a row is a point: kept a sliver wide, so its slopes stay finite.
        return Math.max(
          step * DEG * across * Math.cos(latitude * DEG),
          cellV * 1e-3,
        );
      },
      cellV,
    },
    heightsOnly,
    detail,
  );
  if (heightsOnly) return tile;
  // The layers over it finer than its own nodes (along a meridian, the finer way at most
  // latitudes): what its descendants may be split for.
  const spans: ReliefTileSpan[] = [];
  const layers = await Promise.all(
    source.layers.map(({ id }) => reader.layer(id, null)),
  );
  for (let index = 0; index < layers.length; index++) {
    const layer = layers[index];
    if (!layer?.bounds || !(layer.spacing < cellV)) continue;
    const [w, s, e, n] = layer.bounds;
    if (w >= west + span || e <= west || s >= north || n <= north - span)
      continue;
    spans.push({ bounds: [w, s, e, n], spacing: layer.spacing, layer: index });
  }
  tile.spans = spans;
  return tile;
}

/**
 * What a geographic tile not built yet (`key`) is likely to be, from `from`, an ancestor of it
 * built with its layers' `spans`, read over `key`'s square: its heights within those of
 * `from`'s nodes there, widened by `from`'s error; an error 2^1.4 smaller each level down
 * (the median measured);
 * whether finer data lies under it than it would be drawn with (`leaf`) or would shade
 * (`sharp`), by the layers over it that gave `from`'s nodes there; whether a layer's edge crosses it (`edge`: more than
 * one layer gave `from`'s nodes there, or a layer's bounds cross it); and whether the sea's
 * level does (`coast`: `from`'s nodes there, as they are, lie either side of it). Null
 * without `spans` (a tile from before they were told).
 *
 * Where it may be wrong, it guesses a tile split less, not more: a tile split by a guess
 * stays split while the guess holds (`selectQuadtreeTiles`'s `guessed`), whereas one that
 * splits on once in only takes a level longer to settle. So a finer layer's coast between
 * `from`'s nodes is not guessed (measured over the Jæren coast: guessing it from the range
 * widened by `from`'s error left 236 tiles drawn after a cold start, not 141).
 *
 * @group Geometries
 */
export function guessGeoReliefTile(
  from: ReliefTile,
  key: number,
):
  | (Pick<ReliefTile, 'min' | 'max' | 'error' | 'leaf' | 'sharp' | 'edge'> & {
      coast: boolean;
    })
  | null {
  if (!from.spans) return null;
  const levels = tileDepth(key) - tileDepth(from.key);
  const [west, north, span] = geoTileRegion(key);
  const [fromWest, fromNorth, fromSpan] = geoTileRegion(from.key);
  // Its square in `from`'s nodes, and the nodes on and around it.
  const cells = from.cells;
  const east = ((((west - fromWest + 180) % 360) + 360) % 360) - 180;
  const u0 = (east / fromSpan) * cells;
  const v0 = ((fromNorth - north) / fromSpan) * cells;
  const across = (span / fromSpan) * cells;
  const i0 = Math.max(Math.floor(u0), 0);
  const i1 = Math.min(Math.ceil(u0 + across), cells);
  const j0 = Math.max(Math.floor(v0), 0);
  const j1 = Math.min(Math.ceil(v0 + across), cells);
  const stride = cells + 3;
  let low = Infinity;
  let high = -Infinity;
  let layer = -1;
  let layers = false;
  // The layers that gave `from`'s nodes there (bit 1 + index; past 30, all).
  let gave = from.layers.length > 0 ? 0 : -1;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const at = (j + 1) * stride + i + 1;
      const height = from.heights[at];
      if (height < low) low = height;
      if (height > high) high = height;
      if (from.layers.length > 0) {
        const id = from.layers[at];
        if (layer < 0) layer = id;
        else if (id !== layer) layers = true;
        gave |= id < 31 ? 1 << id : -1;
      }
    }
  }
  if (low > high) {
    low = from.min;
    high = from.max;
  }
  const min = low - from.error;
  const max = high + from.error;
  // The error falls by 2^ERROR_FALL a level down: the median of the tiles built over the
  // Jæren coast (2^0.36 to 2^3.6 between the 10th and the 90th percentile).
  const error = from.error / 2 ** (ERROR_FALL * levels);
  const south = north - span;
  const crossed = from.spans.some(
    ({ bounds }) =>
      bounds[0] < west + span &&
      bounds[2] > west &&
      bounds[1] < north &&
      bounds[3] > south &&
      (bounds[0] > west ||
        bounds[2] < west + span ||
        bounds[1] > south ||
        bounds[3] < north),
  );
  const edge = layers || crossed;
  const coast = low < 0 && high > 0;
  if (from.leaf)
    return { min, max, error, leaf: true, sharp: true, edge, coast };
  const [meridian] = ellipsoidRadii(north - span / 2);
  // Its own nodes' spacing along a meridian, and its patch's.
  const cell = (span / from.cells) * DEG * meridian;
  const drawn = cell * (from.detail ?? 1);
  // The finest layer over it that gave some of `from`'s nodes there: one whose bounds hold
  // it but whose data does not (a sea's over land) splits nothing. A layer only a few of
  // `from`'s cells wide may give no node at all: it counts wherever it lies.
  const few = (4 * fromSpan) / cells;
  let finest = Infinity;
  for (const { bounds, spacing, layer: index } of from.spans) {
    if (bounds[0] >= west + span || bounds[2] <= west) continue;
    if (bounds[1] >= north || bounds[3] <= south) continue;
    const small = bounds[2] - bounds[0] < few || bounds[3] - bounds[1] < few;
    const given =
      index === undefined || index >= 30 || (gave & (1 << (index + 1))) !== 0;
    if (small || given) finest = Math.min(finest, spacing);
  }
  return {
    min,
    max,
    error,
    leaf: !(finest < FINER * drawn),
    sharp: !(finest < FINER * cell),
    edge,
    coast,
  };
}

/** Where a tile's nodes lie, and how far apart, for `buildTile`. */
type TileGrid = {
  /** the frame its points are in, or null for longitude and latitude */
  space: GeoFrame | null;
  point: GridPoint;
  /** metres between its columns along row `v` (fractional) */
  cellU: (v: number) => number;
  /** metres between its rows */
  cellV: number;
};

async function buildTile(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
  cells: number,
  grid: TileGrid,
  heightsOnly = false,
  detail = 1,
): Promise<ReliefTile> {
  // The tile's nodes and a border of one around them.
  const nodes = cells + 3;
  // Its error is measured where the data lies off the triangles it is drawn with: drawn a
  // node every one of its own, at its half-cell points (the nodes and the midpoints between
  // them, without the border), read a level finer; else at its own nodes, which lie between
  // the triangles' (their data finer still bounded by its layers' detail).
  const halved = !heightsOnly && detail === 1;
  const fine = halved ? 2 * cells + 1 : 0;
  const heights = new Float32Array(nodes * nodes).fill(source.base);
  const halves = new Float64Array(fine * fine).fill(source.base);
  const layers = new Uint8Array(nodes * nodes);
  let leaf = true;
  let sharp = true;
  let edge = false;
  const tileReads: ReliefTileRead[] = [];
  // The data of the layers that lie wholly between its nodes, lowest and highest.
  let betweenMin = Infinity;
  let betweenMax = -Infinity;

  const node = new Float64Array(2);
  const sample = new Float64Array(2);
  const midCellU = grid.cellU((nodes - 1) / 2);

  // Each layer's projection onto the tile, the level it is read at and its windows,
  // read all at once; merged in turn below.
  const reads = await readReliefLayers(
    reader,
    source,
    grid.space,
    grid.point,
    nodes,
    nodes,
    midCellU,
    grid.cellV,
    halved,
    !heightsOnly,
  );
  // Where a layer is read finer than its own values, the slope it gives (see the normals).
  const slopes: GridSlopes | undefined =
    !heightsOnly && reads.some(read => read.across < 1)
      ? {
          u: new Float32Array(nodes * nodes),
          v: new Float32Array(nodes * nodes),
          own: new Float32Array(nodes * nodes),
        }
      : undefined;

  for (const read of reads) {
    const { lattice, halfLevel, halfWindow, weightAt } = read;
    const halfStep = 2 ** halfLevel;
    const halfOffset = (halfStep - 1) / 2;
    const [gives, whole] = mergeReliefLayer(
      read,
      heights,
      nodes,
      nodes,
      layers,
      slopes,
    );
    for (let v = 0; v < fine; v++) {
      for (let u = 0; u < fine; u++) {
        lattice.node(1 + u / 2, 1 + v / 2, node);
        if (!(node[0] === node[0])) continue;
        halfWindow.sample(
          (node[0] - halfOffset) / halfStep,
          (node[1] - halfOffset) / halfStep,
          sample,
        );
        const weight = weightAt(node[0], node[1], sample[1]);
        if (weight <= 0) continue;
        const k = v * fine + u;
        halves[k] += (sample[0] - halves[k]) * weight;
      }
    }
    // A layer smaller than a cell may give no node at all: its data under the tile, not
    // what the nodes took, tells whether there is anything finer under the tile.
    const range = read.data;
    if (!range) continue;
    const crosses = range[0] < 0 && range[1] > 0;
    const finer = read.across * FINER > 1;
    const coast = !finer && read.across * COAST_CELLS > 1 && crosses;
    // As drawn, a cell `detail` of its own nodes wide: whether its children would draw more.
    const drawnAcross = read.across * detail;
    if (drawnAcross * FINER > 1 || (drawnAcross * COAST_CELLS > 1 && crosses))
      leaf = false;
    if (finer) {
      sharp = false;
      if (whole < nodes * nodes) edge = true;
      if (gives === 0) {
        // The window is averaged: its data may stray from it by the layer's detail.
        betweenMin = Math.min(betweenMin, range[0] - read.detail);
        betweenMax = Math.max(betweenMax, range[1] + read.detail);
      }
    } else if (coast) sharp = false;
    tileReads.push({
      layer: read.index,
      level: read.level,
      spacing: read.spacing,
      across: read.across,
      low: range[0],
      high: range[1],
      gave: gives,
      whole,
      finer,
      coast,
    });
  }

  // The tile's own nodes, and the gap at its half-cell points between the merged data and
  // the surface it is drawn with — its triangles, a node every `detail` of its own (their
  // diagonal runs from (i + 1, j) to (i, j + 1)) — or more where its layers hold detail
  // finer than those points read.
  let min = Infinity;
  let max = -Infinity;
  for (let v = 1; v <= cells + 1; v++) {
    for (let u = 1; u <= cells + 1; u++) {
      const h = heights[v * nodes + u];
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  let error = 0;
  for (const read of reads) error = Math.max(error, read.detail);
  if (betweenMin <= betweenMax)
    error = Math.max(error, betweenMax - min, max - betweenMin);
  const drawnCells = cells / detail;
  const span = 2 * detail;
  const at = (a: number, b: number) =>
    heights[(1 + b * detail) * nodes + 1 + a * detail];
  for (let v = 0; v < fine; v++) {
    const j = Math.min(Math.floor(v / span), drawnCells - 1);
    const fv = v / span - j;
    for (let u = 0; u < fine; u++) {
      const i = Math.min(Math.floor(u / span), drawnCells - 1);
      const fu = u / span - i;
      const h10 = at(i + 1, j);
      const h01 = at(i, j + 1);
      let surface: number;
      if (fu + fv <= 1) {
        const h00 = at(i, j);
        surface = h00 + fu * (h10 - h00) + fv * (h01 - h00);
      } else {
        const h11 = at(i + 1, j + 1);
        surface = h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
      }
      error = Math.max(error, Math.abs(halves[v * fine + u] - surface));
    }
  }
  if (!heightsOnly && detail > 1) {
    for (let v = 0; v <= cells; v++) {
      const j = Math.min(Math.floor(v / detail), drawnCells - 1);
      const fv = v / detail - j;
      for (let u = 0; u <= cells; u++) {
        const i = Math.min(Math.floor(u / detail), drawnCells - 1);
        const fu = u / detail - i;
        const h10 = at(i + 1, j);
        const h01 = at(i, j + 1);
        let surface: number;
        if (fu + fv <= 1) {
          const h00 = at(i, j);
          surface = h00 + fu * (h10 - h00) + fv * (h01 - h00);
        } else {
          const h11 = at(i + 1, j + 1);
          surface = h11 + (1 - fu) * (h01 - h11) + (1 - fv) * (h10 - h11);
        }
        const own = heights[(1 + v) * nodes + 1 + u];
        error = Math.max(error, Math.abs(own - surface));
      }
    }
  }

  // Each node's slope across its neighbours. Where its height came from a layer read finer
  // than its own values (detail over 1, at the deepest tiles), the layer's own slope there
  // instead, as a tile no finer than the data would be lit between its nodes (`slopes`): the
  // heights between its values are read bilinearly, so across each of its cells their slope
  // holds and at the cells' edges it turns at once, and taken a node apart the light showed
  // every data cell as a flat facet (until 2026-12-02). The layer's own slope is the same
  // for every tile, so two tiles meet without a seam.
  const normals = new Uint16Array(heightsOnly ? 0 : nodes * nodes * 2);
  for (let v = 0; v < (heightsOnly ? 0 : nodes); v++) {
    const v0 = Math.max(v - 1, 0);
    const v1 = Math.min(v + 1, nodes - 1);
    const cellU = grid.cellU(v);
    for (let u = 0; u < nodes; u++) {
      const u0 = Math.max(u - 1, 0);
      const u1 = Math.min(u + 1, nodes - 1);
      const i = v * nodes + u;
      const across =
        (heights[v * nodes + u1] - heights[v * nodes + u0]) / (u1 - u0);
      const down =
        (heights[v1 * nodes + u] - heights[v0 * nodes + u]) / (v1 - v0);
      const own = slopes ? slopes.own[i] : 0;
      const dx = ((slopes ? slopes.u[i] : 0) + (1 - own) * across) / cellU;
      const dz = ((slopes ? slopes.v[i] : 0) + (1 - own) * down) / grid.cellV;
      const length = Math.hypot(dx, 1, dz);
      const k = 2 * i;
      normals[k] = toHalfFloatBits(-dx / length);
      normals[k + 1] = toHalfFloatBits(-dz / length);
    }
  }

  return {
    key,
    cells,
    detail,
    heights,
    normals,
    layers,
    min,
    max,
    error: heightsOnly ? 0 : error,
    leaf,
    sharp,
    edge,
    reads: tileReads,
  };
}
