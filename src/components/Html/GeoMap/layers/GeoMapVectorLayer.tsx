import { useCallback, useMemo, useRef } from 'react';
import type {
  PlanarPointCoordinates,
  PlanarPointGeometry,
} from '../../../../sdk/geometries/planar-geometry';
import type { GeoFeature } from '../../../../sdk/layers/geo-features';
import { layerExtentVisibilityAt } from '../../../../sdk/layers/layer-visibility';
import {
  lonLatBoxesMeet,
  mapViewLonLatBox,
} from '../../../../sdk/layers/map-draw';
import {
  MapPixelPaths,
  mapPointDepth,
  paintMapLine,
  paintMapPattern,
  paintMapPoints,
  strokeMapOutline,
  type MapLinePaint,
  type MapPointPaint,
  type MapPolygonPaint,
} from '../../../../sdk/layers/map-vector';
import { geoPointLevels } from '../../../../sdk/layers/vector-cells';
import type { Rect2 } from '../../../../sdk/utils/clip-2d';
import type {
  GeoLineStyle,
  GeoPointStyle,
  GeoPolygonStyle,
  GeoStrokeAlign,
} from '../../../Layers/GeoVectorLayer';
import { useGeoFeatures } from '../../../Layers/layer-globe';
import {
  useGeoMapCanvasLayer,
  type GeoMapCanvasDraw,
  type GeoMapState,
} from '../geo-map-context';
import {
  cssColor,
  geoMapKindOf,
  prepareGeoMapFeature,
  type GeoMapFeatureData,
  type GeoMapLayerOptions,
  type GeoMapPreparedFeature,
} from './geo-map-features';

const DEFAULT_COLOR = '#ffb000';
// Pixels round the map the paths are cut to: wider than any stroke.
const CLIP_MARGIN = 16;

/** A `GeoPolygonStyle` on a map: the layer's outline width and alignment where it gives none. */
export function mapPolygonPaint(
  given: GeoPolygonStyle,
  strokeWidth: number,
  strokeAlign: GeoStrokeAlign,
): MapPolygonPaint {
  const fill = cssColor(given.fill, DEFAULT_COLOR);
  const stroke =
    given.stroke === undefined ? fill : cssColor(given.stroke, fill);
  const kind = given.pattern;
  return {
    fill,
    fillOpacity: given.fillOpacity ?? 0.35,
    stroke,
    strokeOpacity: given.strokeOpacity ?? 1,
    strokeWidth: given.strokeWidth ?? strokeWidth,
    strokeAlign: given.strokeAlign ?? strokeAlign,
    pattern: kind
      ? {
          kind,
          color:
            given.patternColor === undefined
              ? stroke
              : cssColor(given.patternColor, stroke),
          opacity: given.patternOpacity ?? 1,
          angle: ((Math.round((given.patternAngle ?? 45) / 45) % 4) + 4) % 4,
          spacing: given.patternSpacing ?? 8,
          width: given.patternWidth ?? (kind === 'dots' ? 2.5 : 1),
        }
      : null,
  };
}

/** A `GeoLineStyle` on a map. */
export function mapLinePaint(given: GeoLineStyle): MapLinePaint {
  return {
    color: cssColor(given.color, DEFAULT_COLOR),
    opacity: given.opacity ?? 1,
    width: given.width ?? 2,
    casing: cssColor(given.casing, '#000000'),
    casingOpacity: given.casingOpacity ?? 1,
    casingWidth: given.casingWidth ?? 0,
    dash: given.dash ?? null,
    cap: given.cap ?? 'round',
  };
}

/** A `GeoPointStyle` on a map. */
export function mapPointPaint(given: GeoPointStyle): MapPointPaint {
  return {
    shape: given.shape ?? 'circle',
    color: cssColor(given.color, DEFAULT_COLOR),
    opacity: given.opacity ?? 1,
    size: given.size ?? 4,
    outline: cssColor(given.outline, '#000000'),
    outlineOpacity: given.outlineOpacity ?? 1,
    outlineWidth: given.outlineWidth ?? 1,
    rotation: ((given.rotation ?? 0) * Math.PI) / 180,
  };
}

/**
 * A paint per feature from a style given as a scene layer takes it — one for all, or a function
 * of the feature — resolved once for all, or once a feature (a function, or `perFeature`), and
 * made again as the style's content or `deps` change: none for no style (`undefined`, `false`).
 * Keep a style function stable (`useCallback`), and `deps` as long from render to render.
 */
export function useFeaturePaint<P, S, T>(
  style: S | ((feature: GeoFeature<P>) => S) | undefined | false,
  resolve: (given: S, feature: GeoFeature<P>) => T,
  deps: readonly unknown[] = [],
  perFeature = false,
): ((feature: GeoFeature<P>) => T) | undefined {
  // An object written inline is a new one each render: by its content; a function by itself.
  const key = typeof style === 'function' ? style : JSON.stringify(style);
  return useMemo(
    () => {
      if (style === undefined || style === false) return undefined;
      if (typeof style !== 'function' && !perFeature) {
        let one: T | undefined;
        return (feature: GeoFeature<P>) =>
          (one ??= resolve(style as S, feature));
      }
      const known = new WeakMap<GeoFeature<P>, T>();
      return (feature: GeoFeature<P>) => {
        let paint = known.get(feature);
        if (paint === undefined) {
          const given =
            typeof style === 'function'
              ? (style as (feature: GeoFeature<P>) => S)(feature)
              : style;
          paint = resolve(given, feature);
          known.set(feature, paint);
        }
        return paint;
      };
    },
    // By the style's content and `deps`; `resolve` is the same at each call site, by them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, perFeature, ...deps],
  );
}

/**
 * GeoMapVectorLayer props: its features, and a paint for each kind it draws (none: that kind
 * is left out). Internal.
 */
export type GeoMapVectorLayerProps<P> = GeoMapLayerOptions<P> & {
  data: GeoMapFeatureData<P>;
  polygons?: (feature: GeoFeature<P>) => MapPolygonPaint;
  lines?: (feature: GeoFeature<P>) => MapLinePaint;
  points?: (feature: GeoFeature<P>) => MapPointPaint;
  /** points thinned as the map zooms out, about this many pixels apart; 0, all of them */
  pointSpacing?: number;
  /** which points are kept first where they are thinned, higher first; none, the data's order */
  pointPriority?: (feature: GeoFeature<P>) => number;
  /** the whole layer's. Default 1 */
  opacity?: number;
};

// What a drawing keeps for the next: its paths in pixels, and each feature's runs of them.
type Kept = {
  paths: MapPixelPaths;
  first: Int32Array;
  count: Int32Array;
  clip: Rect2;
  box: Rect2;
};

/**
 * Polygons, lines and points on a {@link GeoMap}'s canvas, as `GeoVectorLayer` draws them in
 * the scene: the polygons' fills (and patterns) under their outlines, under the lines and points,
 * each kind in the data's order; points thinned by the same squares as the scene's
 * (`geoPointLevels`), at the depth the map's scale draws. What is off the map is passed over,
 * the rest cut to it and kept, flat, from one drawing to the next. What `GeoMapPolygons`,
 * `GeoMapLines`, `GeoMapPoints`, `GeoMapJsonLayer` and `GeoMapTubes` are. Internal.
 */
export const GeoMapVectorLayer = <P,>({
  data,
  polygons,
  lines,
  points,
  pointSpacing = 0,
  pointPriority,
  opacity = 1,
  filter,
  order = 0,
  visible,
  minHeight,
  maxHeight,
  fade,
  minExtent,
  maxExtent,
}: GeoMapVectorLayerProps<P>) => {
  const all = useGeoFeatures(data);
  const withPolygons = polygons !== undefined;
  const withLines = lines !== undefined;
  const withPoints = points !== undefined;

  // The features drawn, in the data's order: those `filter` keeps, of the kinds with a paint.
  const drawn = useMemo(
    () =>
      all.filter(feature => {
        if (filter && !filter(feature)) return false;
        const kind = geoMapKindOf(feature);
        return kind === 'polygon'
          ? withPolygons
          : kind === 'line'
            ? withLines
            : kind === 'point' && withPoints;
      }),
    [all, filter, withPolygons, withLines, withPoints],
  );

  // Points thinned as the map zooms out: each point's shallowest square, as the scene's layer
  // finds it, and where a feature's points start among them.
  const thinned = useMemo(() => {
    if (pointSpacing <= 0 || !withPoints) return null;
    const located: (readonly number[])[] = [];
    const priority: number[] = [];
    const offsets = new Int32Array(drawn.length);
    drawn.forEach((feature, i) => {
      offsets[i] = located.length;
      if (geoMapKindOf(feature) !== 'point') return;
      const rank = pointPriority ? pointPriority(feature) : 0;
      const coordinates = (feature.geometry as PlanarPointGeometry)
        .coordinates as PlanarPointCoordinates;
      for (const point of coordinates) {
        located.push(point);
        priority.push(rank);
      }
    });
    const levels = geoPointLevels(located, pointSpacing, {
      priority: pointPriority ? priority : undefined,
    });
    return { levels, offsets };
  }, [drawn, pointSpacing, pointPriority, withPoints]);

  // The features ready for the map's frame: made again only for new features or another frame.
  const cache = useRef<{
    drawn: readonly GeoFeature<P>[];
    toXZ: GeoMapState['toXZ'];
    items: GeoMapPreparedFeature<P>[];
  } | null>(null);
  const prepared = useCallback(
    (toXZ: GeoMapState['toXZ']) => {
      const was = cache.current;
      if (was && was.drawn === drawn && was.toXZ === toXZ) return was.items;
      const items = drawn.map(
        feature =>
          prepareGeoMapFeature(feature, toXZ) as GeoMapPreparedFeature<P>,
      );
      cache.current = { drawn, toXZ, items };
      return items;
    },
    [drawn],
  );

  // The paths' store, grown once and kept; each feature's runs, for the features drawn.
  const paths = useMemo(() => new MapPixelPaths(), []);
  const kept = useMemo<Kept>(
    () => ({
      paths,
      first: new Int32Array(drawn.length),
      count: new Int32Array(drawn.length),
      clip: [0, 0, 0, 0],
      box: [0, 0, 0, 0],
    }),
    [paths, drawn],
  );

  const draw = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const { first, count, clip, box } = kept;
      paths.clear();
      count.fill(0);
      const shown =
        layerExtentVisibilityAt(
          state.extent,
          { visible, minHeight, maxHeight, fade, minExtent, maxExtent },
          state.heightPerExtent,
        ) * opacity;
      if (shown <= 0) return;
      const { view } = state;
      const [width, height] = view.size;
      const items = prepared(state.toXZ);
      const within = mapViewLonLatBox(view, state.toLonLat);
      clip[0] = -CLIP_MARGIN;
      clip[1] = -CLIP_MARGIN;
      clip[2] = width + CLIP_MARGIN;
      clip[3] = height + CLIP_MARGIN;
      const depth = thinned ? mapPointDepth(view.metresPerPixel) : 0;

      // Each feature in view, in pixels, cut to the map.
      for (let i = 0; i < items.length; i++) {
        const { feature, kind, paths: geo } = items[i];
        if (!lonLatBoxesMeet(feature.bounds, within)) continue;
        const at = paths.count;
        if (kind === 'point') {
          const paint = points!(feature);
          const pad = paint.size + paint.outlineWidth + 1;
          const offset = thinned ? thinned.offsets[i] : 0;
          paths.beginPoints();
          for (let j = 0; j < geo.length; j++) {
            if (thinned && thinned.levels[offset + j] > depth) continue;
            paths.addPoint(view, geo[j].lonLat[0], geo[j].xz[0], pad);
          }
          paths.endPoints();
        } else if (kind === 'line')
          for (let j = 0; j < geo.length; j++)
            paths.addLine(view, geo[j].lonLat, geo[j].xz, clip);
        else
          for (let j = 0; j < geo.length; j++)
            paths.addRing(view, geo[j].lonLat, geo[j].xz, clip);
        first[i] = at;
        count[i] = paths.count - at;
      }

      // The polygons' fills and their patterns, in the data's order.
      if (polygons)
        for (let i = 0; i < items.length; i++) {
          const n = count[i];
          if (n === 0 || items[i].kind !== 'polygon') continue;
          const paint = polygons(items[i].feature);
          const filled = paint.fillOpacity * shown;
          const pattern = paint.pattern;
          if (filled <= 0 && !pattern) continue;
          ctx.beginPath();
          paths.trace(ctx, first[i], n);
          if (filled > 0) {
            ctx.globalAlpha = filled;
            ctx.fillStyle = paint.fill;
            ctx.fill('evenodd');
          }
          if (pattern && pattern.opacity > 0) {
            paths.boundsInto(first[i], n, box);
            box[0] = Math.max(box[0], 0);
            box[1] = Math.max(box[1], 0);
            box[2] = Math.min(box[2], width);
            box[3] = Math.min(box[3], height);
            ctx.save();
            ctx.clip('evenodd');
            paintMapPattern(ctx, view, box, pattern, shown);
            ctx.restore();
          }
        }

      // Their outlines over every fill.
      if (polygons)
        for (let i = 0; i < items.length; i++) {
          const n = count[i];
          if (n === 0 || items[i].kind !== 'polygon') continue;
          const paint = polygons(items[i].feature);
          if (paint.strokeOpacity <= 0 || paint.strokeWidth <= 0) continue;
          ctx.beginPath();
          paths.trace(ctx, first[i], n);
          strokeMapOutline(
            ctx,
            paint.stroke,
            paint.strokeOpacity * shown,
            paint.strokeWidth,
            paint.strokeAlign,
          );
        }

      // The lines and points over all, in the data's order.
      if (lines || points)
        for (let i = 0; i < items.length; i++) {
          const n = count[i];
          if (n === 0) continue;
          const { kind, feature } = items[i];
          if (kind === 'line')
            paintMapLine(
              ctx,
              paths,
              first[i],
              n,
              lines!(feature),
              shown,
              view.metresPerPixel,
            );
          else if (kind === 'point')
            paintMapPoints(ctx, paths, first[i], n, points!(feature), shown);
        }
      ctx.globalAlpha = 1;
    },
    [
      kept,
      paths,
      prepared,
      thinned,
      polygons,
      lines,
      points,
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
