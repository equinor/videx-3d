import type {
  GeoReliefGrid,
  ReliefTile,
} from '../../sdk/geometries/relief-tiles';

/**
 * Generator key for one tile of the relief (a `GeoRelief`): its layers merged onto the
 * tile, a geographic one (see `generateSceneryReliefTile`, `buildGeoReliefTile`). The
 * relief's tiles, the overview past them and a `GeoMap` (a `Minimap`'s too) are all drawn
 * from these. Asked for a `GeoReliefGridRequest` instead of a tile's key, the heights of
 * that grid of tiles stitched into one (`buildGeoReliefTileGrid`): a `Scenery`'s ground map.
 */
export const sceneryReliefTile = 'sceneryReliefTile';

/**
 * Generator key for one data tile of the relief (a `GeoRelief`): its layers merged onto a
 * geographic tile, with the parts asked for — its heights, and its meshes (see
 * `generateDataTile`, documents/tiles-redesign.md). Register it with {@link dataTileMeshes}.
 */
export const dataTile = 'dataTile';

/**
 * Generator key for a data tile's meshes, built onto its heights already in (see
 * `generateDataTileMeshes`): a tile a map loaded first, which the view then draws.
 */
export const dataTileMeshes = 'dataTileMeshes';

/** What the {@link sceneryReliefTile} generator returns for a tile. */
export type SceneryReliefTileResponse = ReliefTile | null;

/** What the {@link sceneryReliefTile} generator returns for a grid of tiles. */
export type SceneryReliefGridResponse = GeoReliefGrid | null;
