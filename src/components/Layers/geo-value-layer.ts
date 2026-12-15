import { useLayoutEffect, useMemo } from 'react';
import { Uniform, Vector2, Vector4 } from 'three';
import {
  colorRampTexture,
  colorRampVector,
  type ColorRampRef,
} from '../../common/color-ramps';
import { useSharedTextures } from '../../hooks/useSharedTextures';
import type { GeoTileFormat } from './geo-tile-layer';
import type { GeoTileLayerShader } from './GeoTileLayer';
import sample from './shaders/geo-value-sample.glsl';

/**
 * How a value layer ({@link GeoGridLayer}, {@link GeoPointHeatMap}) colours its values: each
 * part changes the look at once, no tile made again.
 *
 * @expand
 * @group Layers
 */
export type GeoValueRampProps = {
  /** the ramp: a row of `colorRampTexture`, a ramp's name (`builtInColorRamps`, or registered), or a `ColorRamp` (keep it stable). Default `'plasma'` */
  colorRamp?: ColorRampRef;
  /** the value at the ramp's low end, the palette's first colour. Default the data's least (a density: 0) */
  rampMin?: number;
  /** the value at its high end. Default the data's greatest (a density: the densest place's) */
  rampMax?: number;
  /** run it the other way: the palette's first colour at the high end */
  reverseRamp?: boolean;
};

/** Value tiles' format: two half floats, the value times its weight and the weight (`GeoValueTile`). */
export function geoValueFormat(interpolate: boolean): GeoTileFormat {
  return interpolate ? FORMAT_LINEAR : FORMAT_NEAREST;
}
const FORMAT_LINEAR: GeoTileFormat = {
  channels: 2,
  type: 'f16',
  filter: 'linear',
};
const FORMAT_NEAREST: GeoTileFormat = {
  channels: 2,
  type: 'f16',
  filter: 'nearest',
};

/**
 * A value layer's shader (geo-value-sample.glsl), its uniforms kept and set as the props change:
 * the tiles' values back over `range` (the data's, as they were made), `density` for a
 * density's tiles, faded under `minWeight`.
 */
export function useGeoValueShader(
  { colorRamp = 'plasma', rampMin, rampMax, reverseRamp }: GeoValueRampProps,
  range: readonly [number, number],
  density: boolean,
  minWeight: number,
  rampRange: readonly [number, number] = range,
): GeoTileLayerShader {
  useSharedTextures();
  const uniforms = useMemo(
    () => ({
      uGeoValueRamps: new Uniform(colorRampTexture),
      uGeoValueRamp: new Uniform(new Vector4()),
      uGeoValueDecode: new Uniform(new Vector2()),
      uGeoValueDensity: new Uniform(0),
      uGeoValueMinWeight: new Uniform(0.5),
    }),
    [],
  );
  const [low, high] = range;
  const [rampLow, rampHigh] = rampRange;
  useLayoutEffect(() => {
    uniforms.uGeoValueRamp.value.fromArray(
      colorRampVector(
        colorRamp,
        rampMin ?? rampLow,
        rampMax ?? rampHigh,
        reverseRamp,
        [rampLow, rampHigh],
        [0, 0, 0, 0],
      ),
    );
    uniforms.uGeoValueDecode.value.set(low, high > low ? high - low : 1);
    uniforms.uGeoValueDensity.value = density ? 1 : 0;
    uniforms.uGeoValueMinWeight.value = Math.max(minWeight, 1e-6);
  }, [
    uniforms,
    colorRamp,
    rampMin,
    rampMax,
    reverseRamp,
    low,
    high,
    rampLow,
    rampHigh,
    density,
    minWeight,
  ]);
  return useMemo(() => ({ sample, uniforms }), [uniforms]);
}
