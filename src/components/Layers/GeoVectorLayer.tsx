import { useEffect, useMemo } from 'react';
import { Color, ColorRepresentation, Uniform, Vector4 } from 'three';
import type { PointerEvents } from '../../events/interaction-events';
import { useGenerator } from '../../hooks/useGenerator';
import { useShallowStable } from '../../hooks/useShallowStable';
import {
  PlanarLineGeometry,
  PlanarPointGeometry,
  PlanarPolygonGeometry,
  type PlanarLineCoordinates,
  type PlanarPointCoordinates,
  type PlanarPolygonCoordinates,
} from '../../sdk/geometries/planar-geometry';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import {
  buildVectorCells,
  geoPointLevels,
  geoShapesKey,
  packGeoShapes,
  VECTOR_CELLS_MARGIN,
  VECTOR_CELLS_SIZE,
  type GeoShapeInput,
  type VectorCells,
} from '../../sdk/layers/vector-cells';
import { GeoFeatureIndex, GeoTileStyles } from './geo-tile-layer';
import type {
  EventEmitterCallback,
  EventEmitterCallbackEvent,
} from '../EventEmitter/EventEmitterContext';
import {
  GeoTileLayer,
  type GeoTileLayerOptions,
  type GeoTileLayerSource,
} from './GeoTileLayer';
import { vectorCells } from './layer-defs';
import { useGeoFeatures } from './layer-globe';
import sample from './shaders/geo-vector-sample.glsl';

/**
 * A polygon's fill pattern ({@link GeoPolygonStyle}): lines across it, lines both ways, or dots.
 *
 * @group Layers
 */
export type GeoFillPattern = 'hatch' | 'crosshatch' | 'dots';

/**
 * Where a polygon's outline lies about its edge ({@link GeoPolygonStyle}): astride it
 * (`'center'`, so neighbours sharing an edge draw one line), within the polygon (`'inside'`) or
 * round it (`'outside'`).
 *
 * @group Layers
 */
export type GeoStrokeAlign = 'inside' | 'center' | 'outside';

/**
 * How a polygon is drawn by {@link GeoPolygons} and {@link GeoJsonLayer}.
 *
 * @group Layers
 */
export type GeoPolygonStyle = {
  /** Default '#ffb000' */
  fill?: ColorRepresentation;
  /** Default 0.35 */
  fillOpacity?: number;
  /** Default the fill's colour */
  stroke?: ColorRepresentation;
  /** Default 1 */
  strokeOpacity?: number;
  /** the outline's width in pixels. Default the layer's `strokeWidth` */
  strokeWidth?: number;
  /** where the outline lies about the edge. Default the layer's `strokeAlign` */
  strokeAlign?: GeoStrokeAlign;
  /** a pattern over the fill, laid on the map (it stays put as the view moves). Default none */
  pattern?: GeoFillPattern;
  /** Default the outline's colour */
  patternColor?: ColorRepresentation;
  /** Default 1 */
  patternOpacity?: number;
  /**
   * the pattern's lines' direction, degrees anticlockwise from east, to the nearest 45 (dots:
   * 45 or 135 turn their grid by 45). Default 45
   */
  patternAngle?: number;
  /**
   * pixels between the pattern's lines or dots, kept within a factor of two as the view zooms
   * (the pattern's spacing on the map doubles or halves as it passes, faded between). Default 8
   */
  patternSpacing?: number;
  /** the pattern's lines' width, or its dots' diameter, in pixels. Default 1, dots 2.5 */
  patternWidth?: number;
};

/**
 * How a line is drawn by {@link GeoLines} and {@link GeoJsonLayer}.
 *
 * @group Layers
 */
export type GeoLineStyle = {
  /** Default '#ffb000' */
  color?: ColorRepresentation;
  /** Default 1 */
  opacity?: number;
  /** pixels. Default 2 */
  width?: number;
  /** a border either side of the line. Default '#000000' */
  casing?: ColorRepresentation;
  /** Default 1 */
  casingOpacity?: number;
  /** the casing's width either side of the line, in pixels. Default 0 (none) */
  casingWidth?: number;
  /**
   * dashes and gaps, in pixels, kept within a factor of two as the view zooms (their length on
   * the map doubles or halves as it passes, faded between). Default solid
   */
  dash?: [dash: number, gap: number];
  /** at the line's own ends. Default 'round' */
  cap?: 'butt' | 'round' | 'square';
};

/**
 * A point's shape ({@link GeoPointStyle}).
 *
 * @group Layers
 */
export type GeoPointShape =
  | 'circle'
  | 'square'
  | 'diamond'
  | 'triangle'
  | 'cross';

/**
 * How a point is drawn by {@link GeoPoints} and {@link GeoJsonLayer}: a shape of a size in
 * pixels, upright on the screen.
 *
 * @group Layers
 */
export type GeoPointStyle = {
  /** Default 'circle' */
  shape?: GeoPointShape;
  /** Default '#ffb000' */
  color?: ColorRepresentation;
  /** Default 1 */
  opacity?: number;
  /** from its middle to its edge (a square's side's middle, a triangle's corners), pixels. Default 4 */
  size?: number;
  /** Default '#000000' */
  outline?: ColorRepresentation;
  /** Default 1 */
  outlineOpacity?: number;
  /** pixels, outside `size`. Default 1 */
  outlineWidth?: number;
  /** degrees clockwise on the screen. Default 0 */
  rotation?: number;
};

/** One style for all, or one per feature. Keep a function stable (`useCallback`). */
export type GeoFeatureStyle<S, P> = S | ((feature: GeoFeature<P>) => S);

/**
 * What a pointer event on a vector layer's feature tells in the scene and on a map alike: a
 * handler taking it serves both a scene layer (`GeoFeatureInteraction`) and its map twin
 * (`GeoMapFeatureInteraction`), from one object of props. `instanceIndex` is the feature's
 * `index`, `ref` the layer's `data`; `button` is set on a click only.
 *
 * @group Layers
 */
export type GeoFeaturePointerEvent = Pick<
  EventEmitterCallbackEvent,
  'instanceIndex' | 'ref' | 'keys' | 'button' | 'domElement'
>;

/**
 * How a vector layer ({@link GeoPolygons}, {@link GeoLines}, {@link GeoPoints},
 * {@link GeoJsonLayer}) answers the pointer, inside an `EventEmitter`, and shows a feature
 * highlighted. What is under the pointer is what is drawn on top there, picked on the GPU as it
 * is drawn: a line or a point (hit a few pixels past it) over a polygon's outline, an outline
 * over a fill, the later feature over the earlier. An event's `instanceIndex` is the feature's
 * `index` (its place in a GeoJSON collection), its `ref` the layer's `data`, its `position`
 * where it was hit, in the scene. A handler taking a {@link GeoFeaturePointerEvent} serves the
 * layer's map twin too (`GeoMapFeatureInteraction`).
 *
 * @group Layers
 */
export type GeoFeatureInteraction = PointerEvents & {
  /**
   * the feature drawn highlighted, by its `index` (as the pointer events' `instanceIndex` gives
   * it): its outline, line or point in `highlightColor`, its fill tinted with it. Default none
   */
  highlight?: number | null;
  /** Default '#ffffff' */
  highlightColor?: ColorRepresentation;
};

type Styles<P> = {
  polygons?: GeoFeatureStyle<GeoPolygonStyle, P>;
  lines?: GeoFeatureStyle<GeoLineStyle, P>;
  points?: GeoFeatureStyle<GeoPointStyle, P>;
};

type GeoVectorLayerProps<P> = GeoTileLayerOptions &
  GeoFeatureInteraction &
  Styles<P> & {
    data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
    /** the least pixels apart points are kept as the view zooms out; 0, none thinned */
    pointSpacing?: number;
    /** the polygons' outlines' width, pixels, where a style gives none */
    strokeWidth?: number;
    /** where the polygons' outlines lie about their edges, where a style gives none */
    strokeAlign?: GeoStrokeAlign;
    blendOverlaps?: boolean;
    /** which points are kept first where they are thinned (higher first; none: the data's order) */
    pointPriority?: (feature: GeoFeature<P>) => number;
    /** the features drawn, all of them by default */
    filter?: (feature: GeoFeature<P>) => boolean;
  };

const color = new Color();
const NO_STYLE = {};
const FORMAT = { channels: 4, type: 'f32', filter: 'nearest' } as const;
// Pixels across a flat tile at its finest (`texelPixels` per texel of its 62 + 2): about a relief
// square's 512, as the cells are simplified for.
const FLAT_TEXEL_PIXELS = 8;
const DEFAULT_COLOR = '#ffb000';
const PATTERNS: Record<GeoFillPattern, number> = {
  hatch: 1,
  crosshatch: 2,
  dots: 3,
};
// Halves of its width an outline lies past the edge (geo-vector-sample.glsl).
const ALIGNS: Record<GeoStrokeAlign, number> = {
  inside: 0,
  center: 1,
  outside: 2,
};
const CAPS = { butt: 0, round: 1, square: 2 } as const;
const SHAPES: Record<GeoPointShape, number> = {
  circle: 0,
  square: 1,
  diamond: 2,
  triangle: 3,
  cross: 4,
};
// Pixels across a square where it is drawn coarsest: half its 512 at its finest.
const COARSEST_PIXELS = 256;
// The widest margin, across the square (a cell of the 8 a side): strokes and points reaching
// farther are drawn smaller.
const MAX_MARGIN = 32 / COARSEST_PIXELS;
// How squeezed one way (seen at a grazing angle) a square may be with its strokes and points still
// drawn at their size, within MAX_MARGIN.
const SQUEEZE = 3;
// Pixels past what it draws a line or a point is hit by the pointer, as the EventEmitter's
// default threshold for lines and points.
const PICK_SLACK = 3;
// Picked: the id of what is drawn on top at the pixel (geo-vector-sample.glsl's geoVectorDraw).
const PICK = `float geoTilePick(float slot, vec2 uv, float texelMetres) {
  float top;
  geoVectorDraw(slot, uv, top);
  return top;
}`;

const styleOf = <S, P>(
  style: GeoFeatureStyle<S, P> | undefined,
  feature: GeoFeature<P>,
): S =>
  (typeof style === 'function'
    ? (style as (f: GeoFeature<P>) => S)(feature)
    : (style ?? NO_STYLE)) as S;

// A style given as an object, by its content; a function, by itself.
const styleKeyOf = (style: unknown) =>
  typeof style === 'function' ? style : JSON.stringify(style ?? null);

// The kind of shape a feature is drawn as, by its geometry; none for another.
function shapeOf<P>(
  feature: GeoFeature<P>,
  id: number,
  styles: Styles<P>,
): GeoShapeInput | null {
  const { geometry } = feature;
  if (
    geometry instanceof PlanarPolygonGeometry &&
    styles.polygons !== undefined
  )
    return {
      id,
      polygon: geometry.coordinates as PlanarPolygonCoordinates,
    };
  if (geometry instanceof PlanarLineGeometry && styles.lines !== undefined)
    return { id, lines: geometry.coordinates as PlanarLineCoordinates };
  if (geometry instanceof PlanarPointGeometry && styles.points !== undefined)
    return { id, points: geometry.coordinates as PlanarPointCoordinates };
  return null;
}

// A small hash of points' levels, for the cells' key.
function levelsKey(shapes: readonly GeoShapeInput[]): string {
  let hash = 0x811c9dc5;
  for (const shape of shapes) {
    if (!('points' in shape) || !shape.levels) continue;
    for (let i = 0; i < shape.levels.length; i++)
      hash = Math.imul(hash ^ shape.levels[i], 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Polygons, lines and points in longitude and latitude drawn per pixel, from each square's
 * vector cells (`buildVectorCells`, geo-vector-sample.glsl): what `GeoPolygons`, `GeoLines`,
 * `GeoPoints` and `GeoJsonLayer` are. A kind with no style given (`polygons`, `lines`,
 * `points`) is not drawn. Internal.
 */
export const GeoVectorLayer = <P,>({
  data,
  polygons,
  lines,
  points,
  strokeWidth = 1.5,
  strokeAlign = 'center',
  blendOverlaps = true,
  pointSpacing = 0,
  pointPriority,
  filter,
  water = 'clear',
  texelPixels = FLAT_TEXEL_PIXELS,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  onPointerClick,
  highlight,
  highlightColor = '#ffffff',
  ...options
}: GeoVectorLayerProps<P>) => {
  const all = useGeoFeatures(data);
  // Which kinds are drawn, and their styles by their content.
  const withPolygons = polygons !== undefined;
  const withLines = lines !== undefined;
  const withPoints = points !== undefined;
  const polygonsKey = styleKeyOf(polygons);
  const linesKey = styleKeyOf(lines);
  const pointsKey = styleKeyOf(points);

  // The features drawn, each as its shape: its id its place among them, its style found by it.
  const drawn = useMemo(() => {
    const styles = {
      polygons: withPolygons ? NO_STYLE : undefined,
      lines: withLines ? NO_STYLE : undefined,
      points: withPoints ? NO_STYLE : undefined,
    };
    const features: GeoFeature<P>[] = [];
    const shapes: { shape: GeoShapeInput; bounds: GeoFeature['bounds'] }[] = [];
    for (const feature of all) {
      if (filter && !filter(feature)) continue;
      const shape = shapeOf(feature, features.length, styles);
      if (!shape) continue;
      features.push(feature);
      shapes.push({ shape, bounds: feature.bounds });
    }
    return { features, shapes };
  }, [all, filter, withPolygons, withLines, withPoints]);

  // Points thinned as the view zooms out: each point's shallowest square, by the data's order or
  // `pointPriority`, the same for every point of a feature.
  const shapes = useMemo(() => {
    if (pointSpacing <= 0) return drawn.shapes.map(({ shape }) => shape);
    const located: number[][] = [];
    const priority: number[] = [];
    for (const { shape } of drawn.shapes) {
      if (!('points' in shape)) continue;
      const rank = pointPriority ? pointPriority(drawn.features[shape.id]) : 0;
      for (const point of shape.points) {
        located.push(point as number[]);
        priority.push(rank);
      }
    }
    const levels = geoPointLevels(located, pointSpacing, {
      priority: pointPriority ? priority : undefined,
    });
    let at = 0;
    return drawn.shapes.map(({ shape }) => {
      if (!('points' in shape)) return shape;
      const own = levels.subarray(at, at + shape.points.length);
      at += shape.points.length;
      return { ...shape, levels: own };
    });
  }, [drawn, pointSpacing, pointPriority]);

  // Each feature's style, 4 texels (geo-vector-sample.glsl), and how far its strokes and points
  // reach past their items, in pixels.
  const styles = useMemo(() => new GeoTileStyles(4), []);
  useEffect(() => () => styles.dispose(), [styles]);
  const { styleTexture, reach } = useMemo(() => {
    let widest = 0;
    const texture = styles.set(drawn.features.length, (id, out, at) => {
      const feature = drawn.features[id];
      const shape = drawn.shapes[id].shape;
      if ('polygon' in shape) {
        const given = styleOf(polygons, feature);
        const fill = given.fill ?? DEFAULT_COLOR;
        const stroke = given.stroke ?? fill;
        const width = given.strokeWidth ?? strokeWidth;
        const align = ALIGNS[given.strokeAlign ?? strokeAlign] ?? 1;
        const pattern = given.pattern ? PATTERNS[given.pattern] : 0;
        const angle =
          ((Math.round((given.patternAngle ?? 45) / 45) % 4) + 4) % 4;
        // Its reach past the edge, or in from it: half its width astride, else all of it.
        widest = Math.max(widest, align === 1 ? width / 2 : width);
        color.set(fill).toArray(out, at);
        out[at + 3] = given.fillOpacity ?? 0.35;
        color.set(stroke).toArray(out, at + 4);
        out[at + 7] = given.strokeOpacity ?? 1;
        color.set(given.patternColor ?? stroke).toArray(out, at + 8);
        out[at + 11] = given.patternOpacity ?? 1;
        out[at + 12] = align * 16 + pattern * 4 + angle;
        out[at + 13] = given.patternSpacing ?? 8;
        out[at + 14] = given.patternWidth ?? (pattern === 3 ? 2.5 : 1);
        out[at + 15] = width;
      } else if ('lines' in shape) {
        const given = styleOf(lines, feature);
        const width = given.width ?? 2;
        const casing = given.casingWidth ?? 0;
        widest = Math.max(widest, width / 2 + casing);
        color.set(given.color ?? DEFAULT_COLOR).toArray(out, at);
        out[at + 3] = given.opacity ?? 1;
        color.set(given.casing ?? '#000000').toArray(out, at + 4);
        out[at + 7] = given.casingOpacity ?? 1;
        out[at + 8] = width;
        out[at + 9] = casing;
        out[at + 10] = given.dash?.[0] ?? 0;
        out[at + 11] = given.dash?.[1] ?? 0;
        out[at + 12] = CAPS[given.cap ?? 'round'];
        out[at + 13] = 0;
        out[at + 14] = 0;
        out[at + 15] = 0;
      } else {
        const given = styleOf(points, feature);
        const size = given.size ?? 4;
        const outline = given.outlineWidth ?? 1;
        widest = Math.max(widest, size + outline);
        color.set(given.color ?? DEFAULT_COLOR).toArray(out, at);
        out[at + 3] = given.opacity ?? 1;
        color.set(given.outline ?? '#000000').toArray(out, at + 4);
        out[at + 7] = given.outlineOpacity ?? 1;
        out[at + 8] = SHAPES[given.shape ?? 'circle'];
        out[at + 9] = size;
        out[at + 10] = outline;
        out[at + 11] = ((given.rotation ?? 0) * Math.PI) / 180;
        out[at + 12] = 0;
        out[at + 13] = 0;
        out[at + 14] = 0;
        out[at + 15] = 0;
      }
    });
    return { styleTexture: texture, reach: widest };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the styles' content
  }, [
    styles,
    drawn,
    strokeWidth,
    strokeAlign,
    polygonsKey,
    linesKey,
    pointsKey,
  ]);

  // How far past a cell its items are listed: the farthest a stroke or point reaches, and its
  // softening, where the square is drawn coarsest and seen up to SQUEEZE times squeezed one way
  // (geo-vector-sample.glsl draws them smaller past it); in steps of 4 pixels, so a style changed
  // a little keeps its cells.
  const margin = Math.min(
    Math.max(
      VECTOR_CELLS_MARGIN,
      (Math.ceil(((reach + 1.5) * SQUEEZE) / 4) * 4) / COARSEST_PIXELS,
    ),
    MAX_MARGIN,
  );

  // A square's features: those within its cells' margin (a band of it less 2 pixels, of 512).
  // What its cells are made from, as a key: layers of the same shapes share them.
  const { index, cellsKey } = useMemo(
    () => ({
      index: new GeoFeatureIndex(
        shapes.map((shape, k) => ({
          value: shape,
          bounds: drawn.shapes[k].bounds,
        })),
        margin * 512 - 2,
        512,
      ),
      cellsKey: `vector-cells:${geoShapesKey(shapes)}:${levelsKey(shapes)}:${margin}`,
    }),
    [shapes, drawn, margin],
  );

  const uniforms = useMemo(
    () => ({
      uGeoTileStyles: new Uniform(styles.texture),
      uGeoTileStylesWidth: new Uniform(GeoTileStyles.WIDTH),
      uGeoPolygonBlend: new Uniform(1),
      uGeoVectorMargin: new Uniform(VECTOR_CELLS_MARGIN),
      uGeoVectorHighlight: new Uniform(-1),
      uGeoVectorHighlightColor: new Uniform(new Vector4(1, 1, 1, 1)),
      uGeoVectorPickSlack: new Uniform(PICK_SLACK),
    }),
    [styles],
  );
  useEffect(() => {
    uniforms.uGeoTileStyles.value = styleTexture;
    uniforms.uGeoPolygonBlend.value = blendOverlaps ? 1 : 0;
    uniforms.uGeoVectorMargin.value = margin;
  }, [uniforms, styleTexture, blendOverlaps, margin]);
  const shader = useMemo(() => ({ sample, pick: PICK, uniforms }), [uniforms]);

  // Its features by their `index`: what the pointer events and `highlight` speak of, where the
  // shader speaks of their place among those drawn.
  const ids = useMemo(() => {
    const byIndex = new Map<number, number>();
    drawn.features.forEach((feature, id) => byIndex.set(feature.index, id));
    return byIndex;
  }, [drawn]);
  useEffect(() => {
    uniforms.uGeoVectorHighlight.value =
      highlight === undefined || highlight === null
        ? -1
        : (ids.get(highlight) ?? -1);
    color.set(highlightColor);
    uniforms.uGeoVectorHighlightColor.value.set(color.r, color.g, color.b, 1);
  }, [uniforms, ids, highlight, highlightColor]);
  const pointer = useMemo(() => {
    // The id picked (an instance's index) as the feature's `index`: the event is the handler's
    // own, made for it.
    const indexed = (handler: EventEmitterCallback | undefined) =>
      handler &&
      ((event: EventEmitterCallbackEvent) => {
        const feature =
          event.instanceIndex === undefined
            ? undefined
            : drawn.features[event.instanceIndex];
        if (feature) event.instanceIndex = feature.index;
        handler(event);
      });
    return {
      onPointerEnter: indexed(onPointerEnter),
      onPointerLeave: indexed(onPointerLeave),
      onPointerMove: indexed(onPointerMove),
      onPointerClick: indexed(onPointerClick),
    };
  }, [drawn, onPointerEnter, onPointerLeave, onPointerMove, onPointerClick]);

  // Cells from the generator where it is registered; on this thread if not.
  const generate = useGenerator<VectorCells>(vectorCells);
  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (index.count === 0) return null;
    let worker = true;
    const build = { margin };
    return {
      key: cellsKey,
      size: VECTOR_CELLS_SIZE,
      format: FORMAT,
      perSquare: true,
      covers: key => index.over(key).length > 0,
      load: async key => {
        const packed = packGeoShapes(index.values(key));
        if (worker) {
          try {
            const cells = await generate(packed, key, build);
            if (cells) return cells;
          } catch {
            // Not registered: build them here from now on.
          }
          worker = false;
        }
        return buildVectorCells(packed, key, build);
      },
    };
  }, [index, cellsKey, generate, margin]);

  // The tile layer's element made again only as what it takes changes, not as `highlight` does
  // (a uniform): React passes over an element it has drawn already, and the tile layer, with all
  // it does in a render, is left alone as the pointer moves from feature to feature.
  const tileOptions = useShallowStable(options);
  const pickIds = drawn.features.length;
  return useMemo(
    () => (
      <GeoTileLayer
        source={source}
        shader={shader}
        water={water}
        texelPixels={texelPixels}
        {...tileOptions}
        {...pointer}
        pickIds={pickIds}
        pickRef={data}
        transition={0}
      />
    ),
    [source, shader, water, texelPixels, tileOptions, pointer, pickIds, data],
  );
};
