import { useCallback, useMemo, useRef } from 'react';
import type { ColorRepresentation } from 'three';
import { polygonLabelPoint } from '../../../../sdk/geometries/polygon-label';
import type { PlanarPolygonCoordinates } from '../../../../sdk/geometries/planar-geometry';
import {
  PlanarLineGeometry,
  PlanarPointGeometry,
  PlanarPolygonGeometry,
} from '../../../../sdk/geometries/planar-geometry';
import type { GeoFeature } from '../../../../sdk/layers/geo-features';
import { layerExtentVisibilityAt } from '../../../../sdk/layers/layer-visibility';
import {
  drawMapLabel,
  lonLatBoxesMeet,
  mapViewGeoPixel,
  mapViewLonLatBox,
} from '../../../../sdk/layers/map-draw';
import type {
  MapLinePaint,
  MapPointPaint,
  MapPolygonPaint,
} from '../../../../sdk/layers/map-vector';
import type { Vec2 } from '../../../../sdk/types/common';
import type {
  GeoFeatureStyle,
  GeoLineStyle,
  GeoPointStyle,
  GeoPolygonStyle,
  GeoStrokeAlign,
} from '../../../Layers/GeoVectorLayer';
import type { GeoSymbolStyle } from '../../../Layers/GeoSymbols';
import type { GeoTubeStyle } from '../../../Layers/GeoTubes';
import { useGeoFeatures } from '../../../Layers/layer-globe';
import {
  useGeoMapCanvasLayer,
  type GeoMapCanvasDraw,
  type GeoMapState,
} from '../geo-map-context';
import {
  cssColor,
  prepareGeoMapFeatures,
  type GeoMapFeatureData,
  type GeoMapFeatureInteraction,
  type GeoMapFeatureKind,
  type GeoMapLayerOptions,
  type GeoMapPreparedFeature,
} from './geo-map-features';
import {
  GeoMapVectorLayer,
  mapLinePaint,
  mapPointPaint,
  mapPolygonPaint,
  useFeaturePaint,
} from './GeoMapVectorLayer';

export type { GeoMapFeatureData } from './geo-map-features';

// The features of `data` that `filter` keeps, and a way to have them ready for the map's
// frame: made again only for new features or another frame.
function useGeoMapPrepared<P>(
  data: GeoMapFeatureData<P>,
  filter: ((feature: GeoFeature<P>) => boolean) | undefined,
  kind: GeoMapFeatureKind,
) {
  const all = useGeoFeatures(data);
  const features = useMemo(
    () => (filter ? all.filter(filter) : all),
    [all, filter],
  );
  const cache = useRef<{
    features: readonly GeoFeature<P>[];
    toXZ: GeoMapState['toXZ'];
    prepared: GeoMapPreparedFeature<P>[];
  } | null>(null);
  const prepared = useCallback(
    (toXZ: GeoMapState['toXZ']) => {
      const was = cache.current;
      if (was && was.features === features && was.toXZ === toXZ)
        return was.prepared;
      const next = prepareGeoMapFeatures(features, kind, toXZ);
      cache.current = { features, toXZ, prepared: next };
      return next;
    },
    [features, kind],
  );
  return prepared;
}

const NO_STYLE = {};
const DEFAULT_COLOR = '#ffb000';

/**
 * What a map's twin of a scene vector layer takes besides its data and style: its band, filter
 * and order, and its pointer events and highlight (`GeoMapFeatureInteraction`).
 *
 * @group Components
 */
export type GeoMapVectorOptions<P> = GeoMapLayerOptions<P> &
  GeoMapFeatureInteraction & {
    /** the features, in longitude and latitude: GeoJSON, or features read from it. Other kinds are left out */
    data: GeoMapFeatureData<P>;
    /** the whole layer's. Default 1 */
    opacity?: number;
  };

/**
 * GeoMapPolygons props: as `GeoPolygons`', give the same object to both.
 * @expand
 */
export type GeoMapPolygonsProps<P = Record<string, unknown>> =
  GeoMapVectorOptions<P> & {
    /** one style for all, or one per feature, as `GeoPolygons` takes it. Keep a function stable (`useCallback`) */
    style?: GeoFeatureStyle<GeoPolygonStyle, P>;
    /** the outline's width in pixels, where a polygon's style gives none. Default 1.5 */
    strokeWidth?: number;
    /** where the outline lies about each polygon's edge, where its style gives none, as `GeoPolygons`' does. Default 'center' */
    strokeAlign?: GeoStrokeAlign;
  };

/**
 * A `GeoPolygons`' polygons on a {@link GeoMap}: the same data, style and band of heights, so
 * one object of props draws them in the scene and on the map. Drawn on the map's canvas as the
 * scene draws them — fills, patterns laid on the map (hatches, crosshatches, dots), outlines
 * astride, within or round their edges, every fill under every outline — carried to the scene's
 * map once, and through the projection's plane directly in a projection, so a polygon anywhere
 * on the Earth lands where it is. Those off the map are passed over, and vertices closer than a
 * pixel dropped: the full data stays cheap at any extent. Where polygons overlap their fills
 * blend, whatever the scene's `blendOverlaps`.
 *
 * @example
 * const discoveries = { data, style: f => ({ fill: f.properties.gas ? 'red' : 'green' }), maxHeight: 1500000 };
 * <GeoPolygons {...discoveries} />    // in the World
 * <GeoMapPolygons {...discoveries} /> // on a map
 *
 * @group Components
 */
export const GeoMapPolygons = <P,>({
  style = NO_STYLE,
  strokeWidth = 1.5,
  strokeAlign = 'center',
  ...props
}: GeoMapPolygonsProps<P>) => {
  const polygons = useFeaturePaint<P, GeoPolygonStyle, MapPolygonPaint>(
    style,
    given => mapPolygonPaint(given, strokeWidth, strokeAlign),
    [strokeWidth, strokeAlign],
  );
  return <GeoMapVectorLayer polygons={polygons} {...props} />;
};

/**
 * GeoMapLines props: as `GeoLines`', give the same object to both.
 * @expand
 */
export type GeoMapLinesProps<P = Record<string, unknown>> =
  GeoMapVectorOptions<P> & {
    /** one style for all, or one per feature, as `GeoLines` takes it. Keep a function stable (`useCallback`) */
    style?: GeoFeatureStyle<GeoLineStyle, P>;
  };

/**
 * A `GeoLines`' lines — faults, boundaries, routes — on a {@link GeoMap}: the same data, style
 * and band of heights, drawn on the map's canvas as the scene draws them: widths in pixels,
 * casings, caps, and dashes laid along each line from its start, so they stay put as the map
 * pans, their length kept within a factor of two as it zooms. Those off the map are passed
 * over, vertices closer than a pixel dropped, and what is left cut to the map. For a
 * `GeoTubes`' pipelines, see {@link GeoMapTubes}.
 *
 * @group Components
 */
export const GeoMapLines = <P,>({
  style = NO_STYLE,
  ...props
}: GeoMapLinesProps<P>) => {
  const lines = useFeaturePaint<P, GeoLineStyle, MapLinePaint>(
    style,
    mapLinePaint,
  );
  return <GeoMapVectorLayer lines={lines} {...props} />;
};

/**
 * GeoMapPoints props: as `GeoPoints`', give the same object to both.
 * @expand
 */
export type GeoMapPointsProps<P = Record<string, unknown>> =
  GeoMapVectorOptions<P> & {
    /** one style for all, or one per feature, as `GeoPoints` takes it. Keep a function stable (`useCallback`) */
    style?: GeoFeatureStyle<GeoPointStyle, P>;
    /** thinned as the map zooms out, as `GeoPoints`' `spacing`: the same points kept at the same scale. 0, every point. Default 0 */
    spacing?: number;
    /** which points are kept first where they are thinned, higher first; none, the data's order. Keep it stable (`useCallback`) */
    priority?: (feature: GeoFeature<P>) => number;
  };

/**
 * A `GeoPoints`' points — wells, facilities, stations — on a {@link GeoMap}: the same data, style
 * and band of heights, each its shape (circle, square, diamond, triangle, cross) of a size in
 * pixels with its outline, upright on the map's canvas; thinned as the map zooms out as the scene
 * thins them (`spacing`, `priority`). For the scene's own X/Z points, see
 * {@link GeoMapScenePoints}.
 *
 * @group Components
 */
export const GeoMapPoints = <P,>({
  style = NO_STYLE,
  spacing = 0,
  priority,
  ...props
}: GeoMapPointsProps<P>) => {
  const points = useFeaturePaint<P, GeoPointStyle, MapPointPaint>(
    style,
    mapPointPaint,
  );
  return (
    <GeoMapVectorLayer
      points={points}
      pointSpacing={spacing}
      pointPriority={priority}
      {...props}
    />
  );
};

/**
 * GeoMapJsonLayer props: as `GeoJsonLayer`'s, give the same object to both.
 * @expand
 */
export type GeoMapJsonLayerProps<P = Record<string, unknown>> =
  GeoMapVectorOptions<P> & {
    /** how polygons and multipolygons are drawn, as `GeoJsonLayer` takes it; false, not at all. Default `{}` */
    polygons?: GeoFeatureStyle<GeoPolygonStyle, P> | false;
    /** how lines and multilines are drawn; false, not at all. Default `{}` */
    lines?: GeoFeatureStyle<GeoLineStyle, P> | false;
    /** how points and multipoints are drawn; false, not at all. Default `{}` */
    points?: GeoFeatureStyle<GeoPointStyle, P> | false;
    /** the polygons' outlines' width in pixels, where a style gives none. Default 1.5 */
    strokeWidth?: number;
    /** where the polygons' outlines lie about their edges, where a style gives none. Default 'center' */
    strokeAlign?: GeoStrokeAlign;
    /** points thinned as the map zooms out, about this many pixels apart (`GeoMapPoints`' `spacing`); 0, all of them. Default 0 */
    pointSpacing?: number;
    /** which points are kept first where they are thinned, higher first; none, the data's order. Keep it stable */
    pointPriority?: (feature: GeoFeature<P>) => number;
  };

/**
 * A `GeoJsonLayer`'s features of any kind — polygons, lines and points — on a {@link GeoMap}:
 * the same data, styles and band of heights, drawn on the map's canvas as `GeoMapPolygons`,
 * `GeoMapLines` and `GeoMapPoints` draw them, in one layer: the polygons' fills under their
 * outlines, under the lines and points, in the data's order.
 *
 * @example
 * const layer = { data, polygons: { fill: 'teal' }, lines: { width: 1.5 }, points: { shape: 'square' } };
 * <GeoJsonLayer {...layer} />    // in the World
 * <GeoMapJsonLayer {...layer} /> // on a map
 *
 * @group Components
 */
export const GeoMapJsonLayer = <P,>({
  polygons = NO_STYLE,
  lines = NO_STYLE,
  points = NO_STYLE,
  strokeWidth = 1.5,
  strokeAlign = 'center',
  ...props
}: GeoMapJsonLayerProps<P>) => {
  const polygonPaint = useFeaturePaint<P, GeoPolygonStyle, MapPolygonPaint>(
    polygons,
    given => mapPolygonPaint(given, strokeWidth, strokeAlign),
    [strokeWidth, strokeAlign],
  );
  const linePaint = useFeaturePaint<P, GeoLineStyle, MapLinePaint>(
    lines,
    mapLinePaint,
  );
  const pointPaint = useFeaturePaint<P, GeoPointStyle, MapPointPaint>(
    points,
    mapPointPaint,
  );
  return (
    <GeoMapVectorLayer
      polygons={polygonPaint}
      lines={linePaint}
      points={pointPaint}
      {...props}
    />
  );
};

/**
 * GeoMapTubes props: as `GeoTubes`', give the same object to both.
 * @expand
 */
export type GeoMapTubesProps<P = Record<string, unknown>> =
  GeoMapVectorOptions<P> & {
    /** one style for all, or one per feature, as `GeoTubes` takes it (its `diameter` aside). Keep a function stable (`useCallback`) */
    style?: GeoTubeStyle | ((feature: GeoFeature<P>) => GeoTubeStyle);
    /** the lines' width in pixels: one for all, or one per feature (keep it stable). Default 1.5 */
    strokeWidth?: number | ((feature: GeoFeature<P>) => number);
    /** an outline round each line, a pixel either side, for it to read on any ground: a CSS colour. Default `'rgba(0, 0, 0, 0.5)'`; `'none'` for none */
    casing?: string;
  };

/**
 * A `GeoTubes`' lines — pipelines, cables — on a {@link GeoMap}: the same data, style and band
 * of heights, drawn as `GeoMapLines` draws a line, a few pixels wide with a casing. Those off
 * the map are passed over, vertices closer than a pixel dropped, and what is left cut to the map.
 *
 * @group Components
 */
export const GeoMapTubes = <P,>({
  style = NO_STYLE,
  strokeWidth = 1.5,
  casing = 'rgba(0, 0, 0, 0.5)',
  ...props
}: GeoMapTubesProps<P>) => {
  const lines = useFeaturePaint<P, GeoTubeStyle, MapLinePaint>(
    style,
    (given, feature) => ({
      color: cssColor(given.color, DEFAULT_COLOR),
      opacity: given.opacity ?? 1,
      width:
        typeof strokeWidth === 'function' ? strokeWidth(feature) : strokeWidth,
      casing: casing === 'none' ? '#000000' : casing,
      casingOpacity: 1,
      casingWidth: casing === 'none' ? 0 : 1,
      dash: null,
      cap: 'round',
    }),
    [strokeWidth, casing],
    typeof strokeWidth === 'function',
  );
  return <GeoMapVectorLayer lines={lines} {...props} />;
};

/**
 * GeoMapSymbols props: as `GeoSymbols`', give the same object to both.
 * @expand
 */
export type GeoMapSymbolsProps<P = Record<string, unknown>> =
  GeoMapLayerOptions<P> & {
    /** the points, in longitude and latitude: GeoJSON, or features read from it. Other kinds are left out */
    data: GeoMapFeatureData<P>;
    /** one style for all, or one per feature, as `GeoSymbols` takes it (its `size` aside). Keep a function stable (`useCallback`) */
    style?: GeoSymbolStyle | ((feature: GeoFeature<P>) => GeoSymbolStyle);
    /** a dot's radius in pixels: one for all, or one per feature (keep it stable). Default 3 */
    radius?: number | ((feature: GeoFeature<P>) => number);
    /** the whole layer's. Default 1 */
    opacity?: number;
  };

/**
 * A `GeoSymbols`' points — facilities, wellheads — on a {@link GeoMap}: the same data, style
 * and band of heights, as dots `radius` pixels across on the map's canvas, each in its colour
 * with a dark edge.
 *
 * @group Components
 */
export const GeoMapSymbols = <P,>({
  data,
  style = NO_STYLE,
  radius = 3,
  opacity = 1,
  filter,
  order = 0,
  visible,
  minHeight,
  maxHeight,
  fade,
  minExtent,
  maxExtent,
}: GeoMapSymbolsProps<P>) => {
  const prepared = useGeoMapPrepared(data, filter, 'point');
  const colorOf = useFeaturePaint<P, GeoSymbolStyle, string>(style, given =>
    cssColor(given.color, DEFAULT_COLOR),
  )!;
  const draw = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const shown =
        layerExtentVisibilityAt(
          state.extent,
          { visible, minHeight, maxHeight, fade, minExtent, maxExtent },
          state.heightPerExtent,
        ) * opacity;
      if (shown <= 0) return;
      const { view } = state;
      const [width, height] = view.size;
      const box = mapViewLonLatBox(view, state.toLonLat);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
      for (const { feature, paths } of prepared(state.toXZ)) {
        if (!lonLatBoxesMeet(feature.bounds, box)) continue;
        const r = typeof radius === 'function' ? radius(feature) : radius;
        ctx.fillStyle = colorOf(feature);
        ctx.globalAlpha = shown;
        for (const point of paths) {
          const [x, y] = mapViewGeoPixel(view, point.lonLat[0], point.xz[0]);
          if (x < -r || y < -r || x > width + r || y > height + r) continue;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    },
    [
      prepared,
      colorOf,
      radius,
      opacity,
      visible,
      minHeight,
      maxHeight,
      fade,
      minExtent,
      maxExtent,
    ],
  );
  useGeoMapCanvasLayer(draw, { order });
  return null;
};

/**
 * GeoMapLabels props: as `GeoLabels`', give the same object to both.
 * @expand
 */
export type GeoMapLabelsProps<P = Record<string, unknown>> = Omit<
  GeoMapLayerOptions<P>,
  'order'
> & {
  /** the features, in longitude and latitude: GeoJSON, or features read from it */
  data: GeoMapFeatureData<P>;
  /** each feature's text; null or empty for none. Keep it stable (`useCallback`) */
  text: (feature: GeoFeature<P>) => string | null | undefined;
  /** the text's size in CSS pixels on the map. Default 10 */
  fontSize?: number;
  /** Default the labels' font, `verdana, sans-serif` */
  fontFamily?: string;
  /** Default white */
  color?: ColorRepresentation;
  /** the halo round the text. Default `'rgba(0, 0, 0, 0.85)'` */
  haloColor?: string;
  /** the halo's width, as a fraction of the size. Default 0.125 */
  haloWidth?: number;
  /** the whole layer's. Default 1 */
  opacity?: number;
  /** among the map's canvas layers: lower is drawn first. Default 10, over the shapes */
  order?: number;
};

/**
 * A `GeoLabels`' labels on a {@link GeoMap}: the same data, text and band of heights, written
 * on the map's canvas flat, upright and with a halo — a polygon's in it, where it has the
 * most room (`polygonLabelPoint`), a line's at its middle, a point's beside it — and left out
 * where one would cover another already written, the first features first.
 *
 * @group Components
 */
export const GeoMapLabels = <P,>({
  data,
  text,
  fontSize = 10,
  fontFamily,
  color,
  haloColor = 'rgba(0, 0, 0, 0.85)',
  haloWidth = 0.125,
  opacity = 1,
  filter,
  order = 10,
  visible,
  minHeight,
  maxHeight,
  fade,
  minExtent,
  maxExtent,
}: GeoMapLabelsProps<P>) => {
  const all = useGeoFeatures(data);
  const features = useMemo(
    () => (filter ? all.filter(filter) : all),
    [all, filter],
  );
  // Each label's text and place, in longitude and latitude: found once.
  const places = useMemo(() => {
    const out: {
      feature: GeoFeature<P>;
      text: string;
      at: Vec2;
      point: boolean;
    }[] = [];
    for (const feature of features) {
      const label = text(feature);
      if (!label) continue;
      const geometry = feature.geometry;
      let at: Vec2 | null = null;
      let point = false;
      if (geometry instanceof PlanarPolygonGeometry)
        at =
          polygonLabelPoint(geometry.coordinates as PlanarPolygonCoordinates)
            ?.point ?? null;
      else if (geometry instanceof PlanarLineGeometry) {
        const line = (geometry.coordinates as Vec2[][])[0] ?? [];
        at = line[Math.floor(line.length / 2)] ?? null;
      } else if (geometry instanceof PlanarPointGeometry) {
        at = (geometry.coordinates as Vec2[])[0] ?? null;
        point = true;
      }
      if (at) out.push({ feature, text: label, at, point });
    }
    return out;
  }, [features, text]);
  const cache = useRef<{
    toXZ: GeoMapState['toXZ'];
    places: typeof places;
    xz: Vec2[];
  } | null>(null);
  const colorCss = cssColor(color, '#ffffff');
  const draw = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const shown =
        layerExtentVisibilityAt(
          state.extent,
          { visible, minHeight, maxHeight, fade, minExtent, maxExtent },
          state.heightPerExtent,
        ) * opacity;
      if (shown <= 0) return;
      const { view } = state;
      const [width, height] = view.size;
      // Their scene X/Z, for the scene's map: once per frame of the map, and per data.
      if (cache.current?.toXZ !== state.toXZ || cache.current.places !== places)
        cache.current = {
          toXZ: state.toXZ,
          places,
          xz: places.map(({ at }) => state.toXZ(at[0], at[1])),
        };
      const xz = cache.current.xz;
      const spacer = state.labelSpacer;
      const style = {
        fontSize,
        fontFamily,
        color: colorCss,
        halo: haloColor,
        haloWidth: 2 * haloWidth * fontSize,
      };
      ctx.globalAlpha = shown;
      places.forEach(({ text: label, at, point }, i) => {
        const [x, y] = mapViewGeoPixel(view, at, xz[i]);
        if (x < -200 || y < -20 || x > width + 200 || y > height + 20) return;
        drawMapLabel(
          ctx,
          label,
          x,
          y,
          point
            ? { ...style, align: 'right', offset: 5 }
            : { ...style, align: 'center' },
          spacer,
        );
      });
    },
    [
      places,
      fontSize,
      fontFamily,
      colorCss,
      haloColor,
      haloWidth,
      opacity,
      visible,
      minHeight,
      maxHeight,
      fade,
      minExtent,
      maxExtent,
    ],
  );
  useGeoMapCanvasLayer(draw, { order });
  return null;
};
