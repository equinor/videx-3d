import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
import type {
  WeatherState,
  WeatherWindSource,
} from '../../sdk/weather/weather';
import {
  PARTICLE_ARG_TYPES,
  type ParticleStoryArgs,
  ParticlesStoryPipeline,
} from '../../storybook/components/particles-controls';
import {
  reportSceneryProgress,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../storybook/components/scenery-controls';
import { SceneryGlobalRelief } from '../../storybook/components/scenery-features';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import { Scenery } from '../Scenery/Scenery';
import { SceneryClouds } from '../Scenery/SceneryClouds';
import { ScenerySea } from '../Scenery/ScenerySea';
import { Weather } from '../Weather/Weather';
import { World } from '../World/World';
import { GeoWind } from './GeoWind';

const DEPTH = 100;
// The clock's rates, in weather seconds a second: held, real time, up to two hours a second.
const RATES = [0, 1, 10, 60, 600, 3600, 7200];

type WindArgs = {
  windField: WeatherWindSource;
  windSpeed: number;
  windFrom: number;
  seed: number;
  timeScale: number;
  hours: number;
  clouds: boolean;
  count: number;
  width: number;
  trail: number;
  speed: number;
  opacity: number;
  height: number;
  colorRamp: string;
  rampMax: number;
} & Pick<ParticleStoryArgs, 'pipeline' | 'antialias'> &
  ProgressArgs;

const WindStory = ({
  windField,
  windSpeed,
  windFrom,
  seed,
  timeScale,
  hours,
  clouds,
  count,
  width,
  trail,
  speed,
  opacity,
  height,
  colorRamp,
  rampMax,
  pipeline,
  antialias,
}: WindArgs) => {
  // A new weather only for another wind: the `Weather` takes a new object as a new weather.
  const weather = useMemo<WeatherState>(
    () => ({
      wind: { speed: windSpeed, from: windFrom },
      windField,
      systems: { seed },
    }),
    [windField, windSpeed, windFrom, seed],
  );
  return (
    <World frame={demoFrame}>
      <Weather weather={weather} time={hours * 3600} timeScale={timeScale}>
        <Scenery onProgress={reportSceneryProgress}>
          <ScenerySea level={0} depth={DEPTH} />
          {clouds && <SceneryClouds />}
        </Scenery>
        <SceneryGlobalRelief depth={DEPTH} />
        <GeoWind
          count={count}
          width={width}
          trail={trail}
          speed={speed}
          opacity={opacity}
          height={height}
          colorRamp={colorRamp}
          rampMax={rampMax}
        />
      </Weather>
      <ParticlesStoryPipeline pipeline={pipeline} antialias={antialias} />
    </World>
  );
};

const range = (
  min: number,
  max: number,
  step: number,
  category: string,
  description: string,
) => ({
  control: { type: 'range' as const, min, max, step },
  description,
  table: { category },
});

/**
 * The weather's wind as trails that run along it, coloured by its speed (`<GeoWind>`).
 *
 * With `windField` `'simulated'` they follow the wind about the weather systems the clouds are drawn
 * from: round the lows, in toward them, anticlockwise in the north and clockwise in the south.
 * `'static'`, the weather's own wind, the same everywhere. `timeScale` is the weather's clock, which
 * moves the systems and their clouds; `speed` is how fast the trails run along the wind, whatever
 * the clock does.
 */
const meta = {
  title: 'Components/Geo layers/GeoWind',
  component: WindStory,
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 100000000,
    cameraPosition: [0, 9000000, 13000000],
    // The Earth's centre, so the globe sits in the middle and the controls orbit it.
    cameraTarget: [0, -6371000, 0],
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    windField: 'simulated',
    windSpeed: 10,
    windFrom: 240,
    seed: 0,
    timeScale: 60,
    hours: 0,
    clouds: true,
    count: 6000,
    width: 2.5,
    trail: 2,
    speed: 1,
    opacity: 0.9,
    height: 12000,
    colorRamp: 'portland',
    rampMax: 25,
    pipeline: 'default',
    antialias: 'taa',
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    windField: {
      control: { type: 'inline-radio' },
      options: ['static', 'simulated'],
      description:
        'Where the wind comes from (`WeatherState.windField`): the same everywhere, or about the weather systems.',
      table: { category: 'Weather' },
    },
    windSpeed: range(
      0,
      30,
      0.5,
      'Weather',
      'The static wind’s speed, in m/s (`wind.speed`).',
    ),
    windFrom: range(
      0,
      360,
      5,
      'Weather',
      'The bearing the static wind blows from, in degrees (`wind.from`).',
    ),
    seed: range(
      0,
      20,
      1,
      'Weather',
      'Which weather (`systems.seed`), the clouds’ too.',
    ),
    timeScale: {
      control: { type: 'select' },
      options: RATES,
      description:
        'How many times faster than real the weather’s clock runs (`timeScale`): 1 is real time, 3600 an hour a second, 0 holds it.',
      table: { category: 'Weather' },
    },
    hours: range(
      0,
      240,
      3,
      'Weather',
      'Jump the weather’s clock this many hours on.',
    ),
    clouds: {
      description: 'Draw the clouds of the same weather.',
      table: { category: 'Weather' },
    },
    count: range(
      100,
      30000,
      100,
      'Trails',
      'How many trails, were the whole view filled with them.',
    ),
    width: range(0.5, 6, 0.5, 'Trails', 'Pixels across.'),
    trail: range(
      0.2,
      4,
      0.1,
      'Trails',
      'How many seconds of its way each trail shows.',
    ),
    speed: range(
      0.1,
      5,
      0.1,
      'Trails',
      'How fast they run along the wind: at 1, three pixels a second for each m/s.',
    ),
    opacity: range(0, 1, 0.05, 'Trails', 'How solid they are.'),
    height: range(
      0,
      20000,
      500,
      'Trails',
      'Metres over the sea they are drawn at, seen from afar.',
    ),
    colorRamp: {
      control: { type: 'select' },
      options: [
        'portland',
        'rainbow',
        'jet',
        'plasma',
        'salinity',
        'spectrum',
        'gray',
      ],
      description: 'The colours of the wind’s speed.',
      table: { category: 'Trails' },
    },
    rampMax: range(5, 40, 1, 'Trails', 'The speed the colours end at, in m/s.'),
    pipeline: PARTICLE_ARG_TYPES.pipeline,
    antialias: PARTICLE_ARG_TYPES.antialias,
  },
} satisfies Meta<typeof WindStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The whole Earth from space, the trails over its clouds. */
export const FromSpace: Story = {};

/** From some 1500 km over the North Sea: as many trails to the view, each as long on screen. */
export const NorthSea: Story = {
  parameters: {
    cameraPosition: [0, 1500000, 1000000],
    cameraTarget: [0, 0, 0],
  },
};

/** A wind that is the same everywhere: `windField` `'static'`, as the weather's `wind` says. */
export const Static: Story = {
  args: { windField: 'static' },
  parameters: {
    cameraPosition: [0, 200000, 200000],
    cameraTarget: [0, 0, 0],
  },
};
