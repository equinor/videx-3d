import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import {
  geoPointsTile,
  type GeoPointsKernel,
  type GeoValueTile,
} from '../sdk/layers/geo-value-tiles';

/**
 * A value layer's tile made from points (see `geoPointsTile`), for `GeoPointHeatMap`: the points
 * near the tile `key` as its texels. Reads nothing from the store: the points come with the
 * call, only those within reach of the tile (`GeoValuePointIndex.near`).
 *
 * @param points the points near the tile: longitude, latitude and value each
 * @param key the tile (see `geoTileKeyAt`)
 * @param size texels along its side, its border aside
 * @param radius the kernel's width (σ), metres
 * @param mode `'mean'` or `'density'`
 * @param low the least value, mapped to 0 (`'mean'`)
 * @param high the greatest, mapped to 1
 */
export async function generateGeoValuePoints(
  this: ReadonlyStore,
  points: Float64Array,
  key: number,
  size: number,
  radius: number,
  mode: GeoPointsKernel['mode'],
  low: number,
  high: number,
): Promise<GeoValueTile> {
  const tile = geoPointsTile(points, key, size, { radius, mode }, [low, high]);
  return transfer(tile, [tile.data.buffer as ArrayBuffer]);
}
