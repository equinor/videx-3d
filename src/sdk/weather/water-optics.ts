import { Color } from 'three';
import type { Vec3 } from '../types/common';

/**
 * How a body of water looks, one model for every sea the library draws (the `Water`, the
 * `Scenery`'s sea, a `ZoneStack`'s water): the colour of water too deep to see through, and how
 * far one sees through it. What lies in the water, the seabed and anything else, fades along its
 * path through it toward that colour, lit by the daylight left at its depth; red goes first and
 * blue last, as the colour has it, so shallows over sand come out lighter and greener on their
 * own. See [Water](/videx-3d/docs/documents/water.html).
 *
 * @group Weather
 */
export type WaterOptics = {
  /** the colour of water too deep to see through (CSS, sRGB). Default `#102c3a` */
  color?: string;
  /**
   * about how far one sees through it, metres: the mean of its red, green and blue extinction
   * is ln 20 over this. Red goes well before it, and blue reaches well beyond. Default the preset's
   */
  clarity?: number;
};

/**
 * The water's looks by name: `realistic`, about the North Sea's (15 m); `clear`, to see the
 * seabed and what lies under the sea from above (750 m). Both the offshore North Sea's dark
 * slate blue-grey.
 *
 * @group Weather
 */
export type WaterOpticsPreset = 'realistic' | 'clear';

/** @group Weather */
/**
 * The looks of water by name: `'realistic'`, the North Sea, and `'clear'`, which lets you see
 * the bed.
 *
 * @group Weather
 */
export const WATER_OPTICS_PRESETS: Record<
  WaterOpticsPreset,
  Required<WaterOptics>
> = {
  realistic: { color: '#102c3a', clarity: 15 },
  clear: { color: '#102c3a', clarity: 750 },
};

/** The preset a water's optics left out are taken from. @group Weather */
export const DEFAULT_WATER_OPTICS: WaterOpticsPreset = 'realistic';

/**
 * The optical depth at which 5 % of the light comes through, at the mean extinction: ln 20, so the
 * mean extinction is this over the clarity.
 */
export const WATER_FADE = Math.log(20);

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
 * A water's optics with nothing left out: `optics` (a preset's name, or its own colour and
 * clarity over the default preset's), else the deprecated `deepColor` for its colour and
 * `bodyFogDensity`, then `waterOpacity`, for its clarity, where given, else the default
 * preset.
 *
 * @group Weather
 */
export function waterOpticsOf(
  optics?: WaterOptics | WaterOpticsPreset | null,
  legacy: WaterOpticsLegacy = {},
): Required<WaterOptics> {
  if (typeof optics === 'string')
    return { ...(WATER_OPTICS_PRESETS[optics] ?? defaults()) };
  const base = defaults();
  return {
    color: optics?.color ?? legacy.deepColor ?? base.color,
    clarity: optics?.clarity ?? legacyClarity(legacy) ?? base.clarity,
  };
}

const defaults = () => ({ ...WATER_OPTICS_PRESETS[DEFAULT_WATER_OPTICS] });

const scratch = new Color();

/** A water's colour in the working (linear) space, as the shaders take it. @group Weather */
export function waterColorOf(optics: Required<WaterOptics>): Vec3 {
  scratch.set(optics.color);
  return [scratch.r, scratch.g, scratch.b];
}

/**
 * Pure water's own absorption per metre, per channel (linear red, green, blue), at wavelengths
 * that stand for them (about 640, 550 and 470 nm; Pope and Fry 1997): red goes some twenty times
 * as fast as blue, in any water. What makes shallows over sand green.
 *
 * @group Weather
 */
export const PURE_WATER_ABSORPTION: Vec3 = [0.35, 0.06, 0.015];

/**
 * A water's extinction per metre, per channel (linear red, green, blue), their mean
 * {@link WATER_FADE} over its clarity: pure water's own absorption
 * ({@link PURE_WATER_ABSORPTION}), and what the rest of the water holds shared out as its colour
 * has it (−ln of each channel), so the channel the water is darkest in goes first. Grey water
 * shares that rest alike. Water clearer than pure water's absorption allows (the `clear`
 * preset) takes that absorption's shape, scaled to its clarity.
 *
 * Until 2026-12-01 the colour alone shared the extinction out: for the North Sea's `#102c3a`
 * red went only 1.7 times as fast as blue, and the seabed under shallow water kept its own
 * colour, as if the water had none.
 *
 * @group Weather
 */
export function waterExtinctionOf(optics: Required<WaterOptics>): Vec3 {
  const mean = WATER_FADE / Math.max(optics.clarity, 1e-3);
  const [ar, ag, ab] = PURE_WATER_ABSORPTION;
  const pure = (ar + ag + ab) / 3;
  if (mean <= pure)
    return PURE_WATER_ABSORPTION.map(a => (a * mean) / pure) as Vec3;
  const rest = mean - pure;
  const logs = waterColorOf(optics).map(c =>
    Math.log(Math.min(Math.max(c, 1e-3), 0.999)),
  );
  const average = (logs[0] + logs[1] + logs[2]) / 3;
  const shape = average < -1e-3 ? logs.map(l => l / average) : [1, 1, 1];
  return PURE_WATER_ABSORPTION.map((a, i) => a + rest * shape[i]) as Vec3;
}

/**
 * How much of what lies `distance` metres away through the water shows, per channel:
 * e^(−extinction·distance).
 *
 * @group Weather
 */
export function waterTransmittance(extinction: Vec3, distance: number): Vec3 {
  const d = Math.max(distance, 0);
  return extinction.map(e => Math.exp(-e * d)) as Vec3;
}

// The twins of water-fog.glsl's WATER_DARKEST (the most optical depth the water's light is
// dimmed by) and WATER_GLOW (how much brighter it is looking level than looking down).
const WATER_DARKEST = 4;
const WATER_GLOW = 3;

/**
 * The colour of deep water seen looking level from `depth` metres under its surface, in the
 * working (linear) space: its colour lit by the `daylight` (0 night to 1 day) left at that
 * depth, as the library's water draws it from inside (`water-body.glsl`'s `waterBodyDeep`).
 * What a distant wall of the water fades to from in it: the colour for a fog in the water.
 *
 * @group Weather
 */
export function waterDeepColor(
  optics: Required<WaterOptics>,
  depth: number,
  daylight = 1,
): Vec3 {
  const extinction = waterExtinctionOf(optics);
  const mean = (extinction[0] + extinction[1] + extinction[2]) / 3;
  const lit = Math.min(
    Math.max(depth, 0),
    WATER_DARKEST / Math.max(mean, 1e-6),
  );
  const light = (0.15 + 0.85 * Math.min(Math.max(daylight, 0), 1)) * WATER_GLOW;
  return waterColorOf(optics).map(
    (c, i) => c * Math.exp(-lit * 0.5 * extinction[i]) * light,
  ) as Vec3;
}
