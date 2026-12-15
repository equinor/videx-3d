import { useEffect, useMemo } from 'react';
import { Color, ColorRepresentation, Uniform } from 'three';
import { useGenerator } from '../../hooks/useGenerator';
import {
  PlanarPolygonGeometry,
  type PlanarPolygonCoordinates,
} from '../../sdk/geometries/planar-geometry';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import {
  buildVectorCells,
  geoShapesKey,
  packGeoShapes,
  VECTOR_CELLS_MARGIN,
  VECTOR_CELLS_SIZE,
  type VectorCells,
} from '../../sdk/layers/vector-cells';
import { GeoFeatureIndex, GeoTileStyles } from './geo-tile-layer';
import {
  GeoTileLayer,
  type GeoTileLayerOptions,
  type GeoTileLayerSource,
} from './GeoTileLayer';
import { vectorCells } from './layer-defs';
import { useGeoFeatures } from './layer-globe';
import sample from './shaders/geo-polygons-sample.glsl';

/**
 * How a polygon is drawn by {@link GeoPolygons}.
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
};

/**
 * GeoPolygons props
 * @expand
 */
export type GeoPolygonsProps<P = Record<string, unknown>> =
  GeoTileLayerOptions & {
    /** the polygons, in longitude and latitude: GeoJSON, or features read from it (`geoFeaturesFromGeoJson`). Other kinds are left out */
    data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
    /** one style for all, or one per feature. Keep a function stable (`useCallback`) */
    style?: GeoPolygonStyle | ((feature: GeoFeature<P>) => GeoPolygonStyle);
    /** the outline's width in pixels, inside each polygon's edge. Default 1.5; at most about 4 */
    strokeWidth?: number;
    /**
     * where polygons overlap, their fills blended in the data's order, the later over the
     * earlier; false, the later's fill alone. Every outline shows either way. Default true
     */
    blendOverlaps?: boolean;
  };

const color = new Color();
const DEFAULT_STYLE: GeoPolygonStyle = {};
const FORMAT = { channels: 4, type: 'f32', filter: 'nearest' } as const;
// Pixels across a flat tile at its finest (`texelPixels` per texel of its 62 + 2): about a relief
// square's 512, as the cells are simplified for.
const FLAT_TEXEL_PIXELS = 8;

/**
 * Polygons in longitude and latitude — GeoJSON, say: licences, fields, discoveries,
 * safety zones — drawn over the Earth, at the sea's level or any height over it, or on the
 * relief (`drape`), with fills and outlines of their own. A {@link GeoTileLayer}: placed on
 * the globe by their latitudes and longitudes, no relief needed.
 *
 * Worked out per pixel from their edges (documents/layers.md, "Polygons: `GeoPolygons`"): per
 * geographic square, the edges over it in a grid of cells (`buildVectorCells`), built by the
 * `vectorCells` generator where one is registered (`generateVectorCells`), else on the main
 * thread. Edges stay sharp at any zoom and angle, outlines keep their width in pixels. Draped,
 * on the relief's own squares, a draw each (`GeoTileLayerSource.perSquare`): the tile choice's
 * options (`texelPixels`, `fallbackPixels`, `transition`) are not used; a square still building
 * is drawn from its nearest ancestor built. Flat, on tiles of its own about 512 pixels across
 * (`texelPixels` 8 by default: 8 pixels a texel of their 64).
 *
 * By default (`water` 'clear') drawn on top of the see-through objects, after them (on
 * `LAYERS.OVERLAY` with an `OITRenderPass`), tested against what is opaque: what stands in
 * front hides it. Where polygons overlap their fills blend in the data's order
 * (`blendOverlaps`); every outline shows.
 *
 * See `documents/layers.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoPolygons
 *     data={discoveries}
 *     style={f => ({ fill: f.properties.hcType === 'GAS' ? 'red' : 'green' })}
 *     maxHeight={400000}
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoPolygons = <P,>({
  data,
  style = DEFAULT_STYLE,
  strokeWidth = 1.5,
  blendOverlaps = true,
  water = 'clear',
  texelPixels = FLAT_TEXEL_PIXELS,
  ...options
}: GeoPolygonsProps<P>) => {
  const features = useGeoFeatures(data);

  // Each feature's id is its place among the features: its styles are found by it. What its
  // cells are made from, as a key: layers of the same polygons share them flat.
  const { index, cellsKey } = useMemo(() => {
    const shapes = features.flatMap((feature, id) =>
      feature.geometry instanceof PlanarPolygonGeometry
        ? [
            {
              shape: {
                id,
                polygon: feature.geometry
                  .coordinates as PlanarPolygonCoordinates,
              },
              bounds: feature.bounds,
            },
          ]
        : [],
    );
    return {
      // A square's features: those within its cells' margin (VECTOR_CELLS_MARGIN, 6 of its 512
      // pixels at its finest: a band of 4 and 2 more of 512).
      index: new GeoFeatureIndex(
        shapes.map(({ shape, bounds }) => ({ value: shape, bounds })),
        VECTOR_CELLS_MARGIN * 512 - 2,
        512,
      ),
      cellsKey: `vector-cells:${geoShapesKey(shapes.map(({ shape }) => shape))}`,
    };
  }, [features]);

  const styles = useMemo(() => new GeoTileStyles(2), []);
  useEffect(() => () => styles.dispose(), [styles]);
  const styleKey = typeof style === 'function' ? style : JSON.stringify(style);
  const styleTexture = useMemo(
    () =>
      styles.set(features.length, (id, out, offset) => {
        const given = typeof style === 'function' ? style(features[id]) : style;
        color.set(given.fill ?? '#ffb000');
        out.set([color.r, color.g, color.b, given.fillOpacity ?? 0.35], offset);
        color.set(given.stroke ?? given.fill ?? '#ffb000');
        out.set(
          [color.r, color.g, color.b, given.strokeOpacity ?? 1],
          offset + 4,
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the style's content
    [styles, features, styleKey],
  );

  const uniforms = useMemo(
    () => ({
      uGeoTileStyles: new Uniform(styles.texture),
      uGeoTileStylesWidth: new Uniform(GeoTileStyles.WIDTH),
      uGeoPolygonStrokeWidth: new Uniform(1.5),
      uGeoPolygonBlend: new Uniform(1),
    }),
    [styles],
  );
  useEffect(() => {
    uniforms.uGeoTileStyles.value = styleTexture;
    uniforms.uGeoPolygonStrokeWidth.value = strokeWidth;
    uniforms.uGeoPolygonBlend.value = blendOverlaps ? 1 : 0;
  }, [uniforms, styleTexture, strokeWidth, blendOverlaps]);
  const shader = useMemo(() => ({ sample, uniforms }), [uniforms]);

  // Cells from the generator where it is registered; on this thread if not.
  const generate = useGenerator<VectorCells>(vectorCells);
  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (index.count === 0) return null;
    let worker = true;
    return {
      key: cellsKey,
      size: VECTOR_CELLS_SIZE,
      format: FORMAT,
      perSquare: true,
      covers: key => index.over(key).length > 0,
      load: async key => {
        const shapes = packGeoShapes(index.values(key));
        if (worker) {
          try {
            const cells = await generate(shapes, key);
            if (cells) return cells;
          } catch {
            // Not registered: build them here from now on.
          }
          worker = false;
        }
        return buildVectorCells(shapes, key);
      },
    };
  }, [index, cellsKey, generate]);

  return (
    <GeoTileLayer
      source={source}
      shader={shader}
      water={water}
      texelPixels={texelPixels}
      {...options}
      transition={0}
    />
  );
};
