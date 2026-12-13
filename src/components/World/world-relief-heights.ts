import type { DataTile } from '../../sdk/geometries/data-tile';
import type { TileRegistry } from '../../sdk/tiles/tile-registry';
import { tileDepth, tileParent } from '../../sdk/tiles/tile-keys';
import type { TileStore } from '../../sdk/tiles/tile-store';
import { RELIEF_TILES } from './world-tiles';

/** What {@link WorldReliefHeights} needs of a `World`'s tiles: its stores by name. */
export type WorldReliefHeightsTiles = Pick<
  TileRegistry<unknown>,
  'store' | 'subscribe'
>;

/**
 * The heights of a `World`'s relief where its tiles are in: the data answer
 * (documents/tiles-redesign.md, "The answers"), for what reads the ground rather than meets it
 * as drawn — the sea's depth under what floats, labels lifted over land, symbols on the ground,
 * the camera's navigation. From the `World`'s relief store (`RELIEF_TILES`, a `GeoRelief`'s data
 * tiles). Null where no tile is in, and everywhere without a store (a `Scenery` outside a
 * `World`).
 */
export class WorldReliefHeights {
  private readonly tiles: WorldReliefHeightsTiles | null;
  // The store last asked for, and how many times it changed: part of the version.
  private last: TileStore<DataTile> | null = null;
  private generation = 0;
  private highestOf = { version: -1, value: 0 };

  /** @internal Made by the `World`. */
  constructor(tiles: WorldReliefHeightsTiles | null) {
    this.tiles = tiles;
  }

  /** a relief answers: the `World`'s relief store is there */
  get present(): boolean {
    return !!this.store();
  }

  /** The ground's height at a point (degrees), metres over the sea, from the finest tile in there; null where none is. */
  heightAt(longitude: number, latitude: number): number | null {
    return this.store()?.heightAt(longitude, latitude) ?? null;
  }

  /**
   * The lowest and highest ground over a geographic tile, metres over the sea, from the finest
   * tile in over it (its own, or its nearest ancestor in); null where none is.
   */
  rangeAt(key: number): [low: number, high: number] | null {
    const store = this.store();
    if (!store) return null;
    for (let at = key; ; at = tileParent(at)) {
      const tile = store.get(at);
      if (tile) return [tile.min, tile.max];
      if (tileDepth(at) === 0) return null;
    }
  }

  /** The highest ground in, metres over the sea; 0 with none. */
  get highest(): number {
    const store = this.store();
    if (!store) return 0;
    if (this.highestOf.version !== store.version) {
      let highest = 0;
      for (const key of store.streamer.keys()) {
        const tile = store.get(key);
        if (tile) highest = Math.max(highest, tile.max);
      }
      this.highestOf = { version: store.version, value: highest };
    }
    return this.highestOf.value;
  }

  /** Changes as tiles come in and go, or the store does: what was placed by these may be placed again. */
  get version(): number {
    return this.generation * 2 ** 32 + (this.store()?.version ?? 0);
  }

  /** Called as tiles come in and go, or the store changes. Returns the release. */
  subscribe(listener: () => void): () => void {
    let watched: TileStore<DataTile> | null = null;
    let releaseStore: (() => void) | null = null;
    const watch = () => {
      const store = this.store();
      if (store === watched) return;
      releaseStore?.();
      watched = store;
      releaseStore = store ? store.onChange(() => listener()) : null;
    };
    watch();
    const releaseTiles = this.tiles?.subscribe(() => {
      watch();
      listener();
    });
    return () => {
      releaseStore?.();
      releaseTiles?.();
    };
  }

  private store(): TileStore<DataTile> | null {
    const store = this.tiles?.store<TileStore<DataTile>>(RELIEF_TILES) ?? null;
    if (store !== this.last) {
      this.last = store;
      this.generation++;
      this.highestOf.version = -1;
    }
    return store;
  }
}
