import type { DataTile } from '../../sdk/geometries/data-tile';
import type { TileRegistry } from '../../sdk/tiles/tile-registry';
import { tileDepth, tileParent } from '../../sdk/tiles/tile-keys';
import type { TileStore } from '../../sdk/tiles/tile-store';
import type { SceneryReliefHub } from '../Scenery/scenery-relief-hub';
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
 * tiles); without one, from the relief hub (today's relief, `TodayRelief` in the debug stories,
 * and a `Scenery` outside a `World`). Null where no tile is in.
 */
export class WorldReliefHeights {
  private readonly tiles: WorldReliefHeightsTiles | null;
  private readonly hub: SceneryReliefHub;
  // The store last asked for, and how many times it changed: part of the version.
  private last: TileStore<DataTile> | null = null;
  private generation = 0;
  private highestOf = { version: -1, value: 0 };

  constructor(tiles: WorldReliefHeightsTiles | null, hub: SceneryReliefHub) {
    this.tiles = tiles;
    this.hub = hub;
  }

  /** a relief answers: the `World`'s relief store, or the hub with tiles drawn */
  get present(): boolean {
    return !!this.store() || !!this.hub.current;
  }

  /** The ground's height at a point (degrees), metres over the sea, from the finest tile in there; null where none is. */
  heightAt(longitude: number, latitude: number): number | null {
    const store = this.store();
    if (store) return store.heightAt(longitude, latitude);
    return this.hub.current?.heightAt(longitude, latitude) ?? null;
  }

  /**
   * The lowest and highest ground over a geographic tile, metres over the sea, from the finest
   * tile in over it (its own, or its nearest ancestor in); null where none is.
   */
  rangeAt(key: number): [low: number, high: number] | null {
    const store = this.store();
    if (!store) return this.hub.current?.rangeAt(key) ?? null;
    for (let at = key; ; at = tileParent(at)) {
      const tile = store.get(at);
      if (tile) return [tile.min, tile.max];
      if (tileDepth(at) === 0) return null;
    }
  }

  /** The highest ground in, metres over the sea; 0 with none. */
  get highest(): number {
    const store = this.store();
    if (!store) return this.hub.current?.highest ?? 0;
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

  /** Changes as tiles come in and go, or the relief does: what was placed by these may be placed again. */
  get version(): number {
    const store = this.store();
    const count = store
      ? store.version
      : (this.hub.current?.resident ?? -1) + 1;
    return this.generation * 2 ** 32 + count;
  }

  /** Called as tiles come in and go, or the relief changes. Returns the release. */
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
    const releaseHub = this.hub.subscribe(listener);
    return () => {
      releaseStore?.();
      releaseTiles?.();
      releaseHub();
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
