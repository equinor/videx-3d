import { useFrame } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { GeoGrid } from '../../../sdk/layers/geo-value-tiles';
import type {
  WeatherState,
  WeatherWindAt,
  WeatherWindSource,
} from '../../../sdk/weather/weather';
import {
  reportSceneryProgress,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../../storybook/components/scenery-controls';
import { SceneryGlobalRelief } from '../../../storybook/components/scenery-features';
import { demoFrame } from '../../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../../storybook/decorators/progress-decorator';
import { Overlay } from '../../Html/Overlay/Overlay';
import { OverlayItem } from '../../Html/Overlay/OverlayItem';
import { GeoGridLayer } from '../../Layers/GeoGridLayer';
import { GeoWind } from '../../Layers/GeoWind';
import { Scenery } from '../../Scenery/Scenery';
import { SceneryClouds } from '../../Scenery/SceneryClouds';
import { ScenerySea } from '../../Scenery/ScenerySea';
import { World } from '../../World/World';
import { useWorld } from '../../World/world-context';
import { Weather } from '../Weather';
import { useWeatherClock, useWeatherWindField } from '../weather-context';

// The clock's rates, in weather seconds a second: held, real time, up to two hours a second.
const RATES = [0, 1, 10, 60, 600, 3600, 7200];
// Degrees between the places the wind is asked at: some 220 km.
const CELL = 2;
// How high over the sea its colours are drawn (metres): over the land, under the clouds.
const HEIGHT = 5000;
// How often it is asked anew, in the weather's seconds.
const EVERY = 3 * 3600;

type WindFieldArgs = {
  windField: WeatherWindSource;
  seed: number;
  hours: number;
  timeScale: number;
  clouds: boolean;
  speeds: boolean;
  trails: boolean;
  opacity: number;
  most: number;
} & ProgressArgs;

// The weather's wind over the Earth, as its speeds on a grid.
const WindSpeeds = ({ opacity, most }: { opacity: number; most: number }) => {
  const field = useWeatherWindField();
  const clock = useWeatherClock();
  const at = useRef<WeatherWindAt>({ speed: 0, from: 0 });
  const [step, setStep] = useState(0);
  useFrame(() => {
    const now = Math.floor((clock?.time ?? 0) / EVERY);
    if (now !== step) setStep(now);
  });
  const { source } = field ?? {};
  const grid = useMemo<GeoGrid | null>(() => {
    if (!field) return null;
    const nx = 360 / CELL + 1;
    const ny = 180 / CELL + 1;
    const values = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++)
        values[j * nx + i] =
          field.at(90 - j * CELL, -180 + i * CELL, at.current)?.speed ?? NaN;
    return { west: -180, north: 90, cell: CELL, nx, ny, values };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked again as the weather moves on
  }, [field, source, step]);
  return (
    <GeoGridLayer
      grid={grid}
      drape={false}
      height={HEIGHT}
      colorRamp="rainbow"
      rampMin={0}
      rampMax={most}
      opacity={opacity}
    />
  );
};

// The wind at the scene's place now, in words.
const WindHere = () => {
  const field = useWeatherWindField();
  const clock = useWeatherClock();
  const place = useWorld()?.globe.location;
  const text = useRef<HTMLSpanElement>(null);
  const at = useRef<WeatherWindAt>({ speed: 0, from: 0 });
  useEffect(() => {
    const timer = setInterval(() => {
      const wind =
        place && field?.at(place.latitude, place.longitude, at.current);
      if (text.current)
        text.current.textContent = `${((clock?.time ?? 0) / 3600).toFixed(1)} h: ${
          wind
            ? `${wind.speed.toFixed(1)} m/s from ${wind.from.toFixed(0)}°`
            : 'no wind'
        }`;
    }, 250);
    return () => clearInterval(timer);
  }, [field, clock, place]);
  return (
    <Overlay>
      <OverlayItem anchor="top-left">
        <span
          ref={text}
          style={{
            padding: '4px 8px',
            background: 'rgba(0, 0, 0, 0.5)',
            color: '#fff',
            font: '14px monospace',
          }}
        />
      </OverlayItem>
    </Overlay>
  );
};

const WindFieldStory = ({
  windField,
  seed,
  hours,
  timeScale,
  clouds,
  speeds,
  trails,
  opacity,
  most,
}: WindFieldArgs) => {
  const weather = useMemo<WeatherState>(
    () => ({ wind: { speed: 10, from: 240 }, windField, systems: { seed } }),
    [windField, seed],
  );
  return (
    <World frame={demoFrame}>
      <Weather weather={weather} time={hours * 3600} timeScale={timeScale}>
        <Scenery onProgress={reportSceneryProgress}>
          <ScenerySea level={0} depth={100} />
          {clouds && <SceneryClouds />}
          {speeds && (
            <WindSpeeds
              key={`${windField}/${seed}`}
              opacity={opacity}
              most={most}
            />
          )}
        </Scenery>
        <SceneryGlobalRelief depth={100} />
        {trails && <GeoWind />}
        <WindHere />
      </Weather>
    </World>
  );
};

/**
 * The weather's wind over the whole Earth (`useWeatherWindField`), its speeds as colours, with the
 * clouds drawn from the same weather systems over it. Simulated, the cyclones are calm in the
 * middle with the strong wind about them, and the trades run in a band to either side of the
 * equator; static, one colour everywhere. See `documents/working/wind.md`.
 */
const meta = {
  title: 'Debug/Weather/Wind field',
  component: WindFieldStory,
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
    seed: 0,
    hours: 0,
    timeScale: 1,
    clouds: true,
    speeds: true,
    trails: false,
    opacity: 0.6,
    most: 25,
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    windField: {
      control: { type: 'inline-radio' },
      options: ['static', 'simulated'],
      description: 'Where the wind comes from (`WeatherState.windField`).',
    },
    seed: {
      control: { type: 'range', min: 0, max: 20, step: 1 },
      description: 'Which weather (`systems.seed`), the clouds’ too.',
    },
    hours: {
      control: { type: 'range', min: 0, max: 240, step: 3 },
      description: 'Jump the weather’s clock this many hours on.',
    },
    timeScale: {
      control: { type: 'select' },
      options: RATES,
      description:
        'How many times faster than real the weather’s clock runs (`timeScale`): 1 is real time, 3600 an hour a second, 0 holds it.',
    },
    clouds: { description: 'Draw the clouds of the same weather.' },
    speeds: { description: 'Draw the wind’s speeds as colours.' },
    trails: { description: 'Draw the wind as trails (`GeoWind`).' },
    opacity: { control: { type: 'range', min: 0, max: 1, step: 0.05 } },
    most: {
      control: { type: 'range', min: 5, max: 40, step: 1 },
      description: 'The speed the colours end at, in m/s.',
    },
  },
} satisfies Meta<typeof WindFieldStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Its speeds from space, the clouds over them. */
export const Speeds: Story = {};

/**
 * The sea at the field from 60 m up, raised by the wind there, with the wind's trails over it: jump the clock on (`hours`), or run it (`timeScale`), and it rises and calms as the weather systems
 * pass. In the corner, the wind there now.
 */
export const Sea: Story = {
  args: { seed: 5, speeds: false, trails: true },
  parameters: {
    cameraPosition: [0, 60, 250],
    cameraTarget: [0, 0, 0],
  },
};
