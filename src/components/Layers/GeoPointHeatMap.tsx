import { useMemo } from 'react';
import { useGenerator } from '../../hooks/useGenerator';
import {
  GEO_VALUE_TILE_SIZE,
  GeoValuePointIndex,
  geoPointsMinDepth,
  geoPointsRange,
  geoPointsTile,
  geoValueKey,
  packGeoValuePoints,
  type GeoPointsKernel,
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
     * `'mean'`: the values about each place, averaged by how near each point is — a field of
     * the value measured (a heat flow, say); `'density'`: how many points lie about it, 1 at a
     * lone point. Default `'mean'`
     */
    mode?: GeoPointsKernel['mode'];
    /** how far a point reaches, metres: its Gaussian kernel's σ (it is left out past 3σ). Default 20 000 */
    radius?: number;
    /**
     * the weight — the kernels summed, 1 at a lone point (a density: the density) — under which
     * it fades out: higher shows only where points lie close. Default 0.5
     */
    minWeight?: number;
  };

/**
 * Values measured at scattered points — heat flow at wells, say — or how densely the points lie
 * (`mode`), as a field coloured through a colour ramp over the Earth: on the relief by default
 * (`drape`), or flat at a height. A {@link GeoTileLayer}: placed on the globe by the points'
 * longitudes and latitudes, no relief needed.
 *
 * Each place gets the points about it, weighted by a Gaussian `radius` metres wide
 * (`geoPointsTile`): in `'mean'` their weighted mean, in `'density'` the weights summed. Its
 * tiles hold the data, not colours, so the ramp (`colorRamp`, `rampMin`, `rampMax`,
 * `reverseRamp`) and `minWeight` change the look at once; a new `radius` or `mode` makes them
 * again. It fades out where the weight falls under `minWeight`. Its tiles are drawn with texels
 * of at most a fifth of the radius (`geoPointsMinDepth`: coarser, where tiles of two levels meet
 * their linear filtering differs enough to show a line; `minDepth` only deepens it), and split
 * down to a tenth. Zoomed out over many points, that is many tiles.
 *
 * Its tiles are made by the `geoValuePoints` generator where one is registered
 * (`generateGeoValuePoints`), else on the main thread, from the points within reach of each
 * (`GeoValuePointIndex`). With `contours`, lines over the values, and their labels (see
 * `GeoValueContours`). See `documents/heat-maps.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoPointHeatMap points={heatFlow} radius={25000} colorRamp="plasma" />
 * </World>
 *
 * @group Components
 */
export const GeoPointHeatMap = ({
  points,
  mode = 'mean',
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
  const density = mode === 'density';
  const packed = useMemo(
    () => (points ? packGeoValuePoints(points) : null),
    [points],
  );
  const index = useMemo(
    () => (packed ? new GeoValuePointIndex(packed, radius) : null),
    [packed, radius],
  );
  // The values' range, the tiles map them over; a density's ramp up to the densest place's.
  const range = useMemo<[number, number]>(
    () => (density || !packed ? [0, 1] : geoPointsRange(packed)),
    [packed, density],
  );
  const rampRange = useMemo<[number, number]>(
    () => (density ? [0, index?.densityMax() || 1] : range),
    [density, index, range],
  );
  const { shader, contours: contourLook } = useGeoValueShader(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    density,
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
      key: `geo-points:${geoValueKey(packed)}:${radius}:${mode}`,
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
              mode,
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
          { radius, mode },
          range,
        );
      },
    };
  }, [packed, index, range, radius, mode, generate]);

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
      density={density}
      minWeight={minWeight}
    />
  );
};
