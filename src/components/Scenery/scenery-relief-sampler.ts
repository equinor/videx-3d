import {
  heightFieldPatchAt,
  heightFieldPatchSlope,
} from '../../sdk/geometries/height-field-clip';
import {
  DATA_TILE_CELLS,
  DATA_TILE_MESHES,
  dataTileMeshTriangles,
  type DataTile,
  type DataTileTriangleAt,
} from '../../sdk/geometries/data-tile';
import {
  reliefTileDrawnCells,
  reliefTileDrawnNode,
  type ReliefTile,
} from '../../sdk/geometries/relief-tiles';
import type { SurfaceSampler } from '../../sdk/geometries/surface-sampler';
import type { TinSample } from '../../sdk/geometries/tin-sampler';
import type { Globe } from '../../sdk/projection/globe';
import { geoAt } from '../../sdk/tiles/geo-tile-globe';
import { geoTileKeyAt, geoTileRegion } from '../../sdk/tiles/geo-tile-keys';
import {
  TILE_STORE_MAX_DEPTH,
  type TileStore,
} from '../../sdk/tiles/tile-store';

/** The one surface a relief sampler answers for. */
export const RELIEF_SURFACE = 'relief';

/** A square in scene X/Z: min X, min Z, max X, max Z. */
type Square = [number, number, number, number];

/**
 * A relief's ground as something placed on it asks it (see `SurfaceSampler`): from the
 * finest of its tiles in at a point, as their triangles draw it, in the stage's frame
 * (the Earth's curve left out, as a `HeightFieldClip`'s). Hand it to what is placed on
 * the relief through `SurfaceSamplerContext`, or to a `ZoneStack` built on the relief
 * (`reliefSampler`), whose sea bed it answers for.
 *
 * ⭐ Not what is drawn, but the finest there is: the tiles drawn change with the view,
 * and what settled on them would bob. Pin what is placed (`pin`): the tiles under it are
 * then held in down to the finest, whatever the view, and the sampler is a new object
 * once they are in — the signal to settle again. Close up the drawn tile is that one, so
 * it meets the ground exactly; far off it misses it by less than the relief's
 * `pixelError`.
 *
 * `surfaces` is `['relief']`; `solidAt` is how far below the ground a point lies.
 *
 * @group Components
 */
export type ReliefSampler = SurfaceSampler & {
  /** the width of the cells of the tile that answers at X/Z: how fine the answer is */
  cellAt(x: number, z: number): number | null;
  /** keeps the relief tiles over each square (min X, min Z, max X, max Z, scene) loaded while held; returns the release */
  pin(squares: [number, number, number, number][]): () => void;
};

/** A relief tile in, and where a point lies on it. */
export type ReliefSamplerTile = {
  tile: ReliefTile;
  /** the point, in the tile's cells from its first node, along its columns and rows */
  u: number;
  v: number;
  /** how far a cell spans there along its columns and along its rows, in scene units */
  cellU: number;
  cellV: number;
  /** its columns' direction there in scene X/Z (unit): its rows run a right angle on, south */
  east: [number, number];
};

/**
 * Where `x`, `z` lies on a relief tile that is a square in scene X/Z (min X, min Z, width):
 * for a {@link createReliefSampler}'s `finestAt`.
 */
export function reliefSquareTile(
  tile: ReliefTile,
  minX: number,
  minZ: number,
  width: number,
  x: number,
  z: number,
): ReliefSamplerTile {
  const cell = width / tile.cells;
  return {
    tile,
    u: (x - minX) / cell,
    v: (z - minZ) / cell,
    cellU: cell,
    cellV: cell,
    east: [1, 0],
  };
}

/** The squares pinned on a relief sampler, by whoever pinned them. */
export class ReliefPins {
  private next = 0;
  private readonly held = new Map<number, Square[]>();
  private all: Square[] | null = [];

  /** Hold `squares` until the release is called. One function, whichever sampler hands it out. */
  readonly add = (squares: Square[]): (() => void) => {
    const id = this.next++;
    this.held.set(id, squares);
    this.all = null;
    return () => {
      if (this.held.delete(id)) this.all = null;
    };
  };

  /** Every square held. */
  get squares(): Square[] {
    if (!this.all) this.all = [...this.held.values()].flat();
    return this.all;
  }

  /** Whether any square held overlaps this one. */
  overlaps(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    for (const [x0, z0, x1, z1] of this.squares) {
      if (x0 <= maxX && z0 <= maxZ && x1 >= minX && z1 >= minZ) return true;
    }
    return false;
  }
}

/**
 * A {@link ReliefSampler} over `finestAt`, the finest tile in at a point, its heights
 * measured from `level`, its pins held by `pins`.
 */
export function createReliefSampler(
  finestAt: (x: number, z: number) => ReliefSamplerTile | undefined,
  level: number,
  pins: ReliefPins,
): ReliefSampler {
  const scratch: TinSample = { y: 0, normal: [0, 1, 0] };
  const sampleAt = (
    x: number,
    z: number,
    surface?: string,
    out?: TinSample,
  ): TinSample | null => {
    if (surface !== undefined && surface !== RELIEF_SURFACE) return null;
    const found = finestAt(x, z);
    if (!found) return null;
    const { tile, cellU, cellV, east } = found;
    // On the triangles it is drawn with: a node every `detail` of its own.
    const step = tile.detail ?? 1;
    const cells = reliefTileDrawnCells(tile);
    const node = reliefTileDrawnNode(tile);
    const u = found.u / step;
    const v = found.v / step;
    const [du, dv] = heightFieldPatchSlope(node, cells, u, v);
    // Along the tile's columns and rows, then into the scene: rows run south of columns.
    const nu = -du / (cellU * step);
    const nv = -dv / (cellV * step);
    const [ex, ez] = east;
    const nx = nu * ex - nv * ez;
    const nz = nu * ez + nv * ex;
    const length = Math.hypot(nx, 1, nz);
    const result = out ?? { y: 0, normal: [0, 1, 0] };
    result.y = level + heightFieldPatchAt(node, cells, u, v);
    result.normal[0] = nx / length;
    result.normal[1] = 1 / length;
    result.normal[2] = nz / length;
    return result;
  };
  return {
    sampleAt,
    getHeightAt: (x, z, surface) => sampleAt(x, z, surface, scratch)?.y ?? null,
    solidAt: (x, y, z) => {
      const ground = sampleAt(x, z, undefined, scratch);
      return ground && y < ground.y ? ground.y - y : null;
    },
    surfaces: [RELIEF_SURFACE],
    cellAt: (x, z) => {
      const found = finestAt(x, z);
      // The cells it is drawn with: a node every `detail` of its own.
      return found
        ? Math.max(found.cellU, found.cellV) * (found.tile.detail ?? 1)
        : null;
    },
    pin: pins.add,
  };
}

const DEG = Math.PI / 180;

// Per data tile sampled, its finest mesh's triangles located: let go with the tile.
const finestTriangles = new WeakMap<
  DataTile,
  ReturnType<typeof dataTileMeshTriangles>
>();

/**
 * A {@link ReliefSampler} over the data tiles of `store` (a `GeoRelief`'s): from the finest tile
 * in with its meshes at a point, on its finest mesh's triangles. Close up that is the mesh
 * drawn, within `DATA_TILE_ERROR_FLOOR` of the data where the tile holds all there is; farther
 * off, the mesh drawn lies within the relief's `pixelError` of it. At world X/Z on the level
 * plane, as `globe` places it, heights from the globe's sea `level` along up, the Earth's curve
 * left out (as a `HeightFieldClip`'s); `cellAt` the tile's cell. Its pins held by `pins`.
 */
export function createDataTileReliefSampler(
  store: Pick<TileStore<DataTile>, 'get'>,
  globe: Globe,
  pins: ReliefPins,
  maxDepth = TILE_STORE_MAX_DEPTH,
): ReliefSampler {
  const there = { latitude: 0, longitude: 0 };
  const point = { tile: null as DataTile | null, x: 0, y: 0, span: 0 };
  const found = {} as DataTileTriangleAt;
  const scratch: TinSample = { y: 0, normal: [0, 1, 0] };
  // The finest tile in with its meshes at X/Z, and where the point lies on its grid (x east, y
  // south, in cells).
  const finestAt = (x: number, z: number) => {
    if (!globe.frame) return null;
    const { latitude, longitude } = geoAt(globe, x, z, there);
    for (let depth = maxDepth; depth >= 0; depth--) {
      const key = geoTileKeyAt(depth, longitude, latitude);
      const tile = store.get(key);
      if (!tile || !(tile.parts & DATA_TILE_MESHES)) continue;
      const [west, north, span] = geoTileRegion(key);
      const east = ((((longitude - west + 180) % 360) + 360) % 360) - 180;
      point.tile = tile;
      point.x = (east / span) * DATA_TILE_CELLS;
      point.y = ((north - latitude) / span) * DATA_TILE_CELLS;
      point.span = span;
      return point;
    }
    return null;
  };
  const sampleAt = (
    x: number,
    z: number,
    surface?: string,
    out?: TinSample,
  ): TinSample | null => {
    if (surface !== undefined && surface !== RELIEF_SURFACE) return null;
    const at = finestAt(x, z);
    if (!at) return null;
    const tile = at.tile!;
    let triangleAt = finestTriangles.get(tile);
    if (!triangleAt) {
      triangleAt = dataTileMeshTriangles(
        tile.coords,
        tile.meshes[tile.meshes.length - 1].triangles,
      );
      finestTriangles.set(tile, triangleAt);
    }
    const t = triangleAt(at.x, at.y, found);
    if (!t) return null;
    const { coords, heights } = tile;
    const ha = heights[t.a];
    // The triangle's slope along the grid's columns (east) and rows (south), per cell.
    const e1x = coords[2 * t.b] - coords[2 * t.a];
    const e1y = coords[2 * t.b + 1] - coords[2 * t.a + 1];
    const e2x = coords[2 * t.c] - coords[2 * t.a];
    const e2y = coords[2 * t.c + 1] - coords[2 * t.a + 1];
    const e1h = heights[t.b] - ha;
    const e2h = heights[t.c] - ha;
    const det = e1x * e2y - e1y * e2x;
    const du = (e1h * e2y - e2h * e1y) / det;
    const dv = (e2h * e1x - e1h * e2x) / det;
    // Per metre, then into the scene: rows run south of columns, east turned from north.
    const cellV = (at.span / DATA_TILE_CELLS) * DEG * globe.radius;
    const cellU = cellV * Math.cos(there.latitude * DEG);
    const nu = -du / cellU;
    const nv = -dv / cellV;
    const ex = -globe.north.z;
    const ez = globe.north.x;
    const nx = nu * ex - nv * ez;
    const nz = nu * ez + nv * ex;
    const length = Math.hypot(nx, 1, nz);
    const result = out ?? { y: 0, normal: [0, 1, 0] };
    result.y =
      globe.level + t.wa * ha + t.wb * heights[t.b] + t.wc * heights[t.c];
    result.normal[0] = nx / length;
    result.normal[1] = 1 / length;
    result.normal[2] = nz / length;
    return result;
  };
  return {
    sampleAt,
    getHeightAt: (x, z, surface) => sampleAt(x, z, surface, scratch)?.y ?? null,
    solidAt: (x, y, z) => {
      const ground = sampleAt(x, z, undefined, scratch);
      return ground && y < ground.y ? ground.y - y : null;
    },
    surfaces: [RELIEF_SURFACE],
    cellAt: (x, z) => finestAt(x, z)?.tile?.cell ?? null,
    pin: pins.add,
  };
}
