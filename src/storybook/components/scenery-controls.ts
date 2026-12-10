import type { ArgTypes, Decorator } from '@storybook/react-vite';
import { useArgs, useEffect } from 'storybook/preview-api';
import { builtInColorRamps } from '../../common/color-ramps';
import { ContourColorMode } from '../../common/types';
import {
  DEFAULT_WATER_WIND_SPEED,
  type WaterFoamTuning,
  type WaterWaveTuning,
} from '../../components/Water/water-material';
import type { WaterQuality } from '../../sdk/weather/sea-state';
import {
  SKY_PRESETS,
  weatherSeaSwells,
  type SkyPreset,
  type WeatherSwell,
} from '../../sdk/weather/weather';
import type { Vec2 } from '../../sdk/types/common';
import type { GeoReliefProps } from '../../components/Layers/GeoRelief';
import {
  GRATICULE_LABEL_DENSITY,
  GRATICULE_LABEL_SIZE,
} from '../../components/Layers/graticule-labels';
import {
  GRATICULE_DEFAULTS,
  type GeoGraticuleOptions,
} from '../../components/Layers/graticule-options';
import type {
  SceneryLayer,
  SceneryProps,
} from '../../components/Scenery/Scenery';
import type { SceneryStageLayer } from '../../components/Scenery/SceneryStage';
import type { VoidBackgroundProps } from '../../components/Scenery/VoidBackground';
import {
  sceneryDefaults,
  type SceneryVoidProps,
  type SceneryCloudsProps,
  type SceneryCloudsQuality,
  type SceneryHollowStyle,
  type SceneryVoidLightShape,
  type ScenerySeaProps,
  type ScenerySeaWater,
  type SceneryMoon,
  type SceneryObserver,
  type SceneryStars,
  type ScenerySun,
} from '../../components/Scenery/scenery-model';
import type { ReliefLayer } from '../../sdk/geometries/relief-tiles';
import {
  GeoFrame,
  geoFrameAt,
  geoFrameLocation,
} from '../../sdk/projection/geo-frame';
import { solarPosition } from '../../sdk/utils/solar-position';
import { bakedReliefId } from '../data/baked-reliefs';
import { demoFrame } from '../data/demo-crs';
import {
  progressArgs,
  ProgressArgs,
  progressDecorator,
  storyProgress,
} from '../decorators/progress-decorator';
import {
  waterClarityArgType,
  waterColorArgType,
  waterOpticsArgsOf,
  waterOpticsFromArgs,
} from './water-optics-controls';
import {
  SceneryCutawayArgs,
  sceneryCutawayArgTypes,
  sceneryCutawayDecorator,
  sceneryCutawayArgs,
} from './scenery-cutaway-controls';
import {
  toneMappingArgs,
  ToneMappingArgs,
  toneMappingArgTypes,
} from './tone-mapping-controls';

/**
 * A `<Scenery>` as story args, shared by every story that draws one so the same control has
 * the same name everywhere. Basic controls show in every story; advanced and debug ones
 * only where `sceneryArgTypes({ debug: true })` asks for them, and keep their defaults
 * elsewhere.
 */
export type SceneryArgs = {
  // Sun
  sunFromTime: boolean;
  sunAzimuth: number;
  sunElevation: number;
  /** `YYYY-MM-DD` */
  sunDate: string;
  /** local solar time, 0 to 24 */
  sunHour: number;
  sunLatitude: number;
  sunLongitude: number;
  observerNow: boolean;
  sunIntensity: number;
  sunSize: number;
  sunGlow: number;
  sunGlare: number;
  sunRays: number;
  sunShimmer: boolean;
  sunTwilight: number;
  // Graticule
  graticuleLatLon: boolean;
  graticuleLatLonColor: string;
  graticuleLatLonThickness: number;
  /** degrees between lines; 0 follows the view */
  graticuleLatLonInterval: number;
  /** following the view, the least spacing on screen, in pixels */
  graticuleLatLonMinSpacing: number;
  graticuleLatLonLabels: boolean;
  graticuleLatLonLabelSize: number;
  graticuleLatLonLabelDensity: number;
  graticuleLatLonLabelSizing: 'stepped' | 'smooth';
  graticuleUtm: boolean;
  graticuleUtmColor: string;
  graticuleUtmThickness: number;
  graticuleUtmLabels: boolean;
  graticuleTimeZones: boolean;
  graticuleTimeZonesColor: string;
  graticuleTimeZonesThickness: number;
  graticuleTimeZonesLabels: boolean;
  graticuleOpacity: number;
  // Scenery
  background: boolean;
  // Clouds (sceneryCloudsFromArgs)
  clouds: SkyPreset;
  cloudsQuality: SceneryCloudsQuality;
  cloudsShadows: boolean;
  sky: boolean;
  /** with the sky off, the void's gradient behind the scene (`VoidBackground`) */
  voidBackground: boolean;
  airHaze: number;
  airHazeHeight: number;
  skyZenith: string;
  skyHorizon: string;
  skyGround: string;
  skyNadir: string;
  sceneryIntensity: number;
  skyHorizonBlend: number;
  moon: boolean;
  moonIntensity: number;
  stars: boolean;
  starBrightness: number;
  /** the sun's and the moon's discs, this many times their real size */
  discScale: number;
  // Sea
  sea: boolean;
  windSpeed: number;
  foamAmount: number;
  /** surf where the waves break on a coast of the scene's ground (`shoreFoam`) */
  seaShoreFoam: number;
  /** compass bearing the wind blows toward */
  windDirection: number;
  /** a swell's significant height, metres: 0 none */
  swellHeight: number;
  /** its peak period, seconds */
  swellPeriod: number;
  /** compass bearing it comes from */
  swellFrom: number;
  seaSteepness: number;
  /** ⚠️ Tuning, to be settled: the wave model's open choices (the sea bench sets them) */
  seaWaveTuning?: WaterWaveTuning;
  /** ⚠️ Tuning, to be settled: the foam's shaping (the sea bench sets it) */
  seaFoamTuning?: WaterFoamTuning;
  /** the sea's `quality` (`WATER_QUALITY`); default medium */
  scenerySeaQuality?: WaterQuality;
  /** the sea's look (`optics`): the colour of water too deep to see through */
  seaColor: string;
  /** and how far one sees through it, metres */
  seaClarity: number;
  seaDetailScale: number;
  /** 0 for water's own Fresnel; above, the old Schlick exponent (`fresnelPower`) */
  seaFresnelPower: number;
  /** how much of the sun's glitter is drawn (`sparkle`): 0 none */
  seaSparkle: number;
  /** how much light through the crests is drawn (`crestLight`): 0 none, 1 as modelled */
  seaCrestLight: number;
  /** the whitecaps' life (`foamLife`): by the quality, or on or off */
  seaFoamLife: 'auto' | 'on' | 'off';
  seaDetailFadeStart: number;
  seaDetailFadeEnd: number;
  // Subsurface
  subsurfaceFollowSun: boolean;
  subsurfaceLightAzimuth: number;
  subsurfaceLightElevation: number;
  subsurfaceLightLowest: number;
  subsurfaceLightHighest: number;
  subsurfaceLightColor: string;
  subsurfaceLightIntensity: number;
  subsurfaceLightTransition: number;
  subsurfaceIntensity: number;
  subsurfacePanelColor: string;
  subsurfacePanelIntensity: number;
  subsurfaceBelow: boolean;
  subsurfaceBelowColor: string;
  subsurfaceBelowIntensity: number;
  voidCeiling: string;
  voidHorizon: string;
  voidDepth: string;
  voidTransition: number;
  voidDetail: number;
  voidDetailScale: number;
  voidFalloff: number;
  /** km (the prop's `reach` is in world units), as the two after it */
  voidReach: number;
  voidLightShape: SceneryVoidLightShape;
  voidLightFade: number;
  voidLightExponent: number;
  voidRockFade: number;
  voidTintFade: number;
  voidLid: string;
  voidLidTint: string;
  /** the void's fog (`fog`); its distances in km */
  voidFog: boolean;
  voidFogColor: string;
  voidFogStart: number;
  voidFogEnd: number;
  /** the void's eye adaptation (`adaptation`), its times in seconds */
  voidAdaptation: boolean;
  voidAdaptationSpread: number;
  voidAdaptationBrighten: number;
  /** the void as a hollow under the field (`SceneryVoid`'s `hollow`) */
  hollow: boolean;
  /** the seabed over it peeled (`hollow.open`) */
  hollowOpen: boolean;
  hollowStyle: SceneryHollowStyle;
  hollowRadius: number;
  hollowFloorDepth: number;
  hollowRimWander: number;
  hollowTerraces: number;
  hollowWalls?: string;
  hollowFloor?: string;
  hollowEmberColor?: string;
  hollowLidColor?: string;
  hollowEmbers?: number;
  hollowLightFalloff: number;
  hollowMurk: number;
  hollowPulse?: number;
  hollowAir?: number;
  hollowHandle: boolean;
  /** set by {@link sceneryHollowDecorator}: the radius the rim grip left */
  onHollowRadius?: (radius: number) => void;
  // Environment
  globe: boolean;
  environment: boolean;
  lightProbe: boolean;
  environmentIntensity: number;
  environmentResolution: number;
  lightProbeIntensity: number;
  captureInterval: number;
  captureMaxWait: number;
  // Rendering and debug
  pipeline: 'default' | 'oit';
  stats: boolean;
  tint: boolean;
  showEnvironment: boolean;
} & SceneryCutawayArgs &
  ToneMappingArgs;

// The demo field's place, from the CRS its `UtmArea` places it with.
const demoPlace = geoFrameLocation(demoFrame);

// 10 September, 13:00 solar time over Volve: about the Scenery's default sun (200°, 35°).
export const sceneryArgs: SceneryArgs = {
  background: true,
  globe: sceneryDefaults.globe,
  sceneryIntensity: sceneryDefaults.intensity,
  sunFromTime: false,
  sunAzimuth: sceneryDefaults.sun.azimuth,
  sunElevation: sceneryDefaults.sun.elevation,
  sunDate: '2024-09-10',
  sunHour: 13,
  sunLatitude: Math.round(demoPlace.latitude * 100) / 100,
  sunLongitude: Math.round(demoPlace.longitude * 100) / 100,
  observerNow: false,
  sunIntensity: sceneryDefaults.sun.intensity,
  sunSize: sceneryDefaults.sun.size,
  sunGlow: sceneryDefaults.sun.glow,
  sunGlare: sceneryDefaults.sun.glare,
  sunRays: sceneryDefaults.sun.rays,
  sunShimmer: sceneryDefaults.sun.shimmer,
  sunTwilight: sceneryDefaults.sun.twilight,
  sky: true,
  voidBackground: true,
  airHaze: sceneryDefaults.air.haze,
  airHazeHeight: sceneryDefaults.air.hazeHeight,
  moon: true,
  moonIntensity: sceneryDefaults.moon.intensity,
  stars: true,
  starBrightness: sceneryDefaults.stars.brightness,
  discScale: sceneryDefaults.discScale,
  skyZenith: sceneryDefaults.colors.zenith,
  skyHorizon: sceneryDefaults.colors.horizon,
  skyGround: sceneryDefaults.colors.ground,
  skyNadir: sceneryDefaults.colors.nadir,
  skyHorizonBlend: sceneryDefaults.horizonBlend,
  clouds: 'clear',
  cloudsQuality: sceneryDefaults.clouds.quality,
  cloudsShadows: sceneryDefaults.clouds.shadows,
  sea: true,
  // As `WaterMaterial`'s own defaults.
  windSpeed: DEFAULT_WATER_WIND_SPEED,
  foamAmount: 0.5,
  seaShoreFoam: 0,
  windDirection: 90,
  swellHeight: 0,
  swellPeriod: 12,
  swellFrom: 270,
  seaSteepness: 1,
  seaColor: waterOpticsArgsOf('realistic').color,
  seaClarity: waterOpticsArgsOf('realistic').clarity,
  seaDetailScale: 0.05,
  seaFresnelPower: 0,
  seaSparkle: 0,
  seaCrestLight: 1,
  seaFoamLife: 'auto',
  seaDetailFadeStart: 15000,
  seaDetailFadeEnd: 60000,
  hollow: false,
  hollowOpen: false,
  hollowStyle: sceneryDefaults.void.hollow.style,
  hollowRadius: sceneryDefaults.void.hollow.radius,
  hollowFloorDepth: sceneryDefaults.void.hollow.floorDepth,
  hollowRimWander: sceneryDefaults.void.hollow.rimWander,
  hollowTerraces: sceneryDefaults.void.hollow.terraces,
  hollowLightFalloff: sceneryDefaults.void.hollow.lightFalloff,
  hollowMurk: sceneryDefaults.void.hollow.murk,
  hollowHandle: false,
  voidCeiling: sceneryDefaults.void.colors.ceiling,
  voidHorizon: sceneryDefaults.void.colors.horizon,
  voidDepth: sceneryDefaults.void.colors.depth,
  voidTransition: sceneryDefaults.void.transition,
  voidDetail: sceneryDefaults.void.detail,
  voidDetailScale: sceneryDefaults.void.detailScale,
  voidFalloff: sceneryDefaults.void.falloff,
  voidReach: sceneryDefaults.void.reach / 1000,
  voidLightShape: sceneryDefaults.void.lightShape,
  voidLightFade: sceneryDefaults.void.lightFade / 1000,
  voidLightExponent: sceneryDefaults.void.lightExponent,
  voidRockFade: sceneryDefaults.void.rockFade / 1000,
  voidTintFade: sceneryDefaults.void.tintFade / 1000,
  voidLid: sceneryDefaults.void.colors.lid,
  voidLidTint: sceneryDefaults.void.colors.lidTint,
  voidFog: true,
  voidFogColor: sceneryDefaults.void.fog.color,
  voidFogStart: sceneryDefaults.void.fog.start / 1000,
  voidFogEnd: sceneryDefaults.void.fog.end / 1000,
  voidAdaptation: true,
  voidAdaptationSpread: sceneryDefaults.void.adaptation.spread,
  voidAdaptationBrighten: sceneryDefaults.void.adaptation.brighten,
  subsurfaceFollowSun: sceneryDefaults.subsurface.light.followSun,
  subsurfaceLightAzimuth: sceneryDefaults.subsurface.light.azimuth,
  subsurfaceLightElevation: sceneryDefaults.subsurface.light.elevation,
  subsurfaceLightLowest: sceneryDefaults.subsurface.light.elevationRange[0],
  subsurfaceLightHighest: sceneryDefaults.subsurface.light.elevationRange[1],
  subsurfaceLightColor: sceneryDefaults.subsurface.light.color,
  subsurfaceLightIntensity: sceneryDefaults.sun.intensity,
  subsurfaceLightTransition: sceneryDefaults.subsurface.light.transition,
  subsurfaceIntensity: sceneryDefaults.subsurface.intensity,
  subsurfacePanelColor: sceneryDefaults.subsurface.panels.color,
  subsurfacePanelIntensity: sceneryDefaults.subsurface.panels.intensity,
  subsurfaceBelow: false,
  subsurfaceBelowColor: '#9fb4d0',
  subsurfaceBelowIntensity: 1,
  environment: true,
  environmentIntensity: 1,
  environmentResolution: 64,
  lightProbe: true,
  lightProbeIntensity: 1,
  captureInterval: 250,
  captureMaxWait: 1000,
  graticuleLatLon: false,
  graticuleLatLonColor: GRATICULE_DEFAULTS.lines.color,
  graticuleLatLonThickness: GRATICULE_DEFAULTS.lines.thickness,
  graticuleLatLonInterval: 0,
  graticuleLatLonMinSpacing: GRATICULE_DEFAULTS.minSpacing,
  graticuleLatLonLabels: false,
  graticuleLatLonLabelSize: GRATICULE_LABEL_SIZE,
  graticuleLatLonLabelDensity: GRATICULE_LABEL_DENSITY,
  graticuleLatLonLabelSizing: 'stepped',
  graticuleUtm: false,
  graticuleUtmColor: GRATICULE_DEFAULTS.lines.color,
  graticuleUtmThickness: GRATICULE_DEFAULTS.lines.thickness,
  graticuleUtmLabels: false,
  graticuleTimeZones: false,
  graticuleTimeZonesColor: GRATICULE_DEFAULTS.lines.color,
  graticuleTimeZonesThickness: GRATICULE_DEFAULTS.lines.thickness,
  graticuleTimeZonesLabels: false,
  graticuleOpacity: GRATICULE_DEFAULTS.lines.opacity,
  pipeline: 'default',
  stats: false,
  tint: false,
  showEnvironment: false,
  ...sceneryCutawayArgs,
  ...toneMappingArgs,
};

/** The moment {@link SceneryArgs} set, or null: local solar time is UTC shifted by the longitude, 15° an hour. */
function scenerySunDate(args: SceneryArgs) {
  const [year, month, day] = args.sunDate.split('-').map(Number);
  const utc =
    Date.UTC(year, month - 1, day) +
    (args.sunHour - args.sunLongitude / 15) * 3600000;
  return Number.isFinite(utc) ? new Date(utc) : null;
}

/**
 * `date` (`YYYY-MM-DD`) moved on by a whole number of `days` (back, if negative), as
 * `YYYY-MM-DD`: for a clock that runs past midnight. As it is if it is no date.
 */
export function sceneryDateAfter(date: string, days: number): string {
  if (days === 0) return date;
  const [year, month, day] = date.split('-').map(Number);
  const time = Date.UTC(year, month - 1, day + days);
  return Number.isFinite(time)
    ? new Date(time).toISOString().slice(0, 10)
    : date;
}

/** The sun's azimuth and elevation from {@link SceneryArgs}: as set, or from the time and place. */
export function scenerySunPosition(args: SceneryArgs) {
  const manual = { azimuth: args.sunAzimuth, elevation: args.sunElevation };
  const date = args.sunFromTime ? scenerySunDate(args) : null;
  if (!date) return manual;
  return solarPosition(date, args.sunLatitude, args.sunLongitude);
}

/** A Scenery's `observer` from {@link SceneryArgs}: the time and place, when the sun is set from them. */
function sceneryObserverFromArgs(args: SceneryArgs): SceneryObserver | null {
  const date = args.sunFromTime ? scenerySunDate(args) : null;
  return (
    date && {
      date,
      latitude: args.sunLatitude,
      longitude: args.sunLongitude,
    }
  );
}

/** {@link SceneryArgs} for `date` at a place: its local solar date and hour. */
function scenerySunArgsAt(
  date: Date,
  latitude: number,
  longitude: number,
): Partial<SceneryArgs> {
  const solar = new Date(date.getTime() + (longitude / 15) * 3600000);
  const hour =
    solar.getUTCHours() +
    solar.getUTCMinutes() / 60 +
    solar.getUTCSeconds() / 3600;
  return {
    sunFromTime: true,
    sunDate: solar.toISOString().slice(0, 10),
    sunHour: Math.round(hour * 100) / 100,
    sunLatitude: Math.round(latitude * 100) / 100,
    sunLongitude: Math.round(longitude * 100) / 100,
  };
}

/** Writes a radius dragged with the hollow's rim grip back into `hollowRadius`. */
const sceneryHollowDecorator: Decorator = (Story, context) => {
  const [, updateArgs] = useArgs<SceneryArgs>();
  return Story({
    args: {
      ...context.args,
      onHollowRadius: (radius: number) =>
        updateArgs({ hollowRadius: Math.round(radius / 1000) * 1000 }),
    },
  });
};

/** Ticking `observerNow` sets the time to now and the place to the browser's (if it may tell), then clears it. */
const sceneryObserverNowDecorator: Decorator = Story => {
  const [args, updateArgs] = useArgs<SceneryArgs>();
  const now = !!args.observerNow;
  useEffect(() => {
    if (!now) return;
    const set = (latitude: number, longitude: number) =>
      updateArgs({
        ...scenerySunArgsAt(new Date(), latitude, longitude),
        observerNow: false,
      });
    const stay = () => set(args.sunLatitude, args.sunLongitude);
    if (!navigator.geolocation) {
      stay();
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => set(coords.latitude, coords.longitude),
      stay,
      { timeout: 10000, maximumAge: 600000 },
    );
  }, [now, args.sunLatitude, args.sunLongitude, updateArgs]);
  return Story();
};

/**
 * The decorators the {@link SceneryArgs} need: the cutaway's grip writing its offset back,
 * `observerNow`, and the progress display the Scenery reports to (`storyProgress`). Add them
 * last (outermost): `useArgs` is valid only in a decorator.
 */
export const sceneryDecorators: Decorator[] = [
  sceneryCutawayDecorator,
  sceneryHollowDecorator,
  sceneryObserverNowDecorator,
  progressDecorator,
];

/**
 * The progress controls for a Scenery story: a popup along the top that waits half a second,
 * so the few relief tiles a camera move loads do not flash it.
 */
export const sceneryProgressArgs: ProgressArgs = {
  ...progressArgs,
  progressPosition: 'top',
  progressDelay: 500,
};

/**
 * Controls for every arg of `args`, hidden: a focused story passes them on (to
 * {@link sceneryPropsFromArgs}, to the progress display) without showing them. Spread it
 * before the story's own controls.
 */
export const sceneryHiddenArgTypes = <T extends object>(args: T): ArgTypes<T> =>
  Object.fromEntries(
    Object.keys(args).map(key => [key, { table: { disable: true } }]),
  ) as ArgTypes<T>;

/** Where a story's `Scenery` (its `onProgress`) reports its shaders compiling. */
export const reportSceneryProgress = storyProgress.source('scenery', {
  name: 'Scenery',
  title: 'Preparing the scenery',
});

/** Where a story's relief (a `GeoRelief`) reports how its tiles load. */
export const reportReliefProgress = storyProgress.source('relief', {
  name: 'Relief',
  title: 'Loading the relief',
});

/** A Scenery's `sun` from {@link SceneryArgs}. */
const scenerySunFromArgs = (args: SceneryArgs): ScenerySun => ({
  ...scenerySunPosition(args),
  intensity: args.sunIntensity,
  size: args.sunSize,
  glow: args.sunGlow,
  glare: args.sunGlare,
  rays: args.sunRays,
  shimmer: args.sunShimmer,
  twilight: args.sunTwilight,
});

/** A `GeoGraticule`'s lines from {@link SceneryArgs}; `false` for none. */
export const sceneryGraticuleFromArgs = (
  args: SceneryArgs,
): GeoGraticuleOptions | false => {
  const opacity = args.graticuleOpacity;
  const props: GeoGraticuleOptions = {
    latLon: args.graticuleLatLon && {
      color: args.graticuleLatLonColor,
      thickness: args.graticuleLatLonThickness,
      opacity,
      interval: args.graticuleLatLonInterval || undefined,
      minSpacing: args.graticuleLatLonMinSpacing,
    },
    utm: args.graticuleUtm && {
      color: args.graticuleUtmColor,
      thickness: args.graticuleUtmThickness,
      opacity,
    },
    timeZones: args.graticuleTimeZones && {
      color: args.graticuleTimeZonesColor,
      thickness: args.graticuleTimeZonesThickness,
      opacity,
    },
    labels: {
      latLon: args.graticuleLatLonLabels && {
        size: args.graticuleLatLonLabelSize,
        density: args.graticuleLatLonLabelDensity,
        sizing: args.graticuleLatLonLabelSizing,
      },
      utm: args.graticuleUtmLabels,
      timeZones: args.graticuleTimeZonesLabels,
    },
  };
  return !!(props.latLon || props.utm || props.timeZones) && props;
};

/** A Scenery's `moon` from {@link SceneryArgs}. */
const sceneryMoonFromArgs = (args: SceneryArgs): SceneryMoon | false =>
  args.moon && { intensity: args.moonIntensity };

/** A Scenery's `stars` from {@link SceneryArgs}. */
const sceneryStarsFromArgs = (args: SceneryArgs): SceneryStars | false =>
  args.stars && { brightness: args.starBrightness, latitude: args.sunLatitude };

/** A story's `foamLife` choice as the prop: `auto` leaves it to the quality. */
export const foamLifeOf = (
  choice: 'auto' | 'on' | 'off',
): boolean | undefined => (choice === 'auto' ? undefined : choice === 'on');

/** The swell of {@link SceneryArgs}, as a weather has it: none at no height. */
const swellFromArgs = (args: SceneryArgs): WeatherSwell[] =>
  args.swellHeight > 0
    ? [
        {
          height: args.swellHeight,
          period: args.swellPeriod,
          from: args.swellFrom,
        },
      ]
    : [];

/**
 * A `SceneryClouds`' props from {@link SceneryArgs}: a sky preset's layers at the quality
 * chosen, their shadows or none; null for `clear`, or with no preset (its control hidden with
 * the sky off). With a `Weather` around the Scenery they take its wind and gusts.
 */
export const sceneryCloudsFromArgs = (
  args: Pick<SceneryArgs, 'clouds' | 'cloudsQuality' | 'cloudsShadows'>,
): SceneryCloudsProps | null =>
  !args.clouds || args.clouds === 'clear'
    ? null
    : {
        layers: args.clouds,
        quality: args.cloudsQuality,
        shadows: args.cloudsShadows,
      };

/**
 * The water of {@link SceneryArgs} as any sea takes it: a `ScenerySea`'s, and a
 * `ZoneStack`'s `sea`, Scenery or not, so the two look alike. With `weather`, no wind
 * or swell of its own: the enclosing `Weather`'s ({@link sceneryWeatherFromArgs}).
 */
export const seaWaterFromArgs = (
  args: SceneryArgs,
  weather = false,
): ScenerySeaWater => ({
  ...(weather
    ? {}
    : {
        windSpeed: args.windSpeed,
        // A compass bearing in the controls; the sea takes world X/Z.
        windDirection: [
          Math.sin((args.windDirection * Math.PI) / 180),
          -Math.cos((args.windDirection * Math.PI) / 180),
        ] as Vec2,
        swells: weatherSeaSwells(swellFromArgs(args)),
      }),
  steepness: args.seaSteepness,
  waveTuning: args.seaWaveTuning,
  foamTuning: args.seaFoamTuning,
  foamAmount: args.foamAmount,
  shoreFoam: args.seaShoreFoam,
  optics: waterOpticsFromArgs(args.seaColor, args.seaClarity),
  detailScale: args.seaDetailScale,
  fresnelPower: args.seaFresnelPower > 0 ? args.seaFresnelPower : undefined,
  sparkle: args.seaSparkle,
  crestLight: args.seaCrestLight,
  foamLife: foamLifeOf(args.seaFoamLife),
  detailFadeDistance: [args.seaDetailFadeStart, args.seaDetailFadeEnd],
});

/**
 * A `ScenerySea`'s props from {@link SceneryArgs}, but for its level and depth, which are the
 * story's: its water ({@link seaWaterFromArgs}) and quality. Its seabed is the relief's
 * ({@link sceneryReliefFromArgs}). With `weather`, no wind or swell of its own: it draws the
 * enclosing `Weather`'s sea ({@link sceneryWeatherFromArgs}).
 */
export const scenerySeaFromArgs = (
  args: SceneryArgs,
  weather = false,
): ScenerySeaProps => ({
  water: args.sea,
  ...seaWaterFromArgs(args, weather),
  quality: args.scenerySeaQuality,
});

/**
 * The args that set how the void looks from under the seabed: the plain void's lid on the globe,
 * the fog and the eye adaptation ({@link sceneryVoidLookFromArgs}).
 */
export const SCENERY_VOID_LOOK_ARGS = [
  'voidReach',
  'voidLightShape',
  'voidLightFade',
  'voidLightExponent',
  'voidTintFade',
  'voidRockFade',
  'voidLid',
  'voidLidTint',
  'voidFog',
  'voidFogColor',
  'voidFogStart',
  'voidFogEnd',
  'voidAdaptation',
  'voidAdaptationSpread',
  'voidAdaptationBrighten',
] as const;
export type SceneryVoidLookArgs = Pick<
  SceneryArgs,
  (typeof SCENERY_VOID_LOOK_ARGS)[number]
>;

/**
 * The `SceneryVoid` props {@link SceneryVoidLookArgs} set, its distances in km, but for the lid's
 * colours, which are among the void's `colors`.
 */
export const sceneryVoidLookFromArgs = (args: SceneryVoidLookArgs) => ({
  reach: args.voidReach * 1000,
  lightShape: args.voidLightShape,
  lightFade: args.voidLightFade * 1000,
  lightExponent: args.voidLightExponent,
  rockFade: args.voidRockFade * 1000,
  tintFade: args.voidTintFade * 1000,
  // Storybook leaves a hidden control's arg out: the fog's while it is off, and so on.
  fog: args.voidFog && {
    color: args.voidFogColor,
    start: args.voidFogStart * 1000,
    end: args.voidFogEnd * 1000,
  },
  adaptation: args.voidAdaptation && {
    spread: args.voidAdaptationSpread,
    brighten: args.voidAdaptationBrighten,
  },
});

/** A `SceneryVoid`' props from {@link SceneryArgs}, but for its level, which is the story's. */
export const sceneryVoidFromArgs = (args: SceneryArgs): SceneryVoidProps => ({
  colors: {
    ceiling: args.voidCeiling,
    horizon: args.voidHorizon,
    depth: args.voidDepth,
    lid: args.voidLid,
    lidTint: args.voidLidTint,
  },
  transition: args.voidTransition,
  detail: args.voidDetail,
  detailScale: args.voidDetailScale,
  falloff: args.voidFalloff,
  ...sceneryVoidLookFromArgs(args),
  hollow: args.hollow && {
    open: args.hollowOpen,
    style: args.hollowStyle,
    radius: args.hollowRadius,
    floorDepth: args.hollowFloorDepth,
    rimWander: args.hollowRimWander,
    terraces: args.hollowTerraces,
    colors: {
      walls: args.hollowWalls,
      floor: args.hollowFloor,
      embers: args.hollowEmberColor,
      lid: args.hollowLidColor,
    },
    embers: args.hollowEmbers,
    lightFalloff: args.hollowLightFalloff,
    murk: args.hollowMurk,
    pulse: args.hollowPulse,
    air: args.hollowAir,
    handle: args.hollowHandle,
    onRadiusChange: args.onHollowRadius,
  },
});

/**
 * The `VoidBackground` behind a {@link SceneryArgs} story with the sky off (`voidBackground`),
 * in the void's colours, so it matches the light the scene then takes; null otherwise.
 */
export const sceneryVoidBackgroundFromArgs = (
  args: SceneryArgs,
): VoidBackgroundProps | null =>
  !args.sky && args.voidBackground
    ? {
        ceiling: args.voidCeiling,
        horizon: args.voidHorizon,
        depth: args.voidDepth,
        falloff: args.voidFalloff,
        intensity: args.sceneryIntensity,
      }
    : null;

/**
 * Every `<Scenery>` prop {@link SceneryArgs} set. Its features (graticule, sea, void, cutaway)
 * are components of their own under it: see `SceneryArgsFeatures`. With `weather`, its air
 * without a haze of its own: the enclosing `Weather`'s ({@link sceneryWeatherFromArgs}).
 */
export const sceneryPropsFromArgs = (args: SceneryArgs, weather = false) =>
  ({
    sun: scenerySunFromArgs(args),
    observer: sceneryObserverFromArgs(args),
    moon: sceneryMoonFromArgs(args),
    stars: sceneryStarsFromArgs(args),
    discScale: args.discScale,
    sky: args.sky,
    air: weather ? {} : { haze: args.airHaze, hazeHeight: args.airHazeHeight },
    colors: {
      zenith: args.skyZenith,
      horizon: args.skyHorizon,
      ground: args.skyGround,
      nadir: args.skyNadir,
    },
    intensity: args.sceneryIntensity,
    horizonBlend: args.skyHorizonBlend,
    globe: args.globe,
    background: args.background,
    subsurface: {
      intensity: args.subsurfaceIntensity,
      panels: {
        color: args.subsurfacePanelColor,
        intensity: args.subsurfacePanelIntensity,
        below: args.subsurfaceBelow
          ? {
              color: args.subsurfaceBelowColor,
              intensity: args.subsurfaceBelowIntensity,
            }
          : undefined,
      },
      light: {
        followSun: args.subsurfaceFollowSun,
        azimuth: args.subsurfaceLightAzimuth,
        elevation: args.subsurfaceLightElevation,
        elevationRange: [
          args.subsurfaceLightLowest,
          args.subsurfaceLightHighest,
        ],
        color: args.subsurfaceLightColor,
        intensity: args.subsurfaceLightIntensity,
        transition: args.subsurfaceLightTransition,
      },
    },
    environment: args.environment && {
      intensity: args.environmentIntensity,
      resolution: args.environmentResolution,
    },
    lightProbe: args.lightProbe && { intensity: args.lightProbeIntensity },
    capture: { interval: args.captureInterval, maxWait: args.captureMaxWait },
    debug: { tint: args.tint, environment: args.showEnvironment },
    onProgress: reportSceneryProgress,
  }) satisfies Partial<SceneryProps>;

const range = (
  min: number,
  max: number,
  step: number,
  category: string,
  description?: string,
) => ({
  control: { type: 'range' as const, min, max, step },
  description,
  table: { category },
});

const toggle = (category: string, description: string) => ({
  control: { type: 'boolean' as const },
  description,
  table: { category },
});

const color = (category: string, description?: string) => ({
  control: { type: 'color' as const },
  description,
  table: { category },
});

// The controls shown only in the debug story; every other one shows in every story.
const ADVANCED = new Set<string>([
  'sunSize',
  'sunGlow',
  'sunGlare',
  'sunRays',
  'sunShimmer',
  'sunTwilight',
  'skyZenith',
  'skyHorizon',
  'skyGround',
  'skyNadir',
  'sceneryIntensity',
  'skyHorizonBlend',
  'windDirection',
  'swellPeriod',
  'swellFrom',
  'seaSteepness',
  'seaDetailScale',
  'seaFresnelPower',
  'seaSparkle',
  'seaCrestLight',
  'seaFoamLife',
  'seaDetailFadeStart',
  'seaDetailFadeEnd',
  'voidCeiling',
  'voidHorizon',
  'voidDepth',
  'voidTransition',
  'voidDetail',
  'voidDetailScale',
  'voidFalloff',
  'hollowRimWander',
  'hollowTerraces',
  'hollowWalls',
  'hollowFloor',
  'hollowEmberColor',
  'hollowLidColor',
  'hollowLightFalloff',
  'hollowMurk',
  'hollowPulse',
  'hollowAir',
  'hollowHandle',
  'subsurfaceIntensity',
  'subsurfacePanelColor',
  'subsurfaceBelow',
  'subsurfaceBelowColor',
  'subsurfaceBelowIntensity',
  'environmentIntensity',
  'environmentResolution',
  'lightProbeIntensity',
  'captureInterval',
  'captureMaxWait',
  'cutawayExitTilt',
  'cutawaySoftness',
  'cutawayWave1Amplitude',
  'cutawayWave1Frequency',
  'cutawayWave1Phase',
  'cutawayWave2Amplitude',
  'cutawayWave2Frequency',
  'cutawayWave2Phase',
  'cutawayRimColor',
  'cutawayRimWidth',
  'cutawayShadowOpacity',
  'cutawayShadowWidth',
  'cutawayEase',
  'cutawayZoomFollow',
  'cutawayReference',
  'tint',
  'showEnvironment',
]);

// The groups, in the order they show: each feature's switch first in its own. The Controls
// panel follows the order of the args, so `sceneryArgs` lists them in this order too.
const SCENERY = 'Scenery';
const SUN = 'Sun';
const SKY = 'Sky';
const CLOUDS = 'Clouds';
const SEA = 'Sea';
const VOID = 'Void';
const SUBSURFACE = 'Subsurface';
const ENVIRONMENT = 'Environment';
const GRATICULE = 'Graticule';
const DEBUG = 'Debug';

const allSceneryArgTypes = (): ArgTypes<SceneryArgs> => ({
  background: toggle(
    SCENERY,
    'Draw the background behind the scene (`background`): the sky, the sea, the void and the stage. Off, nothing; switched instantly, with nothing rebuilt or baked, the scene still lit by the sky.',
  ),
  globe: toggle(
    SCENERY,
    'The Earth is a fixed globe: the sea, the sky and the clouds follow its curve, so the horizon drops as the camera climbs: about 1\u00b0 at 1 km, 4\u00b0 at 15 km. The sea stays flat over the scene. Off, a flat sea everywhere: only right near one field.',
  ),
  sceneryIntensity: range(
    0,
    3,
    0.05,
    SCENERY,
    'Scales the whole Scenery: its background, environment and light probe.',
  ),
  sunFromTime: toggle(
    SUN,
    'Set the sky from a date, an hour and a place (the Scenery\u2019s `observer`): the real sun, moon and its phase, stars and planets. Off, the sun is set by hand, the moon is a full one opposite it and the stars are procedural.',
  ),
  sunAzimuth: {
    ...range(0, 360, 1, SUN, 'Compass bearing of the sun, in degrees.'),
    if: { arg: 'sunFromTime', truthy: false },
  },
  sunElevation: {
    ...range(-30, 90, 0.5, SUN, 'Degrees above the horizon.'),
    if: { arg: 'sunFromTime', truthy: false },
  },
  sunDate: {
    control: { type: 'text' },
    description: 'The date, as `YYYY-MM-DD`.',
    if: { arg: 'sunFromTime' },
    table: { category: SUN },
  },
  sunHour: {
    ...range(
      0,
      24,
      0.05,
      SUN,
      'Local solar time at the place: 12 is noon, when the sun is due south (north in the southern hemisphere).',
    ),
    if: { arg: 'sunFromTime' },
  },
  sunLatitude: {
    ...range(-90, 90, 0.1, SUN, 'Degrees north.'),
    if: { arg: 'sunFromTime' },
  },
  sunLongitude: {
    ...range(-180, 180, 0.1, SUN, 'Degrees east.'),
    if: { arg: 'sunFromTime' },
  },
  observerNow: toggle(
    SUN,
    'Set the time to now and the place to yours, if the browser may tell; then it clears itself.',
  ),
  sunIntensity: range(
    0,
    5,
    0.05,
    SUN,
    'Intensity of the sky\u2019s directional light in full daylight.',
  ),
  sunSize: range(
    0.1,
    5,
    0.01,
    SUN,
    'Angular radius of the sun disc, in degrees (the real sun\u2019s 0.267).',
  ),
  sunGlow: range(0, 2, 0.05, SUN, 'Strength of the halo around the sun.'),
  sunGlare: range(
    0,
    2,
    0.05,
    SUN,
    'Strength of the bright glare hugging the sun disc.',
  ),
  sunRays: range(
    0,
    2,
    0.05,
    SUN,
    'Strength of the rays around the sun disc; 0 for none.',
  ),
  sunShimmer: {
    ...toggle(SUN, 'The rays shimmer slowly.'),
    if: { arg: 'sunRays', truthy: true },
  },
  sunTwilight: range(
    0,
    2,
    0.05,
    SUN,
    'Strength of the warm glow along the horizon at sunrise and sunset, and the pink belt opposite it; 0 for none.',
  ),
  sky: toggle(
    SKY,
    'Draw the sky (`sky`): the air, the sun\u2019s disc, the moon, the stars and the clouds. Off, whatever is behind the scene shows instead, the sun\u2019s and the moon\u2019s light stay as set, and the void\u2019s gradient lights the scene and is what the sea reflects. Switched without recompiling.',
  ),
  voidBackground: {
    ...toggle(
      SKY,
      'With the sky off, the void\u2019s gradient behind the scene (`<VoidBackground>`), in the void\u2019s colours, so it matches the light. Off, the canvas\u2019 own background.',
    ),
    if: { arg: 'sky', truthy: false },
  },
  airHaze: {
    ...range(
      0,
      1,
      0.01,
      SKY,
      'How much of the haze at sea level lies in a low layer rather than in the clear air: from above it, the sea below is clearer and the layer shows as a bright band along the horizon.',
    ),
    if: { arg: 'sky' },
  },
  airHazeHeight: {
    ...range(
      200,
      5000,
      50,
      SKY,
      'Height over which the low haze thins by e, in metres: a hazier or a warmer day lifts it.',
    ),
    if: { arg: 'sky' },
  },
  // Not behind `sky`: a hidden arg is left out of the story's, and the moon lights the night
  // with the sky off too.
  moon: toggle(
    SKY,
    'The moon: its disc and glow, and the sky\u2019s light once the sun is well down (with the sky off, its light alone). From a time and place it is the real one, with its phase, up by day too; else a full moon opposite the sun.',
  ),
  moonIntensity: {
    ...range(0, 1, 0.01, SKY, 'Intensity of the moonlight, at full night.'),
    if: { arg: 'moon' },
  },
  stars: {
    ...toggle(
      SKY,
      'Stars, out once it is dark. From a time and place, the real ones to magnitude 5 and the planets, each out as the sky darkens enough for it, over faint procedural ones; else procedural.',
    ),
    if: { arg: 'sky' },
  },
  starBrightness: {
    ...range(0, 2, 0.05, SKY, 'Brightness of the stars.'),
    if: { arg: 'stars' },
  },
  discScale: range(
    1,
    5,
    0.1,
    SKY,
    'The sun\u2019s and the moon\u2019s discs, glare and all, this many times their real size, as games do. 1 is real: half a degree across, small in a wide view.',
  ),
  skyZenith: { ...color(SKY, 'Straight up.'), if: { arg: 'sky' } },
  skyHorizon: { ...color(SKY, 'Just above the horizon.'), if: { arg: 'sky' } },
  skyGround: { ...color(SKY, 'Just below the horizon.'), if: { arg: 'sky' } },
  skyNadir: { ...color(SKY, 'Straight down.'), if: { arg: 'sky' } },
  skyHorizonBlend: range(
    0.001,
    0.3,
    0.001,
    SKY,
    'Width of the horizon to ground transition.',
  ),
  clouds: {
    control: { type: 'select' },
    options: Object.keys(SKY_PRESETS),
    description:
      'A sky of 3D clouds about the field (`SceneryClouds` `layers`, a `SKY_PRESETS` name), lit by the sun and the moon: `clear` for none. Without a `Weather` around the Scenery they have no wind: they hold still, and no gusts work on them.',
    if: { arg: 'sky' },
    table: { category: CLOUDS },
  },
  cloudsQuality: {
    control: { type: 'inline-radio' },
    options: ['low', 'medium', 'high', 'ultra'],
    description:
      'How much the clouds spend for how they look (`quality`, `CLOUDS_QUALITY`): the share of the screen\u2019s resolution, how finely they are marched, how often they read the shape (once at LOW and MEDIUM: a march program each, compiled as the quality switches, the clouds drawn as they were meanwhile), how much of it a frame (`temporal`), and their shadows\u2019 map (512\u00b2 at LOW and MEDIUM, 1024\u00b2 at HIGH and ULTRA: as sharp from some 6.5 km up as 512\u00b2 from 2 km).',
    if: { arg: 'sky' },
    table: { category: CLOUDS },
  },
  cloudsShadows: {
    ...toggle(
      CLOUDS,
      'The clouds\u2019 shadows on the sea and the relief (`shadows`): a map about the camera, drawn anew as it moves on (some 1.2 times a second 1\u20132 km up) and every frame under a fast clock, some 0.5 ms a drawing at 512\u00b2 and 1.2\u20131.7 ms at 1024\u00b2 (RTX A1000). Off, none, and the light stays dimmed by the clouds everywhere.',
    ),
    if: { arg: 'sky' },
  },
  sea: toggle(
    SEA,
    'The sea\u2019s water, everywhere. Off, the seabed lies dry, and the cutaway cuts it.',
  ),
  windSpeed: {
    ...range(0, 25, 0.5, SEA, 'Drives the waves, in m/s.'),
    if: { arg: 'sea' },
  },
  foamAmount: {
    ...range(0, 1, 0.01, SEA, 'Whitecaps on the waves.'),
    if: { arg: 'sea' },
  },
  seaShoreFoam: {
    ...range(
      0,
      1,
      0.01,
      SEA,
      'Surf where the waves break on a coast (`shoreFoam`): where the depth of the scene\u2019s ground under the sea falls to 1.3 times their height. The waves shoal and die out toward the shore by the same depth, whatever this is.',
    ),
    if: { arg: 'sea' },
  },
  windDirection: {
    ...range(0, 360, 1, SEA, 'Compass bearing the wind blows toward.'),
    if: { arg: 'sea' },
  },
  swellHeight: {
    ...range(
      0,
      6,
      0.1,
      SEA,
      'A swell from weather far away: its significant height in metres, running on whatever the wind here does. 0 none.',
    ),
    if: { arg: 'sea' },
  },
  swellPeriod: {
    ...range(4, 20, 0.5, SEA, 'The swell\u2019s peak period, in seconds.'),
    if: { arg: 'swellHeight', truthy: true },
  },
  swellFrom: {
    ...range(0, 360, 1, SEA, 'Compass bearing the swell comes from.'),
    if: { arg: 'swellHeight', truthy: true },
  },
  seaSteepness: {
    ...range(
      0,
      2,
      0.05,
      SEA,
      'The waves\u2019 slopes scaled for show: 1 as the spectrum gives them.',
    ),
    if: { arg: 'sea' },
  },
  seaColor: { ...waterColorArgType(SEA), if: { arg: 'sea' } },
  seaClarity: {
    ...waterClarityArgType(SEA),
    if: { arg: 'sea' },
  },
  seaDetailScale: {
    ...range(0.005, 0.5, 0.005, SEA, 'The foam\u2019s feature frequency.'),
    if: { arg: 'sea' },
  },
  seaFresnelPower: {
    ...range(
      0,
      8,
      0.1,
      SEA,
      '0: the reflection water has (Fresnel, IOR 1.333). Above: the old look, Schlick’s curve with this exponent (4 was the default; higher keeps the reflections nearer the horizon). Recompiles as it turns on or off.',
    ),
    if: { arg: 'sea' },
  },
  seaSparkle: {
    ...range(
      0,
      2,
      0.05,
      SEA,
      'The sun’s glitter (`sparkle`): the glint broken into the glints of ripples too small to draw, where a pixel holds few of them, the same mean. 0 none (compiled out; the component’s default on low and medium), 1 as modelled (its default on high and ultra), more for more. About 5 % of the sea. Recompiles as it turns on or off.',
    ),
    if: { arg: 'sea' },
  },
  seaCrestLight: {
    ...range(
      0,
      3,
      0.05,
      SEA,
      'The sun’s light through the waves’ crests (`crestLight`), with the sun behind them: a turquoise glow high on the waves, from the water’s own colour and clarity. 0 none, 1 as modelled (the default), more for more.',
    ),
    if: { arg: 'sea' },
  },
  seaFoamLife: {
    control: { type: 'inline-radio' },
    options: ['auto', 'on', 'off'],
    table: { category: SEA },
    description:
      'The whitecaps’ life (`foamLife`): the foam a breaking crest leaves trails behind it, drifts downwind, fades, and is gathered by the wind into streaks, about the camera. AUTO: as the quality (high and ultra). Recompiles as it turns on or off.',
    if: { arg: 'sea' },
  },
  seaDetailFadeStart: {
    ...range(
      0,
      200000,
      1000,
      SEA,
      'Distance at which the waves, foam and patches start fading to a flat mirror.',
    ),
    if: { arg: 'sea' },
  },
  seaDetailFadeEnd: {
    ...range(1000, 400000, 1000, SEA, 'Distance at which they are gone.'),
    if: { arg: 'sea' },
  },
  // Hidden while the void is reworked (documents/void.md), and with it every hollow control.
  hollow: {
    ...toggle(
      VOID,
      'The void as a hollow in the crust under the field (`SceneryVoid`\u2019s `hollow`): a floor deep under the seabed and walls about it. Off, the plain void.',
    ),
    table: { category: VOID, disable: true },
  },
  hollowOpen: {
    ...toggle(
      VOID,
      'Peel the seabed over the hollow (`hollow.open`): the relief is cut away inside its rim and stays whole around it, and the field\u2019s data shows down to the floor. Without a seabed (the relief off) it lies open anyway.',
    ),
    if: { arg: 'hollow' },
  },
  hollowStyle: {
    control: { type: 'inline-radio' },
    options: ['calm', 'molten', 'simple'],
    description:
      'How the hollow looks (`hollow.style`): `calm`, grey rock and dark cracks, a sober backdrop; `molten`, a warm floor, its cracks glowing and pulsing; `simple`, a diagram, an even slope with depth lines, floor rings and a ring along the rim. Its colours, embers, pulse and air follow it unless set.',
    if: { arg: 'hollow' },
    table: { category: VOID },
  },
  hollowRadius: {
    ...range(
      50000,
      1500000,
      10000,
      VOID,
      'The hollow\u2019s rim, along the sea from the field, in metres: at 100 km (the default) it lies at the horizon from some 800 m over the field.',
    ),
    if: { arg: 'hollow' },
  },
  hollowFloorDepth: {
    ...range(
      5000,
      100000,
      1000,
      VOID,
      'Depth of the hollow\u2019s floor under the seabed, in metres: about where the mantle begins.',
    ),
    if: { arg: 'hollow' },
  },
  hollowRimWander: {
    ...range(
      0,
      0.2,
      0.002,
      VOID,
      'How far the hollow\u2019s rim wanders in and out of its radius, at most, as a share of it (`hollow.rimWander`); 0 for a round rim. The simple style\u2019s is always round.',
    ),
    if: { arg: 'hollow' },
  },
  hollowTerraces: {
    ...range(
      0,
      1,
      0.05,
      VOID,
      'How strongly the hollow\u2019s walls step down in terraces (`hollow.terraces`): 0 an even face, 1 flat benches between sheer faces. Not the simple style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowWalls: {
    ...color(
      VOID,
      'The hollow\u2019s walls\u2019 rock; unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowFloor: {
    ...color(
      VOID,
      'The hollow\u2019s floor\u2019s rock; unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowEmberColor: {
    ...color(
      VOID,
      'The glow in the floor\u2019s cracks; unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowLidColor: {
    ...color(
      VOID,
      'The simple style\u2019s lid, seen from inside; unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowEmbers: {
    ...range(
      0,
      3,
      0.05,
      VOID,
      'How much the floor\u2019s cracks glow; 0 for none. Unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowLightFalloff: {
    ...range(
      1000,
      50000,
      500,
      VOID,
      'Depth under the seabed over which the light from the opening falls by e, in metres.',
    ),
    if: { arg: 'hollow' },
  },
  hollowMurk: {
    ...range(
      0,
      4,
      0.05,
      VOID,
      'How much the void\u2019s air darkens with depth; 0 for none.',
    ),
    if: { arg: 'hollow' },
  },
  hollowPulse: {
    ...range(
      0,
      1,
      0.05,
      VOID,
      'How far the embers\u2019 glow dims as it slowly pulses (a share of it); 0 holds it steady. Unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowAir: {
    ...range(
      0,
      1,
      0.05,
      VOID,
      'How much of the air is left over the open hollow; the rest drains into it, darkening the sky over it. Unset, the style\u2019s.',
    ),
    if: { arg: 'hollow' },
  },
  hollowHandle: {
    ...toggle(
      VOID,
      'A grip on the rim that drags the radius (`hollow.handle`), in the simple style only: a ghost ring follows, and the hollow takes the radius on release. A double click puts it back.',
    ),
    if: { arg: 'hollowStyle', eq: 'simple' },
  },
  voidCeiling: color(VOID, 'The void\u2019s gradient straight up.'),
  voidHorizon: color(
    VOID,
    'The void\u2019s gradient at the horizon. On a flat world the plain void\u2019s lid recedes to it far off; on the globe it darkens to black instead (`voidReach`).',
  ),
  voidDepth: color(VOID, 'The void\u2019s gradient straight down.'),
  voidTransition: range(
    1,
    2000,
    1,
    VOID,
    'Depth below the level over which the void fades in, in metres. Without a sea only: under one, it begins at the seabed.',
  ),
  voidDetail: range(
    0,
    1,
    0.01,
    VOID,
    'Noise ripples on the void\u2019s lid (not the simple hollow\u2019s); 0 for none.',
  ),
  voidDetailScale: range(
    50,
    10000,
    50,
    VOID,
    'Size of those ripples, in metres.',
  ),
  voidFalloff: range(
    0.1,
    3,
    0.05,
    VOID,
    'How the void\u2019s gradient darkens below the horizon, its exponent. Smaller reaches the depth colour sooner.',
  ),
  voidReach: range(
    10,
    20000,
    10,
    VOID,
    'How far the plain void\u2019s lid is lit, in km (`reach`, in metres): on the globe, under the seabed, it is the inside of a sphere all round, lit near, black from this distance on.',
  ),
  voidLightShape: {
    control: { type: 'select' },
    options: [
      'linear',
      'smooth',
      'power',
      'exponential',
      'logarithmic',
      'inverse-square',
    ],
    description:
      'How the plain void\u2019s lid\u2019s light falls to black at `voidReach` (`lightShape`), x the distance as a share of it, raised to `voidLightExponent`, k `voidReach` / `voidLightFade`: LINEAR 1 \u2212 x; SMOOTH an S, 1 \u2212 smoothstep(x); POWER (1 \u2212 x)^k; EXPONENTIAL e^(\u2212k\u00b7x), eased to 0; LOGARITHMIC 1 \u2212 ln(1 + k\u00b7x) / ln(1 + k); INVERSE-SQUARE a lamp\u2019s, 1 / (1 + (k\u00b7x)\u00b2), eased to 0.',
    table: { category: VOID },
  },
  voidLightFade: range(
    1,
    5000,
    1,
    VOID,
    'How steep the POWER, EXPONENTIAL, LOGARITHMIC and INVERSE-SQUARE falls are near the camera, in km (`lightFade`, in metres): POWER and EXPONENTIAL fall by e over about this distance, INVERSE-SQUARE to half. As long as `voidReach` or longer, they are almost even.',
  ),
  voidLightExponent: range(
    0.1,
    2,
    0.05,
    VOID,
    'Shapes any fall (`lightExponent`): it is taken over the distance as a share of `voidReach`, raised to this. Below 1 everything comes sooner, the light falling fast near the camera and lingering far off; above 1 later, held near and falling late.',
  ),
  voidRockFade: range(
    1,
    500,
    1,
    VOID,
    'Distance over which the plain void\u2019s lid\u2019s rock fades by e, in km (`rockFade`, in metres): close to the lid rough rock, farther off its plain colour.',
  ),
  voidTintFade: range(
    1,
    5000,
    1,
    VOID,
    'Distance over which the plain void\u2019s lid takes on its tint (`voidLidTint`) by all but 1/e, in km (`tintFade`, in metres): as light scattered between, its light still falling to black at `voidReach`.',
  ),
  voidLid: color(
    VOID,
    'The plain void\u2019s lid, on average (`colors.lid`): the hollow\u2019s rock varies about it.',
  ),
  voidLidTint: color(
    VOID,
    'The tint the plain void\u2019s lid takes on with distance on the globe (`colors.lidTint`, over `voidTintFade`); the lid\u2019s own colour for no tint.',
  ),
  voidFog: toggle(
    VOID,
    'Fog under the seabed (`fog`): it dims what lies far off toward `voidFogColor`, from `voidFogStart` to `voidFogEnd`. The scene\u2019s fog, so it reaches every material that takes fog; the void\u2019s background is left out of it. Turning it on or off recompiles every material.',
  ),
  voidFogColor: {
    ...color(VOID, 'What the fog dims toward (`fog.color`).'),
    if: { arg: 'voidFog' },
  },
  voidFogStart: {
    ...range(
      1,
      1000,
      1,
      VOID,
      'Distance from the camera nearer than which nothing is fogged, in km (`fog.start`, in metres).',
    ),
    if: { arg: 'voidFog' },
  },
  voidFogEnd: {
    ...range(
      1,
      2000,
      1,
      VOID,
      'Distance from the camera from which everything is the fog\u2019s colour, in km (`fog.end`, in metres). Hide what lies past it with a `Distance`.',
    ),
    if: { arg: 'voidFog' },
  },
  voidAdaptation: toggle(
    VOID,
    'Eye adaptation on going under the seabed (`adaptation`): the view rises from black, and the void\u2019s light and its fog reach out from the camera, so what is near shows first. Coming up, it is gone at once.',
  ),
  voidAdaptationSpread: {
    ...range(
      0,
      10,
      0.1,
      VOID,
      'Seconds the void\u2019s light and its fog take to reach out from the camera to their full distances (`adaptation.spread`); 0 at once.',
    ),
    if: { arg: 'voidAdaptation' },
  },
  voidAdaptationBrighten: {
    ...range(
      0,
      10,
      0.1,
      VOID,
      'Seconds the view takes to rise from black to full strength (`adaptation.brighten`); 0 at once. Data is dimmed through the fog, so this needs `voidFog` on to reach it.',
    ),
    if: { arg: 'voidAdaptation' },
  },
  subsurfaceFollowSun: toggle(
    SUBSURFACE,
    'The directional light below the seabed turns with the sun\u2019s compass bearing, its elevation held between the lowest and the highest. Off, it is fixed.',
  ),
  subsurfaceLightAzimuth: {
    ...range(
      0,
      360,
      1,
      SUBSURFACE,
      'Compass bearing of the fixed light, in degrees.',
    ),
    if: { arg: 'subsurfaceFollowSun', truthy: false },
  },
  subsurfaceLightElevation: {
    ...range(0, 90, 1, SUBSURFACE, 'Elevation of the fixed light, in degrees.'),
    if: { arg: 'subsurfaceFollowSun', truthy: false },
  },
  subsurfaceLightLowest: {
    ...range(
      0,
      90,
      1,
      SUBSURFACE,
      'Lowest the light following the sun goes, in degrees.',
    ),
    if: { arg: 'subsurfaceFollowSun' },
  },
  subsurfaceLightHighest: {
    ...range(
      0,
      90,
      1,
      SUBSURFACE,
      'Highest the light following the sun goes, in degrees.',
    ),
    if: { arg: 'subsurfaceFollowSun' },
  },
  subsurfaceLightColor: color(SUBSURFACE, 'Colour of the light below.'),
  subsurfaceLightIntensity: range(
    0,
    5,
    0.05,
    SUBSURFACE,
    'Intensity of the light below.',
  ),
  subsurfaceLightTransition: range(
    0,
    3,
    0.05,
    SUBSURFACE,
    'Seconds the light eases over between the sun\u2019s and its own as the camera crosses the seabed; 0 for at once.',
  ),
  subsurfaceIntensity: range(
    0,
    4,
    0.05,
    SUBSURFACE,
    'Scales the backdrop and the panels.',
  ),
  subsurfacePanelColor: color(SUBSURFACE, 'Colour of every light panel.'),
  subsurfacePanelIntensity: range(
    0,
    20,
    0.1,
    SUBSURFACE,
    'Radiance of every light panel.',
  ),
  subsurfaceBelow: toggle(
    SUBSURFACE,
    'Light the panels below the horizon apart.',
  ),
  subsurfaceBelowColor: {
    ...color(SUBSURFACE),
    if: { arg: 'subsurfaceBelow' },
  },
  subsurfaceBelowIntensity: {
    ...range(0, 20, 0.1, SUBSURFACE),
    if: { arg: 'subsurfaceBelow' },
  },
  environment: toggle(
    ENVIRONMENT,
    'Bake the Scenery into `scene.environment`, which lights MeshStandard/MeshPhysical materials.',
  ),
  environmentIntensity: {
    ...range(0, 3, 0.05, ENVIRONMENT),
    if: { arg: 'environment' },
  },
  environmentResolution: {
    control: { type: 'select' },
    options: [64, 128, 256, 512, 1024],
    description:
      'Cube face size of the environment\u2019s bake (`environment.resolution`, default 64). Only smooth, glossy materials lit by the environment show the difference: 128 or more for sharper reflections, at 1.6 ms more a bake (RTX A1000). A change recompiles every material it lights.',
    if: { arg: 'environment' },
    table: { category: ENVIRONMENT },
  },
  lightProbe: toggle(
    ENVIRONMENT,
    'Bake the Scenery into a light probe, which lights every `lights: true` material.',
  ),
  lightProbeIntensity: {
    ...range(0, 3, 0.05, ENVIRONMENT),
    if: { arg: 'lightProbe' },
  },
  captureInterval: range(
    0,
    2000,
    50,
    ENVIRONMENT,
    'How long the Scenery must be still before it is baked again, in milliseconds.',
  ),
  captureMaxWait: range(
    0,
    2000,
    50,
    ENVIRONMENT,
    'Longest the environment and the light probe go without a bake while the Scenery keeps changing, in milliseconds.',
  ),
  graticuleLatLon: toggle(
    GRATICULE,
    'Lines of latitude and longitude (`GeoGraticule` `latLon`): on the sea\u2019s surface, the land and a dry seabed, at any distance. A layer of its own, drawn over what lies under it.',
  ),
  graticuleLatLonColor: {
    ...color(GRATICULE),
    if: { arg: 'graticuleLatLon' },
  },
  graticuleLatLonThickness: {
    ...range(0.5, 6, 0.25, GRATICULE, 'Width in screen pixels.'),
    if: { arg: 'graticuleLatLon' },
  },
  graticuleLatLonInterval: {
    ...range(
      0,
      30,
      0.25,
      GRATICULE,
      'Degrees between lines; 0 follows the view: 30\u00b0, and each of 10\u00b0, 5\u00b0, 1\u00b0, 30\u2032, 10\u2032, 5\u2032 and 1\u2032 only where its lines lie `graticuleLatLonMinSpacing` pixels apart.',
    ),
    if: { arg: 'graticuleLatLon' },
  },
  graticuleLatLonMinSpacing: {
    ...range(
      30,
      400,
      10,
      GRATICULE,
      'Following the view (interval 0), how far apart on screen its lines are at the least, in pixels (`minSpacing`): a finer step fades in over the halving before.',
    ),
    if: { arg: 'graticuleLatLon' },
  },
  graticuleLatLonLabels: {
    ...toggle(
      GRATICULE,
      'Each line\u2019s name painted flat on the sea along it (`labels.latLon`): a `LabelLayer` around where the view is centred, at the lines\u2019 step.',
    ),
    if: { arg: 'graticuleLatLon' },
  },
  graticuleLatLonLabelSize: {
    ...range(
      0.02,
      0.3,
      0.01,
      GRATICULE,
      'The labels\u2019 font size, as a fraction of a cell\u2019s narrower side on the ground (`labels.latLon.size`).',
    ),
    if: { arg: 'graticuleLatLonLabels' },
  },
  graticuleLatLonLabelDensity: {
    ...range(
      0.1,
      1,
      0.05,
      GRATICULE,
      'How densely the lines are named: at 1 a name every 4 cells along its line, at 0.5 every 8 (`labels.latLon.density`).',
    ),
    if: { arg: 'graticuleLatLonLabels' },
  },
  graticuleLatLonLabelSizing: {
    control: { type: 'inline-radio' },
    options: ['stepped', 'smooth'],
    description:
      'How the labels\u2019 size follows the zoom (`labels.latLon.sizing`): `stepped` by the step the lines are seen at, glued between changes of step; `smooth` with the lines\u2019 spacing as the finer step fades in, never jumping.',
    if: { arg: 'graticuleLatLonLabels' },
    table: { category: GRATICULE },
  },
  graticuleUtm: toggle(
    GRATICULE,
    'The UTM zones (`utm`): their edges every 6\u00b0 from 80\u00b0S to 84\u00b0N, Norway\u2019s 32V reaching west to 3\u00b0E (just east of Volve) and Svalbard\u2019s 31X\u201337X, and their latitude bands every 8\u00b0.',
  ),
  graticuleUtmColor: {
    ...color(GRATICULE),
    if: { arg: 'graticuleUtm' },
  },
  graticuleUtmThickness: {
    ...range(0.5, 6, 0.25, GRATICULE, 'Width in screen pixels.'),
    if: { arg: 'graticuleUtm' },
  },
  graticuleUtmLabels: {
    ...toggle(
      GRATICULE,
      'Each UTM zone\u2019s name (`32N`) in the middle of each of its cells (`labels.utm`).',
    ),
    if: { arg: 'graticuleUtm' },
  },
  graticuleTimeZones: toggle(
    GRATICULE,
    'The nautical time zones (`timeZones`): meridians 15\u00b0 apart either side of Greenwich, and the date line at 180\u00b0.',
  ),
  graticuleTimeZonesColor: {
    ...color(GRATICULE),
    if: { arg: 'graticuleTimeZones' },
  },
  graticuleTimeZonesThickness: {
    ...range(0.5, 6, 0.25, GRATICULE, 'Width in screen pixels.'),
    if: { arg: 'graticuleTimeZones' },
  },
  graticuleTimeZonesLabels: {
    ...toggle(
      GRATICULE,
      'Each time zone\u2019s offset (`UTC+1`) in the middle of each of its cells, a row every UTM band (`labels.timeZones`).',
    ),
    if: { arg: 'graticuleTimeZones' },
  },
  graticuleOpacity: range(0, 1, 0.05, GRATICULE, 'Every line\u2019s opacity.'),
  pipeline: {
    control: { type: 'inline-radio' },
    options: ['default', 'oit'],
    description:
      '`default` lets R3F render; `oit` renders through an order-independent transparency pipeline (`OITRenderPass` with SMAA, then `OutputPass`).',
    table: { category: DEBUG },
  },
  stats: toggle(
    DEBUG,
    'GPU time, frame time and FPS, draw calls, triangles and resident geometries, textures and programs.',
  ),
  tint: toggle(DEBUG, 'Tint each part of the Scenery by what draws it.'),
  showEnvironment: toggle(
    DEBUG,
    'The environment\u2019s bake for the zone in view as its six faces, lower right: `+Y` over `-X -Z +X +Z`, `-Y` under.',
  ),
  ...sceneryCutawayArgTypes(),
  ...toneMappingArgTypes(),
});

// The renderer's tone mapping, applied with a Scenery or without: never behind `shownIf`.
const UNGATED = new Set(Object.keys(toneMappingArgs));

/**
 * Controls for {@link SceneryArgs}. The basic ones show; with `debug`, so do the advanced and
 * debug ones. With `shownIf`, each control shows only while that arg is on (unless it has a
 * condition of its own, or is the renderer's tone mapping). ⚠️ Storybook also leaves such an
 * arg out of the story's args while it is hidden.
 */
export function sceneryArgTypes({
  debug = false,
  shownIf,
}: { debug?: boolean; shownIf?: string } = {}): ArgTypes<SceneryArgs> {
  const argTypes = allSceneryArgTypes();
  for (const [key, argType] of Object.entries(argTypes)) {
    if (!argType) continue;
    if (!debug && ADVANCED.has(key)) {
      argTypes[key as keyof SceneryArgs] = {
        ...argType,
        table: { disable: true },
      };
    } else if (shownIf && !argType.if && !UNGATED.has(key)) {
      argTypes[key as keyof SceneryArgs] = { ...argType, if: { arg: shownIf } };
    }
  }
  return argTypes;
}

/** Story args for the relief, a `GeoRelief` (see {@link sceneryReliefFromArgs}). */
export type SceneryReliefArgs = SceneryReliefLookArgs & {
  /** the relief: the seabed (flat where no layer has data), and the demo reliefs ticked */
  relief: boolean;
  /** the demo reliefs merged, by id (see {@link SCENERY_DEMO_RELIEF_LAYERS}) */
  reliefLayers: string[];
  /** how much of what lies under the seabed it hides over the fields (`fieldOpacity`) */
  reliefFieldOpacity: number;
};

/** Story args for how a relief looks (see {@link sceneryReliefLookFromArgs}). */
export type SceneryReliefLookArgs = {
  reliefColor: 'flat' | 'ramp';
  reliefLandColor: string;
  reliefSeabedColor: string;
  reliefRamp: string;
  reliefRampRange: boolean;
  reliefRampMin: number;
  reliefRampMax: number;
  reliefRampReverse: boolean;
  reliefSeabed: 'plain' | 'ramp' | 'bathymetry';
  reliefContours: boolean;
  reliefContourInterval: number;
  reliefContourMajor: number;
  reliefContourThickness: number;
  reliefContourMode: 'darken' | 'lighten' | 'mixed';
  reliefContourFactor: number;
  reliefContourColor: string;
  reliefContourSeabed: boolean;
  reliefContourLabels: boolean;
  reliefContourLabelBaseline: 'top' | 'middle' | 'bottom';
  reliefContourLabelFlip: boolean;
  reliefLocalLook: boolean;
};

const sceneryReliefLookArgs: SceneryReliefLookArgs = {
  reliefColor: 'flat',
  reliefLandColor: '#34433b',
  reliefSeabedColor: sceneryDefaults.relief.seabed.color,
  reliefRamp: 'terrain',
  reliefRampRange: false,
  reliefRampMin: 0,
  reliefRampMax: 2000,
  reliefRampReverse: false,
  reliefSeabed: 'plain',
  reliefContours: false,
  reliefContourInterval: 100,
  reliefContourMajor: 5,
  reliefContourThickness: 0.8,
  reliefContourMode: 'darken',
  reliefContourFactor: 0.5,
  reliefContourColor: '#000000',
  reliefContourSeabed: true,
  reliefContourLabels: false,
  reliefContourLabelBaseline: 'middle',
  reliefContourLabelFlip: true,
  reliefLocalLook: false,
};

const RELIEF = 'Relief';

/**
 * Controls for {@link SceneryReliefLookArgs}; with `shownIf`, its two switches (the colour and
 * the contours) show only while that arg is on.
 */
function sceneryReliefLookArgTypes(
  shownIf?: string,
): ArgTypes<SceneryReliefLookArgs> {
  const shown = shownIf ? { if: { arg: shownIf } } : {};
  const ramped = { if: { arg: 'reliefColor', eq: 'ramp' } };
  const lined = { if: { arg: 'reliefContours' } };
  return {
    reliefColor: {
      control: { type: 'inline-radio' },
      options: ['flat', 'ramp'],
      description:
        'The land in one colour, the seabed in its own (`reliefSeabedColor`); or by height through `reliefRamp`. Changing any of the look builds nothing again.',
      table: { category: RELIEF },
      ...shown,
    },
    reliefLandColor: {
      ...color(RELIEF, 'The land\u2019s colour.'),
      if: { arg: 'reliefColor', eq: 'flat' },
    },
    reliefSeabedColor: {
      ...color(
        RELIEF,
        'The seabed\u2019s colour (`seabed.color`), darker with depth, where the look gives it no ramp: the flat seabed\u2019s too.',
      ),
      ...shown,
    },
    reliefRamp: {
      control: { type: 'select' },
      options: builtInColorRamps.map(ramp => ramp.name),
      description:
        'The colour ramp: TERRAIN (the default), ATLAS and TERRAIN-NORDIC run over heights of their own; any other over 0 to 2000 m (\u22123000 m with the seabed on it), unless `reliefRampRange` sets it.',
      table: { category: RELIEF },
      ...ramped,
    },
    reliefRampRange: {
      ...toggle(
        RELIEF,
        'Set the heights the ramp runs over (`reliefRampMin`, `reliefRampMax`) instead of its own.',
      ),
      ...ramped,
    },
    reliefRampMin: {
      ...range(
        -11000,
        9000,
        10,
        RELIEF,
        'The height at the ramp\u2019s low end, metres.',
      ),
      if: { arg: 'reliefRampRange' },
    },
    reliefRampMax: {
      ...range(-11000, 9000, 10, RELIEF, 'The height at its high end, metres.'),
      if: { arg: 'reliefRampRange' },
    },
    reliefRampReverse: {
      ...toggle(RELIEF, 'Run the ramp from high to low.'),
      ...ramped,
    },
    reliefSeabed: {
      control: { type: 'inline-radio' },
      options: ['plain', 'ramp', 'bathymetry'],
      description:
        'The seabed: PLAIN, its own colour (`reliefSeabedColor`), darker with depth; the land\u2019s RAMP too, across both; or BATHYMETRY, a ramp of its own.',
      table: { category: RELIEF },
      ...ramped,
    },
    reliefContours: {
      ...toggle(
        RELIEF,
        'Contour lines over the relief, from the sea\u2019s level.',
      ),
      ...shown,
    },
    reliefContourInterval: {
      ...range(1, 1000, 1, RELIEF, 'Metres between contour lines.'),
      ...lined,
    },
    reliefContourMajor: {
      ...range(
        0,
        10,
        1,
        RELIEF,
        'Every how many lines a major one, twice as wide; 0 for none.',
      ),
      ...lined,
    },
    reliefContourThickness: {
      ...range(
        0.1,
        3,
        0.1,
        RELIEF,
        'The lines\u2019 width, about pixels each side.',
      ),
      ...lined,
    },
    reliefContourMode: {
      control: { type: 'inline-radio' },
      options: ['darken', 'lighten', 'mixed'],
      description:
        'How a line shades the ground: DARKEN, LIGHTEN, or MIXED toward `reliefContourColor`.',
      table: { category: RELIEF },
      ...lined,
    },
    reliefContourFactor: {
      ...range(0, 1, 0.05, RELIEF, 'How strongly a line shades.'),
      ...lined,
    },
    reliefContourColor: {
      ...color(RELIEF, 'The lines\u2019 colour, MIXED.'),
      if: { arg: 'reliefContourMode', eq: 'mixed' },
    },
    reliefContourSeabed: {
      ...toggle(RELIEF, 'Contour lines on the seabed too.'),
      ...lined,
    },
    reliefContourLabels: {
      ...toggle(
        RELIEF,
        'The major lines\u2019 heights written along them on the ground (`contours.labels`); none on the seabed while the sea has water.',
      ),
      ...lined,
    },
    reliefContourLabelBaseline: {
      control: { type: 'inline-radio' },
      options: ['top', 'middle', 'bottom'],
      description:
        'Where a contour label\u2019s text lies by its line (`contours.labels.baseline`): across it (MIDDLE), hanging from it on the downhill side (TOP), or standing on it on the uphill side (BOTTOM).',
      table: { category: RELIEF },
      ...lined,
    },
    reliefContourLabelFlip: {
      ...toggle(
        RELIEF,
        'Contour labels turned to read left to right on screen (`contours.labels.flip`); off, the top of the text always uphill, as on a paper map.',
      ),
      ...lined,
    },
    reliefLocalLook: {
      ...toggle(
        RELIEF,
        'The finest layer a look of its own (`layerLooks`): a rainbow over its depths, \u2212130 to \u221260 m, and lines every 5 m, a major one every 25 m.',
      ),
      ...shown,
    },
  };
}

const CONTOUR_MODES = {
  darken: ContourColorMode.darken,
  lighten: ContourColorMode.lighten,
  mixed: ContourColorMode.mixed,
};

// The contour labels asked for: the defaults, but where the text lies by its line and
// whether it turns to read left to right.
const contourLabelsOf = (a: SceneryReliefLookArgs) => ({
  baseline: a.reliefContourLabelBaseline,
  flip: a.reliefContourLabelFlip,
});

/**
 * A relief's `color`, `seabed`, `contours` and `layerLooks` from {@link SceneryReliefLookArgs},
 * for a relief of `layers` (the last, the finest, takes `reliefLocalLook`).
 */
function sceneryReliefLookFromArgs(
  args: Partial<SceneryReliefLookArgs>,
  layers: ReliefLayer[],
): Pick<GeoReliefProps, 'color' | 'seabed' | 'contours' | 'layerLooks'> {
  const a = { ...sceneryReliefLookArgs, ...args };
  const seabed =
    a.reliefSeabed === 'bathymetry' ? { ramp: 'bathymetry' } : a.reliefSeabed;
  const finest = layers[layers.length - 1];
  return {
    seabed: { color: a.reliefSeabedColor },
    color:
      a.reliefColor === 'ramp'
        ? {
            ramp: a.reliefRamp,
            ...(a.reliefRampRange
              ? { min: a.reliefRampMin, max: a.reliefRampMax }
              : {}),
            reverse: a.reliefRampReverse,
            seabed,
          }
        : a.reliefLandColor,
    contours: a.reliefContours && {
      interval: a.reliefContourInterval,
      major: a.reliefContourMajor,
      thickness: a.reliefContourThickness,
      colorMode: CONTOUR_MODES[a.reliefContourMode],
      factor: a.reliefContourFactor,
      color: a.reliefContourColor,
      seabed: a.reliefContourSeabed,
      labels: a.reliefContourLabels && contourLabelsOf(a),
    },
    layerLooks:
      a.reliefLocalLook && finest
        ? {
            [finest.id]: {
              color: { ramp: 'rainbow', min: -130, max: -60, seabed: 'ramp' },
              contours: {
                interval: 5,
                major: 5,
                labels:
                  a.reliefContours &&
                  a.reliefContourLabels &&
                  contourLabelsOf(a),
              },
            },
          }
        : undefined,
  };
}

/**
 * The demo reliefs around the field, coarse to fine, for a relief drawn from tiles: the finest
 * wins where they have data (see scripts/generate-relief.js).
 */
export const SCENERY_DEMO_RELIEF_LAYERS: ReliefLayer[] = [
  { id: 'etopo-2022-world' },
  { id: 'etopo-2022-nordic', feather: 20000 },
  { id: 'etopo-2022-15s-sw-norway', feather: 3000 },
  { id: 'emodnet-2020-sw-norway', feather: 1500 },
  { id: 'emodnet-2020-volve', feather: 500 },
];

/**
 * The global demo relief alone (ETOPO 2022, 10′): the seabed, and the land, the world over.
 * What a story's relief is by default.
 */
export const SCENERY_GLOBAL_RELIEF: ReliefLayer[] = [
  SCENERY_DEMO_RELIEF_LAYERS[0],
];

/** A story's switch for the global relief alone (`SceneryGlobalRelief`): its sea's seabed. */
export type SceneryGlobalReliefArgs = { relief: boolean };

export const sceneryGlobalReliefArgs: SceneryGlobalReliefArgs = {
  relief: true,
};

export const sceneryGlobalReliefArgTypes: ArgTypes<SceneryGlobalReliefArgs> = {
  relief: toggle(
    RELIEF,
    'The relief (`<GeoRelief>`), the sea\u2019s seabed: the global demo relief, land and seabed the world over, flat at the sea\u2019s depth where it has no data. Off, there is no seabed: the void lies below the water.',
  ),
};

/** What each demo relief is, by id: the labels of a control of them. */
export const SCENERY_DEMO_RELIEF_LABELS: Record<string, string> = {
  'etopo-2022-world': 'ETOPO 2022, 10\u2032, the world',
  'etopo-2022-nordic': 'ETOPO 2022, 2\u2032, Norway to the British Isles',
  'etopo-2022-15s-sw-norway': 'ETOPO 2022, 15\u2033, Volve to the coast',
  'emodnet-2020-sw-norway': 'EMODnet, 1/8\u2032, Volve to the coast (sea only)',
  'emodnet-2020-volve': 'EMODnet, 1/16\u2032, around Volve (sea only)',
};

/**
 * A store surface baked into a relief layer by the demo store, as a story's own finest
 * layer: a field's sea bed, say, so the relief over it is the field's own top.
 */
export const sceneryBakedReliefLayer = (
  surfaceId: string,
  feather = 500,
): ReliefLayer => ({ id: bakedReliefId(surfaceId), feather });

// What a `hide` control offers: parts of the scenery whose pixels are left out while the rest
// is drawn and lit as with them there — what switching them off cannot show. Per part, what
// it hides of the `Scenery` and of its stage.
const SCENERY_HIDE: Record<
  string,
  { scenery: SceneryLayer[]; stage: SceneryStageLayer[] }
> = {
  sky: { scenery: ['sky'], stage: [] },
  clouds: { scenery: ['clouds'], stage: [] },
  sea: { scenery: ['sea', 'water', 'surface'], stage: ['surface'] },
  void: { scenery: ['void'], stage: [] },
};

/** A `hide` control for a Scenery story: parts of the scenery not to draw (see {@link sceneryHideFromArgs}). */
export const sceneryHideArgType = {
  control: { type: 'check' },
  options: Object.keys(SCENERY_HIDE),
  description:
    'Parts not to draw, for debugging: their pixels are left out, the rest drawn and lit as with them there, and nothing is rebuilt. SKY: the air behind the scene, its light and haze on the ground kept. CLOUDS: the 3D clouds, their shadows and light kept. SEA: its surface and the view in its water; the seabed is drawn as under the sea. VOID: its depths, its lid and the hollow, so what lies below the ground shows.',
  table: { category: 'Debug' },
} as const;

/** The layers a `hide` control's `hide` names, as the `Scenery`'s and a `SceneryStage`'s debug views take them. */
export function sceneryHideFromArgs(hide: string[] = []) {
  const parts = hide.filter(part => part in SCENERY_HIDE);
  return {
    scenery: parts.flatMap(part => SCENERY_HIDE[part].scenery),
    stage: parts.flatMap(part => SCENERY_HIDE[part].stage),
  };
}
/** A `SceneryStage`'s `outline` debug view as a control. */
export const sceneryOutlineArgType = {
  description:
    'The stage\u2019s `boundary` (grey) and its occupants\u2019 outlines at the sea\u2019s seabed (white) and at its surface (black), drawn over everything.',
  table: { category: 'Debug' },
} as const;

// The switch and the layers first: the Controls panel follows the args' order. On, the global
// relief alone: the seabed, and the land, the world over.
export const sceneryReliefArgs: SceneryReliefArgs = {
  relief: true,
  reliefLayers: SCENERY_GLOBAL_RELIEF.map(layer => layer.id),
  reliefFieldOpacity: 1,
  ...sceneryReliefLookArgs,
};

/** Controls for {@link SceneryReliefArgs}; with `shownIf`, the toggle shows only while that arg is on. */
export function sceneryReliefArgTypes(
  shownIf?: string,
): ArgTypes<SceneryReliefArgs> {
  return {
    relief: {
      ...toggle(
        RELIEF,
        'The relief (`GeoRelief`), the sea\u2019s seabed: flat at the sea\u2019s depth where no layer has data, with the land and seabed of the demo reliefs ticked in `reliefLayers`, merged coarse to fine, drawn from tiles over everything, the stage included. Off, there is no seabed: the void lies below the water.',
      ),
      ...(shownIf ? { if: { arg: shownIf } } : {}),
    },
    reliefLayers: {
      control: { type: 'check', labels: SCENERY_DEMO_RELIEF_LABELS },
      options: SCENERY_DEMO_RELIEF_LAYERS.map(layer => layer.id),
      description:
        'The demo reliefs merged, the finest wins where it has data, whatever the order ticked, faded in over 3, 1.5 and 0.5 km from where its data ends. None ticked: the flat seabed alone, no tiles. A story may add layers of its own over them. Changing them builds every tile again.',
      table: { category: RELIEF },
      if: { arg: 'relief' },
    },
    reliefFieldOpacity: {
      ...range(
        0,
        1,
        0.01,
        RELIEF,
        'How much of what lies under the seabed it hides over the fields (`fieldOpacity`): below 1 the data under it shows through. Crossing 1 rebuilds the seabed\u2019s materials, which compile again.',
      ),
      if: { arg: 'relief' },
    },
    ...sceneryReliefLookArgTypes('relief'),
  };
}

/**
 * Where a story's scene lies on the map when no `UtmArea` places it: at the sun's place
 * (see {@link SceneryArgs}), which Storybook leaves out of the args while the sun is set by hand.
 */
export const sceneryReliefFrame = (args: Partial<SceneryArgs>): GeoFrame =>
  geoFrameAt(
    args.sunLongitude ?? sceneryArgs.sunLongitude,
    args.sunLatitude ?? sceneryArgs.sunLatitude,
  );

/**
 * A `GeoRelief`'s props from {@link SceneryReliefArgs} while `relief` is on: the demo reliefs
 * ticked, then the story's own `local` layers, finest last (none: the flat seabed alone); its
 * progress reported to the story's progress display. None while it is off: no seabed.
 */
export const sceneryReliefFromArgs = (
  args: Partial<SceneryReliefArgs>,
  local: ReliefLayer[] = [],
): GeoReliefProps | undefined => {
  if (!(args.relief ?? sceneryReliefArgs.relief)) return undefined;
  const ticked = args.reliefLayers ?? sceneryReliefArgs.reliefLayers;
  const layers = [
    ...SCENERY_DEMO_RELIEF_LAYERS.filter(layer => ticked.includes(layer.id)),
    ...local,
  ];
  return {
    layers,
    ...sceneryReliefLookFromArgs(args, layers),
    fieldOpacity:
      args.reliefFieldOpacity ?? sceneryReliefArgs.reliefFieldOpacity,
    onProgress: reportReliefProgress,
  };
};

/** A story's inlet map (`Minimap`), off by default. */
export type SceneryMinimapArgs = {
  minimap: boolean;
};

export const sceneryMinimapArgs: SceneryMinimapArgs = {
  minimap: false,
};

export const sceneryMinimapArgTypes: ArgTypes<SceneryMinimapArgs> = {
  minimap: toggle(
    'Minimap',
    'An inlet map (`Minimap`) with its defaults and a camera marker, bottom right: the demo reliefs ticked in the relief\u2019s layers, whether the relief is drawn or not, in the story\u2019s map.',
  ),
};

/** The demo reliefs a story's minimap draws: those `ticked`, coarse to fine. All of them by default. */
export const sceneryMinimapLayers = (
  ticked: string[] = SCENERY_DEMO_RELIEF_LAYERS.map(layer => layer.id),
): ReliefLayer[] =>
  SCENERY_DEMO_RELIEF_LAYERS.filter(layer => ticked.includes(layer.id));
