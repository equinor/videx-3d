import {
  Color,
  ColorRepresentation,
  MathUtils,
  Vector3,
  type Texture,
} from 'three';
import { EARTH_RADIUS } from '../../sdk/projection/globe';
import type { Vec2, Vec3 } from '../../sdk/types/common';
import {
  equatorialToHorizontal,
  localSiderealTime,
  LunarPosition,
  lunarPosition,
  PlanetPosition,
  planetPosition,
  PLANETS,
  precessFromJ2000,
} from '../../sdk/utils/astronomy';
import { SolarPosition, solarPosition } from '../../sdk/utils/solar-position';
import {
  CompassFrame,
  compassBasis,
  directionFromCompass,
} from '../../sdk/utils/vector-operations';
import type {
  CloudLayer,
  CloudLayersPreset,
  CloudLevel,
  CloudType,
} from '../../sdk/weather/weather';
import type { WaterSettings } from '../Water/water-settings';
import type { WaterQuality } from '../../sdk/weather/sea-state';

/**
 * The sun of a {@link Scenery}.
 */
export type ScenerySun = {
  /** compass bearing in degrees: 0 = north (-Z), 90 = east (+X). Default 200 */
  azimuth?: number;
  /** degrees above the horizon. Default 35 */
  elevation?: number;
  /** intensity of the sky's directional light in full daylight. Default 1.5 */
  intensity?: number;
  /** angular radius of the visible disc, in degrees. Default 0.267, the real sun's */
  size?: number;
  /** strength of the halo around the sun. Default 0.5 */
  glow?: number;
  /** strength of the bright glare hugging the disc. Default 0.5 */
  glare?: number;
  /** strength of the rays around the disc; 0 for none. Default 0 */
  rays?: number;
  /** the rays shimmer slowly. Default false */
  shimmer?: boolean;
  /** strength of the warm glow along the horizon at sunrise and sunset, and the pink belt opposite it; 0 for none. Default 1 */
  twilight?: number;
};

/**
 * The moon of a {@link Scenery}: a full moon opposite the sun, so it is up at night — or,
 * with an observer, the real one, where it stands and as much of it lit as is, by day
 * too. The sky's directional light comes from it once the sun is well down.
 */
export type SceneryMoon = {
  /** intensity of the sky's directional light by moonlight, at full night. Default 0.3 */
  intensity?: number;
  /** its colour, and its light's. Default `#c4cfdf` */
  color?: ColorRepresentation;
  /** angular radius of the visible disc, in degrees. Default the real moon's: 0.259 at its mean distance, or with an observer as far as it then is (0.245 to 0.279) */
  size?: number;
  /** strength of its glare at night, at the disc's edge, as the sun's `glare` (by its phase's light, and dimmed with it by the air). Default 0.3 */
  glow?: number;
};

/**
 * The stars of a {@link Scenery}, out once it is dark. With an observer they are the real
 * ones, to magnitude 5, and the planets, each out as the sky darkens enough for it,
 * over faint procedural ones (none brighter than magnitude 6.5); without one, procedural
 * stars.
 */
export type SceneryStars = {
  /** Default 1 */
  brightness?: number;
  /** how many procedural ones, from 0 (none) to 1. Default 0.5 */
  density?: number;
  /** without an observer, the latitude they turn for, in degrees: the celestial pole stands this high over north (below 0, south). Default 60 */
  latitude?: number;
};

/**
 * How much a {@link SceneryCloudsProps}'s clouds spend for how they look (`CLOUDS_QUALITY`),
 * from `'low'` (a laptop's integrated GPU) to `'ultra'` (powerful GPUs). `'medium'` takes some
 * 5–6.5 ms a frame at 1920 × 1080 on a laptop's RTX A1000 as the camera moves about the clouds.
 * Low and medium read the clouds' shape once a step, high and ultra twice: a march program each,
 * compiled off the main thread as the quality switches to it, the clouds drawn as they were
 * meanwhile. Low and medium draw their shadows on the ground 512² texels, high and ultra 1024²,
 * as sharp from some 6.5 km up as 512² from 2 km.
 */
export type SceneryCloudsQuality = 'low' | 'medium' | 'high' | 'ultra';

/**
 * How a {@link SceneryCloudsProps}'s clouds reuse what they marched over the last frames.
 * `'off'`: every pixel marched every frame. `'still'`: while the camera holds still (the
 * weather's clock running), a quarter of the pixels a frame, each of the rest as it was marched
 * at most three frames before; every pixel once the camera moves. `'moving'`: a quarter a frame
 * however the camera moves, the rest moved to where their clouds lie in the view now.
 */
export type SceneryCloudsTemporal = 'off' | 'still' | 'moving';

/**
 * What a {@link SceneryCloudsProps}'s clouds show instead of themselves, to see how they
 * are made: `view` `'cost'` the march's iterations along each view (blue none, through green and
 * yellow, to red at the quality's most), `'unlit'` white, as opaque as they are, `'map'` a global
 * weather's map: each level's cover where the view meets the sea (low red, middle green, high
 * blue), `'temporal'` where each pixel of an interleaved march ({@link SceneryCloudsTemporal})
 * came from: this frame's march as it is, an older one's taken where it was green, moved to
 * where its cloud lies now blue, turning red the more this frame's march held it, and this
 * frame's between its pixels where the older one's camera did not see yellow; `air` false
 * leaves out the air's haze between them and the camera.
 */
export type SceneryCloudsDebug = {
  view?: 'cost' | 'unlit' | 'map' | 'temporal';
  air?: boolean;
  /** Being chosen (2026-11-09), then removed: a global weather's level looks as its place along its chain of types (true) or as the chain's first type. Default true */
  types?: boolean;
  /** Being chosen, then removed: the low cloud's thickness sets how deep and dense a global weather's cloud is (true), or its type alone. Default true */
  thickness?: boolean;
};

/**
 * How a {@link SceneryCloudsProps}'s clouds draw a `CloudType` (`CLOUDS_LOOKS` its
 * defaults): rounded masses of many sizes, domed over flat bases and rounding off below their
 * layer's top, from a map of how much each column is clouded over (fixed to the Earth, drifting
 * with the layer's wind). Shares and weights from 0 to 1 unless said.
 */
export type SceneryCloudLook = {
  /** how large its clouds and the gaps between them are, relative to cumulus' */
  scale?: number;
  /** how far its pattern is drawn out along the wind: 1 not at all, 6 cirrus' streaks */
  stretch?: number;
  /** how soft its clouds' edges are */
  softness?: number;
  /** how far lumps of a few hundred metres move its clouds' surface, close up */
  lumps?: number;
  /** how many of its columns reach far up its layer: few, flat clouds; many, tall */
  towering?: number;
  /** how much rounded masses weigh against broad patches in its pattern (to 1.5) */
  masses?: number;
  /** how much light a metre of its cloud takes (1 / metre, by the `density`): thin veils far less */
  extinction?: number;
  /**
   * how long one of its clouds lasts as it forms and fades (seconds of the weather's clock), one
   * some 1.5 km across at its `scale`; the larger ones last longer, the smaller less
   */
  lifetime?: number;
  /** how fast its lumps rise through it (m/s of the weather's clock): cumulus' boil */
  rise?: number;
};

/**
 * 3D clouds over a {@link Scenery} (see `documents/clouds.md`): a local weather's layers, one at
 * each level (low, middle, high), or a global weather's weather systems over the whole Earth,
 * each level its type's rounded masses marched through on the globe, lit by the sun, or the
 * moon, where they lie, the levels over a cloud shading it, and drawn over the scene at the
 * depth of their front: marched again only as the view, the clock or the light change. Fixed to
 * the Earth, each level drifting with its wind, its clouds forming and fading on the weather's
 * clock. The scenery's bakes of the air and its sea's reflection take them in, the scene's light
 * is dimmed by the share of it they let through, and their shadows fall on the sea and the
 * relief.
 */
export type SceneryCloudsProps = {
  /** false hides them, still compiled, so showing them again is instant. Default true */
  enabled?: boolean;
  /**
   * The cloud layers of a local weather, its own whatever the weather's: one a level is drawn
   * (`CloudLevel`; of two there, the one covering more), kept in proportion (`dominance`). Or by
   * name (`CloudLayersPreset`): a sky (`SKY_PRESETS`), or a report's cover, cumulus unless the
   * type follows (`'broken'`, `'overcast stratus'`). Given, the weather is local (about the
   * enclosing `Weather`'s `local`, or its defaults). Default the enclosing `Weather`'s, and
   * without one a few high clouds (`'few-high'`), local, so they hide little of the scene
   */
  layers?: CloudLayer[] | CloudLayersPreset;
  /**
   * how far the level covering most dominates the sky (`cloudLayersInProportion`): every other
   * level's cover is cut by this times its cover. 1: under an overcast no other level shows; 0:
   * each level as given. Default 0.8
   */
  dominance?: number;
  /** how each type is drawn, by type, over `CLOUDS_LOOKS`. Default those */
  looks?: Partial<Record<CloudType, SceneryCloudLook>>;
  /**
   * a global weather's levels drawn: false leaves one out, a quality control as much as a look
   * (each costs its share of the march). A local weather draws the levels its layers lie at.
   * Default all
   */
  levels?: Partial<Record<CloudLevel, boolean>>;
  /** size of the clouds and the gaps between them, relative: 2 makes them twice as large. Default 1 */
  scale?: number;
  /** how dense they are inside, relative: lower lets more light through their edges. Default 1 */
  density?: number;
  /** their colour in full light. Default `#ffffff` */
  color?: ColorRepresentation;
  /** picks another pattern of clouds. Default 0 */
  seed?: number;
  /**
   * how much they spend for how they look (`CLOUDS_QUALITY`): the share of the screen's
   * resolution they are marched at, how finely, how much of it a frame (`temporal`), and how
   * finely their shadows are drawn. Default `'medium'`
   */
  quality?: SceneryCloudsQuality;
  /**
   * the share of the screen's resolution in CSS pixels their image is drawn at (whatever the
   * screen's pixel ratio), from 0.25 to 1, instead of the quality's. Default the quality's
   */
  resolution?: number;
  /** what they show instead of themselves, to see how they are made. Default none */
  debug?: SceneryCloudsDebug;
  /**
   * a local weather's clouds lit from light maps — for each level, how much of its cloud lies
   * toward the light from anywhere in it, drawn a few rows a frame and faded in — rather than
   * marched toward the light from every point lit. A moving view or clock costs some 12–15 %
   * less, for some 25 MB and about 1 ms a frame while a map is drawn anew: as the clouds form
   * and fade and the sun moves, so under a fast clock (a timelapse) the light lags and the maps
   * are drawn on and on. A global weather's are marched. Default false
   */
  lightMap?: boolean;
  /**
   * how they reuse what they marched over the last frames (see
   * {@link SceneryCloudsTemporal}), instead of the quality's: the march costs a quarter as much
   * while the clock runs (`'still'`) or the camera moves too (`'moving'`). Default the quality's:
   * `'moving'` at low and medium, `'still'` at high and ultra
   */
  temporal?: SceneryCloudsTemporal;
  /**
   * their shadows on the sea and the relief: a map about the camera, drawn anew as the camera
   * moves on (some 1.2 times a second 1–2 km up), the light turns or the clouds form and fade
   * (every frame under a fast clock). A drawing costs some 0.5 ms at the quality's 512² (`low`,
   * `medium`) and 1.2–1.7 ms at 1024² (`high`, `ultra`) on an RTX A1000, about three times that on
   * an integrated GPU; reading it, nothing measurable. Off, nothing is drawn or compiled for them,
   * and the scene's light stays dimmed by the share they let through everywhere. Default true
   */
  shadows?: boolean;
};

/**
 * The air over a {@link Scenery}, thinning with height: higher up the sky deepens and its haze
 * closes onto the horizon, and seen from low down the far sea fades into the horizon. Most of
 * its haze lies low, in a layer that thins far faster than the clear air above it.
 */
export type SceneryAir = {
  /** height over which the clear air thins by e, in world units; 0 for no change with height. Default 8000 */
  scaleHeight?: number;
  /** distance over which the air at sea level hazes the sea by e, in world units; 0 for no haze. Default 60000 */
  visibility?: number;
  /** how much of that haze at sea level is the low haze layer rather than the clear air, 0 to 1. Default 0.75 */
  haze?: number;
  /** height over which the low haze thins by e, in world units: a hazier day, or a warmer one, lifts it. Default 1500 */
  hazeHeight?: number;
};

/**
 * Sky gradient colours, as display colours: the sky reproduces them exactly
 * without tone mapping.
 */
export type SceneryColors = {
  /** straight up */
  zenith?: ColorRepresentation;
  /** just above the horizon */
  horizon?: ColorRepresentation;
  /** just below the horizon */
  ground?: ColorRepresentation;
  /** straight down */
  nadir?: ColorRepresentation;
};

/**
 * The subsurface below `level` (with a sea, below its seabed), and the light there. From under
 * the seabed, its underside (the lid) is the inside of a gigantic hollow sphere all round the
 * camera, lit near it and black far off (`lid`), with fog and eye adaptation for what lies in it
 * (`fog`, `adaptation`); on a flat world (the globe off) the same lid lies level, black below
 * the horizon. Drawn with the background, so it never hides anything in the scene, including
 * objects above the level. Below the seabed, and wherever the background is not drawn, the
 * scene is lit by its `environment` and `light` instead of the sky; with the sky off, by its
 * `environment` everywhere (`SceneryProps.sky`).
 */
export type ScenerySubsurfaceProps = {
  /** height of the lid along `up`, in world units; with a sea, its seabed's. Default 0 */
  level?: number;
  /** depth below `level` over which it fades in, in world units; without a sea only, as under one it begins at the seabed. Default 200 */
  transition?: number;
  /** how the lid looks from below (see {@link ScenerySubsurfaceLid}) */
  lid?: ScenerySubsurfaceLid;
  /**
   * Fog over the scene while the camera is under the seabed: it dims what lies far off, toward
   * `color`, from `start` to `end`. It is a claim on the scene's shared fog (`SceneFog`, a linear
   * `Fog` as `scene.fog`), so it reaches every material that takes fog, the host's too; inside a
   * medium (a zone stack's water or rock) that one's fog is drawn instead. The subsurface's
   * background is left out of it, as the lid darkens by its own light (`lid.reach`). Over the
   * seabed nothing is fogged. Held while it is on, as installing or removing a scene's fog
   * recompiles every program; a fog the host set on the scene itself is left alone. It hides
   * nothing: to stop drawing what lies far off, use the `Distance` component. `false` for none.
   * Default on
   */
  fog?: boolean | ScenerySubsurfaceFog;
  /**
   * Eye adaptation on going under the seabed: the view rises from black to full strength over
   * `brighten`, while the lid's light and the fog reach out from the camera over `spread`, so
   * what is near shows first. What lies in the scene is dimmed through the fog (`fog`): without
   * it, only the lid adapts. Coming up, it is gone at once. `false` for none. Default on
   */
  adaptation?: boolean | ScenerySubsurfaceAdaptation;
  /** what lights the scene below the seabed, baked (see {@link ScenerySubsurfaceEnvironment}) */
  environment?: ScenerySubsurfaceEnvironment;
  /** the directional light below the seabed (see {@link ScenerySubsurfaceLight}); it needs the Scenery's `sunLight` */
  light?: ScenerySubsurfaceLight;
};

/**
 * How the subsurface's lid looks from below ({@link ScenerySubsurfaceProps.lid}): rough rock
 * about its `color`, washing out with distance to that colour, tinted with distance toward
 * `tint`, its light falling from the camera to black at `reach` in the shape `falloff` gives.
 */
export type ScenerySubsurfaceLid = {
  /** its colour, on average: its rock varies about it. Default '#3e3c38' */
  color?: ColorRepresentation;
  /**
   * The tint it takes on with distance, as scattered light between (`tintFade`); its light still
   * falls to black at `reach`. Its own colour for no tint. Default '#222222'
   */
  tint?: ColorRepresentation;
  /**
   * Distance from the camera over which it takes on its tint by all but 1/e, in world units:
   * 1 − e^(−distance / this) of it. Default 10000
   */
  tintFade?: number;
  /**
   * Distance from the camera over which its rock fades by e, in world units: close by it is
   * rough rock; farther off it washes out to its plain colour, and past some 4.6 times this it
   * is not read at all. Default 60000
   */
  rockFade?: number;
  /**
   * How far it is lit, in world units: its colour where it is near, darkening with the distance
   * from the camera (`falloff`), black from this distance on. Default 17820000
   */
  reach?: number;
  /** how its light falls from the camera to black at `reach` (see {@link ScenerySubsurfaceFalloff}). Default 'inverse-square' */
  falloff?: ScenerySubsurfaceFalloff;
  /**
   * How steep the power, exponential, logarithmic and inverse-square falls are near the camera,
   * in world units: the power and exponential fall by e over about this distance, the inverse
   * square to half. As long as `reach` or longer, they are almost even. Default 1600000
   */
  fade?: number;
  /**
   * Shapes any fall: it is taken over the distance raised to this, as a share of `reach`. Below 1
   * everything comes sooner, the light falling fast near the camera and lingering far off;
   * above 1 later, the light held near and falling late. Default 1
   */
  exponent?: number;
};

/** The subsurface's fog ({@link ScenerySubsurfaceProps.fog}). */
export type ScenerySubsurfaceFog = {
  /** what it dims toward. Default black */
  color?: ColorRepresentation;
  /** distance from the camera, in world units, nearer than which nothing is fogged. Default 50000 */
  start?: number;
  /** distance from the camera, in world units, from which everything is `color`. Default 100000 */
  end?: number;
};

/** The subsurface's eye adaptation ({@link ScenerySubsurfaceProps.adaptation}); 0 for at once. */
export type ScenerySubsurfaceAdaptation = {
  /** seconds the lid's light and the fog take to reach out from the camera to their full distances. Default 1.5 */
  spread?: number;
  /** seconds the view takes to rise from black to full strength. Default 1.5 */
  brighten?: number;
};

/**
 * The subsurface's fog's edges, `[near, far]`, its own `start` to `end` as the eyes adapt: reached
 * out to `spread` of them (0 to 1), and `brightness` (0 to 1) of full strength. The fog is
 * three's linear one, smoothstep(near, far, d), which cannot both dim everything evenly and
 * leave what is nearer than `start` untouched. So while brightening its near edge lies behind
 * the camera, where what is at the camera is dimmed by 1 − `brightness`, as the lid itself
 * is, and what is farther more; the clear zone (`start · spread`) comes back only over the
 * last tenth, continuously, what is near leading the subsurface by a few percent at most.
 */
export function sceneryVoidFogRange(
  start: number,
  end: number,
  spread: number,
  brightness: number,
): [number, number] {
  const far = Math.max(end, start) * spread;
  // How far along the fog the camera then lies, s, where smoothstep(s) = 1 − brightness.
  const b = MathUtils.clamp(brightness, 0, 1);
  const s = Math.min(0.5 - Math.sin(Math.asin(2 * b - 1) / 3), 0.999999);
  const dimmed = -(s / (1 - s)) * far;
  return [
    MathUtils.lerp(dimmed, start * spread, MathUtils.smoothstep(b, 0.9, 1)),
    far,
  ];
}

/**
 * How the subsurface's lid's light falls with the distance from the camera
 * ({@link ScenerySubsurfaceLid.falloff}), from its full colour at the camera to black at `reach`;
 * `x` the distance as a share of `reach`, raised to `exponent`, `k` `reach / fade`:
 * - `'linear'`: evenly, 1 − x.
 * - `'smooth'`: an S, held near, falling fastest halfway, easing into black: 1 − smoothstep(x).
 * - `'power'`: fast near, slowing into black: (1 − x)^k.
 * - `'exponential'`: fast near, ever slower, a long faint tail: e^(−k·x), eased to 0 at `reach`.
 * - `'logarithmic'`: faster still near, then slowly: 1 − ln(1 + k·x) / ln(1 + k).
 * - `'inverse-square'`: as a lamp's light, held over the first `fade`, then falling with
 *   the square of the distance: 1 / (1 + (k·x)²), eased to 0 at `reach`.
 */
export type ScenerySubsurfaceFalloff =
  | 'linear'
  | 'smooth'
  | 'power'
  | 'exponential'
  | 'logarithmic'
  | 'inverse-square';

/** The index each {@link ScenerySubsurfaceFalloff} has in the shader (scenery.glsl). */
export const SCENERY_SUBSURFACE_FALLOFF_INDEX: Record<
  ScenerySubsurfaceFalloff,
  number
> = {
  linear: 0,
  smooth: 1,
  power: 2,
  exponential: 3,
  logarithmic: 4,
  'inverse-square': 5,
};

/**
 * The water settings an endless sea shares with the `Water` component, under the same
 * names. The sun and the reflected sky come from the {@link Scenery}. Its waves shoal and
 * break, and its surf stands, by the depth of the scene's ground under it (`documents/scenery.md`).
 */
export type ScenerySeaWater = Omit<
  WaterSettings,
  'skyColor' | 'horizonColor' | 'sunDirection' | 'sunColor' | 'displacement'
>;

/**
 * An endless sea: a wavy surface at `level` over its seabed, seen from above, from inside the
 * water and, below the seabed, as the subsurface. The seabed is the ground of the `World`'s
 * `GeoRelief`, flat `depth` below the surface where the relief has no data; without one the
 * subsurface lies below the water. The water takes the `Water` component's props, so one object can
 * drive both. It is part of the background, so it never hides anything in the scene.
 */
export type ScenerySeaProps = ScenerySeaWater & {
  /** the water; off leaves the seabed dry, with no surface or fog. Default true */
  water?: boolean;
  /** height of the sea surface along `up`, in world units. Default 0 */
  level?: number;
  /**
   * depth of the water below the surface, in world units: where the seabed lies flat where the
   * `GeoRelief` has no data (and its tiles' base, unless it gives a `depth` of its own); without
   * one, the subsurface's lid. Default 100
   */
  depth?: number;
  /**
   * How much of the sea it draws, as `Water`'s `quality` (`WATER_QUALITY`,
   * `WATER_QUALITY_DEFINES`); at `low` its reflection takes the sky's gradient alone, without
   * the twilight's glow or the sun's halo; at `basic` no waves at all, the sea as seen from
   * space: flat, the sky's reflection and the sun's glint (as broad as the wind's waves make
   * it) over its water, no foam, nothing baked a frame. Default `'medium'`, sized for a
   * mid-range laptop's integrated GPU.
   */
  quality?: WaterQuality;
};

/** The colour and intensity of a {@link ScenerySubsurfaceEnvironment}'s light panels. */
export type ScenerySubsurfacePanel = {
  /** Default `#ffffff` */
  color?: ColorRepresentation;
  /** radiance of the panels; above 1 they outshine display white. Default 3 */
  intensity?: number;
};

/**
 * The directional light below a {@link Scenery}'s seabed, in place of the sun's and the moon's:
 * steady, whatever the time of day. Fixed by default; with `followSun` it turns with the
 * sun's compass bearing. With the sky off (`SceneryProps.sky`) its colour, intensity and
 * `elevationRange` make the light above the seabed too, which always turns with the sun's
 * bearing.
 */
export type ScenerySubsurfaceLight = {
  /** turn with the sun's compass bearing, its elevation held within `elevationRange`. Default false */
  followSun?: boolean;
  /** compass bearing in degrees, while not following the sun. Default 200 */
  azimuth?: number;
  /** degrees above the horizon, while not following the sun. Default 45 */
  elevation?: number;
  /** the elevations, in degrees, the sun's is held within while following it, and by the light above the seabed with the sky off. Default [30, 60] */
  elevationRange?: Vec2;
  /** Default `#ffffff`, so it does not tint the data it lights */
  color?: ColorRepresentation;
  /** Default the sun's `intensity` */
  intensity?: number;
  /** seconds the light eases over between the sun's and this as the camera crosses into or out of the subsurface; 0 for at once. Default 0 */
  transition?: number;
};

/**
 * What lights the scene below a {@link Scenery}'s seabed (or the subsurface's level), wherever
 * the background is not drawn ({@link ScenerySubsurfaceProps.environment}), and everywhere with
 * the sky off (`SceneryProps.sky`), baked into the environment map and the light probe: a dark
 * backdrop and soft light panels, some above the horizon and some below, fixed in the sky's
 * up/north frame, or a map of your own.
 */
export type ScenerySubsurfaceEnvironment = {
  /** a map of your own instead of the backdrop and the panels: an equirectangular or cube texture, as for `scene.background` */
  map?: Texture;
  /** scales the backdrop and the panels. Default 1 */
  intensity?: number;
  /** the backdrop's gradient */
  colors?: {
    /** straight up. Default `#4a5058` */
    top?: ColorRepresentation;
    /** straight down. Default `#1c1f24` */
    bottom?: ColorRepresentation;
  };
  /** the light panels; the ones below the horizon take `below` where given */
  panels?: ScenerySubsurfacePanel & { below?: ScenerySubsurfacePanel };
};

/** Which of a {@link Scenery}'s environments lights the scene. */
export type SceneryZone = 'air' | 'water' | 'subsurface';

/** What decides a {@link SceneryZone}: the sky's levels and switches, as on `SceneryMaterial`. */
export type SceneryZoneLevels = {
  sea: boolean;
  seaLevel: number;
  seaDepth: number;
  seaWater: boolean;
  void: boolean;
  voidLevel: number;
  /** the ground's height under the camera where a stage draws its own — the seabed, or land above the sea; else the sea's flat seabed */
  seaGround?: number | null;
  /** a cutaway is on: the scene is lit as from above the water, wherever the camera is */
  cutaway?: boolean;
  /** the background is drawn (`SceneryProps.background`) */
  background: boolean;
};

/**
 * The environment for a camera at `height` along up: the air above the sea (or the
 * abyss level), the water below its surface, and the subsurface below its seabed — an
 * occupant's own where it has one, which above the sea is land: in it, the camera is in
 * rock. A dry sea, or one with a cutaway, is air down to the seabed, and a background not
 * drawn is all subsurface.
 */
export function sceneryZone(
  height: number,
  levels: SceneryZoneLevels,
): SceneryZone {
  if (!levels.background) return 'subsurface';
  if (levels.sea) {
    const ground = levels.seaGround ?? levels.seaLevel - levels.seaDepth;
    if (height <= ground) return 'subsurface';
    if (height > levels.seaLevel) return 'air';
    return levels.seaWater && !levels.cutaway ? 'water' : 'air';
  }
  return levels.void && height < levels.voidLevel ? 'subsurface' : 'air';
}

/** How far below the sea surface its water is filmed from, in world units. */
export const SCENERY_WATER_BAKE_DEPTH = 1;

/**
 * The subsurface's lid over a camera at `height` along up, while it is in the ground: the ground
 * under it where a stage draws its own (`seaGround`), else the sea's flat seabed. From
 * there the lid hides all above it — the relief draws its underside, the sea and the sky
 * are not drawn — so nothing lying above it need be drawn either. Null over the ground, and
 * without a sea. A dry sea's seabed, or one with a cutaway, is a lid all the same.
 */
export function sceneryLidOverCamera(
  height: number,
  levels: Pick<
    SceneryZoneLevels,
    'sea' | 'seaLevel' | 'seaDepth' | 'seaGround'
  >,
): number | null {
  if (!levels.sea) return null;
  const ground = levels.seaGround ?? levels.seaLevel - levels.seaDepth;
  return height <= ground ? ground : null;
}

/**
 * The daylight left `depth` below the surface relative to what the water's bake saw, as
 * the sky's water dims it (`waterFogDim`).
 */
export function sceneryWaterDimming(depth: number, fogDensity: number) {
  return Math.exp(
    -Math.max(depth - SCENERY_WATER_BAKE_DEPTH, 0) * fogDensity * 0.5,
  );
}

/** A {@link ScenerySubsurfaceEnvironment} with its defaults filled in, as colours in the working space. */
export type ScenerySubsurfaceColors = {
  top: Color;
  bottom: Color;
  /** the panels above the horizon, colour times intensity */
  above: Color;
  /** the panels below it */
  below: Color;
};

export function scenerySubsurfaceColors(
  subsurface: ScenerySubsurfaceEnvironment = {},
): ScenerySubsurfaceColors {
  const defaults = sceneryDefaults.subsurface.environment;
  const scale = subsurface.intensity ?? defaults.intensity;
  const panels = subsurface.panels ?? {};
  const color = panels.color ?? defaults.panels.color;
  const intensity = panels.intensity ?? defaults.panels.intensity;
  return {
    top: new Color(
      subsurface.colors?.top ?? defaults.colors.top,
    ).multiplyScalar(scale),
    bottom: new Color(
      subsurface.colors?.bottom ?? defaults.colors.bottom,
    ).multiplyScalar(scale),
    above: new Color(color).multiplyScalar(intensity * scale),
    below: new Color(panels.below?.color ?? color).multiplyScalar(
      (panels.below?.intensity ?? intensity) * scale,
    ),
  };
}

/**
 * Where a {@link ScenerySubsurfaceLight} shines from, in degrees, with the sun at `sunAzimuth`
 * and `sunElevation`: fixed, or the sun's bearing at its elevation held within the range.
 */
export function scenerySubsurfaceLightPosition(
  sunAzimuth: number,
  sunElevation: number,
  light: ScenerySubsurfaceLight = {},
) {
  const defaults = sceneryDefaults.subsurface.light;
  if (!(light.followSun ?? defaults.followSun)) {
    return {
      azimuth: light.azimuth ?? defaults.azimuth,
      elevation: light.elevation ?? defaults.elevation,
    };
  }
  const [a, b] = light.elevationRange ?? defaults.elevationRange;
  return {
    azimuth: sunAzimuth,
    elevation: MathUtils.clamp(sunElevation, Math.min(a, b), Math.max(a, b)),
  };
}

/**
 * The Earth's mean radius, in world units (metres): the sdk's `EARTH_RADIUS`. The globe's
 * radius without a frame; with one, the sky takes the globe's (`Globe.radius`).
 */
export const SCENERY_EARTH_RADIUS = EARTH_RADIUS;

export const sceneryDefaults = {
  sun: {
    azimuth: 200,
    elevation: 35,
    intensity: 1.5,
    size: 0.267,
    glow: 0.5,
    glare: 0.5,
    rays: 0,
    shimmer: false,
    twilight: 1,
  },
  moon: { intensity: 0.3, color: '#c4cfdf', size: 0.259, glow: 0.3 },
  stars: { brightness: 1, density: 0.5, latitude: 60 },
  clouds: {
    scale: 1,
    density: 1,
    color: '#ffffff',
    seed: 0,
    quality: 'medium' as SceneryCloudsQuality,
    dominance: 0.8,
    lightMap: false,
    shadows: true,
  },
  air: { scaleHeight: 8000, visibility: 60000, haze: 0.75, hazeHeight: 1500 },
  colors: {
    zenith: '#6f8fb3',
    horizon: '#c9d3dc',
    ground: '#7a7f86',
    nadir: '#3a3e44',
  },
  intensity: 1,
  horizonBlend: 0.04,
  globe: true,
  discScale: 1,
  subsurface: {
    level: 0,
    transition: 200,
    lid: {
      // Its colour on average, under its rock, and the tint it takes on far off.
      color: '#3e3c38',
      tint: '#222222',
      tintFade: 10000,
      rockFade: 60000,
      reach: 17820000,
      falloff: 'inverse-square' as ScenerySubsurfaceFalloff,
      fade: 1600000,
      exponent: 1,
    },
    fog: { color: '#000000', start: 50000, end: 100000 },
    adaptation: { spread: 1.5, brighten: 1.5 },
    environment: {
      intensity: 1,
      colors: { top: '#4a5058', bottom: '#1c1f24' },
      panels: { color: '#ffffff', intensity: 3 },
    },
    light: {
      followSun: false,
      azimuth: 200,
      elevation: 45,
      elevationRange: [30, 60],
      color: '#ffffff',
      transition: 0,
    },
  },
  sea: {
    level: 0,
    depth: 100,
  },
  /** a `GeoRelief`'s seabed look (`ReliefSeabed`) */
  relief: {
    seabed: {
      color: '#8c8573',
      specular: '#1a1a1a',
      shininess: 24,
      ambient: [1.35, 0.5],
      detail: 'seabed',
    },
  },
} as const;

/** Sun disc multiplier when the output is tone mapped. */
export const SKY_HDR_SUN_RADIANCE = 16;

const SUN_HORIZON = new Color('#ff6e33');
const SUN_LOW = new Color('#ffa552');
const SUN_HIGH = new Color('#fff6e8');
/**
 * The air's optical depth per air mass in red, green and blue (about 605, 540 and 455 nm):
 * Rayleigh, a moderately hazy sea air (aerosol optical depth 0.15 at 550 nm) and ozone.
 * `SKY_AIR_DEPTH` in `sky-gradient.glsl`.
 */
const SKY_AIR_DEPTH = [0.24, 0.29, 0.41] as const;
/** How much of the air's dimming of the moon a screen shows: its cube root (`SKY_MOON_CONTRAST` in `sky-gradient.glsl`). */
const SKY_MOON_CONTRAST = 1 / 3;
/** The moon's mean radius, in km. */
const MOON_RADIUS_KM = 1737.4;

/**
 * Daylight for a sun elevation in degrees: 0 below civil twilight (-6), 1 from 10 up.
 */
export function skyDaylight(elevation: number) {
  return MathUtils.smoothstep(elevation, -6, 10);
}

/**
 * Moonlight for a sun elevation in degrees: 0 down to civil twilight (-6), where the
 * daylight is gone, 1 from nautical twilight (-12) down.
 */
export function skyMoonlight(elevation: number) {
  return 1 - MathUtils.smoothstep(elevation, -12, -6);
}

/**
 * Where and when a {@link Scenery} is seen from: the sun, the moon and its phase are then
 * the real ones for that moment and place.
 */
export type SceneryObserver = {
  /** the moment */
  date: Date;
  /** degrees north. Default the enclosing `World`'s origin's */
  latitude?: number;
  /** degrees east. Default the enclosing `World`'s origin's */
  longitude?: number;
};

/** Whether a sky can be computed for `observer`: a real moment and a place on Earth. */
export function sceneryObserverValid(
  observer: SceneryObserver | null | undefined,
): observer is Required<SceneryObserver> {
  return (
    !!observer &&
    observer.date instanceof Date &&
    Number.isFinite(observer.date.getTime()) &&
    Number.isFinite(observer.latitude) &&
    Math.abs(observer.latitude ?? NaN) <= 90 &&
    Number.isFinite(observer.longitude)
  );
}

/** The sun, the moon and the planets an observer sees. */
export type SkyEphemeris = {
  sun: SolarPosition;
  moon: LunarPosition;
  /** in `PLANETS` order */
  planets: PlanetPosition[];
};

/** The sun, the moon and the planets at `date`, seen from `latitude` and `longitude` (degrees, north and east). */
export function skyEphemeris(
  date: Date,
  latitude: number,
  longitude: number,
): SkyEphemeris {
  return {
    sun: solarPosition(date, latitude, longitude),
    moon: lunarPosition(date, latitude, longitude),
    planets: PLANETS.map(planet =>
      planetPosition(planet, date, latitude, longitude),
    ),
  };
}

/**
 * How much of the full moon's light a moon gives: its phase, as a lit sphere scatters
 * it, and nothing once it is below the horizon.
 */
export function skyMoonShine(moon: LunarPosition) {
  const phase = Math.acos(MathUtils.clamp(2 * moon.illumination - 1, -1, 1));
  const scattered =
    (Math.sin(phase) + (Math.PI - phase) * Math.cos(phase)) / Math.PI;
  return scattered * MathUtils.smoothstep(moon.elevation, -1, 3);
}

/**
 * The frame the stars are fixed in for an observer, as {@link skyStarFrame}'s: the
 * celestial sphere of J2000 — the frame star catalogues use — as it stands over
 * `latitude` and `longitude` (degrees) at `date`.
 */
export function skyCelestialFrame(
  date: Date,
  latitude: number,
  longitude: number,
  frame: CompassFrame = {},
): [Vec3, Vec3, Vec3] {
  const lst = localSiderealTime(date, longitude);
  const axis = (rightAscension: number, declination: number): Vec3 => {
    const now = precessFromJ2000(rightAscension, declination, date);
    const { azimuth, elevation } = equatorialToHorizontal(
      now.rightAscension,
      now.declination,
      lst,
      latitude,
    );
    return directionFromCompass(azimuth, elevation, frame);
  };
  return [axis(0, 0), axis(90, 0), axis(0, 90)];
}

/**
 * How much the horizon glows at sunrise and sunset, for a sun elevation in degrees: most
 * with the sun from just above the horizon to a few degrees below it, none from about 12
 * up nor below -12.
 */
export function skyTwilight(elevation: number) {
  return (
    MathUtils.smoothstep(elevation, -12, -3) *
    (1 - MathUtils.smoothstep(elevation, 1, 12))
  );
}

/** The share of the sky's cells holding a star, for a {@link SceneryStars} density. */
export function skyStarShare(density: number) {
  return MathUtils.clamp(density, 0, 1) * 0.06;
}

/**
 * The frame the stars are fixed in, as three world directions: a direction's dot with each
 * is where it points on the star sphere. The sphere turns about the celestial pole, which
 * stands `latitude` degrees over north, with the sun at `azimuth` and `elevation`
 * (degrees), as a day turns it (the sun's drift through the year aside): the stars wheel
 * with the time of day.
 */
export function skyStarFrame(
  azimuth: number,
  elevation: number,
  latitude: number,
  frame: CompassFrame = {},
): [Vec3, Vec3, Vec3] {
  const { up, north, east } = compassBasis(frame);
  const phi = MathUtils.degToRad(latitude);
  const az = MathUtils.degToRad(azimuth);
  const el = MathUtils.degToRad(elevation);
  // In north, east, up: the sun, the pole, and the equator on the meridian.
  const sun = [
    Math.cos(az) * Math.cos(el),
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
  ];
  const pole = [Math.cos(phi), 0, Math.sin(phi)];
  const meridian = [-Math.sin(phi), 0, Math.cos(phi)];
  // The sun's hour angle, westward from the meridian.
  const hour = Math.atan2(-sun[1], sun[0] * meridian[0] + sun[2] * meridian[2]);
  const c = Math.cos(hour);
  const s = Math.sin(hour);
  const toWorld = ([n, e, u]: number[]): Vec3 => [
    north[0] * n + east[0] * e + up[0] * u,
    north[1] * n + east[1] * e + up[1] * u,
    north[2] * n + east[2] * e + up[2] * u,
  ];
  // West is (0, -1, 0).
  return [
    toWorld([meridian[0] * c, -s, meridian[2] * c]),
    toWorld([-meridian[0] * s, -c, -meridian[2] * s]),
    toWorld(pole),
  ];
}

/**
 * Sun colour for an elevation in degrees: deep red-orange on the horizon, orange a few
 * degrees up, near white from 25.
 */
export function skySunColor(elevation: number, target = new Color()) {
  if (elevation < 6) {
    return target
      .copy(SUN_HORIZON)
      .lerp(SUN_LOW, MathUtils.smoothstep(elevation, -2, 6));
  }
  return target
    .copy(SUN_LOW)
    .lerp(SUN_HIGH, MathUtils.smoothstep(elevation, 6, 25));
}

/**
 * Light through the air from an `elevation` in degrees, over that from overhead: by the air
 * mass it crosses (Kasten and Young's). At 10° a quarter of it is left, cream; at 3° 2%,
 * orange; on the horizon a twenty-thousandth, red. The twin of `skyThroughAir` in
 * `sky-gradient.glsl`.
 */
export function skyThroughAir(elevation: number, target = new Color()) {
  const degrees = MathUtils.clamp(elevation, 0, 90);
  const mass =
    1 /
    (Math.sin(MathUtils.degToRad(degrees)) +
      0.50572 * Math.pow(degrees + 6.07995, -1.6364));
  const through = Math.max(mass - 1, 0);
  return target.setRGB(
    Math.exp(-SKY_AIR_DEPTH[0] * through),
    Math.exp(-SKY_AIR_DEPTH[1] * through),
    Math.exp(-SKY_AIR_DEPTH[2] * through),
  );
}

/**
 * Camera heights over the air's ground, metres, between which what lies below comes to be shaded
 * as seen from space, by where it lies: `SKY_FROM_SPACE` in `sky-gradient.glsl`.
 */
export const SKY_FROM_SPACE: Vec2 = [100000, 1000000];

/**
 * How far the view from `height` metres over the air's ground is seen from space, 0 to 1: the
 * twin of `skyFromSpace` in `sky-gradient.glsl`.
 */
export function skyFromSpaceAt(height: number) {
  return MathUtils.smoothstep(height, SKY_FROM_SPACE[0], SKY_FROM_SPACE[1]);
}

/**
 * The sine of the sun's elevation under which, with the night side hidden from space (the
 * `Scenery`'s `hideNightSideFromSpace`), what lies there is lit by a sun raised toward overhead
 * ({@link skySpaceSun}): 30°.
 */
export const SKY_SPACE_DAY_SINE = 0.5;

/**
 * The sun as what lies under `up` (unit) is lit by from space: `sun` (unit), or with the night
 * side hidden by `hidden` (0 to 1, `SceneryMaterial.nightHidden`) raised toward overhead where it
 * stands lower than 30° there ({@link SKY_SPACE_DAY_SINE}): as it is from 30° up, about 18°
 * along the terminator, overhead opposite it. So nowhere is night, and no light swirls about the
 * point opposite the sun, as a sun held at 30° along its bearing would. The twin of
 * `skySpaceSun` in `sky-gradient.glsl`. Into `target`, which may be `sun` or `up`.
 */
export function skySpaceSun(
  sun: Vector3,
  up: Vector3,
  hidden: number,
  target = new Vector3(),
) {
  const raise =
    hidden * (1 - MathUtils.smoothstep(sun.dot(up), -1, SKY_SPACE_DAY_SINE));
  const x = sun.x + (up.x - sun.x) * raise;
  const y = sun.y + (up.y - sun.y) * raise;
  const z = sun.z + (up.z - sun.z) * raise;
  const length = Math.hypot(x, y, z);
  return length > 1e-4
    ? target.set(x / length, y / length, z / length)
    : target.copy(up);
}

/**
 * The moon's `color` as its light reaches the field from an `elevation` in degrees: dimmed by
 * the air as its disc is (the cube root of {@link skyThroughAir}'s luminance: 0.64 at 10°,
 * 0.27 at 3°), but not tinted: what moonlight lights is seen by night eyes, without colour.
 * Its disc takes the air's hue too (`skyMoonThroughAir` in `scenery.glsl`).
 */
export function skyMoonColor(
  color: Color,
  elevation: number,
  target = new Color(),
) {
  skyThroughAir(elevation, target);
  const dimmed = Math.pow(
    0.2126 * target.r + 0.7152 * target.g + 0.0722 * target.b,
    SKY_MOON_CONTRAST,
  );
  return target.copy(color).multiplyScalar(dimmed);
}

/**
 * The moon's angular radius in degrees seen from `distance` km: 0.245 at its farthest, 0.279
 * at its nearest, 0.259 at its mean distance (the default `moon.size`).
 */
export function skyMoonSize(distance: number) {
  return MathUtils.radToDeg(Math.asin(Math.min(MOON_RADIUS_KM / distance, 1)));
}
