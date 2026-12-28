import { Vector2, Vector3 } from 'three';
import { Vec2, Vec3 } from '../../sdk/types/common';
import type { SeaSwell } from '../../sdk/weather/sea-spectrum';
import {
  WATER_FADE,
  type WaterOptics,
  type WaterTintBy,
  waterOpticsOf,
} from '../../sdk/weather/water-optics';
import type { WeatherGusts } from '../../sdk/weather/wind-field';
import { BedMaterial } from './bed-material';
import {
  WaterMaterial,
  type WaterFoamTuning,
  type WaterWaveTuning,
} from './water-material';
import {
  DEFAULT_WATER_BODY_MAX_OPACITY,
  WaterVolumeMaterial,
} from './water-volume-material';

/**
 * Sea state and water appearance — everything that describes the water itself,
 * as opposed to the geometry it is drawn on.
 *
 * Shared by the `Water` component and by a water layer inside a `Zone`, which is
 * the point: the two drive the same materials, and a second copy of this list
 * would drift.
 *
 * @expand
 * @group Components
 */
export type WaterSettings = {
  /** Wind direction in world X/Z (drives wave + foam direction). */
  windDirection?: Vec2;
  /**
   * Wind speed in m/s (U10). Primary driver of the sea state: wave height,
   * wavelength and foam all follow North-Sea JONSWAP/Pierson-Moskowitz
   * relations (e.g. ~10 m/s ⇒ Hs ~ 2.1 m, peak wavelength ~ 88 m). Default 6.5
   */
  windSpeed?: number;
  /**
   * How the wind varies over the sea: gusts that roughen the short waves as they run downwind
   * (cat's paws to gust fronts), and slicks, calm streaks in light winds. Left out, the
   * enclosing `Weather`'s, else as the wind gives them; `{ strength: 0, slicks: 0 }`, none.
   */
  gusts?: WeatherGusts;
  /**
   * Wave height multiplier on top of the spectrum's physical Hs.
   * @deprecated the waves are as the wind gives them, wavelengths, foam and whitecaps with
   * them: scaling their height alone breaks that. For more wind, `windSpeed`; for waves from
   * weather far away, `swells`. Still applied
   */
  amplitude?: number;
  /**
   * Swells from weather far away, running on regardless of the wind here: each its
   * significant height (m), peak period (s) and the way it travels.
   */
  swells?: SeaSwell[];
  /**
   * Experimental, and may change: details of the wave model, to try by eye (`WaterWaveTuning`).
   */
  waveTuning?: WaterWaveTuning;
  /**
   * Experimental, and may change: how the foam is shaped, to try by eye (`WaterFoamTuning`).
   */
  foamTuning?: WaterFoamTuning;
  /** @deprecated the waves spread about the wind as the spectrum has them; ignored */
  directionalSpread?: number;
  /** The waves' slopes scaled for show: 1 (the default) as the spectrum gives them. */
  steepness?: number;
  /**
   * Enables vertex displacement (`false` = off / flat, per-pixel normals
   * only). Off by default; at oilfield scale real displacement is
   * imperceptible except very close to the surface, where only the longest
   * swells displace. Mainly useful to let floating objects follow the surface
   * height.
   */
  displacement?: boolean;
  /**
   * How the water looks, one model for every sea (`WaterOptics`): the colour of deep water, and
   * how far one sees through it. Default as the deprecated `deepColor`, and `bodyFogDensity` or
   * `waterOpacity`, give it, else `DEFAULT_WATER_OPTICS`.
   */
  optics?: WaterOptics;
  /**
   * What tints the objects in the water (`WaterTintBy`). `'surface'` (the default): the sea's
   * surface over them, seen from above, and the scene's fog from in the water. `'depth'`: each
   * object by itself, by the water between it and the camera. Give every sea in a scene the same.
   * ⚠️ Compile-time: changing it compiles the sea, and with `'depth'` all that lies in it, again.
   */
  tintBy?: WaterTintBy;
  /**
   * Deep water colour (seen looking straight down).
   * @deprecated `optics` (its `color`); still taken as the water's colour where `optics` is
   * left out
   */
  deepColor?: string;
  /**
   * Shallow/scatter water colour (seen at grazing angles).
   * @deprecated the water's look is one model (`optics`); no effect
   */
  shallowColor?: string;
  /**
   * Base body opacity looking straight down (0 = clear, 1 = opaque).
   * @deprecated how far one sees is `optics` (its `clarity`); still taken as the clarity that
   * hides this share of the light over 10 m of water where `optics` is left out
   */
  waterOpacity?: number;
  /**
   * Surf where the bed comes up to the surface, 0..1. Default 0 (off).
   *
   * ⚠️ Needs a bathymetry grid. ⚠️ Independent of the wind,
   * unlike whitecaps — a shore breaks in a calm.
   */
  shoreFoam?: number;
  /**
   * Depth at which waves break, as a multiple of the significant wave height.
   * Default 1.3 — the measured breaking criterion, so the surf zone widens and
   * narrows with the sea state rather than sitting at a fixed depth.
   *
   * ⚠️ The wave height is floored internally to stand in for background swell, so
   * an open coast still breaks in a dead calm.
   */
  shoreBreakDepth?: number;
  /**
   * Exaggeration of the surf zone's width. Default 1 — as measured.
   *
   * ⚠️ A realistic surf zone is a handful of pixels across at field scale, so this
   * exists for the same reason a pipeline's diameter exaggeration does. Raising it
   * costs the scale cue a correctly-sized shore gives.
   */
  surfScale?: number;
  /**
   * How far the swell carries the waterline up and down the shore, as a multiple
   * of the local wave height. Default 1; 0 pins it to the still level.
   */
  swash?: number;
  /**
   * How ragged the shore foam's landward edge is, in metres of water depth.
   * Default 0 — the edge then follows the bathymetry contour exactly, which reads
   * as unnaturally crisp.
   *
   * ⚠️ It perturbs the FOAM band only, not the water's depth: perturbing that
   * would make the transparency and colour ripple with it.
   */
  shoreNoise?: number;
  /** Feature size of that raggedness, in metres. Default 200. */
  shoreNoiseScale?: number;
  /**
   * How white the shore foam is drawn, 0..1. Default 0.65 — pure white surf reads
   * as a painted line at field scale. 0 removes it entirely, colour AND opacity.
   *
   * ⚠️ Distinct from `shoreFoam`, which decides how much of the band is COVERED
   * and so breaks it up against the foam noise; this one dims it evenly.
   */
  shoreFoamStrength?: number;
  /**
   * Fraction of `shoreFoamStrength` lost once the foam detail goes sub-pixel.
   * Default 0.3 — this is what softens the band as you zoom out.
   */
  shoreFoamFade?: number;
  /** @deprecated the tonal patches are no longer drawn; ignored */
  tonalVariation?: number;
  /** @deprecated ignored */
  tonalScale?: number;
  /** @deprecated ignored */
  tonalSharpness?: number;
  /** @deprecated ignored */
  tonalColor?: string;
  /** Zenith sky colour of the gradient reflected where the scene has no sky (`WaterMaterial.updateSky`). */
  skyColor?: string;
  /** Horizon sky colour of that gradient. */
  horizonColor?: string;
  /** Reflection intensity multiplier. */
  reflectionIntensity?: number;
  /**
   * Direction toward the sun in world space (the glint, the foam's light). Default the
   * scene's: a `Scenery`'s sun or moon, else the scene's brightest directional light.
   */
  sunDirection?: Vec3;
  /** Sun colour, its intensity in it. Default the scene's, as `sunDirection`. */
  sunColor?: string;
  /** Sun specular shininess exponent. */
  sunShininess?: number;
  /** Foam colour. */
  foamColor?: string;
  /**
   * Whitecaps, 0 = none: 0.5 (the default) covers the share of the sea measured at sea for
   * the wind (Monahan and O'Muircheartaigh, about 1 % at 10 m/s and 10 % at 20 m/s), 1 twice
   * that.
   */
  foamAmount?: number;
  /**
   * Left out (the default), the reflection water has (Fresnel's equations, IOR 1.333). Given,
   * the old look: Schlick's curve from 2 % with this exponent (4 held more reflection at middle
   * angles than water does).
   */
  fresnelPower?: number;
  /**
   * How much of the sun's glitter is drawn: the glint broken into the glints of ripples too
   * small to draw, where a pixel holds few of them. 0 none, 1 as modelled, more for more.
   * Default by `quality`: none on low and medium (it costs about 5 % of the sea), 1 on high and
   * ultra.
   */
  sparkle?: number;
  /**
   * How much of the sun's light through the waves' crests is drawn, with the sun behind them:
   * a turquoise glow high on the waves, from the water's own colour and clarity. 0 none, 1 (the
   * default) as modelled, more for more.
   */
  crestLight?: number;
  /**
   * Whether the whitecaps live on: the foam a breaking crest leaves trails behind it, drifts
   * downwind, fades, and is gathered by the wind into streaks, in a square about the camera.
   * Default by `quality`: on for high and ultra (a pass reading the waves over 512² texels).
   */
  foamLife?: boolean;
  /** The foam's feature frequency, per metre. Default 0.05. */
  detailScale?: number;
  /** @deprecated the fine ripples are the sea's finest layer; ignored */
  detailStrength?: number;
  /**
   * Distances from the camera, `[start, end]`, over which the waves and foam fade
   * out, leaving a flat mirror. Default `[15000, 60000]`.
   */
  detailFadeDistance?: [number, number];
};

/**
 * Appearance of the water BODY — the volume seen through the sides of a water
 * box, or through the walls of a zone's water layer.
 *
 * @expand
 * @group Components
 */
export type WaterBodyProps = {
  /**
   * Per-meter tint build-up of the water body.
   * @deprecated how far one sees is `optics` (its `clarity`, ln 20 over this); still taken as
   * the water's clarity where `optics` is left out. The walls seen from outside, and a
   * `ZoneStack`'s interior fog in its water, follow the water's `optics`
   */
  bodyFogDensity?: number;
  /**
   * The most the water body's walls hide of what lies behind them, seen from outside (0..1). They
   * hide it as the surface does, by the water down to the seabed. Default 1, no limit of its own
   */
  bodyMaxOpacity?: number;
  /** Animated shimmer amount of the water body, 0 = off. */
  bodyShimmer?: number;
};

/**
 * Appearance of a sea bed drawn by the `Water` component itself. A zone draws
 * its sea bed as an ordinary layer instead, so these do not apply there.
 *
 * @expand
 * @group Components
 */
export type BedProps = {
  /** Sea-bed base (sandy/yellowish) colour. Default `#b8a06a`. */
  bedColor?: string;
  /**
   * Sea-bed opacity (0..1). The sea bed is OIT-routed, so values below 1 let the
   * subsurface geometry below it show through; 1 (default) makes it a solid
   * occluder.
   */
  bedOpacity?: number;
  /**
   * Sea-bed sand-dune relief strength (0 = off). Perturbs the bed's shading
   * normal by a procedural, footprint-anti-aliased dune height field, adding a
   * subtle sense of depth and scale that resolves up close and fades to flat far
   * out. Default 0.15.
   */
  bedDuneStrength?: number;
  /** Base sand-dune crest spacing in meters. Default 180. */
  bedDuneWavelength?: number;
  /** Sand-dune ridge direction in world X/Z. Default `[1, 0.6]`. */
  bedDuneDirection?: Vec2;
  /**
   * Extra sand-dune crest/trough albedo banding (0 = off). Lightens the dune
   * crests and darkens the troughs on top of the relief shading for a stronger
   * depth cue; fades out far away like the rest of the dune detail. Default 0.
   */
  bedDuneSharpness?: number;
};

/**
 * {@link BedProps} under the names they had before `Ocean` became `Water`. A `bed*` prop given
 * wins over its old name.
 *
 * @group Components
 */
export type DeprecatedBedProps = {
  /** @deprecated renamed `bedColor` */
  seaBedColor?: string;
  /** @deprecated the bed is seen through the water over it by the water's `optics`; no effect */
  seaBedWaterTint?: number;
  /** @deprecated renamed `bedOpacity` */
  seaBedOpacity?: number;
  /** @deprecated renamed `bedDuneStrength` */
  seaBedDuneStrength?: number;
  /** @deprecated renamed `bedDuneWavelength` */
  seaBedDuneWavelength?: number;
  /** @deprecated renamed `bedDuneDirection` */
  seaBedDuneDirection?: Vec2;
  /** @deprecated renamed `bedDuneSharpness` */
  seaBedDuneSharpness?: number;
};

/** A master opacity multiplier, which also drives OIT routing. */
type WithOpacity = { opacity?: number };

/**
 * Push the water props onto an {@link WaterMaterial}'s uniforms.
 *
 * @group Components
 */
export function applyWaterSettings(
  material: WaterMaterial,
  props: WaterSettings & Pick<WaterBodyProps, 'bodyFogDensity'> & WithOpacity,
): void {
  const opacity = props.opacity ?? 1;

  // One look for the water (water-optics.ts): the deprecated deep colour, and body fog or
  // opacity, where no `optics` is given.
  const optics = waterOpticsOf(props.optics, props);
  const current = material.optics;
  if (optics.color !== current.color || optics.clarity !== current.clarity)
    material.optics = optics;

  material.tintBy = props.tintBy ?? 'surface';

  if (props.windDirection)
    material.windDirection = new Vector2(
      props.windDirection[0],
      props.windDirection[1],
    );
  if (props.windSpeed !== undefined) material.windSpeed = props.windSpeed;
  // Left out is as the wind gives them, so only where the caller speaks of them at all.
  if ('gusts' in props) material.gusts = props.gusts ?? null;
  if (props.amplitude !== undefined) material.amplitude = props.amplitude;
  if (props.swells) material.swells = props.swells;
  if (props.waveTuning) material.waveTuning = props.waveTuning;
  if (props.foamTuning) material.foamTuning = props.foamTuning;
  if (props.directionalSpread !== undefined)
    material.directionalSpread = props.directionalSpread;
  if (props.steepness !== undefined) material.steepness = props.steepness;
  if (props.displacement !== undefined)
    material.displacement = props.displacement ? 1 : 0;
  if (props.shoreFoam !== undefined) material.shoreFoam = props.shoreFoam;
  if (props.shoreBreakDepth !== undefined)
    material.shoreBreakDepth = props.shoreBreakDepth;
  if (props.surfScale !== undefined) material.surfScale = props.surfScale;
  if (props.swash !== undefined) material.swash = props.swash;
  if (props.shoreNoise !== undefined) material.shoreNoise = props.shoreNoise;
  if (props.shoreNoiseScale !== undefined)
    material.shoreNoiseScale = props.shoreNoiseScale;
  if (props.shoreFoamStrength !== undefined)
    material.shoreFoamStrength = props.shoreFoamStrength;
  if (props.shoreFoamFade !== undefined)
    material.shoreFoamFade = props.shoreFoamFade;
  if (props.tonalVariation !== undefined)
    material.tonalVariation = props.tonalVariation;
  if (props.tonalScale !== undefined) material.tonalScale = props.tonalScale;
  if (props.tonalSharpness !== undefined)
    material.tonalSharpness = props.tonalSharpness;
  if (props.tonalColor) material.tonalColor = props.tonalColor;
  if (props.skyColor) material.skyColor = props.skyColor;
  if (props.horizonColor) material.horizonColor = props.horizonColor;
  if (props.reflectionIntensity !== undefined)
    material.reflectionIntensity = props.reflectionIntensity;
  // Left out, the scene's sky's sun (WaterMaterial.updateSky).
  material.sunDirection = props.sunDirection
    ? new Vector3(
        props.sunDirection[0],
        props.sunDirection[1],
        props.sunDirection[2],
      )
    : null;
  material.sunColor = props.sunColor ?? null;
  if (props.sunShininess !== undefined)
    material.sunShininess = props.sunShininess;
  if (props.foamColor) material.foamColor = props.foamColor;
  if (props.foamAmount !== undefined) material.foamAmount = props.foamAmount;
  material.fresnelPower = props.fresnelPower ?? null;
  material.sparkle = props.sparkle ?? null;
  material.crestLight = props.crestLight ?? 1;
  material.foamLife = props.foamLife ?? null;
  if (props.detailScale !== undefined) material.detailScale = props.detailScale;
  if (props.detailStrength !== undefined)
    material.detailStrength = props.detailStrength;
  if (props.detailFadeDistance)
    material.detailFadeDistance = props.detailFadeDistance;

  material.uniforms.uMasterOpacity.value = opacity;
  // OITRenderPass routes by `material.opacity` (it has no `opacity` uniform): below 1 the
  // surface is drawn in the OIT passes, so what lies under it shows through instead of being
  // depth-rejected; at 0 it is not drawn. Its shader works out its own alpha, so this routes
  // it and no more: the master opacity alone, never quite 1.
  material.opacity = Math.min(opacity, 0.999);
}

/**
 * Push the water/body props onto an {@link WaterVolumeMaterial}'s uniforms.
 *
 * @param surface the matching surface material, whose wave tables the walls
 *   share by reference so their top edge tracks the surface for free
 *
 * @group Components
 */
export function applyWaterBodyProps(
  material: WaterVolumeMaterial,
  props: WaterSettings & WaterBodyProps & WithOpacity,
  surface?: WaterMaterial | null,
): void {
  const opacity = props.opacity ?? 1;

  // From outside, the walls' tint builds as what lies in the water fades: by its optics.
  material.fogDensity =
    WATER_FADE / Math.max(waterOpticsOf(props.optics, props).clarity, 1e-3);
  material.maxOpacity = props.bodyMaxOpacity ?? DEFAULT_WATER_BODY_MAX_OPACITY;
  if (props.bodyShimmer !== undefined) material.shimmer = props.bodyShimmer;
  material.masterOpacity = opacity;
  material.opacity = Math.min(opacity, 0.999);

  // Make the wall top ring follow the same wave heights as the surface so the rim
  // stays sealed: its sea layers, shared by reference.
  if (surface) {
    material.linkSea(surface);
    material.displacement = surface.displacement;
  }
}

/**
 * Push the water/bed props onto an {@link BedMaterial}'s uniforms.
 *
 * @group Components
 */
export function applyBedProps(
  material: BedMaterial,
  props: WaterSettings & BedProps & WithOpacity,
): void {
  const opacity = props.opacity ?? 1;

  if (props.bedColor) material.color = props.bedColor;
  if (props.sunDirection)
    material.sunDirection = new Vector3(
      props.sunDirection[0],
      props.sunDirection[1],
      props.sunDirection[2],
    );
  if (props.sunColor) material.sunColor = props.sunColor;

  if (props.bedDuneStrength !== undefined)
    material.duneStrength = props.bedDuneStrength;
  if (props.bedDuneWavelength !== undefined)
    material.duneWavelength = props.bedDuneWavelength;
  if (props.bedDuneDirection)
    material.duneDirection = new Vector2(
      props.bedDuneDirection[0],
      props.bedDuneDirection[1],
    );
  if (props.bedDuneSharpness !== undefined)
    material.duneSharpness = props.bedDuneSharpness;

  const bedAlpha = props.bedOpacity ?? 1;
  material.bedOpacity = bedAlpha;
  material.masterOpacity = opacity;
  // Drive OIT opacity-aware routing via material.opacity (>= 1 makes the bed an
  // opaque occluder; < 1 keeps it in the transparency passes so the subsurface
  // geometry below it still shows through).
  material.opacity = Math.min(bedAlpha * opacity, 1);
}
