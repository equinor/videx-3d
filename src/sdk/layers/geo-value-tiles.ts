// Value layers' tiles (documents/working/heat-maps.md): a value field over the Earth — a grid's
// (`GeoGridLayer`) or one made from scattered points (`GeoPointHeatMap`) — as geographic tiles
// of two half floats a texel, so a shader interpolates the data rather than its colours and
// maps it through a colour ramp whose ends move without any tile made again.

import { geoTileRegionInto } from '../tiles/geo-tile-keys';
import { fromHalfFloatBits, toHalfFloatBits } from '../utils/half-float';

// ⚠️ Free of three.js: the tiles are built where the generators run.

/**
 * Texels along a value tile's side, its border of one all round aside.
 *
 * @group Layers
 */
export const GEO_VALUE_TILE_SIZE = 64;

/** Metres along a degree of a great circle (a sphere of 6371 km). */
const METRES_PER_DEGREE = 111194.93;

/**
 * Values on a regular grid of longitude and latitude — a sediment thickness, a heat flow, a
 * porosity map — its nodes `cell` degrees apart, the first at (`west`, `north`): `values` row
 * by row from the northern row, each from the west, NaN where there is none. The grid's value
 * between its nodes is bilinear; at its edges and next to a node with none, it fades.
 *
 * @group Layers
 */
export type GeoGrid = {
  /** the first node's longitude and latitude, degrees: its north-western one */
  west: number;
  /** The first node's latitude, in degrees. */
  north: number;
  /** degrees between nodes: one for both ways, or along longitude and along latitude */
  cell: number | readonly [number, number];
  /** nodes along a row (west to east) and along a column (north to south) */
  nx: number;
  /** Nodes along a column, from north to south. */
  ny: number;
  /** `nx` × `ny` values, row-major from the north; NaN where there is none */
  values: ArrayLike<number>;
};

/**
 * A value tile, as a geographic tile layer takes it (`GeoTileContent`): `(size + 2)²` texels
 * from the north-west, a border of one all round, two half floats each (`HalfFloatType` bits):
 * the value — mapped to 0…1 over the data's range — times its weight, and the weight. Filtered,
 * each part is interpolated alike, so their ratio is the weighted mean of the values about a
 * pixel and the weight how much data there is there. With an absolute aggregate (`'sum'`,
 * `'density'`: `geoPointsAbsolute`) the first is the value itself (scaled), the second the weight.
 *
 * @group Layers
 */
export type GeoValueTile = {
  key: number;
  /** its texels; empty where nothing lies on it */
  data: Uint16Array;
  /** nothing finer to see */
  leaf: boolean;
  /** nothing lies on it: it holds no slot */
  empty: boolean;
};

const region: [number, number, number] = [0, 0, 0];

// A grid's spacing: along longitude, along latitude.
function cellsOf(grid: GeoGrid): [number, number] {
  return typeof grid.cell === 'number'
    ? [grid.cell, grid.cell]
    : [grid.cell[0], grid.cell[1]];
}

/**
 * A grid's least and greatest value, NaN left out: the range a {@link geoGridTile} maps its
 * values over, and a value layer's ramp spans by default. [0, 0] where it has none.
 *
 * @group Layers
 */
export function geoGridRange(grid: GeoGrid): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  const { values } = grid;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value !== value) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return min <= max ? [min, max] : [0, 0];
}

/**
 * A key of what `numbers` hold, for a store of tiles made from them (`GeoTileLayerSource.key`):
 * the same numbers in the same order, the same key.
 *
 * @group Layers
 */
export function geoValueKey(
  ...numbers: (number | ArrayLike<number>)[]
): string {
  const value = new Float64Array(1);
  const words = new Uint32Array(value.buffer);
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  let count = 0;
  const add = (x: number) => {
    value[0] = x;
    for (let i = 0; i < 2; i++) {
      a = Math.imul(a ^ words[i], 16777619);
      b = Math.imul(b ^ words[i], 0x85ebca6b);
      b ^= b >>> 13;
    }
    count++;
  };
  for (const part of numbers) {
    if (typeof part === 'number') add(part);
    else {
      add(part.length);
      for (let i = 0; i < part.length; i++) add(part[i]);
    }
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}-${count}`;
}

// East of `west` to `longitude`, degrees, the short way round about the middle of a span
// `width` wide from `west`.
function eastOf(longitude: number, west: number, width: number): number {
  const d = longitude - (west + width / 2);
  return d - 360 * Math.round(d / 360) + width / 2;
}

/**
 * Whether the geographic tile `key` touches the grid, a cell more all round (where its values
 * fade out).
 *
 * @group Layers
 */
export function geoGridCovers(grid: GeoGrid, key: number): boolean {
  const [cx, cy] = cellsOf(grid);
  const [west, north, span] = geoTileRegionInto(key, region);
  const width = (grid.nx - 1) * cx;
  const height = (grid.ny - 1) * cy;
  if (north - span > grid.north + cy || north < grid.north - height - cy)
    return false;
  if (span >= 360 - width - 2 * cx) return true;
  // The tile's west side east of the grid's west, the short way round; a tile wider than the
  // way back may reach the grid round the other way, from its west.
  const x = eastOf(west, grid.west, width);
  return (x < width + cx && x + span > -cx) || x + span - 360 > -cx;
}

/**
 * Whether the tile `key`, `size` texels a side, is fine enough for a grid: its texels at most
 * half a cell. Nothing finer to see past it.
 *
 * @group Layers
 */
export function geoGridLeaf(grid: GeoGrid, key: number, size: number): boolean {
  const [cx, cy] = cellsOf(grid);
  const [, , span] = geoTileRegionInto(key, region);
  return span / size <= Math.min(cx, cy) / 2;
}

/**
 * The grid over the tile `key`, `size` texels a side and a border all round: each texel's value
 * between the nodes about it (bilinear; with `nearest`, the nearest node's), mapped to 0…1 over
 * `range` (the data's, `geoGridRange`), times its weight — the nodes about it with a value, by
 * their bilinear weights — and that weight. Empty where no texel has any.
 *
 * @group Layers
 */
export function geoGridTile(
  grid: GeoGrid,
  key: number,
  size: number,
  range: readonly [number, number],
  nearest = false,
): GeoValueTile {
  const { nx, ny, values } = grid;
  const [cx, cy] = cellsOf(grid);
  const [west, north, span] = geoTileRegionInto(key, region);
  const width = (nx - 1) * cx;
  const low = range[0];
  const scale = range[1] > range[0] ? 1 / (range[1] - range[0]) : 1;
  const n = size + 2;
  const data = new Uint16Array(n * n * 2);
  let any = false;
  // Each texel's middle: (i - 0.5) / size across the tile, the border at -0.5 and size + 0.5.
  for (let j = 0; j < n; j++) {
    const latitude = north - (span * (j - 0.5)) / size;
    const y = (grid.north - latitude) / cy;
    for (let i = 0; i < n; i++) {
      const longitude = west + (span * (i - 0.5)) / size;
      const x = eastOf(longitude, grid.west, width) / cx;
      let sum = 0;
      let weight = 0;
      if (nearest) {
        const a = Math.round(x);
        const b = Math.round(y);
        if (a >= 0 && a < nx && b >= 0 && b < ny) {
          const value = values[b * nx + a];
          if (value === value) {
            sum = (value - low) * scale;
            weight = 1;
          }
        }
      } else {
        const a = Math.floor(x);
        const b = Math.floor(y);
        const fx = x - a;
        const fy = y - b;
        for (let k = 0; k < 4; k++) {
          const u = a + (k & 1);
          const v = b + (k >> 1);
          if (u < 0 || u >= nx || v < 0 || v >= ny) continue;
          const value = values[v * nx + u];
          if (value !== value) continue;
          const w = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
          sum += w * (value - low) * scale;
          weight += w;
        }
      }
      if (weight > 0) any = true;
      const at = 2 * (j * n + i);
      data[at] = toHalfFloatBits(sum);
      data[at + 1] = toHalfFloatBits(weight);
    }
  }
  return {
    key,
    data: any ? data : new Uint16Array(0),
    leaf: geoGridLeaf(grid, key, size),
    empty: !any,
  };
}

/**
 * A value at a point on the Earth, for `GeoPointHeatMap`: a measurement where it was made.
 *
 * @group Layers
 */
export type GeoValuePoint = {
  /** WGS84 degrees. */
  longitude: number;
  /** WGS84 degrees. */
  latitude: number;
  /** What was measured there. */
  value: number;
};

/**
 * Points as a value layer's tiles are made from them, three numbers each: longitude, latitude,
 * value. Points with a value that is not finite are left out.
 *
 * @group Layers
 */
export function packGeoValuePoints(
  points: readonly GeoValuePoint[],
): Float64Array {
  const packed = new Float64Array(3 * points.length);
  let count = 0;
  for (const { longitude, latitude, value } of points) {
    if (
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(value)
    )
      continue;
    packed[3 * count] = longitude;
    packed[3 * count + 1] = latitude;
    packed[3 * count + 2] = value;
    count++;
  }
  return packed.slice(0, 3 * count);
}

/**
 * What each place gets from the points about it, each weighed by its kernel
 * ({@link GeoPointsKernelShape}):
 *
 * - `'mean'`: their values averaged by weight — a field of the value measured (a heat flow).
 * - `'sum'`: their values times their weights, summed (a production about each place).
 * - `'density'`: their weights summed, 1 at a lone point: how densely they lie.
 * - `'min'`, `'max'`, `'median'`, `'percentile'` (with `percentile`): of the values of the
 *   points in the kernel's core (weighing at least {@link GEO_POINTS_CORE}), weighted by it.
 * - `'nearest'`: the nearest point's value.
 *
 * `'mean'`, `'sum'` and `'density'` filter linearly between texels; the others are approximate
 * at a texel's scale, a little blocky up close, and a site entering the core steps them.
 *
 * @group Layers
 */
export type GeoPointsAggregate =
  | 'mean'
  | 'sum'
  | 'density'
  | 'min'
  | 'max'
  | 'median'
  | 'percentile'
  | 'nearest';

/**
 * How a point's weight falls off with distance, 1 at the point. Each as wide as the Gaussian of
 * σ = `radius` as drawn (the same variance along an axis: tapered to 5σ, that is 0.918σ), so a
 * change of shape keeps the spread:
 *
 * - `'gaussian'`: smooth, reaching on to 5σ, tapered to 0 there ({@link GEO_POINTS_REACH}).
 * - `'epanechnikov'`: 1 − d²/h², to h = 2.25σ.
 * - `'triangular'`: 1 − d/h, to h = 2.37σ.
 * - `'uniform'`: 1 to h = 1.84σ, none past it: a `'density'` counts the points within it.
 *
 * @group Layers
 */
export type GeoPointsKernelShape =
  | 'gaussian'
  | 'epanechnikov'
  | 'triangular'
  | 'uniform';

/**
 * How a value layer's tiles are made from points: the kernel's `radius` (metres, its σ: see
 * {@link GeoPointsKernelShape}), its `shape` (default `'gaussian'`), the `aggregate` each place
 * takes, and with `'percentile'` which (0–100: the value with that share of the weight at or
 * below it; default 50).
 *
 * @group Layers
 */
export type GeoPointsKernel = {
  /** How far a point reaches, in metres. */
  radius: number;
  /** What a place takes of the points about it. */
  aggregate: GeoPointsAggregate;
  /** How a point's weight falls with distance. */
  shape?: GeoPointsKernelShape;
  /** Which percentile, for `'percentile'`. */
  percentile?: number;
};

/**
 * Whether an aggregate's tiles hold the value itself (`'sum'`, `'density'`) rather than the
 * value times its weight (the others, a ratio the shader divides): a value layer decodes them so.
 *
 * @group Layers
 */
export function geoPointsAbsolute(aggregate: GeoPointsAggregate): boolean {
  return aggregate === 'sum' || aggregate === 'density';
}

/**
 * How far a Gaussian point reaches, in kernel widths: its weight falls to 0 there
 * (`geoPointsTile`). Far enough that its share of a mean is nothing by then, wherever the mean
 * is drawn: a mean is a ratio, and where every point's weight is small a point's share fell to 0
 * over a few kilometres at 3σ — a crease or a ridge in the field along its reach, a site's value
 * against its neighbours'.
 *
 * @group Layers
 */
export const GEO_POINTS_REACH = 5;

/**
 * The least weight a point has in the kernel's core, which `'min'`, `'max'`, `'median'` and
 * `'percentile'` take their values from: e⁻², a Gaussian's 2σ (1.9–2.1σ for the others).
 * Farther, a point would set a place's least or greatest value while it barely counts; where no
 * point is in the core, the nearest point's value.
 *
 * @group Layers
 */
export const GEO_POINTS_CORE = Math.exp(-2);

// How far each shape reaches, in σ: where its weight is 0. Each with the spread of the Gaussian
// as drawn, tapered to 5σ (0.9178σ along an axis): √6, √(20/3) and 2 times that.
const GAUSSIAN_SPREAD = 0.9178238;
const SHAPE_REACH: Record<GeoPointsKernelShape, number> = {
  gaussian: GEO_POINTS_REACH,
  epanechnikov: Math.sqrt(6) * GAUSSIAN_SPREAD,
  triangular: Math.sqrt(20 / 3) * GAUSSIAN_SPREAD,
  uniform: 2 * GAUSSIAN_SPREAD,
};

/**
 * How far a point reaches with a kernel `radius` metres wide of `shape`, metres: its weight is 0
 * past it.
 *
 * @group Layers
 */
export function geoPointsReach(
  radius: number,
  shape: GeoPointsKernelShape = 'gaussian',
): number {
  return SHAPE_REACH[shape] * radius;
}

// A Gaussian point's weight at `d2` (squared metres), its kernel's `inverse` −1 / 2σ²: tapered
// by (1 − d²/R²)² to 0 at R = GEO_POINTS_REACH σ, its slope 0 there too. Cut, it stepped to 0
// there; taken down to 0 but not flat there, the mean's slope kinked.
function gaussianWeight(d2: number, inverse: number): number {
  // −1 / 2σ² · R² = −GEO_POINTS_REACH² / 2: d²/R² from d² · inverse.
  const t = 1 - (d2 * inverse) / (-(GEO_POINTS_REACH * GEO_POINTS_REACH) / 2);
  return t > 0 ? Math.exp(d2 * inverse) * t * t : 0;
}

// A point's weight at `d2` squared metres off, for a kernel `radius` wide of `shape`.
function kernelWeightOf(
  shape: GeoPointsKernelShape,
  radius: number,
): (d2: number) => number {
  const reach2 = geoPointsReach(radius, shape) ** 2;
  switch (shape) {
    case 'epanechnikov':
      return d2 => (d2 < reach2 ? 1 - d2 / reach2 : 0);
    case 'triangular':
      return d2 => (d2 < reach2 ? 1 - Math.sqrt(d2 / reach2) : 0);
    case 'uniform':
      return d2 => (d2 < reach2 ? 1 : 0);
    default: {
      const inverse = -1 / (2 * radius * radius);
      return d2 => gaussianWeight(d2, inverse);
    }
  }
}

/**
 * A point's weight `distance` metres off, for a kernel `radius` metres wide of `shape`: 1 at the
 * point, 0 past {@link geoPointsReach}.
 *
 * @group Layers
 */
export function geoPointsWeight(
  shape: GeoPointsKernelShape,
  radius: number,
  distance: number,
): number {
  return kernelWeightOf(shape, radius)(distance * distance);
}

// Where `reach` metres reach each way at latitude `latitude`, in degrees of latitude and of longitude.
function reachDegrees(reach: number, latitude: number): [number, number] {
  const along = reach / METRES_PER_DEGREE;
  const cos = Math.max(
    Math.cos((Math.min(Math.abs(latitude), 89) * Math.PI) / 180),
    1e-3,
  );
  return [along, Math.min(along / cos, 180)];
}

/**
 * The kernel's σ, metres, a point layer's tile `key` (`size` texels a side) is made with: the
 * field averaged over each of its texels, as the eye sees it from where the tile is drawn — the
 * kernel `radius` wide widened by a texel's box, √(σ² + t²/12) for texels t metres along a
 * meridian. Up close (texels a tenth of σ) under 0.1 % wider; a coarse tile far out shows the
 * points blurred over its texels, not sampled between them, so the points are drawn however far
 * out.
 *
 * @group Layers
 */
export function geoPointsTileRadius(
  key: number,
  size: number,
  radius: number,
): number {
  const [, , span] = geoTileRegionInto(key, region);
  const texel = (span * METRES_PER_DEGREE) / size;
  return Math.sqrt(radius * radius + (texel * texel) / 12);
}

/**
 * Points, for finding those near a geographic tile: in cells of a degree, each tile's points
 * within reach of a kernel `radius` metres wide of `shape` (default `'gaussian'`), as widened
 * for a tile `size` texels a side ({@link geoPointsTileRadius}), found once and kept (the last
 * 4096).
 *
 * @group Layers
 */
export class GeoValuePointIndex {
  /** the points: longitude, latitude and value each (`packGeoValuePoints`) */
  readonly points: Float64Array;
  /** how wide a point's kernel is, metres (its σ) */
  readonly radius: number;
  /** its kernel's shape */
  readonly shape: GeoPointsKernelShape;
  /** texels along a tile's side */
  readonly size: number;
  private readonly cells = new Map<number, number[]>();
  private readonly found = new Map<number, Float64Array>();
  // At each point, the weights summed and the values times their weights summed (fieldRange).
  private sums: { density: number; low: number; high: number } | null = null;

  constructor(
    points: Float64Array,
    radius: number,
    shape: GeoPointsKernelShape = 'gaussian',
    size = GEO_VALUE_TILE_SIZE,
  ) {
    this.points = points;
    this.radius = radius;
    this.shape = shape;
    this.size = size;
    for (let p = 0; p < points.length / 3; p++) {
      const cell = cellOf(points[3 * p], points[3 * p + 1]);
      const list = this.cells.get(cell);
      if (list) list.push(p);
      else this.cells.set(cell, [p]);
    }
  }

  /** How many points it holds. */
  get count(): number {
    return this.points.length / 3;
  }

  /** The points within reach of the tile `key` (packed as {@link points}), its kernel widened for it ({@link geoPointsTileRadius}): kept, do not change it. */
  near(key: number): Float64Array {
    const kept = this.found.get(key);
    if (kept) return kept;
    const reach = geoPointsReach(
      geoPointsTileRadius(key, this.size, this.radius),
      this.shape,
    );
    const [west, north, span] = geoTileRegionInto(key, region);
    const south = north - span;
    const [dLat, dLon] = reachDegrees(
      reach,
      Math.max(Math.abs(north), Math.abs(south)),
    );
    const { points } = this;
    const picked: number[] = [];
    const take = (p: number) => {
      const latitude = points[3 * p + 1];
      if (latitude > north + dLat || latitude < south - dLat) return;
      const x = eastOf(points[3 * p], west, span);
      if (x < -dLon || x > span + dLon) return;
      picked.push(p);
    };
    const row0 = Math.max(Math.floor(south - dLat) + 90, 0);
    const row1 = Math.min(Math.floor(north + dLat) + 90, 180);
    const column0 = Math.floor(west - dLon);
    const columns = Math.min(Math.floor(west + span + dLon) - column0 + 1, 360);
    if (columns * (row1 - row0 + 1) > this.count)
      for (let p = 0; p < this.count; p++) take(p);
    else
      for (let row = row0; row <= row1; row++)
        for (let c = 0; c < columns; c++) {
          const list = this.cells.get(
            row * 360 + ((((column0 + c) % 360) + 360) % 360),
          );
          if (list) for (const p of list) take(p);
        }
    picked.sort((a, b) => a - b);
    const near = new Float64Array(3 * picked.length);
    let count = 0;
    for (let k = 0; k < picked.length; k++) {
      near.set(points.subarray(3 * picked[k], 3 * picked[k] + 3), 3 * count++);
    }
    const result = near.subarray(0, 3 * count);
    if (this.found.size >= 4096) this.found.clear();
    this.found.set(key, result);
    return result;
  }

  /** Whether any point reaches the tile `key`. */
  covers(key: number): boolean {
    return this.near(key).length > 0;
  }

  /**
   * The range a ramp spans by default for `aggregate`: a `'density'`'s from 0 to the densest
   * point's (the kernels summed at each point, the most of them), a `'sum'`'s from 0 (or below)
   * to the greatest at a point, the others' the points' least and greatest value
   * ({@link geoPointsRange}). Found once. Returns a new tuple.
   */
  fieldRange(aggregate: GeoPointsAggregate): [number, number] {
    if (!geoPointsAbsolute(aggregate)) return geoPointsRange(this.points);
    const sums = (this.sums ??= this.sumsAtPoints());
    return aggregate === 'density'
      ? [0, sums.density]
      : [Math.min(sums.low, 0), Math.max(sums.high, 0)];
  }

  // At each point, the kernels summed (the most of them), and the values times them summed (the
  // least and greatest): the field at its finest.
  private sumsAtPoints() {
    const { points } = this;
    const reach = geoPointsReach(this.radius, this.shape);
    const reach2 = reach * reach;
    const weightAt = kernelWeightOf(this.shape, this.radius);
    let density = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let p = 0; p < this.count; p++) {
      const longitude = points[3 * p];
      const latitude = points[3 * p + 1];
      const [dLat, dLon] = reachDegrees(reach, latitude);
      const metresEast =
        METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180);
      // Each cell of a degree within reach once: rows clamped at the poles, columns round.
      const row0 = Math.max(Math.floor(latitude - dLat) + 90, 0);
      const row1 = Math.min(Math.floor(latitude + dLat) + 90, 180);
      const column0 = Math.floor(longitude - dLon);
      const columns = Math.min(Math.floor(longitude + dLon) - column0 + 1, 360);
      let weight = 0;
      let sum = 0;
      for (let row = row0; row <= row1; row++)
        for (let c = 0; c < columns; c++) {
          const column = (((column0 + c) % 360) + 360) % 360;
          const list = this.cells.get(row * 360 + column);
          if (!list) continue;
          for (const q of list) {
            const dy = (points[3 * q + 1] - latitude) * METRES_PER_DEGREE;
            const dx = eastOf(points[3 * q], longitude, 0) * metresEast;
            const d2 = dx * dx + dy * dy;
            if (d2 > reach2) continue;
            const w = weightAt(d2);
            weight += w;
            sum += w * points[3 * q + 2];
          }
        }
      density = Math.max(density, weight);
      low = Math.min(low, sum);
      high = Math.max(high, sum);
    }
    return low <= high ? { density, low, high } : { density, low: 0, high: 0 };
  }
}
// The cell of a degree a point lies in.
function cellOf(longitude: number, latitude: number): number {
  const column = (((Math.floor(longitude) % 360) + 360) % 360) | 0;
  const row = Math.min(Math.max(Math.floor(latitude) + 90, 0), 180);
  return row * 360 + column;
}

/**
 * Whether the tile `key`, `size` texels a side, is fine enough for points with kernels `radius`
 * metres wide: its texels at most a tenth of it. Nothing finer to see past it.
 *
 * @group Layers
 */
export function geoPointsLeaf(
  key: number,
  size: number,
  radius: number,
): boolean {
  const [, , span] = geoTileRegionInto(key, region);
  return (span * METRES_PER_DEGREE) / size <= radius / 10;
}

/**
 * The points near the tile `key` (`GeoValuePointIndex.near`) as its texels, `size` a side and a
 * border all round, each place taking its `kernel.aggregate` of the points about it (see
 * {@link GeoPointsAggregate}), each weighed by its kernel: values mapped to 0…1 over `range`.
 * Ratios (`'mean'`, and the core's `'min'`, `'max'`, `'median'`, `'percentile'` and the
 * `'nearest'` point's) as the value times the weights summed, and the weights summed; `'sum'` as
 * the values (over `range`: give it [0, a scale]) times their weights summed, and `'density'` as
 * the weights summed, each with the weights summed (`geoPointsAbsolute`). Distances along the
 * sphere's surface, flattened about each texel (east by the cosine of its latitude).
 *
 * The kernel is widened for the tile's texels ({@link geoPointsTileRadius}), its weights scaled
 * by (σ / σ')² so each point's weight over the plane, and so a sum and a density, stays the same:
 * a lone point's peak is lower on a coarse tile, spread over its texels.
 *
 * @group Layers
 */
export function geoPointsTile(
  points: Float64Array,
  key: number,
  size: number,
  kernel: GeoPointsKernel,
  range: readonly [number, number],
): GeoValueTile {
  const [west, north, span] = geoTileRegionInto(key, region);
  const { radius, aggregate, shape = 'gaussian', percentile = 50 } = kernel;
  const density = aggregate === 'density';
  const summed = aggregate === 'sum' || aggregate === 'mean';
  // Of the core's values ranked by weight, the share at or below the one taken.
  const share =
    aggregate === 'min'
      ? 0
      : aggregate === 'max'
        ? 1
        : aggregate === 'median'
          ? 0.5
          : Math.min(Math.max(percentile / 100, 0), 1);
  const ranked = !summed && !density && aggregate !== 'nearest';
  const low = range[0];
  const scale = range[1] > range[0] ? 1 / (range[1] - range[0]) : 1;
  const count = points.length / 3;
  // The kernel as widened for this tile's texels, and what keeps its weight over the plane.
  const widened = geoPointsTileRadius(key, size, radius);
  const mass = (radius / widened) ** 2;
  const reach = geoPointsReach(widened, shape);
  const reach2 = reach * reach;
  const weightAt = kernelWeightOf(shape, widened);
  // Each point's offset east of the tile's west and its normalised value, found once; ranked,
  // the points in order of value, and each one's weight at the texel.
  const east = new Float64Array(count);
  const value = new Float64Array(count);
  for (let p = 0; p < count; p++) {
    east[p] = eastOf(points[3 * p], west, span);
    value[p] = (points[3 * p + 2] - low) * scale;
  }
  const byValue = ranked
    ? Array.from({ length: count }, (_, p) => p).sort(
        (a, b) => value[a] - value[b],
      )
    : null;
  const weights = ranked ? new Float64Array(count) : null;
  const n = size + 2;
  const data = new Uint16Array(n * n * 2);
  let any = false;
  for (let j = 0; j < n; j++) {
    const latitude = north - (span * (j - 0.5)) / size;
    const metresEast = METRES_PER_DEGREE * Math.cos((latitude * Math.PI) / 180);
    for (let i = 0; i < n; i++) {
      const x = (span * (i - 0.5)) / size;
      let sum = 0;
      let weight = 0;
      let core = 0;
      let nearest = -1;
      let nearest2 = Infinity;
      for (let p = 0; p < count; p++) {
        if (weights) weights[p] = 0;
        const dy = (points[3 * p + 1] - latitude) * METRES_PER_DEGREE;
        if (dy > reach || dy < -reach) continue;
        const dx = (east[p] - x) * metresEast;
        const d2 = dx * dx + dy * dy;
        if (d2 > reach2) continue;
        const w = weightAt(d2);
        if (w <= 0) continue;
        weight += w;
        sum += w * value[p];
        if (d2 < nearest2) {
          nearest2 = d2;
          nearest = p;
        }
        if (weights) {
          weights[p] = w;
          if (w >= GEO_POINTS_CORE) core += w;
        }
      }
      // The weights kept over the plane: the core is the widened kernel's own, unscaled.
      weight *= mass;
      sum *= mass;
      if (weight > 1e-4) any = true;
      // The place's value as stored: a ratio's times the weights summed.
      let first = sum;
      if (density) first = weight;
      else if (nearest >= 0 && !summed)
        first =
          weight *
          (byValue && weights && core > 0
            ? rankedValue(byValue, weights, value, core, share)
            : value[nearest]);
      const at = 2 * (j * n + i);
      data[at] = toHalfFloatBits(first);
      data[at + 1] = toHalfFloatBits(weight);
    }
  }
  return {
    key,
    data: any ? data : new Uint16Array(0),
    leaf: geoPointsLeaf(key, size, radius),
    empty: !any,
  };
}

// Of the points in the kernel's core (`weights` at least GEO_POINTS_CORE, `core` of them summed),
// ranked by value (`byValue`), the value with `share` of their weight at or below it: each point
// at the middle of its own weight, linear between them, the least and greatest at the ends.
function rankedValue(
  byValue: readonly number[],
  weights: Float64Array,
  value: Float64Array,
  core: number,
  share: number,
): number {
  let below = 0;
  let lastAt = -1;
  let last = 0;
  for (const p of byValue) {
    const w = weights[p];
    if (w < GEO_POINTS_CORE) continue;
    const at = (below + w / 2) / core;
    below += w;
    if (at >= share)
      return lastAt < 0
        ? value[p]
        : last + ((value[p] - last) * (share - lastAt)) / (at - lastAt);
    lastAt = at;
    last = value[p];
  }
  return last;
}

/**
 * The least and greatest value of packed points (`packGeoValuePoints`): the range a
 * {@link geoPointsTile} maps their values over. [0, 0] where there are none.
 *
 * @group Layers
 */
export function geoPointsRange(points: Float64Array): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let p = 2; p < points.length; p += 3) {
    min = Math.min(min, points[p]);
    max = Math.max(max, points[p]);
  }
  return min <= max ? [min, max] : [0, 0];
}

/**
 * A value tile's values on its texels' middles (`GeoValueTile`, `(size + 2)²` of them, its
 * border counted, row by row from the north), as contour labels read a tile's heights: the
 * value back in its units — `decode` its value at 0 in the tiles and what 1 adds (the range
 * they were made over), divided by the weight unless `absolute` (`geoPointsAbsolute`) — and
 * `shown`, 1 where the weight is at least
 * `minWeight` (where the layer is drawn whole), 0 where it fades or has none. `low` and `high`
 * are the least and greatest value shown, NaN for none.
 *
 * @group Layers
 */
export function geoValueTileNodes(
  data: Uint16Array,
  size: number,
  decode: readonly [number, number],
  absolute: boolean,
  minWeight: number,
): { values: Float32Array; shown: Uint8Array; low: number; high: number } {
  const count = (size + 2) * (size + 2);
  const values = new Float32Array(count);
  const shown = new Uint8Array(count);
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < count; i++) {
    const first = fromHalfFloatBits(data[2 * i]);
    const weight = fromHalfFloatBits(data[2 * i + 1]);
    const ratio = absolute ? first : first / Math.max(weight, 1e-6);
    const value = decode[0] + decode[1] * ratio;
    values[i] = Number.isFinite(value) ? value : decode[0];
    if (weight >= minWeight && Number.isFinite(value)) {
      shown[i] = 1;
      if (value < low) low = value;
      if (value > high) high = value;
    }
  }
  return low <= high
    ? { values, shown, low, high }
    : { values, shown, low: NaN, high: NaN };
}

/**
 * A round step for about `lines` contour lines over `low` to `high` — 1, 2 or 5 times a power of
 * ten — as a value layer's contours take by default. 1 over an empty range.
 *
 * @group Layers
 */
export function geoValueContourStep(low: number, high: number, lines = 10) {
  const span = Math.abs(high - low);
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / Math.max(lines, 1);
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10) * power;
}
