import { Color, type ColorRepresentation } from 'three';
import type { PlanarPolygonCoordinates } from '../../../../sdk/geometries/planar-geometry';
import {
  PlanarLineGeometry,
  PlanarPointGeometry,
  PlanarPolygonGeometry,
} from '../../../../sdk/geometries/planar-geometry';
import {
  densifyPlanarGeometry,
  type GeoFeature,
  type GeoJsonFeatureCollection,
} from '../../../../sdk/layers/geo-features';
import type { LayerExtentVisibility } from '../../../../sdk/layers/layer-visibility';
import type { Vec2 } from '../../../../sdk/types/common';
import type { GeoFeaturePointerEvent } from '../../../Layers/GeoVectorLayer';

/** The kinds of geometry a map layer of features draws. */
export type GeoMapFeatureKind = 'polygon' | 'line' | 'point';

/** A map layer's features, in longitude and latitude: GeoJSON, or features read from it. */
export type GeoMapFeatureData<P> =
  | GeoJsonFeatureCollection<P>
  | GeoFeature<P>[]
  | null;

/** What a feature is drawn as on a map, by its geometry; null for one it does not draw. */
export function geoMapKindOf(
  feature: GeoFeature<unknown>,
): GeoMapFeatureKind | null {
  const geometry = feature.geometry;
  if (geometry instanceof PlanarPolygonGeometry) return 'polygon';
  if (geometry instanceof PlanarLineGeometry) return 'line';
  if (geometry instanceof PlanarPointGeometry) return 'point';
  return null;
}

/** A ring or a line of a feature, in longitude and latitude and in scene X/Z, point by point. */
export type GeoMapPath = { lonLat: Vec2[]; xz: Vec2[] };

/** A feature made ready to draw on a map: its paths, densified, both ways. */
export type GeoMapPreparedFeature<P> = {
  feature: GeoFeature<P>;
  /** what it is drawn as, by its geometry */
  kind: GeoMapFeatureKind;
  /** a polygon's rings (holes after their outer ring), a line's parts, or a point each */
  paths: GeoMapPath[];
};

// Degrees between the points of a long edge: an edge straight in longitude and latitude is
// curved on a map (about 5 km).
const DENSIFY = 0.05;

/**
 * A feature made ready to draw on a map: densified every 0.05°, so an edge keeps its shape in
 * any projection, and carried to scene X/Z once (`toXZ`), where the scene's own map draws it.
 * Null for a geometry a map does not draw (a collection, none).
 */
export function prepareGeoMapFeature<P>(
  feature: GeoFeature<P>,
  toXZ: (longitude: number, latitude: number) => Vec2,
): GeoMapPreparedFeature<P> | null {
  const path = (lonLat: Vec2[]): GeoMapPath => ({
    lonLat,
    xz: lonLat.map(([lon, lat]) => toXZ(lon, lat)),
  });
  const geometry = feature.geometry;
  if (geometry instanceof PlanarPolygonGeometry) {
    const dense = densifyPlanarGeometry(geometry, DENSIFY);
    const polygons = dense.coordinates as PlanarPolygonCoordinates;
    return { feature, kind: 'polygon', paths: polygons.flat().map(path) };
  }
  if (geometry instanceof PlanarLineGeometry) {
    const dense = densifyPlanarGeometry(geometry, DENSIFY);
    return {
      feature,
      kind: 'line',
      paths: (dense.coordinates as Vec2[][]).map(path),
    };
  }
  if (geometry instanceof PlanarPointGeometry)
    return {
      feature,
      kind: 'point',
      paths: (geometry.coordinates as Vec2[]).map(point => path([point])),
    };
  return null;
}

/**
 * `features` of `kind` made ready to draw on a map ({@link prepareGeoMapFeature}); features of
 * other kinds are left out.
 */
export function prepareGeoMapFeatures<P>(
  features: readonly GeoFeature<P>[],
  kind: GeoMapFeatureKind,
  toXZ: (longitude: number, latitude: number) => Vec2,
): GeoMapPreparedFeature<P>[] {
  const out: GeoMapPreparedFeature<P>[] = [];
  for (const feature of features) {
    if (geoMapKindOf(feature) !== kind) continue;
    const prepared = prepareGeoMapFeature(feature, toXZ);
    if (prepared) out.push(prepared);
  }
  return out;
}

const colors = new Map<ColorRepresentation, string>();
const color = new Color();

/** A colour as CSS, for a canvas: `fallback` where none is given. Remembered, so cheap per frame. */
export function cssColor(
  value: ColorRepresentation | undefined,
  fallback: string,
): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'object') {
    const known = colors.get(value);
    if (known) return known;
    const css = color.set(value).getStyle();
    if (colors.size > 1024) colors.clear();
    colors.set(value, css);
    return css;
  }
  return color.copy(value as Color).getStyle();
}

/**
 * What a map's twin of a scene layer takes besides its data and style: when it shows, by the
 * scene layer's band of camera heights or a band of map extents of its own, which of its
 * features, and its place among the map's canvas layers.
 *
 * @group Components
 */
export type GeoMapLayerOptions<P> = LayerExtentVisibility & {
  /** which features to draw: the scene's data, less what clutters a small map (subsea templates, say). Keep it stable (`useCallback`) */
  filter?: (feature: GeoFeature<P>) => boolean;
  /** among the map's canvas layers: lower is drawn first. Default 0 */
  order?: number;
};

/**
 * A pointer event on a map twin's feature: a `GeoFeaturePointerEvent`, so a handler taking one
 * serves the scene's layer too, and where on the map it is.
 *
 * @group Components
 */
export type GeoMapPointerEvent = GeoFeaturePointerEvent & {
  /** the feature's `index` (its place in a GeoJSON collection) */
  instanceIndex: number;
  /** the longitude and latitude under the pointer */
  lonLat: Vec2;
  /** CSS pixels from the map's top left */
  pixel: Vec2;
};

/**
 * How a vector layer's map twin (`GeoMapPolygons`, `GeoMapLines`, `GeoMapPoints`,
 * `GeoMapJsonLayer`, `GeoMapTubes`) answers the pointer and shows a feature highlighted, as its
 * scene layer does (`GeoFeatureInteraction`): what is under the pointer is what is drawn on top
 * there, a line or a point (hit 3 pixels past it) over a polygon's outline, an outline over a
 * fill, the later feature over the earlier; the topmost of the map's layers that answer it. Only
 * a layer with a handler takes part. Tested on the map's canvas from what it drew last, at most
 * once a frame as the pointer moves; a click is a press let go within 300 ms and 10 pixels.
 *
 * @group Components
 */
export type GeoMapFeatureInteraction = {
  /** Called when the pointer comes over a feature. */
  onPointerEnter?: (event: GeoMapPointerEvent) => void;
  /** Called when the pointer leaves it. */
  onPointerLeave?: (event: GeoMapPointerEvent) => void;
  /** Called as the pointer moves over it. */
  onPointerMove?: (event: GeoMapPointerEvent) => void;
  /** with one, the cursor over a feature is a hand */
  onPointerClick?: (event: GeoMapPointerEvent) => void;
  /**
   * the feature drawn highlighted, by its `index`, again on top of the map's layers: its
   * outline, line or point in `highlightColor`, a wash of it over its fill. Default none
   */
  highlight?: number | null;
  /** Default '#ffffff' */
  highlightColor?: ColorRepresentation;
};
