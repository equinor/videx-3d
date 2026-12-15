import { tileColumn, tileDepth, tileKey, tileRow } from './tile-keys';

// ⚠️ Free of three.js: the tiles' builders run where the generators run.

/**
 * Degrees a root of the geographic quadtree spans, in longitude and in latitude: two
 * roots, the western and the eastern hemisphere, each from pole to pole. A tile at depth
 * `d` spans `180 / 2^d` degrees each way. Its column `i` runs east from 180°W, its row `j`
 * south from 90°N; keys, parents and children are `tileKey`'s.
 *
 * @group Tiles
 */
export const GEO_TILE_ROOT_SPAN = 180;

/**
 * The geographic quadtree's two roots, west and east.
 *
 * @group Tiles
 */
export const GEO_TILE_ROOTS: readonly number[] = [
  tileKey(0, 0, 0),
  tileKey(0, 1, 0),
];

/**
 * The west longitude, the north latitude and the span of a geographic tile, in degrees.
 *
 * @group Tiles
 */
export function geoTileRegion(key: number): [number, number, number] {
  return geoTileRegionInto(key, [0, 0, 0]);
}

/**
 * {@link geoTileRegion} into `out`, which it returns: for code run each frame.
 *
 * @group Tiles
 */
export function geoTileRegionInto<T extends { [index: number]: number }>(
  key: number,
  out: T,
): T {
  const span = GEO_TILE_ROOT_SPAN / 2 ** tileDepth(key);
  out[0] = -180 + tileColumn(key) * span;
  out[1] = 90 - tileRow(key) * span;
  out[2] = span;
  return out;
}

/**
 * A geographic tile's square relative to a point (`originLongitude`, `originLatitude`):
 * its west longitude east of the point (its middle taken the short way round), its north
 * latitude south of it (degrees: as `geoTileSquare`'s, less the point's), and its span. Worked in
 * 64-bit floats, so a shader reading the square in 32 keeps its precision near the point.
 *
 * @group Tiles
 */
export function geoTileSquareFrom(
  key: number,
  originLongitude: number,
  originLatitude: number,
): [number, number, number] {
  const [west, north, span] = geoTileRegion(key);
  // Its middle the short way round, so a tile about the point covers it either side.
  let middle = west + span / 2 - originLongitude;
  middle -= 360 * Math.floor((middle + 180) / 360);
  return [middle - span / 2, originLatitude - north, span];
}

/**
 * The geographic tile at `depth` that holds `longitude`, `latitude` (degrees): the
 * longitude taken about the globe, the latitude clamped to the poles. A point on an edge
 * belongs to the tile east and south of it.
 *
 * @group Tiles
 */
export function geoTileKeyAt(
  depth: number,
  longitude: number,
  latitude: number,
): number {
  const span = GEO_TILE_ROOT_SPAN / 2 ** depth;
  const columns = 2 ** (depth + 1);
  const rows = 2 ** depth;
  const east = (((longitude + 180) % 360) + 360) % 360;
  const south = Math.min(Math.max(90 - latitude, 0), 180);
  return tileKey(
    depth,
    Math.min(Math.floor(east / span), columns - 1),
    Math.min(Math.floor(south / span), rows - 1),
  );
}

/**
 * The geographic tile at the same depth `columns` east and `rows` south of `key`: round
 * the globe in longitude, null past a pole.
 *
 * @group Tiles
 */
export function geoTileNeighbour(
  key: number,
  columns: number,
  rows: number,
): number | null {
  const depth = tileDepth(key);
  const row = tileRow(key) + rows;
  if (row < 0 || row >= 2 ** depth) return null;
  const across = 2 ** (depth + 1);
  return tileKey(
    depth,
    (((tileColumn(key) + columns) % across) + across) % across,
    row,
  );
}

/**
 * The geographic tiles at the same depth touching `key`, across its edges and its corners
 * (none past a pole): the neighbours a quadtree balanced over them (`balance` of
 * `selectQuadtreeTiles`) keeps within a level of it.
 *
 * @group Tiles
 */
export function geoTileNeighbours(key: number): number[] {
  const out: number[] = [];
  for (let rows = -1; rows <= 1; rows++)
    for (let columns = -1; columns <= 1; columns++) {
      if (columns === 0 && rows === 0) continue;
      const neighbour = geoTileNeighbour(key, columns, rows);
      if (neighbour !== null && neighbour !== key) out.push(neighbour);
    }
  return out;
}
