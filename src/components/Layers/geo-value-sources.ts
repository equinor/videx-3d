import { useMemo } from 'react';
import { useGenerator } from '../../hooks/useGenerator';
import {
  GEO_VALUE_TILE_SIZE,
  GeoValuePointIndex,
  geoGridCovers,
  geoGridRange,
  geoGridTile,
  geoPointsAbsolute,
  geoPointsRange,
  geoPointsTile,
  geoValueKey,
  packGeoValuePoints,
  type GeoGrid,
  type GeoPointsAggregate,
  type GeoPointsKernelShape,
  type GeoValuePoint,
  type GeoValueTile,
} from '../../sdk/layers/geo-value-tiles';
import { geoValueFormat } from './geo-value-layer';
import type { GeoTileLayerSource } from './GeoTileLayer';
import { geoValuePoints } from './layer-defs';

// The value layers' tiles, wherever they are drawn: a value layer in the scene (`GeoGridLayer`,
// `GeoPointHeatMap`) and its twin on a map take the same source.

/** A value layer's tiles, and the range their values are mapped over (see `GeoValueTile`). */
export type GeoValueSource = {
  /** its tiles; null for no data */
  source: GeoTileLayerSource | null;
  /** the data's range, the tiles' values mapped over it */
  range: [number, number];
  /** the range a ramp spans by default */
  rampRange: [number, number];
  /** the tiles hold the value itself, not a mean (`geoPointsAbsolute`) */
  absolute: boolean;
};

/**
 * A grid's weight under which it fades: at its edges and next to a node with none, over about
 * half a cell.
 */
export const GEO_GRID_MIN_WEIGHT = 0.5;

/**
 * A grid's tiles (`geoGridTile`): its values between the nodes bilinear, or with `interpolate`
 * false each node's over its cell, mapped over the grid's range. Made on this thread as they
 * are first drawn.
 */
export function useGeoGridSource(
  grid: GeoGrid | null,
  interpolate: boolean,
): GeoValueSource {
  const range = useMemo(
    () => (grid ? geoGridRange(grid) : ([0, 0] as [number, number])),
    [grid],
  );
  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (!grid) return null;
    const cell =
      typeof grid.cell === 'number' ? [grid.cell, grid.cell] : grid.cell;
    const dataKey = geoValueKey(
      grid.west,
      grid.north,
      cell[0],
      cell[1],
      grid.nx,
      grid.ny,
      grid.values,
    );
    return {
      key: `geo-grid:${dataKey}:${interpolate ? 'bilinear' : 'nearest'}`,
      size: GEO_VALUE_TILE_SIZE,
      format: geoValueFormat(interpolate),
      covers: key => geoGridCovers(grid, key),
      load: async key =>
        geoGridTile(grid, key, GEO_VALUE_TILE_SIZE, range, !interpolate),
    };
  }, [grid, interpolate, range]);
  return { source, range, rampRange: range, absolute: false };
}

/** How scattered points are made a field (see `GeoPointHeatMapProps`). */
export type GeoPointsField = {
  aggregate: GeoPointsAggregate;
  percentile: number;
  kernel: GeoPointsKernelShape;
  radius: number;
};

/**
 * Scattered points' tiles (`geoPointsTile`), each place their `aggregate` under the `kernel`:
 * made by the `geoValuePoints` generator where one is registered, else on this thread, from the
 * points within reach of each (`GeoValuePointIndex`).
 */
export function useGeoPointsSource(
  points: readonly GeoValuePoint[] | null,
  { aggregate, percentile, kernel, radius }: GeoPointsField,
): GeoValueSource {
  const absolute = geoPointsAbsolute(aggregate);
  // Only a percentile's own makes the tiles again.
  const share = aggregate === 'percentile' ? percentile : 50;
  const packed = useMemo(
    () => (points ? packGeoValuePoints(points) : null),
    [points],
  );
  const index = useMemo(
    () => (packed ? new GeoValuePointIndex(packed, radius, kernel) : null),
    [packed, radius, kernel],
  );
  // The values' range, the tiles map them over: a density's 0 to 1 (as it is), a sum's scaled by
  // the greatest value alone; the ramp's by default the field's (`fieldRange`).
  const range = useMemo<[number, number]>(() => {
    if (aggregate === 'density' || !packed) return [0, 1];
    const [low, high] = geoPointsRange(packed);
    if (aggregate === 'sum')
      return [0, Math.max(Math.abs(low), Math.abs(high)) || 1];
    return [low, high];
  }, [packed, aggregate]);
  const rampRange = useMemo<[number, number]>(() => {
    if (!index || !absolute) return range;
    const [low, high] = index.fieldRange(aggregate);
    return high > low ? [low, high] : [0, 1];
  }, [index, absolute, aggregate, range]);

  // Tiles from the generator where it is registered; on this thread if not.
  const generate = useGenerator<GeoValueTile>(geoValuePoints);
  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (!packed || !index || index.count === 0) return null;
    const [low, high] = range;
    let worker = true;
    return {
      key: `geo-points:${geoValueKey(packed)}:${radius}:${kernel}:${aggregate}:${share}`,
      size: GEO_VALUE_TILE_SIZE,
      format: geoValueFormat(true),
      covers: key => index.covers(key),
      load: async key => {
        const near = index.near(key);
        if (worker) {
          try {
            const tile = await generate(
              near,
              key,
              GEO_VALUE_TILE_SIZE,
              radius,
              aggregate,
              kernel,
              share,
              low,
              high,
            );
            if (tile) return tile;
          } catch {
            // Not registered: made here from now on.
          }
          worker = false;
        }
        return geoPointsTile(
          near,
          key,
          GEO_VALUE_TILE_SIZE,
          { radius, aggregate, shape: kernel, percentile: share },
          range,
        );
      },
    };
  }, [packed, index, range, radius, kernel, aggregate, share, generate]);
  return { source, range, rampRange, absolute };
}
