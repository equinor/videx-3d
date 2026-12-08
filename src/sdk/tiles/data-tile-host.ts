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
import type { DataTileDraw } from './data-tile-draws';
import {
  DATA_TILE_BUDGET,
  type DataTileFrameInput,
  type DataTileFrameOutput,
  type DataTileInfo,
} from './data-tile-frame';
import { GEO_TILE_ROOTS, geoTileRegion } from './geo-tile-keys';
import { tileAddress, tileChildren, tileDepth } from './tile-keys';
import { TileStreamer, type TileWant } from './tile-streamer';

// Ahead of anything the frame wants but its roots (Infinity, the base level's own): the base
// level loads first, coarsest first, and at each depth the nearest the camera first.
const BASE_PRIORITY = 1e12;
// Between depths, more than any angle (degrees) between two places.
const BASE_DEPTH_STEP = 1e3;
const DEG = Math.PI / 180;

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

// Degrees between two places (latitude, longitude in degrees).
function angleBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const s1 = Math.sin(((lat2 - lat1) * DEG) / 2);
  const s2 = Math.sin(((lon2 - lon1) * DEG) / 2);
  const h = s1 * s1 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * s2 * s2;
  return (2 * Math.asin(Math.min(Math.sqrt(h), 1))) / DEG;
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
  /** projection times inverse world matrix, and whether its depth is reversed */
  view: Matrix4;
  reversedDepth: boolean;
  /** pixels a unit spans at distance 1 */
  perUnit: number;
  seen: number;
};

/**
 * The main thread's side of the data tiles: the tiles loaded and kept within the budget
 * (`TileStreamer`), the base level first and for good, what to load as the frame on the
 * companion answers (`DataTileFrame`), what is drawn kept in (`drawn`, as `DataTileDrawing`
 * draws it), and where a swap's vertices start (`startHeights`).
 */
export class DataTileHost {
  readonly streamer: TileStreamer<DataTile>;
  /** the base level's depth: every tile down to it loaded first and kept */
  readonly baseDepth: number;
  /** every tile of the base level, coarsest first */
  readonly baseKeys: readonly number[];
  /** the last answer taken: what to keep in and load */
  loading: DataTileFrameOutput | null = null;
  // The base level's tiles come back, in or not (a failure is asked for again later).
  private readonly baseSettled = new Set<number>();
  // Per tile in, what choosing it reads.
  private readonly infos = new Map<number, DataTileInfo>();
  private readonly tilesIn = new Map<number, DataTileInfo>();
  private readonly tilesOut = new Set<number>();
  private sentGlobe = -1;
  private sentGeneration = -1;
  // Where the camera was last over the Earth: the base level loads nearest it first.
  private readonly eyeAt = { latitude: 0, longitude: 0 };
  // What is drawn: the tiles drawn from and those swaps start from, kept in.
  private drawnKeys: number[] = [];
  private drawnKey = '';
  /** per tile swapped from, its mesh located */
  private readonly locators = new Map<
    number,
    {
      mesh: number;
      at: (x: number, y: number) => number;
      drop: (x: number, y: number) => number;
    }
  >();
  /** per square swapping, its start heights, and what they were read for */
  private readonly starts = new Map<
    number,
    { name: string; heights: Float32Array }
  >();

  constructor(options: {
    load: (key: number) => Promise<DataTile | null>;
    /** bytes the tiles in may hold; the frame's `budget`. Default `DATA_TILE_BUDGET` */
    budget?: number;
    /**
     * the base level: the depth down to which every tile is loaded first and never let go, the
     * least detail drawn wherever the view asks for as much or more. Default 3 (170 tiles,
     * some 25 MB, cells of some 20 km)
     */
    baseDepth?: number;
    onLoad?: (key: number, tile: DataTile) => void;
    onEvict?: (key: number) => void;
  }) {
    this.baseDepth = options.baseDepth ?? 3;
    this.baseKeys = geoTileKeysTo(this.baseDepth);
    const base = new Set(this.baseKeys);
    const settled = (key: number) => () => {
      this.baseSettled.add(key);
    };
    this.streamer = new TileStreamer<DataTile>(
      {
        load: key => {
          const loading = options.load(key);
          if (base.has(key)) loading.then(settled(key), settled(key));
          return loading;
        },
        bytes: dataTileBytes,
      },
      {
        budget: options.budget ?? DATA_TILE_BUDGET,
        keepDepth: this.baseDepth,
        onLoad: (key, tile) => {
          const info = dataTileInfo(tile);
          this.infos.set(key, info);
          this.tilesOut.delete(key);
          this.tilesIn.set(key, info);
          options.onLoad?.(key, tile);
        },
        onEvict: key => {
          this.infos.delete(key);
          this.tilesIn.delete(key);
          this.tilesOut.add(key);
          this.locators.delete(key);
          options.onEvict?.(key);
        },
      },
    );
    // The base level asked for at once, before the frame first answers.
    this.refresh();
  }

  /** whether every tile of the base level has come back: nothing is drawn before */
  get baseReady(): boolean {
    return this.baseSettled.size >= this.baseKeys.length;
  }

  /** how many of the base level's tiles have come back */
  get baseSettledCount(): number {
    return this.baseSettled.size;
  }

  /** whether tiles came or went that the frame has not been told of */
  get pending(): boolean {
    return this.tilesIn.size > 0 || this.tilesOut.size > 0;
  }

  /** What choosing a tile in reads (`DataTileDrawing.choose`'s `tile`); undefined while it is not in. */
  info(key: number): DataTileInfo | undefined {
    return this.infos.get(key);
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
      for (const [key, info] of this.infos) this.tilesIn.set(key, info);
    }
    view.globe.geographic(view.eye, this.eyeAt);
    const globe =
      view.globe.version !== this.sentGlobe ? view.globe.state() : undefined;
    this.sentGlobe = view.globe.version;
    const input: DataTileFrameInput = {
      now: view.now,
      globe,
      eye: [view.eye.x, view.eye.y, view.eye.z],
      view: view.view.toArray(),
      reversedDepth: view.reversedDepth,
      perUnit: view.perUnit,
      seen: view.seen,
      keptDepth: this.streamer.keptDepth,
      tilesIn: [...this.tilesIn.values()],
      tilesOut: [...this.tilesOut],
    };
    this.tilesIn.clear();
    this.tilesOut.clear();
    return input;
  }

  /** Take an answer: what it holds kept in, what it wants loaded (after the base level). */
  take(output: DataTileFrameOutput) {
    this.loading = output;
    this.refresh();
  }

  /**
   * What is drawn now (`DataTileDrawing`): the tiles drawn from and those its swaps start from
   * kept in, whatever the frame last answered.
   */
  drawn(draws: readonly DataTileDraw[]) {
    const keys: number[] = [];
    const sources = new Set<number>();
    const swapping = new Set<number>();
    for (const draw of draws) {
      keys.push(draw.data);
      if (draw.from === null) continue;
      keys.push(draw.from);
      sources.add(draw.from);
      swapping.add(draw.key);
    }
    // What the swaps under way start from: the rest let go.
    for (const key of this.locators.keys())
      if (!sources.has(key)) this.locators.delete(key);
    for (const key of this.starts.keys())
      if (!swapping.has(key)) this.starts.delete(key);
    const drawnKey = keys.join(',');
    if (drawnKey === this.drawnKey) return;
    this.drawnKey = drawnKey;
    this.drawnKeys = keys;
    this.refresh();
  }

  /**
   * Where a square's vertices start a swap from: `from`'s surface under each, as it was drawn
   * there (`fromMesh`). Read once a swap, exact (`dataTileMeshLocator`), for every vertex of the
   * tile, so a change of its mesh meanwhile reads the same. Null for a fill, where it has no
   * `from`, or that tile is gone.
   */
  startHeights(draw: DataTileDraw): Float32Array | null {
    if (draw.from === null || draw.data !== draw.key) return null;
    const tile = this.streamer.get(draw.data);
    const source = this.streamer.get(draw.from);
    if (!tile || !source) return null;
    const [depth, column, row] = tileAddress(draw.key);
    const [fromDepth, fromColumn, fromRow] = tileAddress(draw.from);
    const levels = depth - fromDepth;
    // A swap's source covers it: an ancestor.
    if (levels <= 0) return null;
    const fromMesh = Math.min(draw.fromMesh, source.meshes.length - 1);
    const name = `${draw.data}:${draw.from}:${fromMesh}`;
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
    const heights = new Float32Array(tile.heights.length);
    for (let i = 0; i < heights.length; i++) {
      const x = (ox + coords[2 * i]) / scale;
      const y = (oy + coords[2 * i + 1]) / scale;
      heights[i] = locator.at(x, y) + locator.drop(x, y);
    }
    this.starts.set(draw.key, { name, heights });
    return heights;
  }

  // What the streamer keeps in and loads: what is drawn and what the frame holds, the base level
  // first, then what the frame wants.
  private refresh() {
    const { streamer, eyeAt } = this;
    const wants: TileWant[] = [];
    for (const key of this.baseKeys) {
      if (streamer.get(key)) continue;
      const [west, north, span] = geoTileRegion(key);
      const angle = angleBetween(
        eyeAt.latitude,
        eyeAt.longitude,
        north - span / 2,
        west + span / 2,
      );
      wants.push({
        key,
        priority: BASE_PRIORITY - tileDepth(key) * BASE_DEPTH_STEP - angle,
      });
    }
    if (this.loading) wants.push(...this.loading.want);
    streamer.update([...(this.loading?.held ?? []), ...this.drawnKeys], wants);
  }
}
