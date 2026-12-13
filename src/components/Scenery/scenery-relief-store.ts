// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md, "Tiles as a service"): the
// data tiles' relief store as what draws or reads it in a renderer takes it. Not exported yet.

import {
  DATA_TILE_CELLS,
  DATA_TILE_DETAIL,
  type DataTile,
} from '../../sdk/geometries/data-tile';
import type { ReliefTile } from '../../sdk/geometries/relief-tiles';
import type { TileSlots, TileStore } from '../../sdk/tiles/tile-store';
import type { SceneryGroundTiles } from './scenery-ground';
import { SceneryReliefTileTextures } from './scenery-relief-tiles';

/** Texture slots in a renderer for the relief store's tiles by default (`GeoRelief`'s `slots`): as many as a view draws, with room for the ground's maps. */
export const RELIEF_STORE_SLOTS = 512;

/**
 * Of a renderer's relief slots, those left to the `Scenery`'s ground maps (`reliefGroundTiles`),
 * which take theirs in the frame they are drawn: the Earth's, from the base level (at depth 3 at
 * most: 128 tiles round the globe), and the two about the camera (some 30 tiles each at
 * mid-latitudes).
 */
export const RELIEF_GROUND_MAP_SLOTS = 192;

/**
 * The most tiles the relief draws from at once (`DataTileChoiceRules.slots`) in `slots` texture
 * slots: those the ground's maps leave. Past them it draws coarser, never with holes (2026-12-12:
 * the ground's half pixel took all 512, and the squares past them went undrawn).
 */
export function reliefDrawSlots(slots = RELIEF_STORE_SLOTS): number {
  return Math.max(slots - RELIEF_GROUND_MAP_SLOTS, 0);
}

/** The relief store's tiles in a renderer: their heights, normals and layers, as the relief's materials read them. */
export type ReliefStoreSlots = TileSlots<
  DataTile,
  ReliefTile,
  SceneryReliefTileTextures
>;

/**
 * The relief store's tiles in `renderer`'s texture slots: the same for everything that draws or
 * reads them there (the relief's drawing, the `Scenery`'s ground maps, a map in a context of its
 * own), so a tile is put in once. `slots` is how many, the first time they are asked for there
 * (default {@link RELIEF_STORE_SLOTS}): asked again with more, they are made anew only once let
 * go (`TileStore.releaseSlots`).
 */
export function reliefStoreSlots(
  store: TileStore<DataTile>,
  renderer: object,
  slots = RELIEF_STORE_SLOTS,
): ReliefStoreSlots {
  return store.slots(
    renderer,
    'relief',
    () =>
      new SceneryReliefTileTextures(DATA_TILE_CELLS, slots, DATA_TILE_DETAIL),
    tile => tile.relief,
  );
}

/** The relief store as a `SceneryGround` draws its maps from it, through `slots`. */
export function reliefGroundTiles(
  store: TileStore<DataTile>,
  slots: ReliefStoreSlots,
): SceneryGroundTiles {
  return {
    key: store.key,
    get version() {
      return store.version;
    },
    get ready() {
      return store.baseReady;
    },
    baseDepth: store.baseDepth,
    cells: DATA_TILE_CELLS,
    heights: slots.textures.heights,
    has: key => store.get(key) !== undefined,
    slotOf: key => {
      const tile = store.get(key);
      return tile ? slots.slotOf(key, tile) : -1;
    },
    highest: key => store.get(key)?.max ?? 0,
  };
}
