import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import {
  geoPointsTile,
  type GeoPointsAggregate,
  type GeoPointsKernelShape,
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
 * @param aggregate what each place takes of the points about it (`GeoPointsAggregate`)
 * @param shape the kernel's shape (`GeoPointsKernelShape`)
 * @param percentile with `'percentile'`, which: 0–100
 * @param low the value mapped to 0
 * @param high the value mapped to 1
 */
export async function generateGeoValuePoints(
  this: ReadonlyStore,
  points: Float64Array,
  key: number,
  size: number,
  radius: number,
  aggregate: GeoPointsAggregate,
  shape: GeoPointsKernelShape,
  percentile: number,
  low: number,
  high: number,
): Promise<GeoValueTile> {
  const tile = geoPointsTile(
    points,
    key,
    size,
    { radius, aggregate, shape, percentile },
    [low, high],
  );
  return transfer(tile, [tile.data.buffer as ArrayBuffer]);
}
