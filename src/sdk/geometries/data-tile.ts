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

// The relief's data tiles: one tile's relief and meshes (documents/working/tiles.md, "A data tile").
// Internal; its types are exported, for the generators' answers (`generateDataTile`).

/** Cells along a data tile's side its heights are read at, densely: its meshes' grid. */
export const DATA_TILE_CELLS = 128;
/** Its nodes per cell of a relief tile's patch (`ReliefTile.detail`): as the relief's tiles are read. */
export const DATA_TILE_DETAIL = 2;
/**
 * Levels coarser a {@link DataTile}'s `edgeDetail` is measured for: as far as its side's nodes
 * reach (every 2^7-th of 128 cells: its corners alone).
 */
export const DATA_TILE_EDGE_LEVELS = Math.log2(DATA_TILE_CELLS);
/** The least error a mesh is refined to, metres, however dense the data ({@link dataTileErrorFloor}). */
export const DATA_TILE_ERROR_FLOOR = 0.5;
// The least error a mesh is refined to, as a share of the metres between its data's points.
const FLOOR_SHARE = 1 / 800;

/**
 * The error a tile holding all the data there is has its meshes refined to, metres, its finest data
 * `spacing` metres apart: past it, a mesh only follows the curves drawn between the data's points,
 * which lie far more off the ground than this. Data denser than every 400 m keeps
 * `DATA_TILE_ERROR_FLOOR`: refined to that whatever the data, a mountain tile with a point every
 * 1.8 km had 11 meshes, up to 20 000 triangles, and took 70 to 90 ms (2026-12-29).
 */
export function dataTileErrorFloor(spacing: number): number {
  const floor = spacing * FLOOR_SHARE;
  return Number.isFinite(floor)
    ? Math.max(floor, DATA_TILE_ERROR_FLOOR)
    : DATA_TILE_ERROR_FLOOR;
}
/**
 * A tile holds all the data there is (`final`) once a mesh of this many cells along its side
 * would be twice as dense as its finest data, and its grid follows the globe's curve
 * (`dataTileFollowsCurve`): it is never split, and is drawn finer than its own error only with
 * its finer meshes.
 */
const FINAL_CELLS = 32;

/** A data tile's part: its relief, the grid it is shaded (and a map drawn) from. */
export const DATA_TILE_RELIEF = 1;
/** A data tile's part: its meshes, made from its relief, for the relief's drawing. */
export const DATA_TILE_MESHES = 2;
/** Both of a data tile's parts. */
export const DATA_TILE_PARTS = DATA_TILE_RELIEF | DATA_TILE_MESHES;

/**
 * One of a {@link DataTile}'s meshes: the tile's first `count` vertices, its triangles, and how
 * far they lie off the data in space, at most (`error`: the refinement's, measured as drawn where
 * the globe's curve makes that fall short). A finer mesh's vertices are a coarser one's and more
 * (Delatin only adds points), so the vertices are the tile's, shared; its triangles are its own
 * (not nested in the coarser one's, which would keep Delatin from flipping and leave half of
 * them slivers).
 *
 * @group Geometries
 */
export type DataTileMesh = {
  error: number;
  count: number;
  triangles: Uint16Array;
};

/**
 * A geographic tile of a relief's data, made into meshes (`buildDataTile`); or its relief
 * alone, for what needs no meshes (a map), its mesh fields empty (`buildDataTileRelief`),
 * meshes built onto it as they are wanted (`buildDataTileMeshes`).
 *
 * @group Geometries
 */
export type DataTile = {
  key: number;
  depth: number;
  /** what it holds: `DATA_TILE_RELIEF` (1), and `DATA_TILE_MESHES` (2) once meshed */
  parts: number;
  /** it holds all the data there is, and its grid follows the globe's curve: never split */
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
   * per side (west, east, north, south) and per level coarser k (1 to `DATA_TILE_EDGE_LEVELS`,
   * `side × DATA_TILE_EDGE_LEVELS + k − 1`), metres its side's heights read by position lie off
   * the straight lines between every 2^k-th of them, at most: how far a neighbour k levels
   * coarser, its own side's points every 2^k-th of these, may read the data along it apart from
   * this tile (`dataTileEdgeDetail`), over the two meshes' errors. What sizes the skirts between
   * depths (`dataTileSkirts`)
   */
  edgeDetail: Float32Array;
  /**
   * metres its grid's heights (read at its depth) lie off the data read by position, at most,
   * along its sides: how far a mesh of it may stray from its neighbours along a line inside it
   * (a fill, a swap's start), over its error; NaN without meshes
   */
  smoothing: number;
  /** coarsest first; a final tile's down to its data's floor (`dataTileErrorFloor`) */
  meshes: DataTileMesh[];
  /**
   * the tile as the relief's tiles hold it (`buildGeoReliefTile`, `DATA_TILE_CELLS` cells at
   * `DATA_TILE_DETAIL`): its heights, normals (the data's slopes, smooth across its cells) and the
   * layer each node came from, a border of one about its nodes. Shaded per pixel from them,
   * whatever mesh is drawn; its meshes are made from its heights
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
    tile.edgeDetail.byteLength +
    tile.relief.heights.byteLength +
    tile.relief.normals.byteLength +
    tile.relief.layers.byteLength;
  for (const mesh of tile.meshes) bytes += mesh.triangles.byteLength;
  return bytes;
}

const EARTH_RADIUS = 6_371_000;
const DEG = Math.PI / 180;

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
 * Whether the grid of a tile spanning `span` degrees follows the globe's curve within
 * `DATA_TILE_ERROR_FLOOR`: the sphere sags under a cell's diagonal (where its cells are widest,
 * along the equator) by no more. From depth 6 (0.23 m; 0.94 m at depth 5). Until then no tile is
 * final, however little data it holds: one holding none, flat at the base, was final from the
 * root, so refined toward the floor through 19 meshes up to its whole grid, its error measured
 * in space for each (3 s a depth-1 tile; the base level's 170 tiles took 270 s with a regional
 * layer alone, 2 s with the world's: 2026-12-12), and still never split to follow the curve its
 * 78 km cells sagged 120 m under.
 */
function dataTileFollowsCurve(span: number): boolean {
  const diagonal = (Math.SQRT2 * span * DEG) / DATA_TILE_CELLS;
  // 1 − cos(diagonal / 2), as 2 sin²(diagonal / 4): exact however small.
  return (
    2 * EARTH_RADIUS * Math.sin(diagonal / 4) ** 2 <= DATA_TILE_ERROR_FLOOR
  );
}

// The most a flat triangle across a part of a tile's lattice may sag under the sphere, as a
// share of the tile's cell (`dataTileLattice`).
const CURVE_SHARE = 0.25;

/**
 * The parts each side of a tile spanning `span` degrees is cut into: the lattice its meshes are
 * seeded with (a power of 2; 1, none). The fewest for a flat triangle across a part's diagonal to
 * sag under the sphere by no more than `CURVE_SHARE` of the tile's cell, so the globe's curve
 * stays a small part of every mesh's error however flat the data; and a side along a parallel,
 * bowed toward the pole between its points by a quarter of that at most, stays within an eighth
 * of the finest mesh's error (half a cell) of a neighbour's: under a pixel apart where either is
 * drawn. 16 at depths 1 and 2, halving every other depth, none from depth 9. Refined on the data
 * alone, a depth-1 tile's coarsest mesh was 37 triangles across 90°, the curve most of its error
 * (tens to hundreds of kilometres: skirts as deep), and a depth-4 side of two points bowed 14 km
 * apart from its finer neighbour's (2026-12-09). The parts lie at fixed positions, so tiles at
 * the same depth share those along a side, and a coarser tile's are among a finer neighbour's.
 */
export function dataTileLattice(span: number): number {
  const cell = (span * DEG * EARTH_RADIUS) / DATA_TILE_CELLS;
  let parts = 1;
  while (parts < DATA_TILE_CELLS) {
    const diagonal = (Math.SQRT2 * span * DEG) / parts;
    if (EARTH_RADIUS * (1 - Math.cos(diagonal / 2)) <= CURVE_SHARE * cell)
      break;
    parts *= 2;
  }
  return parts;
}

// A triangle is measured in space where the sphere sags under its longest edge by more than this
// share of the error the refinement found: below it, the refinement's own measure holds.
const SPATIAL_SHARE = 0.02;
// Points along each side of a triangle measured in space.
const SPATIAL_STEPS = 12;

/**
 * The most a mesh's flat triangles lie off its tile's data in space, metres: `error`, the
 * refinement's (on its heights less the sphere's drop, over the tile's grid), or more where that
 * falls short. Over much of the globe a flat triangle does not lie where the grid puts it: its
 * points sit nearer the globe's middle, and off to the side (a depth-1 tile's finest mesh lay
 * 123 km off the data where the refinement found 39; depth 5 and finer, within 4 %). Each
 * triangle the sphere sags under by more than `SPATIAL_SHARE` of `error` is measured as drawn:
 * points across it, its vertices on the sphere at their heights, each against the data along the
 * globe's up through it (`refined`, the heights refined against, bilinear between the grid's
 * nodes; its edge's beyond the tile).
 */
function dataTileSpatialError(
  key: number,
  coords: ArrayLike<number>,
  heights: ArrayLike<number>,
  triangles: ArrayLike<number>,
  refined: Float32Array,
  error: number,
): number {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const [west, north, span] = geoTileRegion(key);
  const step = (span / cells) * DEG;
  // The longest chord a triangle may have unmeasured: the sphere sags SPATIAL_SHARE of the error
  // (no less than the floor's) under its middle.
  const sag = Math.min(
    SPATIAL_SHARE * Math.max(error, DATA_TILE_ERROR_FLOOR),
    EARTH_RADIUS,
  );
  const chord = 2 * Math.sqrt(sag * (2 * EARTH_RADIUS - sag));
  const place = (i: number, out: number[]) => {
    const lat = north * DEG - coords[2 * i + 1] * step;
    const lon = west * DEG + coords[2 * i] * step;
    const r = EARTH_RADIUS + heights[i];
    out[0] = r * Math.cos(lat) * Math.cos(lon);
    out[1] = r * Math.cos(lat) * Math.sin(lon);
    out[2] = r * Math.sin(lat);
  };
  const ground = (x: number, y: number) => {
    const fx = Math.min(Math.max(x, 0), cells);
    const fy = Math.min(Math.max(y, 0), cells);
    const x0 = Math.min(Math.floor(fx), cells - 1);
    const y0 = Math.min(Math.floor(fy), cells - 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const at = y0 * n + x0;
    return (
      (refined[at] * (1 - tx) + refined[at + 1] * tx) * (1 - ty) +
      (refined[at + n] * (1 - tx) + refined[at + n + 1] * tx) * ty
    );
  };
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  const apart = (p: number[], q: number[]) =>
    Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  let most = error;
  for (let t = 0; t < triangles.length; t += 3) {
    place(triangles[t], a);
    place(triangles[t + 1], b);
    place(triangles[t + 2], c);
    if (Math.max(apart(a, b), apart(b, c), apart(c, a)) <= chord) continue;
    for (let i = 0; i <= SPATIAL_STEPS; i++)
      for (let j = 0; i + j <= SPATIAL_STEPS; j++) {
        const wa = i / SPATIAL_STEPS;
        const wb = j / SPATIAL_STEPS;
        const wc = 1 - wa - wb;
        const px = wa * a[0] + wb * b[0] + wc * c[0];
        const py = wa * a[1] + wb * b[1] + wc * c[1];
        const pz = wa * a[2] + wb * b[2] + wc * c[2];
        const r = Math.hypot(px, py, pz);
        let east = Math.atan2(py, px) / DEG - west;
        east -= 360 * Math.floor((east + 90) / 360);
        const x = (east / span) * cells;
        const y = ((north - Math.asin(pz / r) / DEG) / span) * cells;
        most = Math.max(most, Math.abs(r - EARTH_RADIUS - ground(x, y)));
      }
  }
  return most;
}
/**
 * How far a tile's side lies off a coarser reading of it, metres, into `out` from `offset`: its
 * heights read by position at its grid's nodes along it (`heights`, `2^levels + 1` of them),
 * against the straight lines between every 2^k-th of them, for k from 1 to `levels`, the most
 * for each k. A neighbour k levels coarser holds every 2^k-th of the points along the side (the
 * keys' spans halve exactly, so they lie at the same positions); its mesh, within its error of
 * them, is straight between its own. Each tile's mesh lies within its error of its points, so
 * the two meet within both errors and this (`dataTileSkirts`). Measured along the heights, as the
 * errors are: the sphere's curve lies in both meshes alike.
 */
export function dataTileEdgeDetail(
  heights: ArrayLike<number>,
  out: Float32Array,
  offset = 0,
  levels = DATA_TILE_EDGE_LEVELS,
) {
  const last = heights.length - 1;
  for (let k = 1; k <= levels; k++) {
    const length = 2 ** k;
    let most = 0;
    for (let a = 0; a + length <= last; a += length) {
      const ha = heights[a];
      const step = (heights[a + length] - ha) / length;
      for (let j = 1; j < length; j++)
        most = Math.max(most, Math.abs(heights[a + j] - (ha + step * j)));
    }
    out[offset + k - 1] = most;
  }
}
/**
 * A {@link DataTile}'s meshes and what goes with them: what `buildDataTileMeshes` adds to its relief.
 *
 * @group Geometries
 */
export type DataTileMeshPart = Pick<
  DataTile,
  | 'error'
  | 'coords'
  | 'heights'
  | 'coarser'
  | 'border'
  | 'edgeDetail'
  | 'smoothing'
  | 'meshes'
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
    await buildDataTileMeshes(
      reader,
      source,
      key,
      tile.final,
      tile.spacing,
      tile.relief,
    ),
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
  // The finest data under it, and whether a mesh of FINAL_CELLS would be twice as dense (final
  // once its grid follows the globe's curve too).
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
    final: across * (cells / FINAL_CELLS) <= 0.5 && dataTileFollowsCurve(span),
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
    edgeDetail: new Float32Array(0),
    smoothing: NaN,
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
 * `final` and `spacing` as it says): its border's heights read by position alone (the same in every tile
 * holding a point, so neighbours at the same depth meet), refined with the rest; meshes from two
 * of its cells' error, halving down to half a cell ({@link dataTileErrorFloor} where it is
 * `final`), on its heights less the sphere's drop, seeded with a lattice where the tile is wide
 * enough for the globe's curve to matter (`dataTileLattice`), each stating how far it lies off
 * the data in space (`dataTileSpatialError`); and what sizes its skirts (`edgeDetail`,
 * `smoothing`).
 */
export async function buildDataTileMeshes(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
  final: boolean,
  spacing: number,
  relief: Pick<ReliefTile, 'heights'>,
): Promise<DataTileMeshPart> {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const nodes = cells + 3;
  const grid = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      grid[y * n + x] = relief.heights[(y + 1) * nodes + x + 1];
  // The border by position: each side's nodes read alone, at the data's finest levels. A tile's
  // own reading of the data differs by depth (up to 22.6 m between neighbours a level apart).
  const [west, north, span] = geoTileRegion(key);
  const step = span / cells;
  // West, east, north, south: each from its north or west end.
  const sides = await Promise.all([
    sampleGeoReliefLine(reader, source, [west, north], [0, -step], n),
    sampleGeoReliefLine(reader, source, [west + span, north], [0, -step], n),
    sampleGeoReliefLine(reader, source, [west, north], [step, 0], n),
    sampleGeoReliefLine(reader, source, [west, north - span], [step, 0], n),
  ]);
  const borderHeight = (x: number, y: number) =>
    y === 0
      ? sides[2][x]
      : y === cells
        ? sides[3][x]
        : x === 0
          ? sides[0][y]
          : sides[1][y];
  // How far its grid lies off them, and each side off a coarser neighbour's reading of it.
  let smoothing = 0;
  for (let j = 0; j < n; j++)
    smoothing = Math.max(
      smoothing,
      Math.abs(grid[j * n] - sides[0][j]),
      Math.abs(grid[j * n + cells] - sides[1][j]),
      Math.abs(grid[j] - sides[2][j]),
      Math.abs(grid[cells * n + j] - sides[3][j]),
    );
  const edgeDetail = new Float32Array(4 * DATA_TILE_EDGE_LEVELS);
  sides.forEach((along, side) =>
    dataTileEdgeDetail(along, edgeDetail, side * DATA_TILE_EDGE_LEVELS),
  );

  // Refined on its heights less the sphere's drop (`dataTileDrop`): a flat triangle then strays
  // from the globe's surface about as it strays from the data's, as long as it is small against
  // the globe (the error each mesh states is measured in space where it is not:
  // `dataTileSpatialError`). The border is refined as the inside is: along a side a triangle is
  // straight between the side's two points, whatever lies inside, so a neighbour refining the
  // same heights there to the same error picks the same points.
  const drop = dataTileDrop(key);
  const refined = new Float32Array(n * n);
  const lowered = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const onBorder = x === 0 || y === 0 || x === cells || y === cells;
      refined[y * n + x] = onBorder ? borderHeight(x, y) : grid[y * n + x];
      lowered[y * n + x] = refined[y * n + x] - drop(x, y);
    }
  const delatin = new Delatin(lowered, n, NaN);
  // Its lattice (`dataTileLattice`), in before it is refined: in every mesh.
  const parts = dataTileLattice(span);
  if (parts > 1) {
    const stride = cells / parts;
    const lattice: number[] = [];
    for (let y = 0; y <= cells; y += stride)
      for (let x = 0; x <= cells; x += stride) lattice.push(x, y);
    delatin.seed(lattice);
  }
  // Metres between its grid's nodes along a meridian. Its meshes from two of them, halving: a
  // final tile's to its data's floor, another's to half a cell, as fine as it is drawn before it splits.
  const cell = (span * DEG * EARTH_RADIUS) / cells;
  const least = final
    ? dataTileErrorFloor(spacing)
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
    // The same as the mesh before (the lattice already within this error): its error.
    const same =
      previous !== undefined &&
      previous.count === added &&
      previous.triangles.length === triangles.length;
    meshes.push({
      error: same
        ? previous.error
        : dataTileSpatialError(key, coords, heights, triangles, refined, error),
      count: added,
      triangles: Uint16Array.from(triangles),
    });
  }

  return {
    error: meshes[0].error,
    coords,
    heights,
    coarser,
    border,
    edgeDetail,
    smoothing,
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

/** A part of a {@link DataTile}'s mesh cut to a square of its grid ({@link dataTileMeshClip}). */
export type DataTileMeshPiece = {
  /**
   * its vertices on the tile's grid, x and y (x east, y south, in cells): the mesh's own inside
   * the square, and where its triangles cross the square's sides or hold its corners
   */
  coords: Float32Array;
  heights: Float32Array;
  triangles: Uint32Array;
};

// A corner of a polygon being cut: what makes it a vertex of the piece (`key`, made once, and
// its height, `h`), where it lies, the mesh's edge it lies on (p and q; a vertex of the mesh is
// p = q, a corner of the square -1), and the square's sides it lies on (bits, as
// `dataTileMeshClip`'s lines).
type PiecePoint = {
  key: string;
  h: () => number;
  x: number;
  y: number;
  p: number;
  q: number;
  lines: number;
};

/**
 * A mesh cut to a square of its tile's grid (`square`: its west, north, east and south, in
 * cells): its triangles inside the square whole, those across its sides cut along them. A
 * vertex where a triangle's edge crosses a side lies on that edge; one at a corner of the square
 * on the triangle holding it; their heights on the mesh as it was refined, flat less the
 * sphere's drop (as `coarser` is). Each is made once, so the triangles sharing it share it and
 * those along a side meet with no gap. What a fill (an ancestor's mesh drawn over a
 * descendant's square) is drawn with: its skirts hang from the vertices on the square's sides,
 * at its edge exactly.
 */
export function dataTileMeshClip(
  tile: Pick<DataTile, 'key' | 'coords' | 'heights'>,
  triangles: ArrayLike<number>,
  square: readonly [number, number, number, number],
): DataTileMeshPiece {
  const { coords, heights } = tile;
  const drop = dataTileDrop(tile.key);
  const [x0, y0, x1, y1] = square;
  // The square's sides, as lines it keeps one side of: x (axis 0) or y (1) at `at`.
  const axis = [0, 0, 1, 1];
  const at = [x0, x1, y0, y1];
  const sign = [1, -1, 1, -1];
  const lowered = (i: number) =>
    heights[i] - drop(coords[2 * i], coords[2 * i + 1]);
  const linesAt = (x: number, y: number) => {
    let bits = 0;
    for (let l = 0; l < 4; l++) if ((axis[l] ? y : x) === at[l]) bits |= 1 << l;
    return bits;
  };
  const outCoords: number[] = [];
  const outHeights: number[] = [];
  const outTriangles: number[] = [];
  const made = new Map<string, number>();
  // A corner of what is left, made a vertex of the piece: once, the first time it is kept.
  const vertex = (pt: PiecePoint) => {
    let id = made.get(pt.key);
    if (id === undefined) {
      id = outHeights.length;
      made.set(pt.key, id);
      outCoords.push(pt.x, pt.y);
      outHeights.push(pt.h());
    }
    return id;
  };
  const own = (i: number): PiecePoint => {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    return {
      key: `v${i}`,
      h: () => heights[i],
      x,
      y,
      p: i,
      q: i,
      lines: linesAt(x, y),
    };
  };
  // Where the mesh's edge p–q crosses line l: from the edge's lower end, so both triangles
  // sharing it make the same point.
  const crossing = (p: number, q: number, l: number): PiecePoint => {
    if (p > q) [p, q] = [q, p];
    const k = axis[l];
    const s =
      (at[l] - coords[2 * p + k]) / (coords[2 * q + k] - coords[2 * p + k]);
    const x = k ? coords[2 * p] + (coords[2 * q] - coords[2 * p]) * s : at[l];
    const y = k
      ? at[l]
      : coords[2 * p + 1] + (coords[2 * q + 1] - coords[2 * p + 1]) * s;
    return {
      key: `e${p},${q},${l}`,
      h: () => lowered(p) + (lowered(q) - lowered(p)) * s + drop(x, y),
      x,
      y,
      p,
      q,
      lines: linesAt(x, y),
    };
  };
  // A corner of the square, on triangle a, b, c holding it.
  const corner = (
    l1: number,
    l2: number,
    a: number,
    b: number,
    c: number,
  ): PiecePoint => {
    const [lx, ly] = axis[l1] ? [l2, l1] : [l1, l2];
    const x = at[lx];
    const y = at[ly];
    return {
      key: `c${lx},${ly}`,
      h: () => {
        const [ax, ay, bx, by, cx, cy] = [
          coords[2 * a],
          coords[2 * a + 1],
          coords[2 * b],
          coords[2 * b + 1],
          coords[2 * c],
          coords[2 * c + 1],
        ];
        const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
        const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
        const flat =
          wa * lowered(a) + wb * lowered(b) + (1 - wa - wb) * lowered(c);
        return flat + drop(x, y);
      },
      x,
      y,
      p: -1,
      q: -1,
      lines: (1 << lx) | (1 << ly),
    };
  };
  // Where the polygon's side A–B crosses line l: along the mesh's edge both lie on, else along
  // the square's side both lie on (a corner).
  const between = (
    A: PiecePoint,
    B: PiecePoint,
    l: number,
    a: number,
    b: number,
    c: number,
  ): PiecePoint => {
    const aOwn = A.p === A.q && A.p >= 0;
    const bOwn = B.p === B.q && B.p >= 0;
    if (aOwn && bOwn) return crossing(A.p, B.p, l);
    if (aOwn && B.p >= 0 && (B.p === A.p || B.q === A.p))
      return crossing(B.p, B.q, l);
    if (bOwn && A.p >= 0 && (A.p === B.p || A.q === B.p))
      return crossing(A.p, A.q, l);
    if (A.p >= 0 && A.p === B.p && A.q === B.q) return crossing(A.p, A.q, l);
    const shared = A.lines & B.lines;
    return corner(31 - Math.clz32(shared & -shared), l, a, b, c);
  };
  const side = (pt: PiecePoint, l: number) =>
    sign[l] * ((axis[l] ? pt.y : pt.x) - at[l]);

  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    const xs = [coords[2 * a], coords[2 * b], coords[2 * c]];
    const ys = [coords[2 * a + 1], coords[2 * b + 1], coords[2 * c + 1]];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    if (maxX <= x0 || minX >= x1 || maxY <= y0 || minY >= y1) continue;
    let polygon = [own(a), own(b), own(c)];
    if (minX < x0 || maxX > x1 || minY < y0 || maxY > y1)
      for (let l = 0; l < 4 && polygon.length >= 3; l++) {
        const kept: PiecePoint[] = [];
        for (let k = 0; k < polygon.length; k++) {
          const A = polygon[k];
          const B = polygon[(k + 1) % polygon.length];
          const sa = side(A, l);
          const sb = side(B, l);
          if (sa >= 0) kept.push(A);
          if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0))
            kept.push(between(A, B, l, a, b, c));
        }
        polygon = kept;
      }
    // A fan over what is left, turned as the triangle is; none of no area.
    for (let k = 1; k + 1 < polygon.length; k++) {
      const [u, v, w] = [polygon[0], polygon[k], polygon[k + 1]];
      if ((v.x - u.x) * (w.y - u.y) - (v.y - u.y) * (w.x - u.x) === 0) continue;
      outTriangles.push(vertex(u), vertex(v), vertex(w));
    }
  }
  return {
    coords: Float32Array.from(outCoords),
    heights: Float32Array.from(outHeights),
    triangles: Uint32Array.from(outTriangles),
  };
}
