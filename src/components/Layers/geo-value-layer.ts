import { useLayoutEffect, useMemo } from 'react';
import { Color, Uniform, Vector2, Vector4 } from 'three';
import {
  colorRampTexture,
  colorRampVector,
  type ColorRampRef,
} from '../../common/color-ramps';
import { useSharedTextures } from '../../hooks/useSharedTextures';
import { geoValueContourStep } from '../../sdk/layers/geo-value-tiles';
import type { ContourLabelLook } from '../Labels/ContourLabels';
import {
  contourLabelStep,
  resolveReliefContourLabels,
  resolveReliefContours,
  type ReliefContours,
} from '../Scenery/scenery-relief-look';
import type { GeoTileFormat } from './geo-tile-layer';
import type { GeoTileLayerShader } from './GeoTileLayer';
import sample from './shaders/geo-value-sample.glsl';

/**
 * Contour lines over a value layer's values, as a relief draws its own (see `ReliefContours`):
 * every `interval` of the value, in the data's units, a heavier one every `major`-th, fading where
 * they crowd, with optional `labels` along them (`ReliefContourLabels`). `interval` defaults to a
 * round step for about ten lines over the ramp's range (`geoValueContourStep`). They are part of
 * the layer's colour: they fade with it, mix over the relief at its `opacity`, and are shaded with
 * it (`GeoRelief`'s `drape.shade`). A relief's own contours drawn over the layer
 * (`drape.contours`) are another set: keep the two apart.
 *
 * @group Layers
 */
export type GeoValueContours = Omit<ReliefContours, 'seabed'>;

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
  /** the value at its high end. Default the data's greatest (a density, a sum: the greatest at a point) */
  rampMax?: number;
  /** run it the other way: the palette's first colour at the high end */
  reverseRamp?: boolean;
  /** contour lines over the values (see {@link GeoValueContours}); `true` for the defaults. Default none */
  contours?: boolean | GeoValueContours;
  /** a debug view in place of the colours (see {@link GeoValueDebug}). Default none */
  debug?: GeoValueDebug;
};

/**
 * A value layer's debug views: `'tiles'` each tile tinted by its depth, its edges outlined (how
 * it splits); `'weight'` how much data is about each place, grey, 1 white (where it fades);
 * `'data'` the values with no fade, opaque wherever any point or node reaches.
 *
 * @group Layers
 */
export type GeoValueDebug = 'tiles' | 'weight' | 'data';

const DEBUG_VIEWS: Record<GeoValueDebug, number> = {
  tiles: 1,
  weight: 2,
  data: 3,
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

/** A value layer's contours resolved: its lines (none: null), and what their labels label (none: null). */
export type GeoValueContourLook = {
  lines: Required<ReliefContours> | null;
  labels: ContourLabelLook | null;
};

/**
 * A value layer's contours with their defaults (`interval` a round step over `rampLow` to
 * `rampHigh`, the ramp's ends), and what their labels label.
 */
export function resolveGeoValueContours(
  contours: boolean | GeoValueContours | undefined,
  rampLow: number,
  rampHigh: number,
): GeoValueContourLook {
  if (!contours) return { lines: null, labels: null };
  const given = contours === true ? {} : contours;
  const lines = resolveReliefContours({
    ...given,
    interval: given.interval ?? geoValueContourStep(rampLow, rampHigh),
  });
  const labels = resolveReliefContourLabels(lines);
  return {
    lines,
    labels:
      lines && labels
        ? { step: contourLabelStep(lines, labels), labels }
        : null,
  };
}

const lineColor = new Color();

/**
 * A value layer's look (geo-value-sample.glsl's uniforms), kept and set as the props change: the
 * tiles' values back over `range` (the data's, as they were made), `absolute` for tiles that
 * hold the value itself (`geoPointsAbsolute`: a sum, a density), faded under `minWeight`,
 * `bilinear` for linearly filtered tiles; and its contours resolved (for its labels). Free of
 * R3F: a map's twin draws it in a context of its own (`uGeoValueRamps` is the page's ramps, which
 * it replaces with its own).
 */
export function useGeoValueLook(
  {
    colorRamp = 'plasma',
    rampMin,
    rampMax,
    reverseRamp,
    contours,
    debug,
  }: GeoValueRampProps,
  range: readonly [number, number],
  absolute: boolean,
  minWeight: number,
  rampRange: readonly [number, number] = range,
  bilinear = true,
): { uniforms: Record<string, Uniform>; contours: GeoValueContourLook } {
  const uniforms = useMemo(
    () => ({
      uGeoValueRamps: new Uniform(colorRampTexture),
      uGeoValueRamp: new Uniform(new Vector4()),
      uGeoValueDecode: new Uniform(new Vector2()),
      uGeoValueAbsolute: new Uniform(0),
      uGeoValueMinWeight: new Uniform(0.5),
      uGeoValueDebug: new Uniform(0),
      uGeoValueContours: new Uniform(new Vector4()),
      uGeoValueContourLook: new Uniform(new Vector4()),
      uGeoValueBilinear: new Uniform(1),
    }),
    [],
  );
  const [low, high] = range;
  const [rampLow, rampHigh] = rampRange;
  // The ramp's ends as drawn: given, its own domain's, or the data's.
  const ramp = useMemo(
    () =>
      colorRampVector(
        colorRamp,
        rampMin ?? rampLow,
        rampMax ?? rampHigh,
        reverseRamp,
        [rampLow, rampHigh],
        [0, 0, 0, 0],
      ),
    [colorRamp, rampMin, rampMax, reverseRamp, rampLow, rampHigh],
  );
  // Compared by value: an inline object is new every render.
  const contoursKey = JSON.stringify(contours ?? false);
  const look = useMemo(
    () =>
      resolveGeoValueContours(
        JSON.parse(contoursKey) as boolean | GeoValueContours,
        Math.min(ramp[1], ramp[2]),
        Math.max(ramp[1], ramp[2]),
      ),
    [contoursKey, ramp],
  );
  useLayoutEffect(() => {
    uniforms.uGeoValueRamp.value.fromArray(ramp);
    uniforms.uGeoValueDecode.value.set(low, high > low ? high - low : 1);
    uniforms.uGeoValueAbsolute.value = absolute ? 1 : 0;
    uniforms.uGeoValueMinWeight.value = Math.max(minWeight, 1e-6);
    uniforms.uGeoValueDebug.value = debug ? DEBUG_VIEWS[debug] : 0;
    uniforms.uGeoValueBilinear.value = bilinear ? 1 : 0;
    const lines = look.lines;
    if (lines) {
      uniforms.uGeoValueContours.value.set(
        Math.max(lines.interval, 0),
        lines.thickness,
        lines.major,
        lines.factor,
      );
      lineColor.set(lines.color);
      uniforms.uGeoValueContourLook.value.set(
        lineColor.r,
        lineColor.g,
        lineColor.b,
        lines.colorMode,
      );
    } else uniforms.uGeoValueContours.value.set(0, 0, 0, 0);
  }, [debug, uniforms, ramp, low, high, absolute, minWeight, look, bilinear]);
  return { uniforms, contours: look };
}

/**
 * A value layer's shader (geo-value-sample.glsl), its look kept and set as the props change
 * ({@link useGeoValueLook}), in the scene's renderer.
 */
export function useGeoValueShader(
  ramp: GeoValueRampProps,
  range: readonly [number, number],
  absolute: boolean,
  minWeight: number,
  rampRange: readonly [number, number] = range,
  bilinear = true,
): { shader: GeoTileLayerShader; contours: GeoValueContourLook } {
  useSharedTextures();
  const { uniforms, contours } = useGeoValueLook(
    ramp,
    range,
    absolute,
    minWeight,
    rampRange,
    bilinear,
  );
  const shader = useMemo(() => ({ sample, uniforms }), [uniforms]);
  return { shader, contours };
}
