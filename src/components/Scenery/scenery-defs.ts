import type { ReliefTile } from '../../sdk/geometries/relief-tiles';

/**
 * Generator key for one tile of a relief: its layers merged onto the tile, a geographic one
 * (see `generateSceneryReliefTile`, `buildGeoReliefTile`). What a `GeoMap` draws (a
 * `Minimap`'s too) where no `GeoRelief` in its `World` holds the same relief: the
 * `GeoRelief`'s own tiles are the `dataTile` generator's.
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
