// A map's top-down selection of a store's tiles (documents/working/tiles.md, "Maps"). Internal.

import {
  selectGeoMapTiles,
  type GeoMapTileInfo,
  type GeoMapTileOptions,
} from './geo-tile-select';
import { TILE_MAP_LANE, type TileStore } from './tile-store';
import type { TileWant } from './tile-streamer';

/** What a {@link TopDownTileSelection} chooses over: a map's bounds and the depth it shows. */
export type TopDownTileChoice = Omit<GeoMapTileOptions, 'info'>;

/** How a {@link TopDownTileSelection} reads and asks for its store's tiles. */
export type TopDownTileOptions<T> = {
  /** what choosing reads of a tile in */
  info(tile: T): GeoMapTileInfo;
  /** the parts it wants its tiles with (`TileWant.parts`). Default all */
  parts?: number;
  /** the lane it wants them in. Default `TILE_MAP_LANE` */
  lane?: number;
  /**
   * whether its source has anything over a tile (`TileStoreSource.covers`): one it does not is
   * neither wanted nor gone into, and nothing stands in for it, as if it were in with nothing
   * on it. Default all
   */
  covers?: (key: number) => boolean;
};

// A tile with nothing over it: drawn as nothing, nothing finer gone into.
const NOTHING: GeoMapTileInfo = { leaf: true };

/**
 * A top-down view's selection over a store (documents/working/tiles-redesign.md, "Tiles as a
 * service"): a map's, beside the main view's selection of the same store. It draws from the
 * tiles in — whoever loaded them, the base level standing in until finer ones come — and wants
 * what it lacks in a lane of its own, below the main view's, with only the parts it draws (a map
 * needs no meshes). What it chooses is told the store at each {@link choose}, kept until the
 * next; it is told ({@link onChange}) only of the tiles it drew, went through or wants coming in
 * or going, not of every tile the store takes in.
 */
export class TopDownTileSelection<T> {
  /** the tiles chosen to draw, the finest first (`selectGeoMapTiles`' `draw`) */
  draw: readonly number[] = [];
  /** a tile it drew, went through or wants came in or went: choose again */
  onChange: () => void = () => {};
  private watched: ReadonlySet<number> = new Set();
  private readonly unsubscribe: () => void;

  constructor(
    readonly store: TileStore<T>,
    private readonly options: TopDownTileOptions<T>,
  ) {
    this.unsubscribe = store.onChange(key => {
      if (this.watched.has(key)) this.onChange();
    });
  }

  /**
   * The tiles to draw over `choice`, from the tiles in that `usable` takes (a texture slot
   * found for it, say: one not taken is passed over, its ancestor standing in); what it lacks
   * wanted of the store. A tile its source does not cover (`covers`) may be among them, not in.
   */
  choose(
    choice: TopDownTileChoice,
    usable?: (key: number, tile: T) => boolean,
  ): readonly number[] {
    const { store, options } = this;
    const covers = options.covers;
    const selection = selectGeoMapTiles({
      ...choice,
      info: key => {
        const tile = store.get(key);
        if (!tile) return covers && !covers(key) ? NOTHING : undefined;
        if (usable && !usable(key, tile)) return undefined;
        return options.info(tile);
      },
    });
    const lane = options.lane ?? TILE_MAP_LANE;
    const want: TileWant[] = selection.want.map(({ key, priority }) => ({
      key,
      priority,
      lane,
      parts: options.parts,
    }));
    store.use(this, selection.used, want);
    const watched = new Set(selection.used);
    for (const { key } of want) watched.add(key);
    this.watched = watched;
    this.draw = selection.draw;
    return selection.draw;
  }

  /** Keep and want nothing more of the store. */
  dispose() {
    this.unsubscribe();
    this.store.release(this);
    this.watched = new Set();
  }
}
