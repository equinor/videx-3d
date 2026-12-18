import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import type { GeoTileLayerOptions } from './GeoTileLayer';
import {
  GeoVectorLayer,
  type GeoFeatureInteraction,
  type GeoFeatureStyle,
  type GeoPointStyle,
} from './GeoVectorLayer';

export type { GeoPointShape, GeoPointStyle } from './GeoVectorLayer';

/**
 * GeoPoints props
 * @expand
 */
export type GeoPointsProps<P = Record<string, unknown>> = GeoTileLayerOptions &
  GeoFeatureInteraction & {
    /** the points, in longitude and latitude: GeoJSON, or features read from it (`geoFeaturesFromGeoJson`). Other kinds are left out */
    data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
    /** one style for all, or one per feature. Keep a function stable (`useCallback`) */
    style?: GeoFeatureStyle<GeoPointStyle, P>;
    /**
     * thinned as the view zooms out: the least pixels apart the points drawn lie, about (by the
     * squares they are drawn on, half to all of it). 0: every point, however close. Default 0
     */
    spacing?: number;
    /**
     * which points are kept first where they are thinned, higher first; none: the data's order.
     * Keep it stable (`useCallback`)
     */
    priority?: (feature: GeoFeature<P>) => number;
  };

const DEFAULT_STYLE: GeoPointStyle = {};

/**
 * Points in longitude and latitude — GeoJSON, say: wells, facilities, stations — drawn over the
 * Earth, at the sea's level or any height over it, or on the relief (`drape`), each a shape
 * (circle, square, diamond, triangle, cross) of a size in pixels, upright on the screen, with an
 * outline. A {@link GeoTileLayer}: placed on the globe by their latitudes and longitudes, no relief
 * needed.
 *
 * Worked out per pixel, as `GeoPolygons` are (documents/layers.md, "Vector layers"), so as
 * many as a dataset holds cost little. Dense points are thinned as the view zooms out
 * (`spacing`), by the data's order or `priority`: the same on neighbouring squares, more coming in
 * as the view closes in. A point is never cut by the squares it lies across; one far larger than
 * about 30 pixels is drawn smaller where its square is seen most squeezed. For symbols standing in
 * the scene, sized in metres, see `GeoSymbols`. Inside an `EventEmitter`, it answers the pointer
 * (`onPointerEnter` and the like), a point hit a few pixels past it; `highlight` shows one (see
 * `GeoFeatureInteraction`).
 *
 * See `documents/layers.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoPoints
 *     data={wellbores}
 *     style={f => ({ shape: f.properties.dry ? 'cross' : 'circle', size: 3 })}
 *     spacing={12}
 *     drape
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoPoints = <P,>({
  style = DEFAULT_STYLE,
  spacing = 0,
  priority,
  ...props
}: GeoPointsProps<P>) => (
  <GeoVectorLayer
    points={style}
    pointSpacing={spacing}
    pointPriority={priority}
    {...props}
  />
);
