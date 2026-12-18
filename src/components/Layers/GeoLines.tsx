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
} from './GeoVectorLayer';

export type { GeoLineStyle } from './GeoVectorLayer';

/**
 * GeoLines props
 * @expand
 */
export type GeoLinesProps<P = Record<string, unknown>> = GeoTileLayerOptions &
  GeoFeatureInteraction & {
    /** the lines, in longitude and latitude: GeoJSON, or features read from it (`geoFeaturesFromGeoJson`). Other kinds are left out */
    data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
    /** one style for all, or one per feature. Keep a function stable (`useCallback`) */
    style?: GeoFeatureStyle<GeoLineStyle, P>;
  };

const DEFAULT_STYLE: GeoLineStyle = {};

/**
 * Lines in longitude and latitude — GeoJSON, say: pipelines, faults, boundaries, routes — drawn
 * over the Earth, at the sea's level or any height over it, or on the relief (`drape`), each a
 * width in pixels, with a casing, dashes and caps of its own. A {@link GeoTileLayer}: placed on the
 * globe by their latitudes and longitudes, no relief needed.
 *
 * Worked out per pixel from their edges, as `GeoPolygons` are (documents/layers.md, "Vector
 * layers"): sharp at any zoom and angle, on the relief's own squares draped, on tiles of their own
 * flat. Dashes are laid along the line in metres, so they stay put as the view moves, their
 * length kept in pixels by powers of two. A line far wider than about 30 pixels is drawn
 * narrower where its square is seen most squeezed (the cells' margin). For lines with a
 * thickness of their own in metres, see `GeoTubes`. Inside an `EventEmitter`, it answers the
 * pointer (`onPointerEnter` and the like), a line hit a few pixels past it; `highlight` shows one
 * (see `GeoFeatureInteraction`).
 *
 * See `documents/layers.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoLines
 *     data={faults}
 *     style={{ color: 'black', width: 1.5, dash: [6, 4] }}
 *     drape
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoLines = <P,>({
  style = DEFAULT_STYLE,
  ...props
}: GeoLinesProps<P>) => <GeoVectorLayer lines={style} {...props} />;
