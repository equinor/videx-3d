import { useMemo } from 'react';
import { useGenerator } from '../../hooks/useGenerator';
import {
  GEO_VALUE_TILE_SIZE,
  GeoValuePointIndex,
  geoPointsAbsolute,
  geoPointsMinDepth,
  geoPointsRange,
  geoPointsTile,
  geoValueKey,
  packGeoValuePoints,
  type GeoPointsAggregate,
  type GeoPointsKernelShape,
  type GeoValuePoint,
  type GeoValueTile,
} from '../../sdk/layers/geo-value-tiles';
import {
  geoValueFormat,
  useGeoValueShader,
  type GeoValueRampProps,
} from './geo-value-layer';
import type { GeoTileLayerOptions, GeoTileLayerSource } from './GeoTileLayer';
import { GeoValueTileLayer } from './GeoValueContourLabels';
import { geoValuePoints } from './layer-defs';

/**
 * GeoPointHeatMap props
 * @expand
 */
export type GeoPointHeatMapProps = GeoTileLayerOptions &
  GeoValueRampProps & {
    /** the points, each a value where it was measured. Null draws nothing. A new one makes every tile again: keep it stable */
    points: readonly GeoValuePoint[] | null;
    /**
     * what each place takes of the points about it (see {@link GeoPointsAggregate}): `'mean'`
     * a field of the value measured (a heat flow, say); `'sum'` the values times their weights;
     * `'density'` how densely the points lie, 1 at a lone point; `'min'`, `'max'`, `'median'`,
     * `'percentile'` of the kernel's core; `'nearest'` the nearest point's value. A change makes
     * the tiles again. Default `'mean'`
     */
    aggregate?: GeoPointsAggregate;
    /** with `'percentile'`, which: 0–100, the value with that share of the weight at or below it. Default 50 */
    percentile?: number;
    /**
     * how a point's weight falls off (see {@link GeoPointsKernelShape}): `'gaussian'`,
     * `'epanechnikov'`, `'triangular'` or `'uniform'`, each as wide as the Gaussian of σ
     * `radius`. Default `'gaussian'`
     */
    kernel?: GeoPointsKernelShape;
    /**
     * how far a point reaches, metres: its kernel's σ — a Gaussian reaching on to 5σ, the
     * others to 1.8–2.4σ (`geoPointsReach`). Default 20 000
     */
    radius?: number;
    /**
     * the weight — the kernels summed, 1 at a lone point (a density: the density) — under which
     * it fades out: higher shows only where points lie close. Default 0.5
     */
    minWeight?: number;
  };

/**
 * Values measured at scattered points — heat flow at wells, say — as a field, or how densely the
 * points lie (`aggregate`), coloured through a colour ramp over the Earth: on the relief by
 * default (`drape`), or flat at a height. A {@link GeoTileLayer}: placed on the globe by the
 * points' longitudes and latitudes, no relief needed.
 *
 * Each place takes the points about it, each weighed by its `kernel`, `radius` metres wide
 * (`geoPointsTile`), and gets their `aggregate`: their weighted mean, a sum, their density, the
 * least, greatest, median or a `percentile` of those in the kernel's core, or the nearest one's
 * value. Its tiles hold the data, not colours, so the ramp (`colorRamp`, `rampMin`, `rampMax`,
 * `reverseRamp`) and `minWeight` change the look at once; a new `radius`, `kernel`, `aggregate`
 * or `percentile` makes them again. It fades out where the weight falls under `minWeight`. Its
 * tiles are drawn with texels of at most a fifth of the radius (`geoPointsMinDepth`: coarser,
 * where tiles of two levels meet their linear filtering differs enough to show a line;
 * `minDepth` only deepens it), and split down to a tenth. Zoomed out over many points, that is
 * many tiles.
 *
 * Its tiles are made by the `geoValuePoints` generator where one is registered
 * (`generateGeoValuePoints`), else on the main thread, from the points within reach of each
 * (`GeoValuePointIndex`). With `contours`, lines over the values, and their labels (see
 * `GeoValueContours`). See `documents/heat-maps.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoPointHeatMap points={heatFlow} radius={50000} colorRamp="plasma" />
 * </World>
 *
 * @group Components
 */
export const GeoPointHeatMap = ({
  points,
  aggregate = 'mean',
  percentile = 50,
  kernel = 'gaussian',
  radius = 20000,
  minWeight = 0.5,
  colorRamp,
  rampMin,
  rampMax,
  reverseRamp,
  contours,
  debug,
  drape = true,
  water = 'clear',
  minDepth = 0,
  ...options
}: GeoPointHeatMapProps) => {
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
  const { shader, contours: contourLook } = useGeoValueShader(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    absolute,
    minWeight,
    rampRange,
  );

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

  return (
    <GeoValueTileLayer
      source={source}
      shader={shader}
      drape={drape}
      water={water}
      minDepth={Math.max(
        minDepth,
        geoPointsMinDepth(GEO_VALUE_TILE_SIZE, radius),
      )}
      {...options}
      contours={contourLook}
      range={range}
      absolute={absolute}
      minWeight={minWeight}
    />
  );
};
