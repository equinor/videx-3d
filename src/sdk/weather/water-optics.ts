import { Color } from 'three';
import type { Vec3 } from '../types/common';

/**
 * How a body of water looks, one model for every sea the library draws (the `Water`, the
 * `Scenery`'s sea, a `ZoneStack`'s water): the colour of water too deep to see through, and how
 * far one sees through it. What lies in the water, the seabed and anything else, fades toward that
 * colour: red goes first and green last, so what is seen through a little water turns green.
 * Whatever the clarity, the water is lightest under its surface and darkens evenly down to the
 * seabed. See [Water](/videx-3d/docs/documents/water.html).
 *
 * @group Weather
 */
export type WaterOptics = {
  /** the colour of water too deep to see through (CSS, sRGB). Default `#102c3a` */
  color?: string;
  /**
   * how far one sees through it, metres: nothing farther off through the water shows. Default 15,
   * about the North Sea's
   */
  clarity?: number;
};

/**
 * What tints the objects in a water, as every sea takes it (`tintBy`):
 * - `'surface'` (the default), the cheapest: seen from above, the sea's surface lies over them
 *   with one tint and one opacity, by how deep the seabed lies there; from in the water, the
 *   scene's fog. No object's material does anything for it. The surface cannot know how deep each
 *   object lies.
 * - `'depth'`: each object fades by the water between it and the camera, in its own material. The
 *   surface only reflects, and there is no fog.
 *
 * @group Weather
 */
export type WaterTintBy = 'surface' | 'depth';

/** The look of a water where none is given: the offshore North Sea's. @group Weather */
export const DEFAULT_WATER_OPTICS: Readonly<Required<WaterOptics>> = {
  color: '#102c3a',
  clarity: 15,
};

/**
 * The optical depth of the clarity, in the channel that reaches farthest (green): 5 % of the light
 * is left there, which {@link waterTransmittance} takes as none, easing what fades to nothing at
 * the clarity rather than cutting it off.
 */
export const WATER_FADE = Math.log(20);

/**
 * How fast each channel (linear red, green, blue) goes with distance through the water, against
 * the one that reaches farthest: red first, as in any water, and blue before green, as in coastal
 * water, whose dissolved matter takes the blue. The same at every clarity.
 */
export const WATER_EXTINCTION_SHARES: Readonly<Vec3> = [3, 1, 1.35];
/**
 * The depth of water over which a deprecated `waterOpacity` is the share of the light the
 * water hides, in metres: it is taken as the clarity that hides that much over this depth
 * ({@link waterOpticsOf}).
 */
export const WATER_OPACITY_DEPTH = 10;

// The clarities, in metres, a deprecated opacity or density is taken as at most and at least.
const LEGACY_CLARITY_RANGE = [1, 1000] as const;

/**
 * What a water's look is given by, before {@link WaterOptics}: its deep colour; the fog
 * density of its body (per metre: what lies `d` away keeps e^(−density·d)); and its opacity,
 * the share of the light it hides over {@link WATER_OPACITY_DEPTH}. ⚠️ Deprecated props,
 * still honoured.
 */
export type WaterOpticsLegacy = {
  deepColor?: string;
  bodyFogDensity?: number;
  waterOpacity?: number;
};

const clampClarity = (clarity: number) =>
  Math.min(Math.max(clarity, LEGACY_CLARITY_RANGE[0]), LEGACY_CLARITY_RANGE[1]);

// The clarity a deprecated density or opacity stands for; undefined for neither.
function legacyClarity(legacy: WaterOpticsLegacy): number | undefined {
  const density = legacy.bodyFogDensity;
  if (density !== undefined && density > 0)
    return clampClarity(WATER_FADE / density);
  const opacity = legacy.waterOpacity;
  if (opacity === undefined) return undefined;
  const kept = 1 - Math.min(Math.max(opacity, 0), 1);
  if (kept <= 0) return LEGACY_CLARITY_RANGE[0];
  if (kept >= 1) return LEGACY_CLARITY_RANGE[1];
  return clampClarity((WATER_OPACITY_DEPTH * WATER_FADE) / -Math.log(kept));
}

/**
 * A water's optics with nothing left out: its own colour and clarity, else the deprecated
 * `deepColor` for its colour and `bodyFogDensity`, then `waterOpacity`, for its clarity, where
 * given, else {@link DEFAULT_WATER_OPTICS}.
 *
 * @group Weather
 */
export function waterOpticsOf(
  optics?: WaterOptics | null,
  legacy: WaterOpticsLegacy = {},
): Required<WaterOptics> {
  return {
    color: optics?.color ?? legacy.deepColor ?? DEFAULT_WATER_OPTICS.color,
    clarity:
      optics?.clarity ?? legacyClarity(legacy) ?? DEFAULT_WATER_OPTICS.clarity,
  };
}
const scratch = new Color();

/** A water's colour in the working (linear) space, as the shaders take it. @group Weather */
export function waterColorOf(optics: Required<WaterOptics>): Vec3 {
  scratch.set(optics.color);
  return [scratch.r, scratch.g, scratch.b];
}

/**
 * A water's extinction per metre, per channel (linear red, green, blue): green's leaves 5 % at the
 * clarity ({@link WATER_FADE}), the others go faster by {@link WATER_EXTINCTION_SHARES}. One
 * formula at every clarity, so it holds anywhere on a slider.
 *
 * Until 2026-12-28 the clarity set the channels' mean, shared out by pure water's absorption: blue
 * went twenty times as slowly as red, 73 % of it left at the clarity, so objects turned blue and
 * could be followed however deep they went.
 *
 * @group Weather
 */
export function waterExtinctionOf(optics: Required<WaterOptics>): Vec3 {
  const least = WATER_FADE / Math.max(optics.clarity, 1e-3);
  const [r, g, b] = WATER_EXTINCTION_SHARES;
  return [r * least, g * least, b * least];
}

// The twin of water-fog.glsl's WATER_UNSEEN: the share of the light left at the clarity, taken as
// none.
const WATER_UNSEEN = Math.exp(-WATER_FADE);

/**
 * How much of what lies `distance` metres away through the water shows, per channel: falling as
 * e^(−extinction·distance), and none from the clarity on (`water-fog.glsl`'s `waterTransmittance`).
 *
 * @group Weather
 */
export function waterTransmittance(extinction: Vec3, distance: number): Vec3 {
  const d = Math.max(distance, 0);
  return extinction.map(
    e => Math.max(Math.exp(-e * d) - WATER_UNSEEN, 0) / (1 - WATER_UNSEEN),
  ) as Vec3;
}

// The twins of water-fog.glsl's WATER_DARKEST (the most the water's light is dimmed by with depth,
// as an exponent in the channels' mean) and WATER_GLOW (how much brighter it is looking level than
// looking down).
const WATER_DARKEST = 2;
const WATER_GLOW = 3;

/**
 * How fast the daylight falls with depth, per metre, per channel: at half the extinction, as
 * diffuse light does, but no faster than leaves 13 % of it (e^(−2), in the channels' mean) at the
 * seabed, `seabedDepth` metres down. So murky water darkens evenly all the way to the seabed, rather
 * than being as dark as it gets a little way down; clear water darkens less.
 *
 * @group Weather
 */
export function waterLightFallOf(
  optics: Required<WaterOptics>,
  seabedDepth = Infinity,
): Vec3 {
  const extinction = waterExtinctionOf(optics);
  const mean = (extinction[0] + extinction[1] + extinction[2]) / 3;
  const rate = Math.min(
    0.5 * mean,
    WATER_DARKEST / Math.max(seabedDepth, 1e-3),
  );
  return extinction.map(e => (e / mean) * rate) as Vec3;
}

/**
 * The colour of deep water seen from `depth` metres under its surface, in the working (linear)
 * space, into `target`: its colour lit by the `daylight` (0 night to 1 day) left there, as the
 * library's water draws it from inside, over a seabed `seabedDepth` metres down
 * ({@link waterLightFallOf}). `facing` is how far up the view looks (its sine): the
 * light from above is dimmest looking down, three times as bright looking level, nine looking up.
 * What a distant wall of the water fades to from in it: the colour for a fog in the water.
 *
 * @group Weather
 */
export function waterDeepColorInto(
  target: Color,
  optics: Required<WaterOptics>,
  depth: number,
  daylight = 1,
  seabedDepth = Infinity,
  facing = 0,
): Color {
  // As waterLightFallOf, without making its arrays: called each frame.
  const [r, g, b] = WATER_EXTINCTION_SHARES;
  const mean = (r + g + b) / 3;
  const least = WATER_FADE / Math.max(optics.clarity, 1e-3);
  const rate = Math.min(
    0.5 * mean * least,
    WATER_DARKEST / Math.max(seabedDepth, 1e-3),
  );
  const lit = Math.min(Math.max(depth, 0) * rate, WATER_DARKEST) / mean;
  const light =
    (0.15 + 0.85 * Math.min(Math.max(daylight, 0), 1)) *
    WATER_GLOW ** (1 + Math.min(Math.max(facing, -1), 1));
  target.set(optics.color);
  target.r *= Math.exp(-lit * r) * light;
  target.g *= Math.exp(-lit * g) * light;
  target.b *= Math.exp(-lit * b) * light;
  return target;
}
