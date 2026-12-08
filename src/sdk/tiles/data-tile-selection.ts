// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md, "Tiles as a service"): not
// exported yet.

import {
  DATA_TILE_CELLS,
  dataTileBytes,
  dataTileDrop,
  dataTileMeshLocator,
  type DataTile,
} from '../geometries/data-tile';
import {
  DataTileDrawing,
  type DataTileDraw,
  type DataTileDrawOptions,
  type DataTileDrawView,
} from './data-tile-draws';
import type {
  DataTileFrameInput,
  DataTileFrameOutput,
  DataTileInfo,
} from './data-tile-frame';
import { tileAddress } from './tile-keys';
import type { TileStore } from './tile-store';

/** The data tiles' base level: every tile to depth 3 (170 tiles, some 25 MB, cells of some 20 km). */
export const DATA_TILE_BASE_DEPTH = 3;

/** What choosing reads of a data tile in. */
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

/**
 * A view's selection over a store of data tiles (documents/tiles-redesign.md, "Tiles as a
 * service"): what the view wants loaded, as the frame on the companion answers it
 * (`DataTileFrame`, fed by {@link input} and {@link take}), and what it draws from the tiles in
 * (`DataTileDrawing`, {@link choose} and {@link advance}), with where a swap's vertices start
 * ({@link startHeights}). What it holds — the answer's tiles, those drawn and those swaps start
 * from — and wants are told its store each time they change ({@link TileStore.use}). What it
 * draws is published as {@link draws}, {@link version} counting each change.
 */
export class DataTileSelection {
  readonly drawing: DataTileDrawing;
  /** the last answer taken: what to keep in and load */
  loading: DataTileFrameOutput | null = null;
  /** counts the changes to what it draws: a new choice, or swaps moved on */
  version = 0;
  // Per tile in, what choosing it reads; and the tiles come and gone the frame was not told of.
  private readonly infos = new Map<number, DataTileInfo>();
  private readonly tilesIn = new Map<number, DataTileInfo>();
  private readonly tilesOut = new Set<number>();
  private sentGlobe = -1;
  private sentGeneration = -1;
  private readonly eyeAt = { latitude: 0, longitude: 0 };
  // What is drawn: the tiles drawn from and those swaps start from, kept in.
  private drawnKeys: number[] = [];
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
  private readonly unsubscribe: () => void;

  constructor(
    readonly store: TileStore<DataTile>,
    options: DataTileDrawOptions = {},
  ) {
    this.drawing = new DataTileDrawing(options);
    for (const key of store.streamer.keys()) this.tileIn(key, store.get(key)!);
    this.unsubscribe = store.onChange((key, tile) => {
      if (tile) {
        this.tileIn(key, tile);
        return;
      }
      this.infos.delete(key);
      this.tilesIn.delete(key);
      this.tilesOut.add(key);
      this.locators.delete(key);
    });
  }

  /** The rules and the swaps' time from now on: choose again for them to show. */
  configure(options: DataTileDrawOptions) {
    this.drawing.configure(options);
  }

  /** what it draws now */
  get draws(): readonly DataTileDraw[] {
    return this.drawing.draws;
  }

  /** whether a swap is under way: {@link advance} each frame */
  get active(): boolean {
    return this.drawing.active;
  }

  /** whether tiles came or went that the frame has not been told of */
  get pending(): boolean {
    return this.tilesIn.size > 0 || this.tilesOut.size > 0;
  }

  /** What choosing a tile in reads; undefined while it is not in. */
  info(key: number): DataTileInfo | undefined {
    return this.infos.get(key);
  }

  /**
   * The frame's next input: the view chosen for, the room the store has, and the tiles come
   * in and gone since the last. With a new `generation` (the companion's state made anew), the
   * globe and every tile in again. The store's base level loads nearest this view's eye first.
   */
  input(view: DataTileDrawView, generation = 0): DataTileFrameInput {
    const fresh = generation !== this.sentGeneration;
    if (fresh) {
      this.sentGeneration = generation;
      this.sentGlobe = -1;
      this.tilesOut.clear();
      for (const [key, info] of this.infos) this.tilesIn.set(key, info);
    }
    view.globe.geographic(view.eye, this.eyeAt);
    this.store.focus(this.eyeAt.latitude, this.eyeAt.longitude);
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
      keptDepth: this.store.streamer.keptDepth,
      budget: this.store.roomBytes,
      tilesIn: [...this.tilesIn.values()],
      tilesOut: [...this.tilesOut],
    };
    this.tilesIn.clear();
    this.tilesOut.clear();
    return input;
  }

  /** Take an answer: what it holds kept in, what it wants loaded. */
  take(output: DataTileFrameOutput) {
    this.loading = output;
    this.use();
  }

  /**
   * What to draw for `view`, from the tiles in: each square chosen from the finest tile in over
   * it, its mesh by its distance, and the swaps begun or under way (`DataTileDrawing.choose`).
   */
  choose(view: DataTileDrawView): readonly DataTileDraw[] {
    const draws = this.drawing.choose(view, key => this.infos.get(key));
    this.drawn(draws);
    this.version++;
    return draws;
  }

  /** The swaps' blends at `now`, without choosing again: whether any moved. */
  advance(now: number): boolean {
    const moved = this.drawing.advance(now);
    if (moved) {
      this.drawn(this.drawing.draws);
      this.version++;
    }
    return moved;
  }

  /**
   * Where a square's vertices start a swap from: `from`'s surface under each, as it was drawn
   * there (`fromMesh`). Read once a swap, exact (`dataTileMeshLocator`), for every vertex of the
   * tile, so a change of its mesh meanwhile reads the same. Null for a fill, where it has no
   * `from`, or that tile is gone.
   */
  startHeights(draw: DataTileDraw): Float32Array | null {
    if (draw.from === null || draw.data !== draw.key) return null;
    const tile = this.store.get(draw.data);
    const source = this.store.get(draw.from);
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

  /** Keep and want nothing more of the store. */
  dispose() {
    this.unsubscribe();
    this.store.release(this);
  }

  private tileIn(key: number, tile: DataTile) {
    const info = dataTileInfo(tile);
    this.infos.set(key, info);
    this.tilesOut.delete(key);
    this.tilesIn.set(key, info);
  }

  // What is drawn now: the tiles drawn from and those its swaps start from kept in, whatever the
  // frame last answered; what the swaps no longer start from let go.
  private drawn(draws: readonly DataTileDraw[]) {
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
    for (const key of this.locators.keys())
      if (!sources.has(key)) this.locators.delete(key);
    for (const key of this.starts.keys())
      if (!swapping.has(key)) this.starts.delete(key);
    const was = this.drawnKeys;
    if (keys.length === was.length && keys.every((key, i) => key === was[i]))
      return;
    this.drawnKeys = keys;
    this.use();
  }

  // What it holds and wants, told the store: merged with the other users' at its next flush.
  private use() {
    this.store.use(
      this,
      [...(this.loading?.held ?? []), ...this.drawnKeys],
      this.loading?.want ?? [],
    );
  }
}
