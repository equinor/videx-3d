/**
 * Generator key for one data tile of the relief (a `GeoRelief`, a `GeoMap`): its layers merged
 * onto a geographic tile, with the parts asked for — its heights, and its meshes (see
 * `generateDataTile`, documents/tiles.md). Register it with {@link dataTileMeshes}.
 */
export const dataTile = 'dataTile';

/**
 * Generator key for a data tile's meshes, built onto its heights already in (see
 * `generateDataTileMeshes`): a tile a map loaded first, which the view then draws.
 */
export const dataTileMeshes = 'dataTileMeshes';
