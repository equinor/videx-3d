import { useEffect, useMemo } from 'react';
import { Color, Uniform } from 'three';
import {
  PlanarPolygonGeometry,
  type PlanarPolygonCoordinates,
} from '../../sdk/geometries/planar-geometry';
import {
  overlayShapesKey,
  packOverlayShapes,
} from '../../sdk/layers/overlay-tiles';
import {
  buildVectorCells,
  VECTOR_CELLS_SIZE,
} from '../../sdk/layers/vector-cells';
import { RELIEF_TILES_MAIN } from '../World/world-tiles';
import { GeoFeatureIndex, GeoTileStyles } from './geo-tile-layer';
import type { GeoPolygonsProps } from './GeoPolygons';
import { GeoTileLayer, type GeoTileLayerSource } from './GeoTileLayer';
import { useGeoFeatures } from './layer-globe';
import sample from './shaders/geo-polygons-vector-sample.glsl';

const color = new Color();
const DEFAULT_STYLE = {};
const FORMAT = { channels: 4, type: 'f32', filter: 'nearest' } as const;

/**
 * ⚠️ A spike, not exported (tiles-redesign.md, "Draped vector layers, per pixel", step 2):
 * {@link GeoPolygons} drawn per pixel on the relief's own squares, from each square's vector
 * cells (`buildVectorCells`) rather than distance fields. Always draped, following
 * `relief/main` at its own level, with no swaps (`transition` 0). Built on this thread.
 */
export const GeoPolygonsPerPixel = <P,>({
  data,
  style = DEFAULT_STYLE,
  strokeWidth = 1.5,
  water = 'clear',
  ...options
}: GeoPolygonsProps<P>) => {
  const features = useGeoFeatures(data);

  const { index, tilesKey } = useMemo(() => {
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
      // A square's features: those within 6 of its 512 pixels at its finest (a band of 4
      // and 2 more, of 512), as the cells' margin (VECTOR_CELLS_MARGIN).
      index: new GeoFeatureIndex(
        shapes.map(({ shape, bounds }) => ({ value: shape, bounds })),
        4,
        512,
      ),
      tilesKey: `vector-cells:${overlayShapesKey(shapes.map(({ shape }) => shape))}`,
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
    }),
    [styles],
  );
  useEffect(() => {
    uniforms.uGeoTileStyles.value = styleTexture;
    uniforms.uGeoPolygonStrokeWidth.value = strokeWidth;
  }, [uniforms, styleTexture, strokeWidth]);
  const shader = useMemo(() => ({ sample, uniforms }), [uniforms]);

  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (index.count === 0) return null;
    return {
      key: tilesKey,
      size: VECTOR_CELLS_SIZE,
      format: FORMAT,
      covers: key => index.over(key).length > 0,
      load: async key =>
        buildVectorCells(packOverlayShapes(index.values(key)), key),
    };
  }, [index, tilesKey]);

  return (
    <GeoTileLayer
      source={source}
      shader={shader}
      water={water}
      {...options}
      drape
      follow={RELIEF_TILES_MAIN}
      followLevels={0}
      transition={0}
    />
  );
};
