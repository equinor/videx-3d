// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

import type { Matrix4, Vector3 } from 'three';
import {
  DATA_TILE_CELLS,
  dataTileBytes,
  dataTileDrop,
  dataTileMeshLocator,
  type DataTile,
} from '../geometries/data-tile';
import type { Globe } from '../projection/globe';
import {
  DATA_TILE_BUDGET,
  type DataTileDraw,
  type DataTileFrameInput,
  type DataTileFrameOutput,
  type DataTileInfo,
} from './data-tile-frame';
import { GEO_TILE_ROOTS } from './geo-tile-keys';
import { tileAddress, tileChildren, tileDepth } from './tile-keys';
import { TileStreamer, type TileWant } from './tile-streamer';

// Below any priority the frame gives (prefetches, the lowest, are -1): the base level loads last.
const BASE_PRIORITY = -1e6;

// Every geographic tile down to `depth`, coarsest first.
function geoTileKeysTo(depth: number): number[] {
  const keys: number[] = [];
  let level = [...GEO_TILE_ROOTS];
  for (let d = 0; d <= depth; d++) {
    keys.push(...level);
    level = level.flatMap(key => tileChildren(key));
  }
  return keys;
}

/** What the frame needs to know of a tile in. */
export function dataTileInfo(tile: DataTile): DataTileInfo {
  return {
    key: tile.key,
    final: tile.final,
    cell: tile.cell,
    min: tile.min,
    max: tile.max,
    bytes: dataTileBytes(tile),
    errors: tile.meshes.map(m => m.error),
  };
}

/** The camera, for one input to the frame. */
export type DataTileHostView = {
  now: number;
  globe: Globe;
  eye: Vector3;
  /** projection times inverse world matrix */
  view: Matrix4;
  /** pixels a unit spans at distance 1 */
  perUnit: number;
  seen: number;
};

/**
 * The main thread's side of the data tiles (the frame, `DataTileFrame`, runs on the companion):
 * the tiles loaded and kept within the budget (`TileStreamer`), what came and went told the
 * frame with the next input, its answers taken unless a tile they draw went meanwhile (stale),
 * and where a swap's vertices start (`startHeights`).
 */
export class DataTileHost {
  readonly streamer: TileStreamer<DataTile>;
  private readonly tilesIn = new Map<number, DataTileInfo>();
  private readonly tilesOut = new Set<number>();
  private sentGlobe = -1;
  private sentGeneration = -1;
  /** per tile drawn, the mesh it was last drawn with: what a swap from it starts from */
  private readonly meshOf = new Map<number, number>();
  /** per tile swapped from, its mesh located */
  private readonly locators = new Map<
    number,
    {
      mesh: number;
      at: (x: number, y: number) => number;
      drop: (x: number, y: number) => number;
    }
  >();
  /** per tile blending, its start heights, and what they were read for */
  private readonly starts = new Map<
    number,
    { name: string; heights: Float32Array }
  >();
  /** the last answer taken */
  shown: DataTileFrameOutput | null = null;
  /** the base level's depth: every tile down to it loaded and kept */
  readonly baseDepth: number;
  // The base level, asked for after anything the frame wants.
  private readonly baseWants: TileWant[];

  constructor(options: {
    load: (key: number) => Promise<DataTile | null>;
    /** bytes the tiles in may hold; the frame's `budget`. Default `DATA_TILE_BUDGET` */
    budget?: number;
    /**
     * the base level: the depth down to which every tile is loaded (at the lowest priority) and
     * never let go, so an ancestor of any square is always in, to draw it from until its own
     * comes (the view's cover). Default 3 (170 tiles, some 26 MB)
     */
    baseDepth?: number;
    onLoad?: (key: number, tile: DataTile) => void;
    onEvict?: (key: number) => void;
  }) {
    this.baseDepth = options.baseDepth ?? 3;
    this.baseWants = geoTileKeysTo(this.baseDepth).map(key => ({
      key,
      priority: BASE_PRIORITY - tileDepth(key),
    }));
    this.streamer = new TileStreamer<DataTile>(
      { load: options.load, bytes: dataTileBytes },
      {
        budget: options.budget ?? DATA_TILE_BUDGET,
        keepDepth: this.baseDepth,
        onLoad: (key, tile) => {
          this.tilesOut.delete(key);
          this.tilesIn.set(key, dataTileInfo(tile));
          options.onLoad?.(key, tile);
        },
        onEvict: key => {
          this.tilesIn.delete(key);
          this.tilesOut.add(key);
          this.meshOf.delete(key);
          this.locators.delete(key);
          this.starts.delete(key);
          options.onEvict?.(key);
        },
      },
    );
  }

  /** whether tiles came or went that the frame has not been told of */
  get pending(): boolean {
    return this.tilesIn.size > 0 || this.tilesOut.size > 0;
  }

  /** whether the last answer has a swap under way or a region waiting: run the frame again */
  get active(): boolean {
    return this.shown?.active ?? false;
  }

  /**
   * The next input: the camera, and the tiles come in and gone since the last. With a new
   * `generation` (the companion's state made anew), the globe and every tile in again.
   */
  input(view: DataTileHostView, generation = 0): DataTileFrameInput {
    const fresh = generation !== this.sentGeneration;
    if (fresh) {
      this.sentGeneration = generation;
      this.sentGlobe = -1;
      this.tilesOut.clear();
      for (const key of this.streamer.keys())
        this.tilesIn.set(key, dataTileInfo(this.streamer.get(key)!));
    }
    const globe =
      view.globe.version !== this.sentGlobe ? view.globe.state() : undefined;
    this.sentGlobe = view.globe.version;
    const input: DataTileFrameInput = {
      now: view.now,
      globe,
      eye: [view.eye.x, view.eye.y, view.eye.z],
      view: view.view.toArray(),
      perUnit: view.perUnit,
      seen: view.seen,
      tilesIn: [...this.tilesIn.values()],
      tilesOut: [...this.tilesOut],
    };
    this.tilesIn.clear();
    this.tilesOut.clear();
    return input;
  }

  /**
   * Take an answer: false, and nothing taken, where a tile it draws or swaps from went since it
   * was asked (the frame learns of it with the next input: run it again). Otherwise what it
   * holds kept in and what it wants loaded.
   */
  take(output: DataTileFrameOutput): boolean {
    const { streamer } = this;
    for (const draw of output.draws)
      if (
        !streamer.get(draw.data) ||
        (draw.from !== null && draw.blend < 1 && !streamer.get(draw.from))
      )
        return false;
    this.shown = output;
    streamer.update(output.held, [...output.want, ...this.baseWants]);
    const sources = new Set<number>();
    const blending = new Set<number>();
    for (const draw of output.draws) {
      this.meshOf.set(draw.data, draw.mesh);
      if (draw.from !== null && draw.blend < 1) {
        sources.add(draw.from);
        blending.add(draw.key);
      }
    }
    // What the swaps under way start from: the rest let go.
    for (const key of this.locators.keys())
      if (!sources.has(key)) this.locators.delete(key);
    for (const key of this.starts.keys())
      if (!blending.has(key)) this.starts.delete(key);
    return true;
  }

  /** The mesh a tile was last drawn with (what a swap from it starts from): 0 if not drawn yet. */
  drawnMesh(key: number): number {
    return this.meshOf.get(key) ?? 0;
  }

  /**
   * Where a draw's vertices start (`from`'s surface under each, as it was last drawn): what a
   * swap blends from, a merge toward. Read once a swap, exact (`dataTileMeshLocator`). Null
   * where it has no `from`, or that tile is gone.
   */
  startHeights(draw: DataTileDraw): Float32Array | null {
    if (draw.from === null) return null;
    const tile = this.streamer.get(draw.data);
    const source = this.streamer.get(draw.from);
    if (!tile || !source) return null;
    const [depth, column, row] = tileAddress(draw.key);
    const [fromDepth, fromColumn, fromRow] = tileAddress(draw.from);
    const levels = depth - fromDepth;
    // A swap's source covers it (an ancestor) or lies under it (a merge's target is its own key's ancestor too).
    if (levels < 0) return null;
    const fromMesh = Math.min(
      this.meshOf.get(draw.from) ?? 0,
      source.meshes.length - 1,
    );
    const name = `${draw.data}:${draw.mesh}:${draw.from}:${fromMesh}`;
    const known = this.starts.get(draw.key);
    if (known?.name === name) return known.heights;
    let locator = this.locators.get(draw.from);
    if (locator?.mesh !== fromMesh) {
      // Its surface as drawn: flat between its vertices less the sphere's drop (`dataTileDrop`).
      const drop = dataTileDrop(draw.from);
      const { coords: at } = source;
      const flat = source.heights.map(
        (h, i) => h - drop(at[2 * i], at[2 * i + 1]),
      );
      locator = {
        mesh: fromMesh,
        at: dataTileMeshLocator(
          { coords: at, heights: flat },
          source.meshes[fromMesh].triangles,
        ),
        drop,
      };
      this.locators.set(draw.from, locator);
    }
    // Its grid in the source's: `scale` of its cells to one of the source's.
    const scale = 2 ** levels;
    const ox = (column - fromColumn * scale) * DATA_TILE_CELLS;
    const oy = (row - fromRow * scale) * DATA_TILE_CELLS;
    const { coords } = tile;
    const heights = new Float32Array(tile.meshes[draw.mesh].count);
    for (let i = 0; i < heights.length; i++) {
      const x = (ox + coords[2 * i]) / scale;
      const y = (oy + coords[2 * i + 1]) / scale;
      heights[i] = locator.at(x, y) + locator.drop(x, y);
    }
    this.starts.set(draw.key, { name, heights });
    return heights;
  }
}
