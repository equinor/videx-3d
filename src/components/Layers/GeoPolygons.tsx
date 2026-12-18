import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import type { GeoTileLayerOptions } from './GeoTileLayer';
import {
  GeoVectorLayer,
  type GeoFeatureInteraction,
  type GeoFeatureStyle,
  type GeoPolygonStyle,
  type GeoStrokeAlign,
} from './GeoVectorLayer';

export type {
  GeoFeatureInteraction,
  GeoFeaturePointerEvent,
  GeoFeatureStyle,
  GeoFillPattern,
  GeoPolygonStyle,
  GeoStrokeAlign,
} from './GeoVectorLayer';

/**
 * GeoPolygons props
 * @expand
 */
export type GeoPolygonsProps<P = Record<string, unknown>> =
  GeoTileLayerOptions &
    GeoFeatureInteraction & {
      /** the polygons, in longitude and latitude: GeoJSON, or features read from it (`geoFeaturesFromGeoJson`). Other kinds are left out */
      data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
      /** one style for all, or one per feature. Keep a function stable (`useCallback`) */
      style?: GeoFeatureStyle<GeoPolygonStyle, P>;
      /** the outline's width in pixels, where a polygon's style gives none. Default 1.5 */
      strokeWidth?: number;
      /**
       * where the outline lies about each polygon's edge, where its style gives none: astride it,
       * so neighbours sharing an edge draw one line (`'center'`), within the polygon (`'inside'`)
       * or round it (`'outside'`). Default 'center'
       */
      strokeAlign?: GeoStrokeAlign;
      /**
       * where polygons overlap, their fills blended in the data's order, the later over the
       * earlier; false, the later's fill alone. Every outline shows either way. Default true
       */
      blendOverlaps?: boolean;
    };

const DEFAULT_STYLE: GeoPolygonStyle = {};

/**
 * Polygons in longitude and latitude — GeoJSON, say: licences, fields, discoveries,
 * safety zones — drawn over the Earth, at the sea's level or any height over it, or on the
 * relief (`drape`), with fills, patterns (hatches, crosshatches, dots) and outlines of their
 * own. A {@link GeoTileLayer}: placed on the globe by their latitudes and longitudes, no relief
 * needed. {@link GeoJsonLayer} draws them with lines and points.
 *
 * Worked out per pixel from their edges (documents/layers.md, "Vector layers"): per
 * geographic square, the edges over it in a grid of cells (`buildVectorCells`), built by the
 * `vectorCells` generator where one is registered (`generateVectorCells`), else on the main
 * thread. Edges stay sharp at any zoom and angle, outlines keep their width in pixels (astride
 * the edge by default, `strokeAlign`), patterns their spacing (within a factor of two) and their
 * place on the map. Draped, on the relief's own squares, a draw each
 * (`GeoTileLayerSource.perSquare`): the tile choice's options (`texelPixels`, `fallbackPixels`,
 * `transition`) are not used; a square still building is drawn from its nearest ancestor built.
 * Flat, on tiles of its own about 512 pixels across (`texelPixels` 8 by default: 8 pixels a
 * texel of their 64).
 *
 * By default (`water` 'clear') drawn on top of the see-through objects, after them (on
 * `LAYERS.OVERLAY` with an `OITRenderPass`), tested against what is opaque: what stands in
 * front hides it. Where polygons overlap their fills blend in the data's order
 * (`blendOverlaps`); every outline shows.
 *
 * Inside an `EventEmitter`, it answers the pointer (`onPointerEnter` and the like): the polygon
 * drawn on top there, its `index` the events' `instanceIndex`; `highlight` shows one (see
 * `GeoFeatureInteraction`).
 *
 * See `documents/layers.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoPolygons
 *     data={discoveries}
 *     style={f => ({ fill: f.properties.hcType === 'GAS' ? 'red' : 'green', pattern: 'hatch' })}
 *     maxHeight={400000}
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoPolygons = <P,>({
  style = DEFAULT_STYLE,
  ...props
}: GeoPolygonsProps<P>) => <GeoVectorLayer polygons={style} {...props} />;
