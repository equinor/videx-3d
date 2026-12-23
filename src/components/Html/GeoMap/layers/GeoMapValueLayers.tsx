import { useCallback, useEffect, useMemo } from 'react';
import type { Uniform } from 'three';
import {
  layerExtentVisibilityAt,
  type LayerExtentVisibility,
} from '../../../../sdk/layers/layer-visibility';
import {
  createGeoTileStore,
  geoTileBytes,
  geoTileStoreName,
  type GeoTileFormat,
} from '../../../Layers/geo-tile-layer';
import {
  useGeoValueLook,
  type GeoValueRampProps,
} from '../../../Layers/geo-value-layer';
import {
  GEO_GRID_MIN_WEIGHT,
  useGeoGridSource,
  useGeoPointsSource,
} from '../../../Layers/geo-value-sources';
import type { GeoGridLayerProps } from '../../../Layers/GeoGridLayer';
import type { GeoPointHeatMapProps } from '../../../Layers/GeoPointHeatMap';
import type { GeoTileLayerSource } from '../../../Layers/GeoTileLayer';
import { useSharedTileStore } from '../../../World/world-tiles';
import { useGeoMapValueLayer } from '../geo-map-context';
import {
  GEO_MAP_VALUE_SLOTS,
  type GeoMapValueLayer,
} from '../geo-map-renderer';

/**
 * How a value layer's map twin (`GeoMapGridLayer`, `GeoMapPointHeatMap`) is drawn: in the map's
 * own WebGL context, over its relief and under its canvas layers, in a band of the map's extent.
 */
export type GeoMapValueLayerOptions = LayerExtentVisibility & {
  /** 0 to 1. Default 1 */
  opacity?: number;
  /** among the map's value layers: lower is drawn first. Default 0 */
  order?: number;
};

/**
 * GeoMapGridLayer props
 * @expand
 */
export type GeoMapGridLayerProps = Pick<
  GeoGridLayerProps,
  'grid' | 'interpolate'
> &
  GeoValueRampProps &
  GeoMapValueLayerOptions;

/**
 * GeoMapPointHeatMap props
 * @expand
 */
export type GeoMapPointHeatMapProps = Pick<
  GeoPointHeatMapProps,
  'points' | 'aggregate' | 'percentile' | 'kernel' | 'radius' | 'minWeight'
> &
  GeoValueRampProps &
  GeoMapValueLayerOptions;

// A value layer's tiles on the map, and its look: in a `World`, the store its scene layer of the
// same source draws from (`geoTileStoreName`); outside one, its own, as many tiles as most of
// the map's slots hold. Drawn again as its look changes.
function useGeoMapValues(
  source: GeoTileLayerSource | null,
  uniforms: Record<string, Uniform>,
  {
    opacity = 1,
    order = 0,
    visible,
    minHeight,
    maxHeight,
    fade,
    minExtent,
    maxExtent,
  }: GeoMapValueLayerOptions,
) {
  const load = source?.load;
  const size = source?.size ?? 1;
  const formatKey = JSON.stringify(source?.format ?? {});
  const name =
    source?.key && load
      ? geoTileStoreName(source.key, size, source.format)
      : null;
  const create =
    source && load && name
      ? () =>
          createGeoTileStore(
            name,
            { covers: source.covers, load },
            Math.floor(GEO_MAP_VALUE_SLOTS * 0.9) *
              geoTileBytes(size, source.format),
          )
      : null;
  const shared = useSharedTileStore(name, create);
  const layer = useMemo<GeoMapValueLayer | null>(
    () =>
      shared
        ? {
            store: shared.store,
            own: shared.own,
            size,
            format: JSON.parse(formatKey) as GeoTileFormat,
            uniforms,
          }
        : null,
    [shared, size, formatKey, uniforms],
  );
  // Kept, so the map asks it each time it draws without making one.
  const band = useMemo<LayerExtentVisibility>(
    () => ({ visible, minHeight, maxHeight, fade, minExtent, maxExtent }),
    [visible, minHeight, maxHeight, fade, minExtent, maxExtent],
  );
  const shown = useCallback(
    (extent: number, heightPerExtent: number) =>
      opacity * layerExtentVisibilityAt(extent, band, heightPerExtent),
    [opacity, band],
  );
  const invalidate = useGeoMapValueLayer(layer, order, shown);
  // Its look is set on its uniforms as it renders (`useGeoValueLook`): drawn again after.
  useEffect(() => {
    invalidate();
  });
}

/**
 * A `GeoGridLayer`'s grid on a {@link GeoMap}: the same grid, coloured through the same
 * ramp, drawn in the map's WebGL context over its relief (none needed). In a `World`, it draws
 * from the scene layer's tiles of the same grid. With `contours`, their lines; their labels are
 * not drawn on a map.
 *
 * @example
 * <GeoMap>
 *   <GeoMapGridLayer grid={sedimentThickness} colorRamp="plasma" opacity={0.8} />
 * </GeoMap>
 *
 * @group Components
 */
export const GeoMapGridLayer = ({
  grid,
  interpolate = true,
  colorRamp,
  rampMin,
  rampMax,
  reverseRamp,
  contours,
  debug,
  ...options
}: GeoMapGridLayerProps) => {
  const { source, range } = useGeoGridSource(grid, interpolate);
  const { uniforms } = useGeoValueLook(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    false,
    GEO_GRID_MIN_WEIGHT,
    range,
    interpolate,
  );
  useGeoMapValues(source, uniforms, options);
  return null;
};

/**
 * A `GeoPointHeatMap`'s points on a {@link GeoMap}: the same points made a field the same
 * way, coloured through the same ramp, drawn in the map's WebGL context over its relief (none
 * needed). In a `World`, it draws from the scene layer's tiles of the same points and field.
 * With `contours`, their lines; their labels are not drawn on a map.
 *
 * @example
 * <GeoMap>
 *   <GeoMapPointHeatMap points={heatFlow} radius={50000} colorRamp="plasma" />
 * </GeoMap>
 *
 * @group Components
 */
export const GeoMapPointHeatMap = ({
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
  ...options
}: GeoMapPointHeatMapProps) => {
  const { source, range, rampRange, absolute } = useGeoPointsSource(points, {
    aggregate,
    percentile,
    kernel,
    radius,
  });
  const { uniforms } = useGeoValueLook(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    absolute,
    minWeight,
    rampRange,
  );
  useGeoMapValues(source, uniforms, options);
  return null;
};
