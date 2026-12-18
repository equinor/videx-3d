import { useCallback, useEffect, useMemo, useRef } from 'react';
import type {
  PlanarPointCoordinates,
  PlanarPointGeometry,
} from '../../../../sdk/geometries/planar-geometry';
import type { GeoFeature } from '../../../../sdk/layers/geo-features';
import { layerExtentVisibilityAt } from '../../../../sdk/layers/layer-visibility';
import {
  lonLatBoxesMeet,
  mapViewGeoPixel,
  mapViewLonLatBox,
} from '../../../../sdk/layers/map-draw';
import {
  MapPixelPaths,
  mapPointDepth,
  mapPointsHit,
  paintMapLine,
  paintMapPattern,
  paintMapPoints,
  strokeMapRings,
  type MapLinePaint,
  type MapPointPaint,
  type MapPolygonPaint,
} from '../../../../sdk/layers/map-vector';
import { geoPointLevels } from '../../../../sdk/layers/vector-cells';
import type { Vec2 } from '../../../../sdk/types/common';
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
  type GeoMapCanvasPointer,
  type GeoMapCanvasPointerEvent,
  type GeoMapState,
} from '../geo-map-context';
import {
  cssColor,
  geoMapKindOf,
  prepareGeoMapFeature,
  type GeoMapFeatureData,
  type GeoMapFeatureInteraction,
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
export type GeoMapVectorLayerProps<P> = GeoMapLayerOptions<P> &
  GeoMapFeatureInteraction & {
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

// What a drawing keeps for the next, and for the pointer: the features it drew from, its paths
// in pixels, each feature's runs of them and the box round them.
type Kept<P> = {
  items: GeoMapPreparedFeature<P>[] | null;
  // how much it showed (its band and opacity): 0 when hidden
  shown: number;
  paths: MapPixelPaths;
  first: Int32Array;
  count: Int32Array;
  bounds: Float64Array;
  clip: Rect2;
  box: Rect2;
};

// Pixels past what it draws a line or a point is hit by the pointer, as the scene's layer.
const PICK_SLACK = 3;
const ALIGNS = { inside: 0, center: 1, outside: 2 } as const;
// The scene's origin, in X/Z.
const ORIGIN: Vec2 = [0, 0];

// The highlighted feature's paint, made once for its paint and colour: one feature at a time.
type Lit = { from: unknown; color: string; to: unknown };
function litPaint<T>(
  lit: Lit,
  paint: T,
  color: string,
  make: (paint: T, color: string) => T,
): T {
  if (lit.from !== paint || lit.color !== color) {
    lit.from = paint;
    lit.color = color;
    lit.to = make(paint, color);
  }
  return lit.to as T;
}
const litLine = (paint: MapLinePaint, color: string): MapLinePaint => ({
  ...paint,
  color,
  opacity: 1,
});
const litPoint = (paint: MapPointPaint, color: string): MapPointPaint => ({
  ...paint,
  color,
  opacity: 1,
});

// Whether `x`, `y` lies more than `pad` pixels off feature `i`'s box.
const off = (
  bounds: Float64Array,
  i: number,
  x: number,
  y: number,
  pad: number,
) =>
  x < bounds[4 * i] - pad ||
  y < bounds[4 * i + 1] - pad ||
  x > bounds[4 * i + 2] + pad ||
  y > bounds[4 * i + 3] + pad;

/**
 * Polygons, lines and points on a {@link GeoMap}'s canvas, as `GeoVectorLayer` draws them in
 * the scene: the polygons' fills (and patterns) under their outlines, under the lines and points,
 * each kind in the data's order; points thinned by the same squares as the scene's
 * (`geoPointLevels`), at the depth the map's scale draws. What is off the map is passed over,
 * the rest cut to it and kept, flat, from one drawing to the next: what the pointer is tested
 * against, as the scene's layer picks (`GeoMapFeatureInteraction`). What `GeoMapPolygons`,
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
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  onPointerClick,
  highlight,
  highlightColor = '#ffffff',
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
  const kept = useMemo<Kept<P>>(
    () => ({
      items: null,
      shown: 0,
      paths,
      first: new Int32Array(drawn.length),
      count: new Int32Array(drawn.length),
      bounds: new Float64Array(4 * drawn.length),
      clip: [0, 0, 0, 0],
      box: [0, 0, 0, 0],
    }),
    [paths, drawn],
  );

  // The highlighted line's or point's paint, made once for its paint and colour.
  const litPaints = useMemo(
    () => ({
      line: { from: null, color: '', to: null } as Lit,
      point: { from: null, color: '', to: null } as Lit,
    }),
    [],
  );
  // Each feature's place among those drawn, by its `index` (what `highlight` speaks of).
  const byIndex = useMemo(() => {
    const places = new Map<number, number>();
    drawn.forEach((feature, i) => places.set(feature.index, i));
    return places;
  }, [drawn]);
  // The scene's origin, where the patterns are laid from, and its pixel in the last drawing.
  const origin = useMemo(
    () => ({
      toLonLat: null as GeoMapState['toLonLat'] | null,
      lonLat: [0, 0] as Vec2,
      pixel: [0, 0] as Vec2,
    }),
    [],
  );

  const draw = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const { first, count, bounds, clip, box } = kept;
      paths.clear();
      count.fill(0);
      kept.items = null;
      kept.shown = 0;
      const shown =
        layerExtentVisibilityAt(
          state.extent,
          { visible, minHeight, maxHeight, fade, minExtent, maxExtent },
          state.heightPerExtent,
        ) * opacity;
      if (shown <= 0) return;
      // About the map's middle, as the relief is: in a projection of the whole world, what lies
      // across the map's edge cut there (`MapPixelPaths`).
      const view = state.worldView;
      const [width, height] = view.size;
      const items = prepared(state.toXZ);
      kept.items = items;
      kept.shown = shown;
      const within = mapViewLonLatBox(view, state.toLonLat);
      clip[0] = -CLIP_MARGIN;
      clip[1] = -CLIP_MARGIN;
      clip[2] = width + CLIP_MARGIN;
      clip[3] = height + CLIP_MARGIN;
      const depth = thinned ? mapPointDepth(view.metresPerPixel) : 0;
      // Where the patterns are laid from: the scene's origin, found once a drawing that has one.
      let anchored = false;

      // Each feature in view, in pixels, cut to the map, and the box round it.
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
        if (count[i] === 0) continue;
        paths.boundsInto(at, count[i], box);
        bounds[4 * i] = box[0];
        bounds[4 * i + 1] = box[1];
        bounds[4 * i + 2] = box[2];
        bounds[4 * i + 3] = box[3];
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
            if (!anchored) {
              anchored = true;
              if (origin.toLonLat !== state.toLonLat) {
                origin.toLonLat = state.toLonLat;
                origin.lonLat = state.toLonLat(0, 0);
              }
              const [x, y] = mapViewGeoPixel(view, origin.lonLat, ORIGIN);
              origin.pixel[0] = x;
              origin.pixel[1] = y;
            }
            box[0] = Math.max(bounds[4 * i], 0);
            box[1] = Math.max(bounds[4 * i + 1], 0);
            box[2] = Math.min(bounds[4 * i + 2], width);
            box[3] = Math.min(bounds[4 * i + 3], height);
            ctx.save();
            ctx.clip('evenodd');
            paintMapPattern(ctx, view, box, pattern, shown, origin.pixel);
            ctx.restore();
          }
        }

      // Their outlines over every fill, none along a cut at the map's edge.
      if (polygons)
        for (let i = 0; i < items.length; i++) {
          const n = count[i];
          if (n === 0 || items[i].kind !== 'polygon') continue;
          const paint = polygons(items[i].feature);
          if (paint.strokeOpacity <= 0 || paint.strokeWidth <= 0) continue;
          strokeMapRings(
            ctx,
            paths,
            first[i],
            n,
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
      origin,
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

  // What the pointer is over, from the last drawing, as the scene's layer picks it: a line or a
  // point (the later first) over any outline, an outline over any fill, and the polygon it lies
  // in, however faint its fill. The feature's `index`, or -1.
  const hit = useCallback(
    (x: number, y: number): number => {
      const { items, first, count, bounds } = kept;
      if (!items) return -1;
      if (lines || points)
        for (let i = items.length - 1; i >= 0; i--) {
          const n = count[i];
          if (n === 0) continue;
          const { kind, feature } = items[i];
          if (kind === 'line') {
            const paint = lines!(feature);
            const reach = paint.width / 2 + paint.casingWidth + PICK_SLACK;
            if (off(bounds, i, x, y, reach)) continue;
            if (paths.distanceTo(first[i], n, x, y) <= reach)
              return feature.index;
          } else if (kind === 'point') {
            const paint = points!(feature);
            const reach = 1.21 * (paint.size + paint.outlineWidth) + PICK_SLACK;
            if (off(bounds, i, x, y, reach)) continue;
            if (mapPointsHit(paths, first[i], n, paint, x, y, PICK_SLACK))
              return feature.index;
          }
        }
      if (!polygons) return -1;
      for (let i = items.length - 1; i >= 0; i--) {
        const n = count[i];
        if (n === 0 || items[i].kind !== 'polygon') continue;
        const paint = polygons(items[i].feature);
        const width = paint.strokeWidth;
        if (paint.strokeOpacity <= 0 || width <= 0) continue;
        if (off(bounds, i, x, y, width + 0.5)) continue;
        // Its own edges: none along a cut at the map's edge.
        const d = paths.distanceTo(first[i], n, x, y, true);
        if (d > width + 0.5) continue;
        // On its outline (its soft edges counted): from its outer side inwards.
        const pixels = paths.contains(first[i], n, x, y) ? d : -d;
        const band = pixels + 0.5 * ALIGNS[paint.strokeAlign] * width;
        if (band >= -0.5 && band <= width + 0.5) return items[i].feature.index;
      }
      for (let i = items.length - 1; i >= 0; i--) {
        const n = count[i];
        if (n === 0 || items[i].kind !== 'polygon') continue;
        if (off(bounds, i, x, y, 0)) continue;
        if (paths.contains(first[i], n, x, y)) return items[i].feature.index;
      }
      return -1;
    },
    [kept, paths, polygons, lines, points],
  );

  // The handlers, told the feature's `index` (what `hit` found) and the layer's data.
  const pointer = useMemo<GeoMapCanvasPointer | null>(() => {
    if (!onPointerEnter && !onPointerLeave && !onPointerMove && !onPointerClick)
      return null;
    const told = (handler: GeoMapFeatureInteraction['onPointerEnter']) =>
      handler &&
      ((id: number, at: GeoMapCanvasPointerEvent) =>
        handler({ ...at, instanceIndex: id, ref: data }));
    return {
      hit,
      onEnter: told(onPointerEnter),
      onLeave: told(onPointerLeave),
      onMove: told(onPointerMove),
      onClick: told(onPointerClick),
    };
  }, [
    hit,
    data,
    onPointerEnter,
    onPointerLeave,
    onPointerMove,
    onPointerClick,
  ]);

  useGeoMapCanvasLayer(draw, { order, pointer });

  // The feature highlighted: drawn again on its own, on top, on the map's live tier, from the
  // paths the last drawing kept; so a hover draws one feature, not the map. Its outline, line or
  // point in the colour, a wash of it over a polygon's fill.
  const litAt =
    highlight === undefined || highlight === null
      ? -1
      : (byIndex.get(highlight) ?? -1);
  const litColor = cssColor(highlightColor, '#ffffff');
  const drawLit = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const { items, first, count, shown } = kept;
      if (!items || litAt < 0 || shown <= 0) return;
      const n = count[litAt];
      if (n === 0) return;
      const { kind, feature } = items[litAt];
      if (kind === 'polygon' && polygons) {
        const paint = polygons(feature);
        const wash = 0.5 * paint.fillOpacity * shown;
        if (wash > 0) {
          ctx.beginPath();
          paths.trace(ctx, first[litAt], n);
          ctx.globalAlpha = wash;
          ctx.fillStyle = litColor;
          ctx.fill('evenodd');
        }
        if (paint.strokeWidth > 0)
          strokeMapRings(
            ctx,
            paths,
            first[litAt],
            n,
            litColor,
            shown,
            paint.strokeWidth,
            paint.strokeAlign,
          );
      } else if (kind === 'line' && lines)
        paintMapLine(
          ctx,
          paths,
          first[litAt],
          n,
          litPaint(litPaints.line, lines(feature), litColor, litLine),
          shown,
          state.worldView.metresPerPixel,
        );
      else if (kind === 'point' && points)
        paintMapPoints(
          ctx,
          paths,
          first[litAt],
          n,
          litPaint(litPaints.point, points(feature), litColor, litPoint),
          shown,
        );
      ctx.globalAlpha = 1;
    },
    [kept, paths, litPaints, litAt, litColor, polygons, lines, points],
  );
  return litAt >= 0 ? (
    <GeoMapVectorHighlight draw={drawLit} order={order} features={draw} />
  ) : null;
};

// A vector layer's feature highlighted, on the map's live tier: drawn again as the map moves
// (the features drawn first, so their paths are current), and as they are drawn again for a
// change of their own (`features`: their drawing).
const GeoMapVectorHighlight = ({
  draw,
  order,
  features,
}: {
  draw: GeoMapCanvasDraw;
  order: number;
  features: GeoMapCanvasDraw;
}) => {
  const handle = useGeoMapCanvasLayer(draw, { tier: 'live', order });
  useEffect(() => {
    handle.invalidate();
  }, [handle, features]);
  return null;
};
