import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { createWaterPlane } from '../../../sdk/geometries/water-geometry';
import type { Vec3 } from '../../../sdk/types/common';
import { directionFromCompass } from '../../../sdk/utils/vector-operations';
import type { WaterQuality } from '../../../sdk/weather/sea-state';
import {
  SKY_PRESETS,
  WEATHER_LOCAL_RADIUS,
  type SkyPreset,
  type WeatherState,
} from '../../../sdk/weather/weather';
import type { WeatherGusts } from '../../../sdk/weather/wind-field';
import {
  SceneryArgsFeatures,
  SceneryGlobalRelief,
} from '../../../storybook/components/scenery-features';
import {
  foamLifeOf,
  sceneryArgs,
  sceneryPropsFromArgs,
  sceneryReliefBaseArgs,
  sceneryReliefBaseArgTypes,
  sceneryReliefFrame,
  scenerySunPosition,
  type SceneryArgs,
} from '../../../storybook/components/scenery-controls';
import {
  SceneryStoryRendering,
  StoryOitPipeline,
} from '../../../storybook/components/scenery-story-rendering';
import { SeaStoryLighting } from '../../../storybook/components/SeaStoryLighting';
import {
  waterClarityArgType,
  waterColorArgType,
  waterOpticsArgsOf,
  waterOpticsFromArgs,
} from '../../../storybook/components/water-optics-controls';
import {
  SEA_POSE_AZIMUTH,
  SEA_POSES,
  SeaBenchBridge,
  type SeaBench,
  type SeaBenchConditions,
  type SeaPoseName,
  type SeaTimes,
  type SeaTourResult,
} from '../../../storybook/debug/sea-bench';
import { setStoryArgs } from '../../../storybook/debug/videx3d';
import { Canvas3dDecorator } from '../../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../../storybook/decorators/generators-provider-decorator';
import { RenderStats } from '../../Html/RenderStats/RenderStats';
import { Scenery } from '../../Scenery/Scenery';
import { SceneryClouds } from '../../Scenery/SceneryClouds';
import { SceneryStage } from '../../Scenery/SceneryStage';
import type { SceneryStageBounds } from '../../Scenery/scenery-stage';
import { Weather } from '../../Weather/Weather';
import { World } from '../../World/World';
import { Water } from '../Water';
import {
  WATER_DEBUG_VIEWS,
  type WaterDebugView,
  type WaterFoamTuning,
  type WaterWaveTuning,
} from '../water-material';

// The sea alone, to time it (documents/working/water.md, "Measuring"): the stand-alone `Water` or a
// `Scenery`'s endless sea, with the same sun, wind and poses, in a canvas of a fixed size at a
// fixed pixel ratio. The panel (top right) runs `window.videx3d.seaBench`
// (src/storybook/debug/sea-bench.ts) and shows what it measured, with the conditions.

const VIEWPORTS = {
  '960x540': [960, 540],
  '1280x720': [1280, 720],
  '1920x1080': [1920, 1080],
  fill: null,
} as const;
type Viewport = keyof typeof VIEWPORTS;

// The stand-alone sea: a plane the size of a large field. Seen from higher than 20 km its edge
// is in view, so the poses from there up are the Scenery's alone.
const WATER_SIZE = 50000;
// The stand-alone sea displaced: a smaller plane, fine enough for its long waves.
const DISPLACED_SIZE = 6000;
const DISPLACED_SEGMENTS = 1024;
const WATER_POSES: SeaPoseName[] = ['2m', '30m', '300m', '2km', '20km', 'down'];
const SCENERY_POSES = Object.keys(SEA_POSES) as SeaPoseName[];

// As the Scenery's Timelapse: a stage over the field, a seabed 100 m down.
const STAGE: SceneryStageBounds = [-5000, -5000, 5000, 5000];
const DEPTH = 100;

const PRESETS = Object.keys(SKY_PRESETS) as SkyPreset[];

type SeaBenchArgs = {
  viewport: Viewport;
  pixelRatio: number;
  scene: 'water' | 'scenery';
  /** the stand-alone sea's quality (`Water`'s `quality`) */
  quality: WaterQuality;
  /** the water's look (`optics`): the colour of water too deep to see through */
  opticsColor: string;
  /** and how far one sees through it, metres */
  opticsClarity: number;
  pose: SeaPoseName;
  sunHour: number;
  windSpeed: number;
  /** the compass bearing the wind blows toward */
  windDirection: number;
  /** a swell's significant height, metres: 0 none */
  swellHeight: number;
  /** its peak period, seconds */
  swellPeriod: number;
  /** the compass bearing it comes from */
  swellFrom: number;
  foamAmount: number;
  /** the waves' slopes for show (`steepness`); 1 as the spectrum gives them */
  steepness: number;
  /** ⚠️ Tuning (`WaterWaveTuning`): the short waves' least spreading exponent; 1 as now */
  spreadFloor: number;
  /** ⚠️ Tuning: waves above this many times the peak frequency fade out; 0 none */
  tail: number;
  /** ⚠️ Tuning: the ripples' strength; 1 as now */
  ripples: number;
  /** ⚠️ Tuning: the layers hex-tiled; off reads one plain copy (repeats) */
  hex: boolean;
  /** ⚠️ Tuning: the hex blend sharpened by this power; 1 as now */
  hexSharpness: number;
  /** ⚠️ Foam tuning (`WaterFoamTuning`), defaults as drawn */
  foamBreakup: number;
  foamEdge: number;
  foamFroth: number;
  foamFalloff: number;
  foamFarFade: number;
  foamOpacity: number;
  foamLit: number;
  foamLift: number;
  foamGrain: number;
  foamGrainScale: number;
  foamNarrow: number;
  /** ⚠️ Debug: a view of the sea in place of its surface (`WaterFoamTuning.debug`) */
  debugView: WaterDebugView;
  /** the gusts' strength as the wind gives it (`gustStrengthFor`) */
  gustAuto: boolean;
  /** the gusts' strength, where not as the wind gives it (`WeatherGusts.strength`) */
  gustStrength: number;
  /** the largest gusts across, metres (`WeatherGusts.scale`) */
  gustScale: number;
  /** the share of the slicks the wind allows (`WeatherGusts.slicks`) */
  slicks: number;
  /** the slicks across, metres (`WeatherGusts.slickScale`) */
  slickScale: number;
  /** ⚠️ Tuning (`WaterWaveTuning.roughReflect`) */
  roughReflect: number;
  /** the stand-alone sea's vertices moved by its long waves (`Water`'s `displacement`) */
  displacement: boolean;
  /** how much of the sun's glitter both seas draw (`sparkle`): 0 none */
  sparkle: number;
  /** how much light through the crests both seas draw (`crestLight`): 0 none, 1 as modelled */
  crestLight: number;
  /** the whitecaps' life (`foamLife`), both seas: by the quality, or on or off */
  foamLife: 'auto' | 'on' | 'off';
  /** 0 for water's own Fresnel; above, the old Schlick exponent (`fresnelPower`) */
  fresnelPower: number;
  /** the stand-alone sea's scene lit by the studio HDR too (`scene.environment`), which it then reflects */
  studioEnvironment: boolean;
  stage: boolean;
  /** the global relief: the Scenery's seabed (off: the flat seabed alone) */
  relief: boolean;
  /** its base level (`GeoRelief`'s `baseDepth`) */
  reliefBaseDepth: number;
  /** the waves (and clouds) held still: the enclosing `Weather`'s clock paused */
  paused: boolean;
  /** the waves' (and clouds') pace: the `Weather`'s `timeScale` */
  timeScale: number;
  clouds: 'none' | SkyPreset;
  /** what draws the frame: R3F's own render, or an `OITRenderPass` pipeline (as the scenery stories' `pipeline`) */
  pipeline: 'default' | 'oit';
  /** the frame stats overlay (`RenderStats`), bottom left */
  stats: boolean;
};

// The wave model's open choices, as the args have them.
const tuningOf = (args: SeaBenchArgs): WaterWaveTuning => ({
  spreadFloor: args.spreadFloor,
  tail: args.tail > 0 ? args.tail : undefined,
  ripples: args.ripples,
  hex: args.hex,
  hexSharpness: args.hexSharpness,
  roughReflect: args.roughReflect,
});

// The weather's gusts and slicks, as the args have them.
const gustsOf = (args: SeaBenchArgs): WeatherGusts => ({
  strength: args.gustAuto ? undefined : args.gustStrength,
  scale: args.gustScale,
  slicks: args.slicks,
  slickScale: args.slickScale,
});

// The foam's shaping, as the args have it.
const foamTuningOf = (args: SeaBenchArgs): WaterFoamTuning => ({
  breakup: args.foamBreakup,
  edge: args.foamEdge,
  froth: args.foamFroth,
  falloff: args.foamFalloff,
  farFade: args.foamFarFade,
  opacity: args.foamOpacity,
  lit: args.foamLit,
  lift: args.foamLift,
  grain: args.foamGrain,
  grainScale: args.foamGrainScale,
  narrow: args.foamNarrow,
  debug: args.debugView,
});

// The Scenery's args the bench sets; the rest as the scenery stories have them.
const benchSceneryArgs = (args: SeaBenchArgs): SceneryArgs => ({
  ...sceneryArgs,
  pipeline: args.pipeline,
  sunFromTime: true,
  sunHour: args.sunHour,
  windSpeed: args.windSpeed,
  windDirection: args.windDirection,
  swellHeight: args.swellHeight,
  swellPeriod: args.swellPeriod,
  swellFrom: args.swellFrom,
  foamAmount: args.foamAmount,
  seaSteepness: args.steepness,
  seaWaveTuning: tuningOf(args),
  seaFoamTuning: foamTuningOf(args),
  scenerySeaQuality: args.quality,
  seaColor: args.opticsColor,
  seaClarity: args.opticsClarity,
  seaSparkle: args.sparkle,
  seaCrestLight: args.crestLight,
  seaFoamLife: args.foamLife,
  seaFresnelPower: args.fresnelPower,
});

// The camera to the pose, once the controls are there, and again as it changes.
const BenchPose = ({ pose }: { pose: SeaPoseName }) => {
  useEffect(() => {
    let frame = 0;
    const tryPose = () => {
      const camera = window.videx3d?.camera;
      if (camera?.controls)
        void camera.orbit({
          ...SEA_POSES[pose],
          azimuth: SEA_POSE_AZIMUTH,
          target: [0, 0, 0],
          transition: false,
        });
      else frame = requestAnimationFrame(tryPose);
    };
    tryPose();
    return () => cancelAnimationFrame(frame);
  }, [pose]);
  return null;
};

const StandAlone = ({
  args,
  scenery,
}: {
  args: SeaBenchArgs;
  scenery: SceneryArgs;
}) => {
  // Displaced, a plane fine enough for its long waves: 6 km at about 6 m a vertex.
  const geometry = useMemo(
    () =>
      args.displacement
        ? createWaterPlane({
            size: DISPLACED_SIZE,
            surfaceSegments: DISPLACED_SEGMENTS,
          })
        : createWaterPlane({ size: WATER_SIZE }),
    [args.displacement],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  const optics = useMemo(
    () => waterOpticsFromArgs(args.opticsColor, args.opticsClarity),
    [args.opticsColor, args.opticsClarity],
  );
  const { azimuth, elevation } = scenerySunPosition(scenery);
  const sunDirection = directionFromCompass(azimuth, elevation) as Vec3;
  return (
    <>
      {args.pipeline === 'oit' && <StoryOitPipeline />}
      {/* The sky's sun, the Water's own default warm white: the sea's glint takes it. */}
      <SeaStoryLighting
        sunDirection={sunDirection}
        environment={args.studioEnvironment}
      />
      <Water
        geometry={geometry}
        quality={args.quality}
        optics={optics}
        displacement={args.displacement}
        // Its wind and swell the bench's Weather's: it draws the weather's sea.
        foamAmount={args.foamAmount}
        steepness={args.steepness}
        waveTuning={tuningOf(args)}
        foamTuning={foamTuningOf(args)}
        // Its gradient as the Water stories', where the scene has no environment.
        skyColor="#465a6a"
        // The old Fresnel where the sea args ask for it, as the Scenery's sea.
        fresnelPower={
          scenery.seaFresnelPower > 0 ? scenery.seaFresnelPower : undefined
        }
        sparkle={scenery.seaSparkle}
        crestLight={scenery.seaCrestLight}
        foamLife={foamLifeOf(scenery.seaFoamLife)}
      />
    </>
  );
};

const weatherOf = (preset: SkyPreset): WeatherState => {
  const { layers, wind } = SKY_PRESETS[preset];
  return {
    wind,
    clouds: [...layers],
    local: { radius: WEATHER_LOCAL_RADIUS },
  };
};

// The bench's weather: a preset's sky, or none; the wind, its gusts and the swell the args',
// which both scenes' seas take from it (they draw the weather's sea), and the clock, which
// `paused` and `timeScale` set.
const useBenchWeather = (args: SeaBenchArgs): WeatherState => {
  const { clouds, windSpeed, windDirection } = args;
  const { swellHeight, swellPeriod, swellFrom } = args;
  const { gustAuto, gustStrength, gustScale, slicks, slickScale } = args;
  return useMemo(() => {
    const gusts = gustsOf({
      gustAuto,
      gustStrength,
      gustScale,
      slicks,
      slickScale,
    } as SeaBenchArgs);
    // Hidden for the stand-alone sea, the `clouds` arg is not passed at all.
    const localWeather =
      !clouds || clouds === 'none'
        ? { clouds: [], local: { radius: WEATHER_LOCAL_RADIUS } }
        : weatherOf(clouds);
    return {
      ...localWeather,
      wind: { speed: windSpeed, from: (windDirection + 180) % 360, gusts },
      swell:
        swellHeight > 0
          ? [{ height: swellHeight, period: swellPeriod, from: swellFrom }]
          : [],
    };
  }, [
    clouds,
    windSpeed,
    windDirection,
    swellHeight,
    swellPeriod,
    swellFrom,
    gustAuto,
    gustStrength,
    gustScale,
    slicks,
    slickScale,
  ]);
};

const SceneryScene = ({
  args,
  scenery,
}: {
  args: SeaBenchArgs;
  scenery: SceneryArgs;
}) => {
  const weather = useBenchWeather(args);
  const element = (
    <Scenery {...sceneryPropsFromArgs(scenery)}>
      <SceneryArgsFeatures
        args={scenery}
        weather
        sea={{ level: 0, depth: DEPTH }}
        subsurface={{}}
      />
      {args.stage && <SceneryStage boundary={STAGE} />}
      {args.clouds && args.clouds !== 'none' && (
        <SceneryClouds quality="medium" />
      )}
    </Scenery>
  );
  return (
    <World frame={sceneryReliefFrame(scenery)} globe={scenery.globe}>
      <SceneryStoryRendering args={scenery} />
      <Weather
        weather={weather}
        paused={args.paused}
        timeScale={args.timeScale}
      >
        {element}
      </Weather>
      <SceneryGlobalRelief
        depth={DEPTH}
        flat={!args.relief}
        baseDepth={args.reliefBaseDepth}
      />
    </World>
  );
};

const SeaBenchStory = (args: SeaBenchArgs) => {
  const scenery = benchSceneryArgs(args);
  const standAlone = args.scene === 'water';
  const weather = useBenchWeather(args);
  return (
    <>
      {standAlone ? (
        <Weather
          weather={weather}
          paused={args.paused}
          timeScale={args.timeScale}
        >
          <StandAlone args={args} scenery={scenery} />
        </Weather>
      ) : (
        <SceneryScene args={args} scenery={scenery} />
      )}
      <BenchPose pose={args.pose} />
      <SeaBenchBridge poses={standAlone ? WATER_POSES : SCENERY_POSES} />
      {args.stats && <RenderStats origin="bottom-left" />}
    </>
  );
};

const PANEL: CSSProperties = {
  position: 'fixed',
  top: 10,
  right: 10,
  zIndex: 10,
  width: 360,
  maxHeight: 'calc(100vh - 20px)',
  overflow: 'auto',
  padding: 8,
  background: 'rgba(20, 22, 26, 0.85)',
  color: '#ddd',
  font: '11px monospace',
  borderRadius: 4,
};
const ROW: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 3,
  alignItems: 'center',
  marginBottom: 4,
};
const BUTTON: CSSProperties = { fontSize: 11, padding: '1px 5px' };

const conditionsText = (c: SeaBenchConditions) =>
  [
    `${c.viewport.join('×')} css @${c.pixelRatio} → ${c.drawingBuffer.join('×')}`,
    c.gpu,
    ...(c.hookedWebGL.length > 0
      ? [`⚠ WebGL hooked: ${c.hookedWebGL.join(', ')} (CPU times off)`]
      : []),
  ].join('\n');

const timesText = (t: SeaTimes) =>
  `sea ${t.sea} ms, frame ${t.frame}, cpu ${t.cpu}\n` +
  Object.entries(t.draws)
    .map(([name, ms]) => `  ${name.padEnd(13)} ${ms}`)
    .join('\n');

const tourText = (r: SeaTourResult) =>
  Object.entries(r.poses)
    .map(
      ([name, t]) =>
        `${name.padEnd(7)} sea ${String(t.sea).padEnd(6)} frame ${String(t.frame).padEnd(6)} ×${t.spread}  ` +
        Object.entries(t.draws)
          .map(([group, ms]) => `${group} ${ms}`)
          .join(', '),
    )
    .join('\n');

const bench = (): SeaBench => {
  const found = window.videx3d?.seaBench;
  if (!found) throw new Error('no sea bench yet');
  return found;
};

// The bench's buttons and what it measured last: outside the canvas, so it is in none of it.
const BenchPanel = ({ args }: { args: SeaBenchArgs }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async <T extends { conditions: SeaBenchConditions }>(
    label: string,
    work: () => Promise<T>,
    format: (result: T) => string,
  ) => {
    if (busy) return;
    setBusy(true);
    setText(`${label}…`);
    try {
      const result = await work();
      console.log(`sea bench ${label}`, result);
      setText(
        `${label}\n${format(result)}\n${conditionsText(result.conditions)}`,
      );
    } catch (error) {
      setText(`${label}: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  };
  const poses = args.scene === 'water' ? WATER_POSES : SCENERY_POSES;
  const buttons: [string, () => void][] = [
    ['frames', () => void run('frames', () => bench().frames(), timesText)],
    ['tour', () => void run('tour', () => bench().tour(), tourText)],
    [
      'cool 30 s',
      () =>
        void run(
          'cool 30 s',
          async () => {
            await bench().hold(30);
            return { conditions: bench().conditions() };
          },
          () => 'held',
        ),
    ],
  ];
  return (
    <div style={PANEL}>
      <div style={ROW}>
        pose
        {poses.map(name => (
          <button
            key={name}
            style={{
              ...BUTTON,
              fontWeight: args.pose === name ? 'bold' : undefined,
            }}
            onClick={() => void setStoryArgs({ pose: name })}
          >
            {name}
          </button>
        ))}
      </div>
      <div style={ROW}>
        time
        {buttons.map(([label, click]) => (
          <button key={label} style={BUTTON} disabled={busy} onClick={click}>
            {label}
          </button>
        ))}
      </div>
      <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{text}</pre>
    </div>
  );
};

// The canvas in a box of a fixed size (VIEWPORTS), the panel over the frame's top right; 'fill'
// fills the frame.
const viewportDecorator: Decorator = (Story, { args }) => {
  const size = VIEWPORTS[(args as SeaBenchArgs).viewport];
  return (
    <>
      {size ? (
        <div
          style={{
            position: 'relative',
            width: size[0],
            height: size[1],
            overflow: 'hidden',
          }}
        >
          {Story()}
        </div>
      ) : (
        Story()
      )}
      <BenchPanel args={args as SeaBenchArgs} />
    </>
  );
};

/**
 * The sea alone, for timing it: a `Scenery`'s sea or the stand-alone `Water` under the same sun,
 * wind and poses, with a panel (top right) that runs `window.videx3d.seaBench`.
 */
const meta = {
  title: 'Debug/Water/Sea Bench',
  component: SeaBenchStory,
  decorators: [
    Canvas3dDecorator,
    // The relief's tiles, read from the store by a generator.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    viewportDecorator,
  ],
  parameters: {
    layout: 'fullscreen',
    scale: 1000,
    // Past the horizon from 1000 km up.
    far: 5000000,
    // The stand-alone sea's sky; a Scenery draws its own over it.
    background: '#bcd4e6',
    autoClear: true,
    cameraPosition: [0, 300, -1000],
    cameraTarget: [0, 0, 0],
    // A Scenery lights its own; the stand-alone sea's, SeaStoryLighting.
    ownLighting: () => true,
    pixelRatio: (args: SeaBenchArgs) => args.pixelRatio,
  },
  argTypes: {
    viewport: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: Object.keys(VIEWPORTS),
      description:
        'The canvas’s size in CSS pixels, fixed whatever the frame’s; FILL fills the frame.',
    },
    pixelRatio: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: [1, 1.5, 2],
      description: 'The canvas’s pixel ratio, fixed whatever the screen’s.',
    },
    scene: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: ['water', 'scenery'],
      description:
        'OCEAN: the stand-alone `Water`, a 50 km plane. SCENERY: a `Scenery`’s endless sea, with a stage over the field as in its Timelapse.',
    },
    quality: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: ['basic', 'low', 'medium', 'high', 'ultra'],
      description:
        'The sea’s `quality` (`WATER_QUALITY`, `WATER_QUALITY_DEFINES`): BASIC no waves, the sea as from space, flat, the sky’s reflection and the sun’s glint (widened by the waves’ mean roughness) over its water, no foam, nothing baked; LOW three coarse layers, no gusts or slicks, no crest light, the sky’s gradient alone in the reflection; MEDIUM four layers, down to 0.23 m waves; HIGH ripples below that, to about 4 cm, the sun’s glitter, the whitecaps’ life and the waves filtered along the view (4×); ULTRA three times the waves a layer, filtered 8×.',
    },
    opticsColor: waterColorArgType('Bench'),
    opticsClarity: waterClarityArgType('Bench'),
    displacement: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description:
        'The stand-alone sea’s vertices moved by its long waves (`displacement`), on a 6 km plane of about 6 m a vertex (its edge shows from a few hundred metres up).',
      if: { arg: 'scene', eq: 'water' },
    },
    studioEnvironment: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description:
        'The studio HDR as `scene.environment`: the stand-alone sea reflects it in place of its gradient.',
      if: { arg: 'scene', eq: 'water' },
    },
    debugView: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: WATER_DEBUG_VIEWS,
      description:
        'WHITECAPS: grey by the crests’ height, red where foam forms, blue on the crests’ backs (the side the foam trails on as they run on downwind), amber on their fronts. CRESTS: the crests’ height as a ramp (blue low, red high), the foam’s threshold for the wind as a white line. WIND: the local wind over the mean (blue a lull, white the mean, red a gust, full at ±50 %), green where a slick lies.',
    },
    pose: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: SCENERY_POSES,
      description:
        'The camera’s height over the sea, looking south about the origin; DOWN straight down from 2 km. The stand-alone sea’s edge shows from 20 km, and from 100 km it is out of sight.',
    },
    sunHour: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 24, step: 0.1 },
      description:
        'Local solar time, on the scenery stories’ date and place (2024-09-10, 58.4° N).',
    },
    windSpeed: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 25, step: 0.5 },
    },
    windDirection: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 360, step: 1 },
      description: 'The compass bearing the wind blows toward.',
    },
    swellHeight: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 6, step: 0.1 },
      description:
        'A swell from weather far away (the Weather’s `swell`): its significant height in metres. 0 none.',
    },
    swellPeriod: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 4, max: 20, step: 0.5 },
      description: 'The swell’s peak period, in seconds.',
      if: { arg: 'swellHeight', truthy: true },
    },
    swellFrom: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 360, step: 1 },
      description: 'The compass bearing the swell comes from.',
      if: { arg: 'swellHeight', truthy: true },
    },
    foamAmount: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 1, step: 0.01 },
    },
    sparkle: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 2, step: 0.05 },
      description:
        'The sun’s glitter (`sparkle`), both seas: the glint broken into the glints of ripples too small to draw, where a pixel holds few of them, the same mean. 0 none (compiled out; the default on low and medium), 1 as modelled (the default on high and ultra). Recompiles as it turns on or off.',
    },
    crestLight: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 3, step: 0.05 },
      description:
        'The sun’s light through the waves’ crests (`crestLight`), both seas, with the sun behind them: a turquoise glow high on the waves, from the water’s own colour and clarity. 0 none, 1 as modelled (the default).',
    },
    foamLife: {
      table: { category: 'Conditions' },
      control: { type: 'inline-radio' },
      options: ['auto', 'on', 'off'],
      description:
        'The whitecaps’ life (`foamLife`), both seas: the foam a breaking crest leaves trails behind it, drifts downwind, fades, and is gathered by the wind into streaks, about the camera. AUTO: as the quality (high and ultra). Recompiles as it turns on or off.',
    },
    fresnelPower: {
      table: { category: 'Conditions' },
      control: { type: 'range', min: 0, max: 8, step: 0.1 },
      description:
        '0: the reflection water has (Fresnel, IOR 1.333). Above: the old look (`fresnelPower`), Schlick’s curve with this exponent; 4 was the default. Recompiles as it turns on or off.',
    },
    steepness: {
      control: { type: 'range', min: 0, max: 2, step: 0.05 },
      description:
        'The waves’ slopes for show: 1 as the spectrum gives them (the stories used 0.7 before 2026-11).',
      table: { category: 'Wave model (tuning)' },
    },
    spreadFloor: {
      control: { type: 'range', min: 1, max: 20, step: 0.5 },
      description:
        'The short waves’ least spreading exponent s (cos²ˢ). 1: nearly isotropic, some running upwind (as now); 4: about ±40°, none upwind; 10+: long-crested.',
      table: { category: 'Wave model (tuning)' },
    },
    tail: {
      control: { type: 'range', min: 0, max: 10, step: 0.5 },
      description:
        'Waves above this many times the peak frequency fade out (3 ≈ what the Water drew before, ≈ 10 m waves at 10 m/s); 0 the whole tail (as now). Cutting it also weakens the ripples.',
      table: { category: 'Wave model (tuning)' },
    },
    ripples: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'The ripples (the finest layer read again, smaller); 0 off, their slopes only roughening the glint.',
      table: { category: 'Wave model (tuning)' },
    },
    hex: {
      control: { type: 'boolean' },
      description:
        'The layers read hex-tiled (as now); off reads one plain copy of each tile, which repeats — to see what the blend does to the crests.',
      table: { category: 'Wave model (tuning)' },
    },
    hexSharpness: {
      control: { type: 'range', min: 1, max: 8, step: 0.5 },
      description:
        'The hex cells’ blend sharpened by this power: less mixing of copies, so crests stay whole, at harder seams.',
      table: { category: 'Wave model (tuning)' },
    },
    foamBreakup: {
      control: { type: 'range', min: 0, max: 2, step: 0.05 },
      description:
        'The finer waves’ share in the crests the foam is cut from: higher, smaller and more broken patches. Default 0.8.',
      table: { category: 'Foam (tuning)' },
    },
    foamEdge: {
      control: { type: 'range', min: 0, max: 0.2, step: 0.005 },
      description:
        'The rim’s width up close: 0 hard cut-outs, higher a soft feather. Default 0.1.',
      table: { category: 'Foam (tuning)' },
    },
    foamFroth: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'How much the ripples dim the foam’s inside, so it is not one flat white. Default 0.45.',
      table: { category: 'Foam (tuning)' },
    },
    foamFalloff: {
      control: { type: 'range', min: 0.06, max: 1, step: 0.02 },
      description:
        'Where thin foam turns opaque up close: low, thin foam is opaque too; high, it stays a translucent veil. Default 0.6.',
      table: { category: 'Foam (tuning)' },
    },
    foamFarFade: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'The share of the foam lost once below a pixel (far off): 0 keeps its mean, the sea paling evenly as the wind rises. Default 0 (0.85 until 2026-11-16).',
      table: { category: 'Foam (tuning)' },
    },
    foamOpacity: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description: 'The most the foam covers. Default 1.',
      table: { category: 'Foam (tuning)' },
    },
    foamLit: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'The foam lit as a rough surface on the wave, by the same sky and sun as the water (albedo 0.8): 0 flat white, 1 fully lit (default).',
      table: { category: 'Foam (tuning)' },
    },
    foamLift: {
      control: { type: 'range', min: 0, max: 1, step: 0.01 },
      description: 'A brighter rim. Default 0.5.',
      table: { category: 'Foam (tuning)' },
    },
    foamGrain: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'Smooth noise in two octaves of world cells, roughening the rim and speckling thin foam; it fades out once a cell is under a pixel. Default 0.45.',
      table: { category: 'Foam (tuning)' },
    },
    foamGrainScale: {
      control: { type: 'range', min: 0.01, max: 1, step: 0.01 },
      description: 'The grain’s cell, metres. Default 0.06.',
      table: { category: 'Foam (tuning)' },
    },
    foamNarrow: {
      control: { type: 'range', min: 0, max: 3, step: 0.05 },
      description:
        'The foam narrowed toward the crest lines: long along a crest, thin across it. About as much of the sea stays foam. Default 1.',
      table: { category: 'Foam (tuning)' },
    },
    gustAuto: {
      control: { type: 'boolean' },
      description:
        'The gusts’ strength as the wind gives it (`gustStrengthFor`: about 0.38 in light air, 0.24 in a gale).',
      table: { category: 'Gusts (weather)' },
    },
    gustStrength: {
      control: { type: 'range', min: 0, max: 0.6, step: 0.01 },
      description:
        'The local wind’s spread about the mean, a share of it (one standard deviation). 0: no gusts.',
      table: { category: 'Gusts (weather)' },
      if: { arg: 'gustAuto', truthy: false },
    },
    gustScale: {
      control: { type: 'range', min: 200, max: 10000, step: 100 },
      description:
        'The largest gusts across, metres, running downwind; cat’s paws are a 25th of it.',
      table: { category: 'Gusts (weather)' },
    },
    slicks: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description:
        'The share of the slicks the wind allows (all in light air, none from about 10 m/s): calm streaks along the wind.',
      table: { category: 'Gusts (weather)' },
    },
    slickScale: {
      control: { type: 'range', min: 50, max: 2000, step: 10 },
      description:
        'The slicks across, metres; five times as long along the wind.',
      table: { category: 'Gusts (weather)' },
    },
    roughReflect: {
      control: { type: 'range', min: 0, max: 3, step: 0.05 },
      description:
        '⚠️ Tuning: how much rougher water (a gust) turns the reflection up the sky and hides more of it toward grazing, smoother (a lull, a slick) mirroring the horizon. 0: the gusts only change the glint. 1 as drawn.',
      table: { category: 'Gusts (weather)' },
    },
    stage: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description:
        'A `SceneryStage` over the field (10 km square), which draws the sea there and out to its reach.',
      if: { arg: 'scene', eq: 'scenery' },
    },
    relief: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description:
        'The global demo relief (`GeoRelief`), the sea\u2019s seabed: land and seabed the world over, flat at the sea\u2019s depth where it has no data. Off, the flat seabed alone, at the sea\u2019s depth.',
      if: { arg: 'scene', eq: 'scenery' },
    },
    reliefBaseDepth: {
      ...sceneryReliefBaseArgTypes().reliefBaseDepth,
      table: { category: 'Bench' },
      if: { arg: 'scene', eq: 'scenery' },
    },
    paused: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description:
        'The waves (and clouds) held still: the `Weather`’s clock paused. The camera and every control still work.',
    },
    timeScale: {
      table: { category: 'Bench' },
      control: { type: 'range', min: 0, max: 4, step: 0.05 },
      description:
        'The waves’ (and clouds’) pace: the `Weather`’s `timeScale`.',
    },
    clouds: {
      table: { category: 'Bench' },
      control: { type: 'select' },
      options: ['none', ...PRESETS],
      description:
        'A local weather’s sky (`SKY_PRESETS`), drawn by `SceneryClouds` at medium quality; the sea keeps its own wind.',
      if: { arg: 'scene', eq: 'scenery' },
    },
    pipeline: {
      table: { category: 'Bench' },
      control: { type: 'inline-radio' },
      options: ['default', 'oit'],
      description:
        '`default` lets R3F render; `oit` renders through an order-independent transparency pipeline (`OITRenderPass` with SMAA, then `OutputPass`), as a host with see-through data would. The sea is see-through, so it is drawn in the OIT passes there: `seaBench` sums each draw’s passes.',
    },
    stats: {
      table: { category: 'Bench' },
      control: { type: 'boolean' },
      description: 'The frame stats overlay (`RenderStats`), bottom left.',
    },
  },
  args: {
    viewport: '1920x1080',
    pixelRatio: 1,
    scene: 'scenery',
    quality: 'medium',
    opticsColor: waterOpticsArgsOf('realistic').color,
    opticsClarity: waterOpticsArgsOf('realistic').clarity,
    pose: '300m',
    sunHour: 10,
    windSpeed: 10,
    windDirection: 90,
    swellHeight: 0,
    swellPeriod: 12,
    swellFrom: 270,
    foamAmount: 0.5,
    steepness: 1,
    spreadFloor: 1,
    tail: 0,
    ripples: 1,
    hex: true,
    hexSharpness: 1,
    foamBreakup: 0.8,
    foamEdge: 0.1,
    foamFroth: 0.45,
    foamFalloff: 0.6,
    foamFarFade: 0,
    foamOpacity: 1,
    foamLit: 1,
    foamLift: 0.5,
    foamGrain: 0.45,
    foamGrainScale: 0.06,
    foamNarrow: 1,
    debugView: 'none',
    gustAuto: true,
    gustStrength: 0.3,
    gustScale: 3000,
    slicks: 1,
    slickScale: 400,
    roughReflect: 1,
    displacement: false,
    sparkle: 0,
    crestLight: 1,
    foamLife: 'auto',
    fresnelPower: 0,
    studioEnvironment: false,
    stage: true,
    relief: true,
    ...sceneryReliefBaseArgs,
    paused: false,
    timeScale: 1,
    clouds: 'none',
    pipeline: 'default',
    stats: false,
  },
} satisfies Meta<typeof SeaBenchStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A `Scenery`'s sea, with a stage over the field, 1920 × 1080 at a pixel ratio of 1, from 300 m. */
export const Default: Story = {};

/** The stand-alone `Water`, a 50 km plane, at the same size, sun, wind and pose. */
export const StandAloneWater: Story = {
  args: { scene: 'water' },
};
