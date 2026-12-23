import type {
  GeoPointsAggregate,
  GeoPointsKernelShape,
  GeoValuePoint,
} from '../../sdk/layers/geo-value-tiles';
import { useGeoValueShader, type GeoValueRampProps } from './geo-value-layer';
import { useGeoPointsSource } from './geo-value-sources';
import type { GeoTileLayerOptions } from './GeoTileLayer';
import { GeoValueTileLayer } from './GeoValueContourLabels';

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
 * tiles are as fine as the view needs, at any distance, split down to texels of a tenth of the
 * radius: a coarse tile far out is made with the kernel widened by its texels
 * (`geoPointsTileRadius`), the field blurred over them as the eye sees it.
 *
 * Its tiles are made by the `geoValuePoints` generator where one is registered
 * (`generateGeoValuePoints`), else on the main thread, from the points within reach of each
 * (`GeoValuePointIndex`). With `contours`, lines over the values, and their labels (see
 * `GeoValueContours`). See [Heat maps](/videx-3d/docs/documents/heat-maps.html).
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
  ...options
}: GeoPointHeatMapProps) => {
  const { source, range, rampRange, absolute } = useGeoPointsSource(points, {
    aggregate,
    percentile,
    kernel,
    radius,
  });
  const { shader, contours: contourLook } = useGeoValueShader(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    absolute,
    minWeight,
    rampRange,
  );

  return (
    <GeoValueTileLayer
      source={source}
      shader={shader}
      drape={drape}
      water={water}
      {...options}
      contours={contourLook}
      range={range}
      absolute={absolute}
      minWeight={minWeight}
    />
  );
};
