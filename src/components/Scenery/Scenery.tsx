import { useFrame, useThree } from '@react-three/fiber';
import {
  ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Camera,
  Color,
  ColorRepresentation,
  DirectionalLight,
  Group,
  LightProbe,
  MathUtils,
  Mesh,
  NoToneMapping,
  Object3D,
  Scene,
  SphericalHarmonics3,
  Vector2,
  Vector3,
} from 'three';
import {
  precompile,
  PRECOMPILE_PRIORITY,
  releaseMaterial,
} from '../../rendering/precompile';
import {
  geoFrameAt,
  geoFrameLocation,
  placeGeoFrame,
} from '../../sdk/projection/geo-frame';
import { Vec3 } from '../../sdk/types/common';
import { directionFromCompass } from '../../sdk/utils/vector-operations';
import {
  SCENE_FOG_PRIORITY,
  SceneFog,
  type SceneFogClaim,
} from '../../sdk/utils/scene-fog';
import { sceneWaterBody } from '../../sdk/materials/water-body';
import { sceneSky, type SceneSkySource } from '../../sdk/materials/scene-sky';
import { setSceneGroundMap } from '../../sdk/materials/ground-map';
import {
  waterDeepColorInto,
  waterOpticsOf,
} from '../../sdk/weather/water-optics';
import { WaterMaterial } from '../Water/water-material';
import { applyWaterSettings } from '../Water/water-settings';
import { useWorld } from '../World/world-context';
import { useWorldRelief } from '../World/world-relief';
import { RELIEF_TILES, useTileStore } from '../World/world-tiles';
import type { DataTile } from '../../sdk/geometries/data-tile';
import type { TileStore } from '../../sdk/tiles/tile-store';
import { useWeatherWind } from '../Weather/useWeatherWind';
import { useWeather } from '../Weather/weather-context';
import { useWeatherWaves } from '../Weather/useWeatherWaves';
import { useWeatherStep } from '../Weather/useWeatherStep';
import type { ProgressReport } from '../Progress/progress-store';
import {
  createWaterContactRegistry,
  WaterContactContext,
  type WaterContactUpload,
} from '../Water/water-contact';
import {
  chartedSeaHeights,
  createWaterSampler,
  WaterSamplerContext,
  type WaterPlane,
} from '../Water/water-sampler';
import {
  createSceneryProgress,
  SCENERY_PROGRESS_LABELS,
  SceneryProgressLabels,
} from './scenery-progress';
import { SceneryBaker } from './scenery-baker';
import { SceneryBakeSchedule } from './scenery-bake-schedule';
import {
  SceneryContext,
  ScenerySeaContext,
  ScenerySeaState,
  SceneryState,
} from './scenery-context';
import {
  createSceneryLayerMaterial,
  SCENERY_LAYER_ORDER,
  sceneryGroundShown,
  SceneryLayerView,
  sceneryLayersShown,
  useSceneryLayerMaterial,
} from './scenery-layers';
import { sceneryGroundSides } from './scenery-ground-sides';
import { showInWater } from './scenery-in-water';
import {
  SceneryFeatures,
  SceneryRegistry,
  SceneryRegistryContext,
  ScenerySkyOverlay,
} from './scenery-registry';
import { createSceneryGeometry, SceneryMaterial } from './scenery-material';
import { SceneryVoidRock } from './scenery-void-rock';
import { WorldReliefHeights } from '../World/world-relief-heights';
import type { ReliefSeabed } from './scenery-relief-look';
import { SceneryGround } from './scenery-ground';
import { reliefGroundTiles, reliefStoreSlots } from './scenery-relief-store';
import { scenerySeaDefines } from './scenery-stage';
import {
  SKY_HDR_SUN_RADIANCE,
  ScenerySubsurfaceProps,
  SceneryAir,
  SceneryColors,
  skyDaylight,
  sceneryDefaults,
  skyCelestialFrame,
  skyEphemeris,
  SceneryMoon,
  skyMoonlight,
  skyMoonShine,
  skyMoonColor,
  skyMoonSize,
  SceneryObserver,
  sceneryObserverValid,
  ScenerySeaProps,
  skyStarShare,
  skyStarFrame,
  SceneryStars,
  scenerySubsurfaceColors,
  scenerySubsurfaceLightPosition,
  skyFromSpaceAt,
  ScenerySun,
  skySunColor,
  skyTwilight,
  SceneryZone,
  sceneryZone,
  sceneryLidOverCamera,
  sceneryVoidFogRange,
} from './scenery-model';
import { useCameraProbe } from '../../hooks/useCameraSite';
import {
  CAMERA_PROBE_ORDER,
  type CameraProbe,
  type CameraSite,
  reportCameraWater,
} from '../../sdk/utils/camera-site';
import { SceneryCubeView } from './SceneryCubeView';

/**
 * How the sky lights materials that take an environment map.
 */
export type SceneryEnvironmentOptions = {
  /** `scene.environmentIntensity` while the sky provides the environment. Default 1 */
  intensity?: number;
  /**
   * cube face size of the bake. Only smooth, glossy materials lit by it show the difference: 128
   * or more for sharper reflections, at more of the GPU each bake (nearly twice as much at 128).
   * A change recompiles every material it lights. Default 64
   */
  resolution?: number;
};

/**
 * How the sky lights materials through a light probe.
 */
export type SceneryLightProbeOptions = {
  /** Default 1 */
  intensity?: number;
};

/**
 * When the environment and the light probe are baked again as the sky changes. A change is
 * baked once the sky has been still for `interval`, so a slider being dragged bakes nothing
 * on the way, and at least every `maxWait` while it keeps changing. The sky itself follows
 * at once; only the light it casts waits. A camera moving never bakes.
 */
export type SceneryCaptureOptions = {
  /** how long the sky must be still before it is baked, in milliseconds. Default 250 */
  interval?: number;
  /** longest a changing sky goes without a bake, in milliseconds. Default 1000 */
  maxWait?: number;
};

/**
 * A layer the {@link Scenery} draws itself: its background's (see `SceneryBackgroundLayer`:
 * the sky itself, the subsurface, the sea seen from the air, the view from in the water, the sea's
 * surface), and all of them at once (`background`); and its clouds (`clouds`: the
 * `SceneryClouds` it holds, which draw themselves where the sky shows).
 */
export type SceneryLayer =
  | 'background'
  | 'sky'
  | 'clouds'
  | 'void'
  | 'sea'
  | 'water'
  | 'surface';

/**
 * Views for seeing how the sky and a `SceneryStage` fit together. They only change what
 * is drawn: nothing is rebuilt or baked again, and the bakes never see them.
 */
export type SceneryDebug = {
  /**
   * Tint each part by what draws it. The sky: its sea, seabed and subsurface red, what it
   * leaves to a stage purple, its surface layer orange. A stage: its surface blue, flat
   * seabed green, relief amber. Untinted is the scene.
   */
  tint?: boolean;
  /** layers not to draw */
  hide?: SceneryLayer[];
  /** the environment's bake for the zone in view as its six faces, in the canvas' lower right corner (`+Y` over `-X -Z +X +Z`, `-Y` under) */
  environment?: boolean;
};

/**
 * Scenery props
 * @expand
 */
export type SceneryProps = {
  /** The sun: where it is and how it looks. */
  sun?: ScenerySun;
  /**
   * Where and when the sky is seen from: the sun and the moon — with its phase, up by
   * day too — are then the real ones for that moment and place, and so are the stars and
   * the planets. Inside a `World`, a date alone will do: the place is its origin's.
   * `sun.azimuth` and `elevation` are ignored while it is valid; without one, they set the
   * sun, the moon is a full one opposite it and the stars are procedural.
   */
  observer?: SceneryObserver | null;
  /** The sky's colours, instead of the default ones. */
  colors?: SceneryColors;
  /** the world's up direction. Default `[0, 1, 0]` */
  up?: Vec3;
  /**
   * compass north, i.e. azimuth 0. Default true north at the origin of the `World`'s frame —
   * the frame the globe lies on the Earth by; without one, `[0, 0, -1]` (see
   * `CRS.utmToWorld`)
   */
  north?: Vec3;
  /** scales the whole sky: background, environment and light probe. Default 1 */
  intensity?: number;
  /** width of the horizon -> ground transition, as a sine of the angle below the horizon. Default 0.04 */
  horizonBlend?: number;
  /**
   * The Earth is a fixed globe (`SceneryMaterial.globe`): the sea, the sky and the clouds follow
   * its curve, so the horizon drops as the camera climbs (about 1° at 1 km, 4° at 15 km).
   * Under a `SceneryStage` the sea stays flat over the disc that holds its `boundary`. The
   * bakes keep a level horizon. Default true
   *
   * Inside a `World` the globe is the World's, and so is this choice (its `globe`): this one
   * is not used there, so that drawing the scenery or not never moves what is placed.
   *
   * ⚠️ Off, the sea is a flat plane everywhere: right for one field seen from near it, wrong
   * far from it, where the relief and anchored content stay flat too and the horizon never
   * drops. Kept for comparison and for a host that needs a level horizon.
   */
  globe?: boolean;
  /**
   * Draw the background behind the scene: the sky, its sea, subsurface and `SceneryStage`, and the
   * `World`'s relief. Switched instantly: nothing is rebuilt or baked again, and the
   * environment and the light probe stay on, lit by the subsurface (`ScenerySubsurface`'s
   * `environment` and `light`). Off, the relief's tiles
   * and the sky's ground map are neither chosen nor loaded: a hidden background costs next to
   * nothing. Default true
   */
  background?: boolean;
  /**
   * Draw the sky: the air, the sun's disc, the moon, the stars, the planets and the clouds.
   * Off, none of them is drawn, nor the air's haze over the ground and the sea, and whatever is
   * behind the scene shows in their place: its `scene.background` (a `BackgroundGradient`,
   * say) or the canvas' clear colour. The sea, the subsurface and a stage are drawn as ever. The
   * scene is lit as for data, the same at any time of day: by the subsurface's environment and
   * light probe (`ScenerySubsurface`'s `environment`) wherever the camera is, and by a steady sun
   * in the sun's place, from its bearing, its elevation held within the subsurface light's
   * `elevationRange`, in that light's colour and intensity; below the seabed by the subsurface's
   * own light, as with the sky. Everything else that reads the sun takes the steady one too: the
   * seas reflect its sky and glint its light, `useScenery` tells it, and from high up the ground
   * and the sea are lit by it where they lie, unhazed, with a night side opposite it (see
   * `hideNightSideFromSpace`). Switched without recompiling. Default true
   */
  sky?: boolean;
  /**
   * From space, light the Earth all round, with no night side: between 100 and 1000 km over the
   * air (more of it the higher), the ground, the sea, the air over them, the clouds and the glow
   * over the Earth's edge are lit, where the sun is low or down, by a sun raised toward overhead
   * there: at least some 18° up, overhead opposite the sun. The sun's glint off the sea stays the
   * real sun's. With the sky on or off (then the steady sun's night side, see `sky`). Below 100 km
   * nothing changes, nor anywhere the scene's lights and the sky the camera sees. Switched without
   * recompiling. Default false
   */
  hideNightSideFromSpace?: boolean;
  /** bake the sky into `scene.environment`, which lights MeshStandard/MeshPhysical materials. Default true */
  environment?: boolean | SceneryEnvironmentOptions;
  /** bake the sky into a LightProbe, which lights every `lights: true` material. Default true */
  lightProbe?: boolean | SceneryLightProbeOptions;
  /** how often the bakes follow a changing sky (see {@link SceneryCaptureOptions}) */
  capture?: SceneryCaptureOptions;
  /** add a directional light from the sun, and from the moon at night (with `sky` off, a steady one: see `sky`). Default true */
  sunLight?: boolean;
  /** a moon opposite the sun, for some light at night (see {@link SceneryMoon}). Default true */
  moon?: boolean | SceneryMoon;
  /** stars at night, and with an `observer` the planets (see {@link SceneryStars}). Default true */
  stars?: boolean | SceneryStars;
  /**
   * How many times bigger than their `size` the sun's and the moon's discs are drawn, glare
   * and rays with them, both alike, as games do. Default 1: their real size, half a degree
   * across, which a wide camera shows small (a 60° view fills about 25° of the eye's on a
   * screen, so everything in it, the moon too, shows a little over twice smaller than there).
   */
  discScale?: number;
  /** the air thinning with height, and hazing the far sea (see {@link SceneryAir}); its haze is not drawn with `sky` off */
  air?: SceneryAir;
  /**
   * The output is tone mapped, so the sun disc may go past display white. Defaults to
   * the renderer's `toneMapping`; set it when a pipeline pass tone maps instead.
   */
  hdr?: boolean;
  /**
   * Default 1e9: the sky is drawn after the opaque scene, on the far plane with a depth
   * test, so only what nothing nearer covers is shaded; the background's other layers
   * after it, each at a fraction more (`SCENERY_LAYER_ORDER`), its sea's surface at the next
   * one. An opaque object that writes no depth is drawn over: make it `transparent`.
   */
  renderOrder?: number;
  /** debug views (see {@link SceneryDebug}) */
  debug?: SceneryDebug;
  /**
   * Told how far the scenery has come whenever that changes, for a progress display (see
   * `ProgressStore.source`): its `shaders` compiling, a run from when one is waited for until
   * all are done; once more with no items when the scenery goes away. A `GeoRelief` reports
   * its tiles loading on its own.
   */
  onProgress?: (report: ProgressReport) => void;
  /** the texts of its progress (see {@link SCENERY_PROGRESS_LABELS}) */
  progressLabels?: Partial<SceneryProgressLabels>;
  /**
   * What it holds: its features (`SceneryClouds`, `ScenerySea`, `ScenerySubsurface`,
   * `SceneryCutaway`), in any order and at any depth, and its stages and the scene, which
   * read its sun and sea (`useScenery`, `useScenerySea`).
   */
  children?: ReactNode;
};

// The ground's maps are compiled for a scene of their own, without lights: three keys a program
// on the lights of the scene it is compiled for (see precompile).
const GROUND_SCENE = new Scene();
const DEFAULT_ENVIRONMENT_RESOLUTION = 64;
const DEFAULT_CAPTURE_INTERVAL = 250;
// Seconds the scene's light probe takes to ease most of the way to a new bake: about as
// long as bakes come apart while the sky changes.
const PROBE_EASE = 0.15;
const DEFAULT_CAPTURE_MAX_WAIT = 1000;
// The zones a scenery bakes the light of: the air's also lights what lies in the water, and the seas
// reflect it with no sky; the subsurface's also lights an undrawn background.
const BAKED_ZONES: readonly SceneryZone[] = ['air', 'subsurface'];
// How much of `direction` (unit) the look of `camera` runs along: its cosine to it.
const lookAlong = ({ matrixWorld: { elements: m } }: Camera, to: Vector3) =>
  -(m[8] * to.x + m[9] * to.y + m[10] * to.z);
// Roughness added to the sea's sun glint at the height of twilight (WaterMaterial.sunGlintSpread).
const SKY_TWILIGHT_GLINT_SPREAD = 0.08;
// The elevation of the light raking the subsurface's lid from below, in degrees: level.
const VOID_LIGHT_ELEVATION = 0;
const DEFAULT_UP: Vec3 = [0, 1, 0];
const DEFAULT_NORTH: Vec3 = [0, 0, -1];

const scratch = new Color();
const lookScratch = new Vector3();
// The camera's point on the still sea, and its coordinates in its chart, for the foam's life;
// with the way it looks there, charted FOAM_AHEAD_STEP metres on (m).
const foamPoint = new Vector3();
const foamCoords = new Vector2();
const foamUp = new Vector3();
const foamLook = new Vector3();
const foamAheadCoords = new Vector2();
const FOAM_AHEAD_STEP = 100;
// Primitive dependency for a colour prop, so an inline `new Color()` does not re-bake every render.
const toHex = (value: ColorRepresentation) => scratch.set(value).getHex();

const NO_FEATURES: SceneryFeatures = {
  sea: null,
  void: null,
  cutaway: null,
};

// Each layer mesh's own, for which compiles first (sceneryLayersShown).
const LAYER_DATA = {
  sky: { sceneryLayer: 'sky' },
  void: { sceneryLayer: 'void' },
  sea: { sceneryLayer: 'sea' },
  water: { sceneryLayer: 'water' },
};

/**
 * The world around the data: a procedural sky that shows where the horizon and the sun
 * are, and the light that comes from it — a directional sun light, an environment map and
 * a light probe, all from the same sky — and whatever else it holds: clouds that draw
 * themselves (`SceneryClouds`), an endless sea (`ScenerySea`) with the subsurface below it
 * (`ScenerySubsurface`, which also sets the light there) and a cut through it
 * (`SceneryCutaway`), and stages that draw the sea
 * and the relief on real geometry (`SceneryStage`). The sea's seabed is the ground of the
 * `World`'s `GeoRelief`, flat where it has no data; without one the subsurface lies below the
 * water. Each is drawn as a layer of its own and
 * compiled on its own (see `SceneryBackgroundLayer`), so a scenery without a sea compiles
 * none of it. Nothing else in the library depends on this component.
 *
 * The environment and light probe are baked once for each zone the camera can be in —
 * the air over the sea, which lights what lies in the water too, and, below the seabed, the subsurface —
 * and swapped as the camera crosses a level, so a moving camera never bakes. They are
 * baked again when the scenery changes.
 * Children can read the sun with {@link useScenery}.
 *
 * ⚠️ With both `environment` and `lightProbe`, MeshStandard materials receive diffuse
 * sky light from each.
 *
 * @example
 * <World frame={frame}>
 *   <Scenery sun={{ azimuth: 200, elevation: 35 }}>
 *     <SceneryClouds />
 *     <ScenerySea depth={120} />
 *   </Scenery>
 *   <GeoRelief />
 * </World>
 *
 * @group Components
 */
export const Scenery = ({
  sun,
  observer,
  colors,
  up,
  north,
  intensity = sceneryDefaults.intensity,
  horizonBlend = sceneryDefaults.horizonBlend,
  globe = sceneryDefaults.globe,
  background = true,
  sky = true,
  hideNightSideFromSpace = false,
  environment = true,
  lightProbe = true,
  capture,
  sunLight = true,
  moon = true,
  stars = true,
  discScale = sceneryDefaults.discScale,
  air,
  hdr,
  renderOrder = 1e9,
  debug,
  onProgress,
  progressLabels,
  children,
}: SceneryProps) => {
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  const sceneCamera = useThree(state => state.camera);

  // What its feature components hand it (see useSceneryFeature).
  const [features, setFeatures] = useState<SceneryFeatures>(NO_FEATURES);
  const setFeature = useCallback<SceneryRegistry['set']>(
    (feature, value) =>
      setFeatures(current =>
        current[feature] === value ? current : { ...current, [feature]: value },
      ),
    [],
  );
  const cutaway = features.cutaway;

  // Where the sky lies on the Earth: the World's frame. Its place is an observer's that gives
  // only a date.
  const world = useWorld();
  const worldRelief = useWorldRelief();
  const geoFrame = world?.frame ?? null;
  const geoPlace = useMemo(
    () => (geoFrame ? geoFrameLocation(geoFrame) : null),
    [geoFrame],
  );
  const located = observer && {
    date: observer.date,
    latitude: observer.latitude ?? geoPlace?.latitude,
    longitude: observer.longitude ?? geoPlace?.longitude,
  };
  // Primitives, so an observer object made each render recomputes nothing.
  const observing = sceneryObserverValid(located);
  const observedAt = observing ? located.date.getTime() : NaN;
  const observedLatitude = observing ? located.latitude : NaN;
  const observedLongitude = observing ? located.longitude : NaN;
  const ephemeris = useMemo(
    () =>
      Number.isFinite(observedAt)
        ? skyEphemeris(
            new Date(observedAt),
            observedLatitude,
            observedLongitude,
          )
        : null,
    [observedAt, observedLatitude, observedLongitude],
  );

  const azimuth =
    ephemeris?.sun.azimuth ?? sun?.azimuth ?? sceneryDefaults.sun.azimuth;
  const elevation =
    ephemeris?.sun.elevation ?? sun?.elevation ?? sceneryDefaults.sun.elevation;
  const sunIntensity = sun?.intensity ?? sceneryDefaults.sun.intensity;
  const sunSize = sun?.size ?? sceneryDefaults.sun.size;
  const sunGlow = sun?.glow ?? sceneryDefaults.sun.glow;
  const sunGlare = sun?.glare ?? sceneryDefaults.sun.glare;
  const sunRays = sun?.rays ?? sceneryDefaults.sun.rays;
  const sunShimmer = sun?.shimmer ?? sceneryDefaults.sun.shimmer;
  const sunTwilight = sun?.twilight ?? sceneryDefaults.sun.twilight;
  const moonOptions: SceneryMoon | null = moon === true ? {} : moon || null;
  const hasMoon = moonOptions !== null;
  const moonDefaults = sceneryDefaults.moon;
  const moonIntensity = moonOptions?.intensity ?? moonDefaults.intensity;
  const moonHex = toHex(moonOptions?.color ?? moonDefaults.color);
  const moonColor = useMemo(() => new Color(moonHex), [moonHex]);
  // The real moon's size: with an observer, as far as it then is.
  const moonSize = moonOptions
    ? (moonOptions.size ??
      (ephemeris ? skyMoonSize(ephemeris.moon.distance) : moonDefaults.size))
    : 0;
  const moonGlow = moonOptions ? (moonOptions.glow ?? moonDefaults.glow) : 0;
  const starsOptions: SceneryStars | null = stars === true ? {} : stars || null;
  const starBrightness = starsOptions
    ? (starsOptions.brightness ?? sceneryDefaults.stars.brightness)
    : 0;
  const starShare = skyStarShare(
    starsOptions?.density ?? sceneryDefaults.stars.density,
  );
  const starLatitude = starsOptions?.latitude ?? sceneryDefaults.stars.latitude;
  const zenith = toHex(colors?.zenith ?? sceneryDefaults.colors.zenith);
  const horizon = toHex(colors?.horizon ?? sceneryDefaults.colors.horizon);
  const ground = toHex(colors?.ground ?? sceneryDefaults.colors.ground);
  const nadir = toHex(colors?.nadir ?? sceneryDefaults.colors.nadir);
  const [upX, upY, upZ] = up ?? DEFAULT_UP;
  // On the Earth (a World's frame, or a stage's), compass north is true north at the frame's
  // origin: its map's grid north turned by the map's convergence there, as the globe's.
  const trueNorth = useMemo((): Vec3 | null => {
    if (!geoFrame || !geoPlace) return null;
    const { rotation } = placeGeoFrame(
      geoFrameAt(geoPlace.longitude, geoPlace.latitude),
      { projection: geoFrame.projection, origin: geoFrame.origin },
    );
    return [-Math.sin(rotation), 0, -Math.cos(rotation)];
  }, [geoFrame, geoPlace]);
  const [northX, northY, northZ] = north ?? trueNorth ?? DEFAULT_NORTH;

  // The subsurface (ScenerySubsurface): its lid's look, and the light below the seabed.
  const voidOptions: ScenerySubsurfaceProps | null = features.void;
  const hasVoid = voidOptions !== null;
  const voidDefaults = sceneryDefaults.subsurface;
  const voidLevel = voidOptions?.level ?? voidDefaults.level;
  const lidOptions = voidOptions?.lid;
  const lidDefaults = voidDefaults.lid;
  const voidLid = toHex(lidOptions?.color ?? lidDefaults.color);
  const voidLidTint = toHex(lidOptions?.tint ?? lidDefaults.tint);
  const voidTintFade = lidOptions?.tintFade ?? lidDefaults.tintFade;
  const voidTransition = voidOptions?.transition ?? voidDefaults.transition;
  const voidReach = lidOptions?.reach ?? lidDefaults.reach;
  const voidLightShape = lidOptions?.falloff ?? lidDefaults.falloff;
  const voidLightFade = lidOptions?.fade ?? lidDefaults.fade;
  const voidLightExponent = lidOptions?.exponent ?? lidDefaults.exponent;
  const voidRockFade = lidOptions?.rockFade ?? lidDefaults.rockFade;
  const subsurfaceEnvironment = voidOptions?.environment;
  // The background drawn at all; the sky in it.
  const drawn = background !== false;
  const skyOn = sky !== false;

  const seaOptions: ScenerySeaProps | null = features.sea;
  const hasSea = seaOptions !== null;
  const seaDefaults = sceneryDefaults.sea;
  const seaLevel = seaOptions?.level ?? seaDefaults.level;
  // With the sky off too: the sky's light is read through it (its haze is not drawn then).
  const airOptions: SceneryAir = air ?? {};
  // What its air leaves out, the enclosing Weather's.
  const weatherAir = useWeather()?.air;
  const airScaleHeight =
    airOptions.scaleHeight ?? sceneryDefaults.air.scaleHeight;
  const airVisibility =
    airOptions.visibility ??
    weatherAir?.visibility ??
    sceneryDefaults.air.visibility;
  const airHaze =
    airOptions.haze ?? weatherAir?.haze ?? sceneryDefaults.air.haze;
  const airHazeHeight =
    airOptions.hazeHeight ??
    weatherAir?.hazeHeight ??
    sceneryDefaults.air.hazeHeight;
  // The air's ground: the sea's surface, or the subsurface's lid.
  const airLevel = hasSea ? seaLevel : hasVoid ? voidLevel : 0;
  // The seabed is the World's relief's ground, flat at its depth where it has no data; none
  // without a shown `GeoRelief` (the subsurface below the water).
  const reliefGround = worldRelief?.ground ?? null;
  const seaDepth = seaOptions?.depth ?? seaDefaults.depth;
  const seaWater = seaOptions?.water ?? true;
  const seabed = !!reliefGround;
  const seabedOpacity = MathUtils.clamp(reliefGround?.fieldOpacity ?? 1, 0, 1);
  const seabedOptions: ReliefSeabed | null = reliefGround?.seabed ?? null;
  const bedDefaults = sceneryDefaults.relief.seabed;
  const bedColor = toHex(seabedOptions?.color ?? bedDefaults.color);
  const bedSpecular = toHex(seabedOptions?.specular ?? bedDefaults.specular);
  const bedShininess = seabedOptions?.shininess ?? bedDefaults.shininess;
  const bedAmbient = seabedOptions?.ambient ?? bedDefaults.ambient;
  const [bedAmbientUp, bedAmbientDown] = bedAmbient || [1, 1];
  const bedDetail =
    seabedOptions?.detail === false
      ? undefined
      : (seabedOptions?.detail ?? bedDefaults.detail);
  // The bakes take the seabed whole, its detail too.
  const bedDetailKey = JSON.stringify(bedDetail ?? null);
  // Its look, or the deprecated deep colour and opacity where it gives none.
  const seaOptics = waterOpticsOf(seaOptions?.optics, seaOptions ?? {});
  const seaOpticsColor = seaOptics.color;
  const seaClarity = seaOptics.clarity;
  // What tints what lies in its water: with none, nothing does.
  const seaTintBy =
    hasSea && seaWater ? (seaOptions?.tintBy ?? 'surface') : 'surface';
  // The scene's fog stands for its water while the camera is in it, unless what lies there is
  // tinted by its own depth.
  const waterFogOn = hasSea && seaWater && seaTintBy !== 'depth';

  const environmentOptions = environment === true ? {} : environment || null;
  const hasEnvironment = environmentOptions !== null;
  const environmentIntensity = environmentOptions?.intensity ?? 1;
  const environmentResolution =
    environmentOptions?.resolution ?? DEFAULT_ENVIRONMENT_RESOLUTION;

  const probeOptions = lightProbe === true ? {} : lightProbe || null;
  const hasProbe = probeOptions !== null;
  const probeIntensity = probeOptions?.intensity ?? 1;

  const [material] = useState(() => {
    // On the World's globe, inside one: what the World places, and the sky, lie on one Earth.
    const scenery = new SceneryMaterial(undefined, world?.globe);
    // The bakes take the define, so they share its program, but not the depth test.
    scenery.defines.SCENERY_AT_FAR = '';
    scenery.depthTest = true;
    scenery.name = 'scenery-sky';
    return scenery;
  });
  // The ground under it, from its World's relief: how deep its sea is, what its clouds rise
  // over. Drawn into the sky's maps, so every material sharing the sky's uniforms reads them.
  const [sceneryGround] = useState(() => new SceneryGround(material.groundMap));
  // What draws itself in the sky (the 3D clouds), for the light: see ScenerySkyOverlay.
  const overlay = useRef<ScenerySkyOverlay | null>(null);
  const registry = useMemo<SceneryRegistry>(
    () => ({
      material,
      set: setFeature,
      view: { sky: true, clouds: false, shadows: false, renderOrder: 0 },
      overlay,
      ground: sceneryGround,
    }),
    [material, setFeature, sceneryGround],
  );
  const [geometry] = useState(createSceneryGeometry);
  const [baker] = useState(() => new SceneryBaker(material));
  // The lid's rock, read through the sky's uniforms (SceneryVoidRock), baked below. A layout
  // effect, as its bake's: when both run again (React's Fast Refresh), every cleanup comes
  // before every setup, so what this lets go is baked again, not after.
  const [voidRock] = useState(() => new SceneryVoidRock(material));
  useLayoutEffect(() => () => voidRock.dispose(), [voidRock]);
  const [voidRockBaked, setVoidRockBaked] = useState(false);
  const [probe] = useState(() => new LightProbe());
  const [lightTarget] = useState(() => new Object3D());
  // The sea's water: never drawn, the sky's sea shares its uniforms.
  const scenerySeaQuality = seaOptions?.quality ?? 'medium';
  const water = useMemo(
    () => (hasSea ? new WaterMaterial({ quality: scenerySeaQuality }) : null),
    [hasSea, scenerySeaQuality],
  );

  useEffect(() => () => water?.dispose(), [water]);

  // For floating children, as in a `Water`: the waves they ride, and their contact foam.
  // Both in the waves' plane, true east and south at the field (scenerySeaPlane), which a
  // projected grid turns from the scene's X and Z; read live, so it follows the frame.
  const wavePlane = useMemo<WaterPlane>(
    () => ({
      east: material.uniforms.uSceneryEast.value,
      north: material.uniforms.uSceneryNorth.value,
    }),
    [material],
  );
  const contacts = useMemo(createWaterContactRegistry, []);

  // In render rather than an effect, so a stage or layer made in this commit compiles with
  // it. A no-op unless a switch changed. The waves' defines likewise, for the sea's layers.
  material.seabedDetail = bedDetail;
  // Under a relief, its tiles are the seabed: the sea's layers draw their own plain.
  material.seaReliefBed = !!worldRelief?.present;
  material.sea = hasSea;
  // With a sea, the subsurface lies below its seabed.
  material.void = hasVoid || hasSea;
  // Its tint's, Fresnel, glitter and whitecaps' life defines (WaterMaterial.tintBy, fresnelPower,
  // sparkle, foamLife), so here too, before the switches are read.
  if (water) {
    water.tintBy = seaOptions?.tintBy ?? 'surface';
    water.fresnelPower = seaOptions?.fresnelPower ?? null;
    water.sparkle = seaOptions?.sparkle ?? null;
    water.foamLife = seaOptions?.foamLife ?? null;
  }
  if (water) material.linkWater(water);
  // What a stage and its relief compile with from the sky, as a key (ScenerySeaState).
  const definesKey = JSON.stringify(scenerySeaDefines(material));

  // The background's layers over the sky, each with only the switches it needs.
  const voidLayer = useSceneryLayerMaterial(
    material,
    'void',
    hasVoid || hasSea,
  );
  const seaLayer = useSceneryLayerMaterial(material, 'sea', hasSea);
  const waterLayer = useSceneryLayerMaterial(material, 'water', hasSea);
  const skyMesh = useRef<Mesh>(null);
  const voidMesh = useRef<Mesh>(null);
  const seaMesh = useRef<Mesh>(null);
  const waterMesh = useRef<Mesh>(null);
  // Where the camera is, for which layers can show there (sceneryLayersShown).
  const cutawayWater = cutaway?.water ?? 0;
  const layerView = useCallback(
    (
      height: number,
      voidOpen: boolean,
      wet = material.seaWater,
    ): SceneryLayerView => ({
      height,
      sea: material.sea
        ? {
            level: material.seaLevel,
            depth: material.seaDepth,
            water: wet,
            buried: material.seaBuried,
            trench: material.seaTrench,
          }
        : null,
      void: material.void
        ? { level: material.voidLevel, transition: material.voidTransition }
        : null,
      cutawayWater,
      voidOpen,
    }),
    [material, cutawayWater],
  );

  useEffect(
    () => () => {
      // Let go once their programs have linked (`releaseMaterial`): a Scenery mounted again
      // in their place takes them over rather than compiling them anew.
      releaseMaterial(gl, material);
      geometry.dispose();
      baker.dispose(m => releaseMaterial(gl, m));
      sceneryGround.dispose(m => releaseMaterial(gl, m));
    },
    [gl, material, geometry, baker, sceneryGround],
  );

  // The ground from the World's relief, drawn once its program is compiled (in a scene of its
  // own, without lights: see precompile), and the scene's while this is mounted: from the tiles
  // of its relief store (the data tiles), in this renderer's slots.
  const reliefStore = useTileStore<TileStore<DataTile>>(RELIEF_TILES);
  const groundTiles = useMemo(
    () =>
      reliefStore
        ? reliefGroundTiles(reliefStore, reliefStoreSlots(reliefStore, gl))
        : null,
    [reliefStore, gl],
  );
  useEffect(() => {
    sceneryGround.setTiles(groundTiles);
  }, [sceneryGround, groundTiles]);
  const [groundReady, setGroundReady] = useState(false);
  useLayoutEffect(() => {
    const pending = precompile(
      gl,
      sceneryGround.generator,
      sceneCamera,
      GROUND_SCENE,
      'offscreen',
      { priority: PRECOMPILE_PRIORITY.background },
    );
    if (!pending) {
      setGroundReady(true);
      return;
    }
    let current = true;
    pending.then(() => {
      if (current) setGroundReady(true);
    });
    return () => {
      current = false;
    };
  }, [gl, sceneryGround, sceneCamera]);
  useEffect(() => {
    setSceneGroundMap(scene, sceneryGround.map, sceneryGround);
    return () => setSceneGroundMap(scene, null, sceneryGround);
  }, [scene, sceneryGround]);
  // Gone, it hides nothing on either side of the ground (SceneryBelowGround).
  useEffect(
    () => () => {
      for (const group of sceneryGroundSides(scene).keys())
        group.visible = true;
    },
    [scene],
  );

  // What the sky reports to `onProgress`: its compiles and its stages' relief tiles.
  const reportRef = useRef(onProgress);
  const labelsRef = useRef(progressLabels);
  useEffect(() => {
    reportRef.current = onProgress;
    labelsRef.current = progressLabels;
  });
  const [progress] = useState(() =>
    createSceneryProgress(
      report => reportRef.current?.(report),
      () => ({ ...SCENERY_PROGRESS_LABELS, ...labelsRef.current }),
    ),
  );
  // Told again on mounting: a remount (React's strict mode) follows a report of none.
  useEffect(() => {
    progress.emit();
    return () => progress.close();
  }, [progress]);

  // The lid's rock, baked once its program compiles.
  useLayoutEffect(() => {
    let current = true;
    voidRock.bake(gl, progress.compiles.track()).then(baked => {
      if (current) setVoidRockBaked(baked);
    });
    return () => {
      current = false;
      setVoidRockBaked(false);
    };
  }, [voidRock, gl, progress]);

  // The sun everything reads: the sky's, or with no sky a steady one in its place, the same at any
  // time of day, from its bearing, its elevation held within the subsurface light's
  // `elevationRange` (`sky`): the light above the seabed, the sky's uniforms (the seas'
  // reflections and glint, the shading from space), `useScenery`.
  const sunElevation = skyOn
    ? elevation
    : scenerySubsurfaceLightPosition(azimuth, elevation, {
        ...voidOptions?.light,
        followSun: true,
      }).elevation;
  const state = useMemo<SceneryState>(() => {
    const frame = {
      up: [upX, upY, upZ] as Vec3,
      north: [northX, northY, northZ] as Vec3,
    };
    const sunDirection = new Vector3().fromArray(
      directionFromCompass(azimuth, sunElevation, frame),
    );
    const observed = ephemeris?.moon;
    return {
      sunDirection,
      sunColor: skySunColor(sunElevation),
      daylight: skyDaylight(sunElevation),
      twilight: skyTwilight(sunElevation),
      moonDirection: observed
        ? new Vector3().fromArray(
            directionFromCompass(observed.azimuth, observed.elevation, frame),
          )
        : sunDirection.clone().negate(),
      moonlight:
        skyMoonlight(sunElevation) * (observed ? skyMoonShine(observed) : 1),
      moonPhase: observed?.illumination ?? 1,
      // Opposite the sun without an observer.
      moonElevation: observed ? observed.elevation : -sunElevation,
    };
  }, [azimuth, sunElevation, ephemeris, upX, upY, upZ, northX, northY, northZ]);
  const moonShine = ephemeris ? skyMoonShine(ephemeris.moon) : 1;
  // Its light through the air: dimmer as it nears the horizon, in its own colour (seen by
  // night eyes, as the sky's glow about it).
  const moonLightColor = useMemo(
    () => skyMoonColor(moonColor, state.moonElevation),
    [moonColor, state.moonElevation],
  );

  // One directional light, so nothing recompiles at dusk: the sun's fades out by
  // twilight, and only then does the moon's fade in.
  const byMoon = moonOptions !== null && state.daylight <= 0;
  const lightDirection = byMoon ? state.moonDirection : state.sunDirection;
  const lightColor = byMoon ? moonLightColor : state.sunColor;
  const lightIntensity = byMoon
    ? moonIntensity * state.moonlight
    : sunIntensity * state.daylight;

  // Below the seabed, a steady light in place of the sun's and the moon's.
  const subsurfaceLight = voidOptions?.light;
  const subsurfaceDefaults = voidDefaults.light;
  const { azimuth: subsurfaceAzimuth, elevation: subsurfaceElevation } =
    scenerySubsurfaceLightPosition(azimuth, elevation, subsurfaceLight);
  const subsurfaceDirection = useMemo(
    () =>
      new Vector3().fromArray(
        directionFromCompass(subsurfaceAzimuth, subsurfaceElevation, {
          up: [upX, upY, upZ],
          north: [northX, northY, northZ],
        }),
      ),
    [
      subsurfaceAzimuth,
      subsurfaceElevation,
      upX,
      upY,
      upZ,
      northX,
      northY,
      northZ,
    ],
  );
  const subsurfaceHex = toHex(
    subsurfaceLight?.color ?? subsurfaceDefaults.color,
  );
  const subsurfaceColor = useMemo(
    () => new Color(subsurfaceHex),
    [subsurfaceHex],
  );
  const subsurfaceIntensity = subsurfaceLight?.intensity ?? sunIntensity;
  const subsurfaceTransition = Math.max(
    subsurfaceLight?.transition ?? subsurfaceDefaults.transition,
    0,
  );
  // The light above the seabed: the sky's, or with no sky the steady sun's (`sunElevation`), in the
  // subsurface light's colour and intensity, as for data at any time of day.
  const aboveColor = skyOn ? lightColor : subsurfaceColor;
  const aboveIntensity = skyOn ? lightIntensity : subsurfaceIntensity;
  // The subsurface's lid is raked by a light level at the subsurface light's bearing, so a relief's
  // underside shows its shape.
  const voidLightDirection = useMemo(
    () =>
      new Vector3().fromArray(
        directionFromCompass(subsurfaceAzimuth, VOID_LIGHT_ELEVATION, {
          up: [upX, upY, upZ],
          north: [northX, northY, northZ],
        }),
      ),
    [subsurfaceAzimuth, upX, upY, upZ, northX, northY, northZ],
  );
  useLayoutEffect(() => {
    material.setVoidLight(voidLightDirection);
  }, [material, voidLightDirection]);
  const light = useRef<DirectionalLight>(null);
  // 0 the sky's light, 1 the subsurface's; null until the first frame, which takes the zone's.
  const subsurfaceShare = useRef<number | null>(null);

  // The subsurface's fog (ScenerySubsurfaceProps.fog), with a sea's too: a claim on the scene's shared
  // fog (SceneFog), below a medium's (a zone stack's water or rock about the camera). Held
  // while it is on, as installing or removing a scene's fog recompiles every program; set
  // under the seabed (each frame), cleared over it.
  const fogGiven = voidOptions?.fog;
  const fogOptions = typeof fogGiven === 'object' ? fogGiven : undefined;
  const voidFogOn = (hasVoid || hasSea) && fogGiven !== false;
  const voidFogColorHex = toHex(fogOptions?.color ?? voidDefaults.fog.color);
  const voidFogStart = fogOptions?.start ?? voidDefaults.fog.start;
  const voidFogEnd = fogOptions?.end ?? voidDefaults.fog.end;
  const [voidFogColor] = useState(() => new Color());
  useLayoutEffect(() => {
    voidFogColor.set(voidFogColorHex);
  }, [voidFogColor, voidFogColorHex]);
  const voidFog = useRef<SceneFogClaim | null>(null);
  useLayoutEffect(() => {
    if (!voidFogOn) return;
    const claim = SceneFog.of(scene).claim(SCENE_FOG_PRIORITY.void);
    voidFog.current = claim;
    return () => {
      claim.release();
      voidFog.current = null;
      material.backgroundFogged = true;
    };
  }, [scene, voidFogOn, material]);
  // The water's fog, from in it (WaterTintBy 'surface'): a claim on the same shared fog, likewise.
  const waterFog = useRef<SceneFogClaim | null>(null);
  const [waterFogColor] = useState(() => new Color());
  useLayoutEffect(() => {
    if (!waterFogOn) return;
    const claim = SceneFog.of(scene).claim(SCENE_FOG_PRIORITY.water);
    waterFog.current = claim;
    return () => {
      claim.release();
      waterFog.current = null;
      material.backgroundFogged = true;
    };
  }, [scene, waterFogOn, material]);
  // The subsurface's eye adaptation (ScenerySubsurfaceProps.adaptation), in seconds, 0 for at once: its
  // light reaching out (spread) and brightening. How far each has come since the camera went
  // under the seabed, 0 to 1: all the way at first.
  const adaptationGiven = voidOptions?.adaptation;
  const adaptationOptions =
    typeof adaptationGiven === 'object' ? adaptationGiven : undefined;
  const voidSpreadTime =
    adaptationGiven === false
      ? 0
      : Math.max(
          adaptationOptions?.spread ?? voidDefaults.adaptation.spread,
          0,
        );
  const voidBrightenTime =
    adaptationGiven === false
      ? 0
      : Math.max(
          adaptationOptions?.brighten ?? voidDefaults.adaptation.brighten,
          0,
        );
  const voidSpread = useRef(1);
  const voidBrighten = useRef(1);

  // Whether what the sky draws is compiled; until then none of it is drawn, and whatever is
  // behind the scene shows (its `scene.background`, or the canvas' clear colour).
  const [ready, setReady] = useState(false);
  // The lid's rock once baked; even until then.
  useLayoutEffect(() => {
    material.voidRock = voidRockBaked;
  }, [material, voidRockBaked]);
  // Stages hand over their parts, compiled with the sky's own (see ScenerySeaState.stage), and
  // are told when theirs are: the sky is drawn without waiting for them.
  const stages = useRef(
    new Map<Object3D, ((compiled: boolean) => void) | undefined>(),
  );
  const [stageVersion, setStageVersion] = useState(0);
  const addStage = useCallback(
    (object: Object3D, onCompiled?: (compiled: boolean) => void) => {
      stages.current.set(object, onCompiled);
      setStageVersion(version => version + 1);
      return () => {
        stages.current.delete(object);
        setStageVersion(version => version + 1);
      };
    },
    [],
  );

  // The relief's heights where its tiles are in, for what reads the ground: the World's; outside
  // one there is no relief, and none answers.
  const ownReliefHeights = useMemo(() => new WorldReliefHeights(null), []);
  const reliefHeights = worldRelief?.heights ?? ownReliefHeights;

  // The waves floating children ride (wavePlane above) shoal and break by the depth there, as
  // the drawn ones do by the scene's ground (its map is the GPU's alone): the relief's ground
  // under them where its tiles are in, else the sea's own depth.
  const sampler = useMemo(() => {
    if (!water || !seaWater) return null;
    const point = new Vector3();
    const at = { latitude: 0, longitude: 0 };
    // The still water's depth under a world point on the sea.
    const depthUnder = (sea: Vector3) => {
      const earth = material.globe;
      if (!earth.frame) return seaDepth;
      earth.geographic(sea, at);
      const height = reliefHeights.heightAt(at.longitude, at.latitude);
      return height == null ? seaDepth : Math.max(-height, 0);
    };
    const depthAt = (x: number, z: number) =>
      depthUnder(point.set(x, seaLevel, z));
    // Anywhere on the globe, in the charts the sea is drawn in: what floating objects placed
    // far off ride (useBuoyancy).
    return Object.assign(
      createWaterSampler(water, seaLevel, wavePlane, depthAt),
      chartedSeaHeights({
        globe: material.globe,
        charts: material.seaCharts,
        heightAt: (x, z, depth) => water.waveHeightAt(x, z, depth),
        depthAt: depthUnder,
      }),
    );
  }, [water, seaWater, seaLevel, seaDepth, wavePlane, material, reliefHeights]);

  const seaContext = useMemo<ScenerySeaState | null>(
    () =>
      water
        ? {
            material,
            renderOrder,
            level: seaLevel,
            depth: seaDepth,
            water: seaWater,
            seabed: seabed,
            seabedOpacity: seabedOpacity,
            definesKey,
            visible: drawn,
            ready,
            stage: addStage,
            reliefHeights,
          }
        : null,
    [
      water,
      material,
      renderOrder,
      seaLevel,
      seaDepth,
      seaWater,
      seabed,
      seabedOpacity,
      definesKey,
      drawn,
      ready,
      addStage,
      reliefHeights,
    ],
  );
  // The World's relief is shaded with this sky's sea.
  const provideScenery = worldRelief?.provideScenery;
  useLayoutEffect(
    () =>
      seaContext && provideScenery ? provideScenery(seaContext) : undefined,
    [seaContext, provideScenery],
  );

  // Made with the sea's water; the seabed's detail, which it does not draw, leaves it be.
  const surfaceLayer = useMemo(
    () => (water ? createSceneryLayerMaterial(material, 'surface') : null),
    [water, material],
  );
  const surfaceMesh = useRef<Mesh>(null);

  useEffect(
    () => () => {
      if (surfaceLayer) releaseMaterial(gl, surfaceLayer);
    },
    [gl, surfaceLayer],
  );

  const dirty = useRef(true);
  // The version of what draws itself in the sky (overlay) the bakes were last due for.
  const overlayVersion = useRef(-1);
  // The subsurface's bakes owe nothing to the sky: they are due only when their own inputs change.
  const subsurfaceDirty = useRef(true);
  // The zones whose environment and light probe are due a bake; each zone's coefficients.
  const stale = useRef({
    environment: new Set<SceneryZone>(),
    probe: new Set<SceneryZone>(),
  });
  const zoneProbes = useRef<Partial<Record<SceneryZone, SphericalHarmonics3>>>(
    {},
  );
  const appliedProbe = useRef<SceneryZone | null>(null);
  // The zone whose bakes light the scene this frame.
  const zoneLit = useRef<SceneryZone>('air');
  const [schedule] = useState(() => new SceneryBakeSchedule());
  // One readback at a time: they are slow to come back, and piled up they stall.
  const probeBusy = useRef(false);
  // A bake's stages, one a frame: a zone's film (with the clouds' cube), its prefilter, its
  // probe. Together in one frame, on top of a full frame, they put 30–38 ms of GPU into frames
  // in a row, and the browser stood still 80–150 ms to catch up (RTX A1000, 2026-11-18).
  const bakeStages = useRef<
    { zone: SceneryZone; stage: 'film' | 'prefilter' | 'probe' }[]
  >([]);
  // The zones whose probe was left out of their last round while the sky kept changing: every
  // other round, as the scene's probe eases toward each anyway.
  const probeSkipped = useRef(new Set<SceneryZone>());
  const captureInterval = capture?.interval ?? DEFAULT_CAPTURE_INTERVAL;
  const captureMaxWait = capture?.maxWait ?? DEFAULT_CAPTURE_MAX_WAIT;

  const subsurfaceMap = subsurfaceEnvironment?.map ?? null;
  // The backdrop and the panels: the light is not baked.
  const panelsKey = JSON.stringify(
    subsurfaceMap
      ? null
      : [
          subsurfaceEnvironment?.intensity,
          subsurfaceEnvironment?.colors,
          subsurfaceEnvironment?.panels,
        ],
  );
  useLayoutEffect(() => {
    baker.setSubsurface(
      subsurfaceMap
        ? { map: subsurfaceMap }
        : { light: scenerySubsurfaceColors(subsurfaceEnvironment) },
    );
    subsurfaceDirty.current = true;
    // `environment` is an inline object: compared by value, as `panelsKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baker, material, subsurfaceMap, panelsKey]);

  // The subsurface's panels turn with the frame; what is baked, with the environment.
  useEffect(() => {
    subsurfaceDirty.current = true;
  }, [
    upX,
    upY,
    upZ,
    northX,
    northY,
    northZ,
    hasEnvironment,
    hasProbe,
    environmentResolution,
  ]);

  // Its program is small and compiles on its own, so the scene is lit within moments.
  const [bakeReady, setBakeReady] = useState(false);
  useLayoutEffect(() => {
    const pending = baker.precompile(
      gl,
      hasEnvironment ? environmentResolution : null,
      progress.compiles.track,
    );
    if (!pending) {
      setBakeReady(true);
      return;
    }
    let current = true;
    setBakeReady(false);
    pending.then(() => {
      if (current) setBakeReady(true);
    });
    return () => {
      current = false;
    };
  }, [gl, baker, hasEnvironment, environmentResolution, progress]);

  useLayoutEffect(() => {
    material.setFrame({
      up: [upX, upY, upZ],
      north: [northX, northY, northZ],
    });
    material.sunDirection = state.sunDirection;
    material.sunColor = state.sunColor;
    material.daylight = state.daylight;
    material.twilight = state.twilight;
    material.moonlight = state.moonlight;
    material.sunSize = sunSize * discScale;
    material.sunGlow = sunGlow;
    material.sunTwilight = sunTwilight;
    material.sunGlare = sunGlare;
    material.sunRays = sunRays;
    material.moonDirection = state.moonDirection;
    material.moonColor = moonColor;
    material.moonSize = moonSize * discScale;
    material.moonGlow = moonGlow;
    material.moonPhase = state.moonPhase;
    // Only an observer's moon can be up by day; the one opposite the sun never is.
    material.moonDay = ephemeris && hasMoon ? 1 : 0;
    material.night = 1 - state.daylight;
    material.setStars(starBrightness, starShare);
    const compass = {
      up: [upX, upY, upZ] as Vec3,
      north: [northX, northY, northZ] as Vec3,
    };
    material.setStarFrame(
      Number.isFinite(observedAt)
        ? skyCelestialFrame(
            new Date(observedAt),
            observedLatitude,
            observedLongitude,
            compass,
          )
        : skyStarFrame(azimuth, elevation, starLatitude, compass),
    );
    material.observed = !!ephemeris && starBrightness > 0;
    if (ephemeris) {
      material.setPlanets(
        ephemeris.planets.map(planet => ({
          direction: directionFromCompass(
            planet.azimuth,
            planet.elevation,
            compass,
          ),
          magnitude: planet.magnitude,
        })),
      );
    }
    material.setAir(
      airLevel,
      airScaleHeight,
      airVisibility,
      airHaze,
      airHazeHeight,
    );
    material.sky = skyOn;
    material.zenithColor = zenith;
    material.horizonColor = horizon;
    material.groundColor = ground;
    material.nadirColor = nadir;
    material.horizonBlend = horizonBlend;
    material.intensity = intensity;
    dirty.current = true;
  }, [
    material,
    state,
    upX,
    upY,
    upZ,
    northX,
    northY,
    northZ,
    sunSize,
    sunGlow,
    sunTwilight,
    sunGlare,
    sunRays,
    moonColor,
    moonSize,
    moonGlow,
    discScale,
    starBrightness,
    starShare,
    starLatitude,
    azimuth,
    elevation,
    ephemeris,
    hasMoon,
    observedAt,
    observedLatitude,
    observedLongitude,
    airLevel,
    airScaleHeight,
    airVisibility,
    airHaze,
    airHazeHeight,
    skyOn,
    zenith,
    horizon,
    ground,
    nadir,
    horizonBlend,
    intensity,
  ]);

  useLayoutEffect(() => {
    material.void = hasVoid || hasSea;
    material.voidLevel = hasSea ? seaLevel - seaDepth : voidLevel;
    material.voidLidColor = voidLid;
    material.voidLidTintColor = voidLidTint;
    material.voidTintFade = voidTintFade;
    material.voidTransition = voidTransition;
    material.voidReach = voidReach;
    material.voidLightShape = voidLightShape;
    material.voidLightFade = voidLightFade;
    material.voidLightExponent = voidLightExponent;
    material.voidRockFade = voidRockFade;
    dirty.current = true;
  }, [
    material,
    hasVoid,
    hasSea,
    seaLevel,
    seaDepth,
    voidLevel,
    voidLid,
    voidLidTint,
    voidTintFade,
    voidTransition,
    voidReach,
    voidLightShape,
    voidLightFade,
    voidLightExponent,
    voidRockFade,
  ]);

  // Not baked: the bakes keep a level horizon. Inside a World, the World's `globe` says.
  const inWorld = world !== null;
  useLayoutEffect(() => {
    if (!inWorld) material.globeEnabled = globe;
  }, [material, globe, inWorld]);

  // Without a World, the sky's own globe lies on the Earth where a stage says (a World sets
  // its own globe's frame).
  useLayoutEffect(() => {
    if (inWorld || !geoFrame) return;
    material.globe.setFrame(geoFrame);
    return () => material.globe.setFrame(null);
  }, [material, geoFrame, inWorld]);

  useLayoutEffect(() => {
    if (water) material.linkWater(water);
    material.sea = water !== null;
    material.seaLevel = seaLevel;
    material.seaDepth = seaDepth;
    material.seabedColor = bedColor;
    material.seabedSpecular = bedSpecular;
    material.seabedShininess = bedShininess;
    material.seabedAmbient = [bedAmbientUp, bedAmbientDown];
    // A dry seabed is lit as if no water lay over it.
    material.seaOptics = seaWater
      ? { color: seaOpticsColor, clarity: seaClarity }
      : null;
    material.seaWater = seaWater;
    dirty.current = true;
  }, [
    material,
    water,
    seaLevel,
    seaDepth,
    bedColor,
    bedSpecular,
    bedShininess,
    bedAmbientUp,
    bedAmbientDown,
    seaOpticsColor,
    seaClarity,
    seaWater,
    bedDetailKey,
  ]);
  // Uniforms the bakes never read (scenery-bake-fragment.glsl takes the seabed whole): the
  // seabed off, or a see-through one, bakes nothing again.
  useLayoutEffect(() => {
    material.seabed = seabed;
    material.seabedOpacity = seabedOpacity;
  }, [material, seabed, seabedOpacity]);

  // Its own wind and swells where given, the enclosing Weather's for what it leaves out: in
  // the wave plane, true east and south, as the default compass frame's X and Z.
  const {
    windSpeed: seaWindSpeed,
    windDirection: seaWindDirection,
    gusts: seaGusts,
    swells: seaSwells,
  } = useWeatherWind(
    seaOptions?.windSpeed,
    seaOptions?.windDirection,
    seaOptions?.gusts,
    seaOptions?.swells,
  );
  // Leaving its waves to the weather, it draws the weather's sea.
  useWeatherWaves(water, {
    windSpeed: seaOptions?.windSpeed,
    windDirection: seaOptions?.windDirection,
    swells: seaOptions?.swells,
    amplitude: seaOptions?.amplitude,
    waveTuning: seaOptions?.waveTuning,
  });

  // Every render: the props are an inline object, and applying them is cheap.
  useLayoutEffect(() => {
    if (!water || !seaOptions) return;
    applyWaterSettings(water, {
      ...seaOptions,
      windSpeed: seaWindSpeed,
      windDirection: seaWindDirection,
      gusts: seaGusts,
      swells: seaSwells,
    });
  });

  // The bakes see the water too, but an inline object is new every render.
  const waterKey = seaOptions
    ? JSON.stringify({
        ...seaOptions,
        windSpeed: seaWindSpeed,
        windDirection: seaWindDirection,
      })
    : '';
  useEffect(() => {
    dirty.current = true;
  }, [waterKey]);

  // The glint's colour is set each frame, with the light the sky's clouds let through.
  // A low sun lays a broad glitter path.
  const glintSpread = SKY_TWILIGHT_GLINT_SPREAD * state.twilight * sunTwilight;
  useLayoutEffect(() => {
    if (!water) return;
    water.sunDirection = lightDirection;
    water.sunGlintSpread = glintSpread;
  }, [water, lightDirection, glintSpread]);

  // The sky the scene's other seas reflect (a `Water`'s, a `ZoneStack`'s: sceneSky),
  // written each frame as its own sea's.
  const [publishedSky] = useState(() => ({
    direction: new Vector3(),
    color: new Color(),
    glintSpread: 0,
  }));
  const skySource = useRef<SceneSkySource | null>(null);
  useLayoutEffect(() => {
    const shared = sceneSky(scene);
    const source = shared.claim(material);
    source.sun = publishedSky;
    skySource.current = source;
    return () => {
      shared.release(material);
      skySource.current = null;
    };
  }, [scene, material, publishedSky]);

  useEffect(() => {
    dirty.current = true;
  }, [
    hasEnvironment,
    hasProbe,
    environmentResolution,
    sunLight,
    lightIntensity,
    lightColor,
    probeIntensity,
  ]);

  // Hand back whatever environment the host had before.
  useEffect(() => {
    if (!hasEnvironment) return;
    const previous = scene.environment;
    const previousIntensity = scene.environmentIntensity;
    return () => {
      scene.environment = previous;
      scene.environmentIntensity = previousIntensity;
    };
  }, [scene, hasEnvironment]);

  // Not a bake: the bakes override it.
  const debugTint = debug?.tint === true;
  useLayoutEffect(() => {
    material.debugTint = debugTint;
  }, [material, debugTint]);

  const environmentCube = useCallback(
    () => baker.cubeOf(zoneLit.current),
    [baker],
  );

  // After the effects above set the defines: anything new compiles in the background, nothing
  // of the sky drawn meanwhile. The bakes have their own small program (baker.precompile).
  const own = useRef<Group>(null);
  const compiling = useRef('');
  useLayoutEffect(() => {
    const group = own.current;
    if (!group) return;
    const layers = [voidLayer, seaLayer, waterLayer, surfaceLayer];
    const key = [
      JSON.stringify(material.defines),
      JSON.stringify(material.switches),
      layers.map(layer => layer?.uuid ?? '').join(','),
      surfaceLayer !== null && seaWater,
      stageVersion,
      sunLight,
      hasProbe,
    ].join('|');
    if (key === compiling.current) return;
    compiling.current = key;
    // The air's colours first: the relief's, the sea's and the clouds' haze read them, so
    // they are drawn before anything that does (SkyAirColors.ready).
    const airColors = material.airColors;
    const airWait = precompile(
      gl,
      airColors.mesh,
      sceneCamera,
      airColors.scene,
      'offscreen',
      {
        priority: PRECOMPILE_PRIORITY.first,
        onProgress: progress.compiles.track(),
      },
    );
    if (airWait)
      airWait.then(() => {
        airColors.ready = true;
      });
    else airColors.ready = true;
    // Of the background's layers, those the camera's zone draws first, the others after them.
    const now = sceneryLayersShown(
      layerView(material.heightOf(sceneCamera.position), false),
    );
    const soon = (root: Object3D) => {
      const layer = root.userData.sceneryLayer as
        | keyof ReturnType<typeof sceneryLayersShown>
        | undefined;
      return layer === undefined || now[layer];
    };
    const compileRoot = (root: Object3D) =>
      precompile(gl, root, sceneCamera, scene, 'scene', {
        priority: soon(root)
          ? PRECOMPILE_PRIORITY.background
          : PRECOMPILE_PRIORITY.later,
        onProgress: progress.compiles.track(),
      });
    const shown = group.children.map(compileRoot).filter(wait => wait !== null);
    if (airWait) shown.push(airWait);
    setReady(shown.length === 0);
    if (shown.length > 0)
      Promise.all(shown).then(() => {
        if (compiling.current === key) setReady(true);
      });
    // Each stage's parts on their own: one that needs a new program (a relief's, as its layers
    // change) is not drawn until it has it, while the sky goes on being drawn (until
    // 2026-12-17 it went dark meanwhile, 13 s for a relief's).
    for (const [root, onCompiled] of stages.current) {
      const wait = compileRoot(root);
      onCompiled?.(wait === null);
      if (wait)
        wait.then(() => {
          if (compiling.current === key) onCompiled?.(true);
        });
    }
    // The defines are read from the material: the props that set them are deps too.
  }, [
    gl,
    scene,
    sceneCamera,
    material,
    voidLayer,
    seaLayer,
    waterLayer,
    surfaceLayer,
    layerView,
    seaWater,
    stageVersion,
    sunLight,
    hasProbe,
    water,
    hasVoid,
    hasSea,
    definesKey,
    progress,
  ]);

  // The scene's water (sceneWaterBody), for what lies in the sea wherever it is in the tree:
  // the sea's level along up, its seabed's depth, its look and the daylight. Everywhere: the
  // sea has no edge. Let go of when the Scenery goes.
  useEffect(() => {
    const sceneWater = sceneWaterBody(scene);
    return () => sceneWater.release(material);
  }, [scene, material]);
  // Before the first frame draws them, so what lies in it compiles as it is to be drawn.
  useLayoutEffect(() => {
    sceneWaterBody(scene).tintBy = seaTintBy;
  }, [scene, seaTintBy]);

  // Where the camera is under this Scenery (the camera site's, `CAMERA_PROBE_ORDER.scenery`): its
  // height and altitude over the sea; the ground of the relief this sky shades under it, and
  // from that whether it is in the ground (the subsurface's lid over it) or in a trench; and its
  // sea's water. The latest closure, as it reads this render's relief (sceneryGroundOf).
  const sceneryProbeLatest = useRef<CameraProbe | null>(null);
  useLayoutEffect(() => {
    sceneryProbeLatest.current = site => {
      const height = material.heightOf(site.position);
      const level = material.seaLevel;
      site.height = height;
      site.seaLevel = level;
      site.altitude = height - level;
      const under = sceneryGroundOf(site);
      const bed = level - material.seaDepth;
      // Under the relief's ground (the camera site's, as the relief has it) above the sea's own
      // seabed, as from inside rock: below the sea or in land above it.
      site.buried =
        material.sea && under !== null && site.underground && height > bed;
      // Over the relief's ground below the sea's own seabed, as in a trench: in the water, or
      // over a dry sea's bed in the air.
      site.trench =
        material.sea && under !== null && !site.underground && height <= bed;
      site.lid = sceneryLidOverCamera(height, {
        sea: material.sea,
        seaLevel: level,
        seaDepth: material.seaDepth,
        seaGround: under,
      });
      // Its sea has no edge: under it, over the ground (or the seabed) under it, is in it.
      if (material.sea && material.seaWater) {
        const floor = under ?? bed;
        reportCameraWater(site, {
          depth: level - height,
          over: true,
          inside: height < level && height > floor,
          owner: material,
          endless: true,
        });
      }
    };
  });
  // The relief's ground under the camera, while the relief this sky shades is drawn.
  const sceneryGroundOf = (site: CameraSite) =>
    worldRelief?.present && worldRelief.scenery === seaContext
      ? site.ground
      : null;
  const sceneryProbe = useCallback<CameraProbe>(
    (site, probeCamera) => sceneryProbeLatest.current?.(site, probeCamera),
    [],
  );
  const cameraSite = useCameraProbe(sceneryProbe, CAMERA_PROBE_ORDER.scenery);

  // Bakes run here so several prop changes in one frame cost one bake.
  const step = useWeatherStep();
  // The frame's values handed on, kept: nothing made a frame.
  const frameKept = useMemo(
    () => ({
      up: [0, 1, 0] as Vec3,
      optics: { color: seaOpticsColor, clarity: seaClarity },
      contacts: {} as WaterContactUpload,
      // The cutaway as the sky's shaders have it, for what lies in the water: its own vectors.
      cutaway: {
        anchor: material.uniforms.uScenerySeaCutawayAnchor.value as Vector3,
        heading: material.uniforms.uScenerySeaCutawayHeading.value as Vector3,
        shape: material.uniforms.uScenerySeaCutawayShape.value as Vector3,
        waveA: material.uniforms.uScenerySeaCutawayWaveA.value as Vector3,
        waveB: material.uniforms.uScenerySeaCutawayWaveB.value as Vector3,
        water: 0,
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set each frame
    [],
  );
  // Its waves for this frame, baked once the layers shown are known (useFrame, below), in the
  // chart every pixel takes: the whitecaps' life about the camera (none while a line where two
  // meet is in view), ahead of it the way it looks.
  const bakeWaves = (camera: Camera) => {
    if (!water) return;
    const charts = material.seaCharts;
    let foamAt: Vector2 | null = null;
    let foamAhead: Vector2 | null = null;
    if ((charts.uniforms.uWaterChartOnly.value as number) >= 0) {
      const earth = material.globe;
      const stillUp = earth.upAt(camera.position, foamUp);
      const still = foamPoint
        .copy(stillUp)
        .multiplyScalar(-earth.altitude(camera.position))
        .add(camera.position);
      const chart = charts.chartAt(still).chart;
      foamAt = charts.coords(chart, still, foamCoords);
      const look = camera.getWorldDirection(foamLook);
      look.addScaledVector(stillUp, -look.dot(stillUp));
      const on = charts.coords(
        chart,
        look.multiplyScalar(FOAM_AHEAD_STEP).add(still),
        foamAheadCoords,
      );
      foamAhead = on.sub(foamAt).divideScalar(FOAM_AHEAD_STEP);
    }
    water.renderWaves(
      gl,
      camera,
      material.heightOf(camera.position) - material.seaLevel,
      foamAt,
      foamAhead,
    );
  };
  useFrame(({ camera }, delta) => {
    const sceneWater = sceneWaterBody(scene);
    const seaUp = material.up;
    const seaUpTuple = frameKept.up;
    seaUpTuple[0] = seaUp.x;
    seaUpTuple[1] = seaUp.y;
    seaUpTuple[2] = seaUp.z;
    sceneWater.up = seaUpTuple;
    sceneWater.level = material.seaLevel;
    sceneWater.depth = material.seaDepth;
    sceneWater.daylight = material.daylight;
    sceneWater.extent = null;
    sceneWater.section = null;
    sceneWater.setGlobe(material.globe.uniforms);
    sceneWater.intensity = material.intensity;
    const optics = frameKept.optics;
    optics.color = seaOpticsColor;
    optics.clarity = seaClarity;
    sceneWater.optics = water && seaWater ? optics : null;
    if (sceneWater.owner !== material) {
      sceneWater.setBed(null);
      sceneWater.owner = material;
    }
    // The scene's water where another sea is drawn too: a `Water`'s is where it has none.
    sceneWater.held = water !== null && seaWater;
    sceneWater.tintBy = seaTintBy;
    // Its ground: drawn as it comes in and asked for about the camera as it moves; the sea's
    // seabed where it covers. While the background is not drawn it holds where it was, nothing
    // asked for: a hidden sky costs no relief tiles (an endless `Water` beside it, which takes
    // the scene's ground, shoals by it as it was).
    if (groundReady && drawn)
      sceneryGround.update(gl, material.globe, camera.position);
    sceneWater.setGround(sceneryGround.map, 1, material.seaLevel);
    // The waves at the enclosing Weather's pace.
    const waveStep = step(delta);
    // Its waves on the weather's clock while it draws the weather's sea; baked (bakeWaves) once
    // the layers shown are known (below), only while one that reads them can show.
    if (water) {
      water.step(waveStep);
      const upload = frameKept.contacts;
      upload.plane = wavePlane;
      upload.from = camera.position;
      contacts.upload(water, upload);
    }
    // What draws itself in the sky (the 3D clouds): in the air's bakes, which are due again
    // as it changes; in the sea's reflection; and the share of the light it lets through.
    // None with no sky.
    const skyOverlay = skyOn ? overlay.current : null;
    baker.setOverlay(skyOverlay);
    material.seaClouds = skyOverlay?.texture ?? null;
    material.setSeaCloudReflection(skyOverlay?.reflection ?? null);
    const overlayKey = skyOverlay ? skyOverlay.version : -1;
    if (overlayKey !== overlayVersion.current) {
      overlayVersion.current = overlayKey;
      dirty.current = true;
    }
    const lightThrough = skyOverlay ? skyOverlay.light : 1;
    // The glint goes with the light, as the sky does.
    publishedSky.color
      .copy(lightColor)
      .multiplyScalar(
        (lightIntensity / Math.max(sunIntensity, 1e-6)) * lightThrough,
      );
    if (water) water.sunColor.copy(publishedSky.color);
    const published = skySource.current;
    if (published) {
      published.environment = hasEnvironment
        ? baker.environmentOf('air')
        : null;
      published.intensity = environmentIntensity;
      published.clouds = skyOverlay?.texture ?? null;
      published.cloudBase = skyOverlay?.reflection.base ?? 0;
      publishedSky.direction.copy(lightDirection);
      publishedSky.glintSpread = glintSpread;
    }
    if (sunShimmer && sunRays > 0) material.sunRayPhase += delta;
    material.sunRadiance =
      (hdr ?? gl.toneMapping !== NoToneMapping) ? SKY_HDR_SUN_RADIANCE : 1;

    // Where the camera is (the camera site's, worked out once a frame): its altitude over the
    // globe along up as it is measured over the field, the relief's ground under it (the subsurface
    // starts under it, at whatever depth), in it or in a trench.
    const site = cameraSite.get(camera);
    const height = site.height ?? material.heightOf(camera.position);
    // Camera controls move the camera before this runs but leave its matrices to the render:
    // read with this frame's position, last frame's would swing the cutaway as it moves.
    if (cutaway) camera.updateMatrixWorld();
    material.seaGround = sceneryGroundOf(site);
    material.seaBuried = site.buried;
    material.seaTrench = site.trench;
    sceneWater.cameraAboveBed =
      sceneryGroundOf(site) !== null && !site.underground;
    // The camera in its sea's water where there is water.
    const cameraWet = material.seaWater;
    // From the sea surface down the layer is clear everywhere (scenerySeaSurfaceLayer), and
    // in rock there is no sea to see.
    if (surfaceMesh.current)
      surfaceMesh.current.visible =
        drawn &&
        ready &&
        !debug?.hide?.includes('surface') &&
        height > material.seaLevel &&
        !material.seaBuried;
    // The sky's own light where the camera is: by the sun over the level it sees the sky by
    // (Globe.lookUp), the field's over the field. From high up, over the horizon the
    // Earth's curve lowers. The scene's lights and the bakes stay the field's.
    const look = material.globe.lookUp(camera.position, lookScratch);
    const seen = look.equals(material.globe.up)
      ? null
      : MathUtils.radToDeg(
          Math.asin(MathUtils.clamp(look.dot(material.sunDirection), -1, 1)),
        );
    material.setSeenSun(seen, moonShine);
    const airHeight = height - airLevel;
    // How far the night side is hidden from space (skySpaceSun): by how far the view is seen from
    // space, as the shaders take it (skyFromSpace), so every pass reads the same.
    material.nightHidden = hideNightSideFromSpace
      ? skyFromSpaceAt(airHeight)
      : 0;
    const earth = material.globe.radius;
    const dip =
      material.globeEnabled && airHeight > 0
        ? Math.acos(earth / (earth + airHeight))
        : 0;
    material.setAirLight(seen ?? sunElevation, dip, moonShine);
    const zone = sceneryZone(height, {
      sea: material.sea,
      seaLevel: material.seaLevel,
      seaDepth: material.seaDepth,
      seaGround: material.seaGround,
      void: material.void,
      voidLevel: material.voidLevel,
      background: drawn,
    });
    // Whose bakes light the scene: the camera's zone's, or with no sky the subsurface's
    // wherever it is, a steady light for data. The camera's zone still decides the rest.
    const lightZone: SceneryZone = skyOn ? zone : 'subsurface';
    zoneLit.current = lightZone;

    // Under the seabed the eyes adapt: the view rises from black and the subsurface's light and its
    // fog reach out from the camera; coming up, reset at once, and nothing fogged.
    const underVoid = drawn && zone === 'subsurface';
    const adapt = (done: number, time: number) =>
      !underVoid ? 0 : time > 0 ? Math.min(done + delta / time, 1) : 1;
    voidSpread.current = adapt(voidSpread.current, voidSpreadTime);
    voidBrighten.current = adapt(voidBrighten.current, voidBrightenTime);
    const spread = MathUtils.smoothstep(voidSpread.current, 0, 1);
    const brightness = MathUtils.smoothstep(voidBrighten.current, 0, 1);
    if (underVoid) material.setVoidAdaptation(spread, brightness);
    else material.setVoidAdaptation(1, 1);
    const fogClaim = voidFog.current;
    if (fogClaim) {
      if (underVoid) {
        const [near, far] = sceneryVoidFogRange(
          voidFogStart,
          voidFogEnd,
          spread,
          brightness,
        );
        fogClaim.set(voidFogColor, near, far);
      } else fogClaim.clear();
    }
    // The subsurface's own light below the seabed, eased into over `transition`.
    const below = zone === 'subsurface' ? 1 : 0;
    let share = subsurfaceShare.current ?? below;
    if (subsurfaceTransition > 0) {
      const ease = delta / subsurfaceTransition;
      share =
        share < below
          ? Math.min(share + ease, below)
          : Math.max(share - ease, below);
    } else {
      share = below;
    }
    subsurfaceShare.current = share;
    const toSubsurface = share * share * (3 - 2 * share);
    if (light.current) {
      const t = toSubsurface;
      light.current.position.copy(lightDirection).lerp(subsurfaceDirection, t);
      light.current.color.copy(aboveColor).lerp(subsurfaceColor, t);
      // The sky's light, as much as its clouds let through; the subsurface's is its own.
      light.current.intensity = MathUtils.lerp(
        aboveIntensity * lightThrough,
        subsurfaceIntensity,
        t,
      );
    }
    // Where the sea and the relief read the clouds' shadows, their share of the light there
    // in place of the share it was dimmed to: the sky's light's, not the subsurface's. Not
    // drawn where none read them.
    const shadowStrength = skyOverlay && sunLight ? 1 - toSubsurface : 0;
    material.setCloudShadow(
      skyOverlay?.shadow ?? null,
      lightThrough,
      shadowStrength,
    );
    registry.view.shadows = shadowStrength > 0;

    // The cutaway's own work (SceneryCutaway), by this frame's height, zone and matrices.
    // Without one nothing is cut.
    let cutsSeabed = false;
    if (cutaway) cutsSeabed = cutaway.frame(camera, delta, height, zone);
    else {
      (material.uniforms.uScenerySeaCutawayShape.value as Vector3).y = 0;
      (material.uniforms.uScenerySeaCutawayGrip.value as Vector2).x = 0;
    }

    const cut = frameKept.cutaway;
    cut.water = (material.uniforms.uScenerySeaCutawayCuts.value as Vector2).x;
    sceneWater.setCutaway(cut.shape.y > 0 ? cut : null);

    // In the sea's water the scene's fog stands for it: all of it at the clarity, in the water's
    // own light at the camera's depth, as seen the way it looks. In a cutaway the water starts at
    // its wall, as far off as it cuts of it, and what lies open under the seabed has none before
    // it, which a fog of the scene's cannot tell: there it is the sea's own, for what it draws.
    const waterClaim = waterFog.current;
    const wallFog = material.uniforms.uScenerySeaWallFog.value as Vector2;
    wallFog.set(0, 0);
    if (waterClaim) {
      const under = material.seaLevel - height;
      if (cameraWet && zone === 'air' && under > 0) {
        const u = material.uniforms;
        waterDeepColorInto(
          waterFogColor,
          optics,
          under,
          u.uSkyDaylight.value as number,
          material.seaDepth,
          lookAlong(camera, material.up),
        ).multiplyScalar(material.intensity);
        const shape = u.uScenerySeaCutawayShape.value as Vector3;
        const heading = u.uScenerySeaCutawayHeading.value as Vector3;
        const wall =
          shape.y > 0
            ? Math.max(shape.x, 0) *
              Math.max(lookAlong(camera, heading), 0) *
              cutawayWater
            : 0;
        if (wall <= 0) waterClaim.set(waterFogColor, 0, seaClarity);
        else {
          waterClaim.clear();
          // Not where the host fogs the scene itself, as the claim then draws nothing.
          if (SceneFog.of(scene).installed) {
            wallFog.set(wall, wall + seaClarity);
            (u.uScenerySeaWallFogColor.value as Color).copy(waterFogColor);
          }
        }
      } else waterClaim.clear();
    }
    // The subsurface's background darkens by its own light, and the view in the water fades by how
    // far off what it shows lies: out of both fogs, not a medium's.
    material.backgroundFogged =
      !fogClaim?.shown && !waterClaim?.shown && wallFog.y <= 0;

    // Whether the subsurface can show from above the lid, as through this frame's cutaway.
    const voidOpen = material.voidOpenFromAbove(cutsSeabed);

    // The background's layers where they can show from here; each draws nothing elsewhere.
    const view = layerView(height, voidOpen, cameraWet);
    const shown = sceneryLayersShown(view);
    // What lies wholly on one side of the ground, where the ground hides it: the seabed drawn
    // whole, opaque and unopened (`voidOpen`), with nothing hiding it in a
    // debug view (SceneryBelowGround, SceneryAboveGround). In this frame, as it is drawn.
    const sides = sceneryGroundSides(scene);
    if (sides.size > 0) {
      const groundShown = sceneryGroundShown(
        view,
        drawn && ready && !debug?.hide?.length,
      );
      for (const [group, side] of sides) group.visible = groundShown[side];
    }
    // What lies in the water (SceneryInWater), where the background's sea lies over it.
    showInWater(
      scene,
      drawn && ready && cameraWet && !material.seaBuried ? material : null,
      camera.position,
    );
    // The sea's waves, while a layer that reads them can show: the sky's sea surface (from the
    // air, with water) or its water, and with them a stage's surface, which shows only where
    // those do. Over a dry sea nothing reads them: the sky's sea layer is its seabed alone, and
    // neither the sky nor a stage draws a surface. Below the seabed none can. Then the bake
    // (and the whitecaps' life, which a long step then fades as it would have) waits, while the
    // sea's clock runs on; a sea of another's (a Water, a stack's water) bakes its own. Until
    // 2026-11-19 it ran there every frame (2.2 ms at sea level on an RTX A1000; 1.4 ms of main
    // thread over a dry sea).
    if (water && (shown.water || (shown.sea && material.seaWater)))
      bakeWaves(camera);
    const showLayer = (mesh: Mesh | null, layer: keyof typeof shown) => {
      if (mesh)
        mesh.visible =
          drawn &&
          ready &&
          shown[layer] &&
          !debug?.hide?.includes(layer) &&
          !debug?.hide?.includes('background');
    };
    showLayer(skyMesh.current, 'sky');
    // With no sky, what is behind the scene shows in its place.
    if (skyMesh.current && !skyOn) skyMesh.current.visible = false;
    showLayer(voidMesh.current, 'void');
    showLayer(seaMesh.current, 'sea');
    showLayer(waterMesh.current, 'water');
    // For the clouds, which draw themselves (SceneryClouds): where the sky shows.
    registry.view.renderOrder = renderOrder;
    registry.view.sky = skyOn;
    registry.view.clouds =
      drawn &&
      ready &&
      skyOn &&
      shown.sky &&
      !debug?.hide?.includes('clouds') &&
      !debug?.hide?.includes('background');

    const { environment: environmentDue, probe: probeDue } = stale.current;
    const now = performance.now();
    if (dirty.current || subsurfaceDirty.current) schedule.change(now);
    for (const z of BAKED_ZONES) {
      const changed =
        z === 'subsurface' ? subsurfaceDirty.current : dirty.current;
      if (!changed) continue;
      if (hasEnvironment) environmentDue.add(z);
      if (hasProbe) probeDue.add(z);
    }
    dirty.current = false;
    subsurfaceDirty.current = false;

    // A stage of the bake under way, or the next zone's first. Its prefilter replaces the
    // zone's environment map whole, after its film, so no frame sees half a bake. With no sky,
    // a changing sky changes only the air's bakes (the seas' reflections): the zone in view.
    const bakeQueue = bakeStages.current;
    if (bakeQueue.length === 0) {
      const next = schedule.next(
        now,
        BAKED_ZONES,
        skyOn ? zone : 'air',
        z =>
          environmentDue.has(z)
            ? 'due'
            : probeDue.has(z)
              ? probeBusy.current
                ? 'blocked'
                : 'due'
              : 'none',
        { sky: bakeReady, subsurface: bakeReady },
        captureInterval,
        captureMaxWait,
      );
      if (next) {
        if (environmentDue.delete(next))
          bakeQueue.push(
            { zone: next, stage: 'film' },
            { zone: next, stage: 'prefilter' },
          );
        if (!probeBusy.current && probeDue.has(next)) {
          const skipped = probeSkipped.current;
          if (
            schedule.changing(now, captureInterval) &&
            zoneProbes.current[next] &&
            !skipped.has(next)
          ) {
            skipped.add(next);
          } else {
            skipped.delete(next);
            probeDue.delete(next);
            bakeQueue.push({ zone: next, stage: 'probe' });
          }
        }
      }
    }
    const bakeStep = bakeQueue.shift();
    if (bakeStep?.stage === 'film')
      baker.filmEnvironment(gl, bakeStep.zone, environmentResolution);
    else if (bakeStep?.stage === 'prefilter')
      baker.prefilterEnvironment(gl, bakeStep.zone);
    else if (bakeStep?.stage === 'probe') {
      const probed = bakeStep.zone;
      probeBusy.current = true;
      baker
        .lightProbe(gl, probed)
        .then(sh => {
          if (sh) zoneProbes.current[probed] = sh;
        })
        .catch(error => console.warn('Scenery: no light probe', error))
        .finally(() => {
          probeBusy.current = false;
        });
    }

    // The zone's bakes, swapped in as the camera crosses a level: no GPU work. Until it has
    // its own, the subsurface's light the scene.
    if (hasEnvironment) {
      const map =
        baker.environmentOf(lightZone) ?? baker.environmentOf('subsurface');
      if (map && scene.environment !== map) scene.environment = map;
      scene.environmentIntensity = environmentIntensity;
    }
    const probeZone = zoneProbes.current[lightZone] ? lightZone : 'subsurface';
    const zoneProbe = zoneProbes.current[probeZone];
    if (zoneProbe) {
      // Eased toward each new bake of the zone, so a moving sun does not step the light; a
      // zone's first, or another zone's, at once.
      if (appliedProbe.current !== probeZone) {
        probe.sh.copy(zoneProbe);
        appliedProbe.current = probeZone;
      } else {
        probe.sh.lerp(zoneProbe, 1 - Math.exp(-delta / PROBE_EASE));
      }
    }
    probe.intensity = probeIntensity;
  });

  return (
    <SceneryContext.Provider value={state}>
      <group ref={own}>
        {/* The background's layers, in order (scenery-layers.ts). Shown each frame. */}
        <mesh
          ref={skyMesh}
          geometry={geometry}
          material={material}
          frustumCulled={false}
          renderOrder={renderOrder + SCENERY_LAYER_ORDER.sky}
          visible={false}
          userData={LAYER_DATA.sky}
          onBeforeRender={material.onBeforeDraw}
          dispose={null}
        />
        {voidLayer && (
          <mesh
            ref={voidMesh}
            geometry={geometry}
            material={voidLayer}
            frustumCulled={false}
            renderOrder={renderOrder + SCENERY_LAYER_ORDER.void}
            visible={false}
            userData={LAYER_DATA.void}
            onBeforeRender={material.onBeforeDraw}
            dispose={null}
          />
        )}
        {seaLayer && (
          <mesh
            ref={seaMesh}
            geometry={geometry}
            material={seaLayer}
            frustumCulled={false}
            renderOrder={renderOrder + SCENERY_LAYER_ORDER.sea}
            visible={false}
            userData={LAYER_DATA.sea}
            onBeforeRender={material.onBeforeDraw}
            dispose={null}
          />
        )}
        {waterLayer && (
          <mesh
            ref={waterMesh}
            geometry={geometry}
            material={waterLayer}
            frustumCulled={false}
            renderOrder={renderOrder + SCENERY_LAYER_ORDER.water}
            visible={false}
            userData={LAYER_DATA.water}
            onBeforeRender={material.onBeforeDraw}
            dispose={null}
          />
        )}
        {surfaceLayer && seaWater && (
          <mesh
            ref={surfaceMesh}
            geometry={geometry}
            material={surfaceLayer}
            frustumCulled={false}
            renderOrder={renderOrder + SCENERY_LAYER_ORDER.surface}
            // Shown each frame.
            visible={false}
            onBeforeRender={material.onBeforeDraw}
            dispose={null}
          />
        )}
      </group>
      {hasProbe && <primitive object={probe} />}
      {sunLight && (
        <>
          {/* Set each frame: the sky's light (with no sky a steady one), or below the seabed the subsurface's. */}
          <directionalLight ref={light} target={lightTarget} />
          <primitive object={lightTarget} />
        </>
      )}
      <ScenerySeaContext.Provider value={seaContext}>
        <WaterSamplerContext.Provider value={sampler}>
          <WaterContactContext.Provider value={sampler && contacts}>
            <SceneryRegistryContext.Provider value={registry}>
              {children}
            </SceneryRegistryContext.Provider>
          </WaterContactContext.Provider>
        </WaterSamplerContext.Provider>
      </ScenerySeaContext.Provider>
      {debug?.environment && <SceneryCubeView cube={environmentCube} />}
    </SceneryContext.Provider>
  );
};
