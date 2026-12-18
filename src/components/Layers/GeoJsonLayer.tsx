import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import type { GeoTileLayerOptions } from './GeoTileLayer';
import {
  GeoVectorLayer,
  type GeoFeatureInteraction,
  type GeoFeatureStyle,
  type GeoLineStyle,
  type GeoPointStyle,
  type GeoPolygonStyle,
  type GeoStrokeAlign,
} from './GeoVectorLayer';

/**
 * GeoJsonLayer props
 * @expand
 */
export type GeoJsonLayerProps<P = Record<string, unknown>> =
  GeoTileLayerOptions &
    GeoFeatureInteraction & {
      /** GeoJSON in longitude and latitude, any mix of kinds, or features read from it (`geoFeaturesFromGeoJson`) */
      data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
      /** how polygons and multipolygons are drawn: one style for all, or one per feature (keep a function stable); false, not at all. Default `{}` */
      polygons?: GeoFeatureStyle<GeoPolygonStyle, P> | false;
      /** how lines and multilines are drawn; false, not at all. Default `{}` */
      lines?: GeoFeatureStyle<GeoLineStyle, P> | false;
      /** how points and multipoints are drawn; false, not at all. Default `{}` */
      points?: GeoFeatureStyle<GeoPointStyle, P> | false;
      /** the features drawn, all by default. Keep it stable (`useCallback`) */
      filter?: (feature: GeoFeature<P>) => boolean;
      /** the polygons' outlines' width in pixels, where a style gives none. Default 1.5 */
      strokeWidth?: number;
      /** where the polygons' outlines lie about their edges, where a style gives none: astride (`'center'`), within (`'inside'`) or round them (`'outside'`). Default 'center' */
      strokeAlign?: GeoStrokeAlign;
      /** where polygons overlap, their fills blended in the data's order; false, the later's alone. Default true */
      blendOverlaps?: boolean;
      /** points thinned as the view zooms out, about this many pixels apart (see `GeoPoints`' `spacing`); 0, all of them. Default 0 */
      pointSpacing?: number;
      /** which points are kept first where they are thinned, higher first; none, the data's order. Keep it stable */
      pointPriority?: (feature: GeoFeature<P>) => number;
    };

const DEFAULT_STYLE = {};

/**
 * GeoJSON of any kind — polygons, lines and points, each a single or a multi-part geometry, in
 * one collection or not — drawn over the Earth in one layer: at the sea's level or any height over
 * it (seen from above; from below too with `side` 'both'), or on the relief (`drape`). Each kind has a style of its own,
 * one for all or one per feature (`polygons`: `GeoPolygonStyle`, fills, patterns and outlines;
 * `lines`: `GeoLineStyle`, widths, casings, dashes and caps; `points`: `GeoPointStyle`, shapes),
 * and is left out with `false`. A `GeometryCollection`, and a feature with no geometry, is not
 * drawn.
 *
 * One `GeoTileLayer`, as `GeoPolygons`, `GeoLines` and `GeoPoints` each are: every kind is in the
 * same vector cells, worked out per pixel (documents/layers.md, "Vector layers"). Polygons' fills
 * lie under every line and point; lines and points are drawn in the data's order. For tubes and
 * symbols sized in metres, standing in the scene, see `GeoTubes` and `GeoSymbols`.
 *
 * Inside an `EventEmitter`, it answers the pointer (`onPointerEnter` and the like): the feature
 * drawn on top there, of any kind, its `index` the events' `instanceIndex`; `highlight` shows one
 * (see `GeoFeatureInteraction`).
 *
 * See `documents/layers.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoJsonLayer
 *     data={collection}
 *     polygons={f => ({ fill: f.properties.color, pattern: f.properties.planned ? 'hatch' : undefined })}
 *     lines={{ color: '#4dabf7', width: 1.5 }}
 *     points={{ shape: 'square', size: 3 }}
 *     pointSpacing={16}
 *     drape
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoJsonLayer = <P,>({
  polygons = DEFAULT_STYLE,
  lines = DEFAULT_STYLE,
  points = DEFAULT_STYLE,
  ...props
}: GeoJsonLayerProps<P>) => (
  <GeoVectorLayer
    polygons={polygons === false ? undefined : polygons}
    lines={lines === false ? undefined : lines}
    points={points === false ? undefined : points}
    {...props}
  />
);
