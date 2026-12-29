import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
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
import { demoCurrents } from '../../storybook/data/demo-currents';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import { Scenery } from '../Scenery/Scenery';
import { ScenerySea } from '../Scenery/ScenerySea';
import { World } from '../World/World';
import { GeoFlow } from './GeoFlow';

const DEPTH = 100;

type FlowArgs = {
  count: number;
  width: number;
  trail: number;
  speed: number;
  opacity: number;
  heightMin: number;
  heightMax: number;
  colorRamp: string;
  rampMax: number;
} & Pick<ParticleStoryArgs, 'pipeline' | 'antialias'> &
  ProgressArgs;

const FlowStory = ({
  count,
  width,
  trail,
  speed,
  opacity,
  heightMin,
  heightMax,
  colorRamp,
  rampMax,
  pipeline,
  antialias,
}: FlowArgs) => {
  const field = useMemo(() => demoCurrents(), []);
  return (
    <World frame={demoFrame}>
      <Scenery onProgress={reportSceneryProgress}>
        <ScenerySea level={0} depth={DEPTH} />
      </Scenery>
      <SceneryGlobalRelief depth={DEPTH} />
      <GeoFlow
        field={field}
        count={count}
        width={width}
        trail={trail}
        speed={speed}
        opacity={opacity}
        height={[heightMin, heightMax]}
        colorRamp={colorRamp}
        rampMax={rampMax}
      />
      <ParticlesStoryPipeline pipeline={pipeline} antialias={antialias} />
    </World>
  );
};

const range = (
  min: number,
  max: number,
  step: number,
  description: string,
) => ({
  control: { type: 'range' as const, min, max, step },
  description,
  table: { category: 'Trails' },
});

/**
 * A flow from a grid of longitude and latitude as trails that run along it, coloured by its speed
 * (`<GeoFlow>`): here an ocean current in the northern North Sea.
 *
 * ⚠️ **The current is made up**, for this story: no measurement and no model. It has none past its
 * oval nor in the hole by its lower right, where the trails fade out as they come.
 */
const meta = {
  title: 'Components/Geo layers/GeoFlow',
  component: FlowStory,
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 100000000,
    cameraPosition: [0, 750000, 350000],
    cameraTarget: [0, 0, -20000],
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    count: 6000,
    width: 2.5,
    trail: 2,
    speed: 1,
    opacity: 0.9,
    heightMin: 0,
    heightMax: 0,
    colorRamp: 'portland',
    rampMax: 0.7,
    pipeline: 'default',
    antialias: 'taa',
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    count: range(
      100,
      30000,
      100,
      'How many trails, were the whole view filled with them.',
    ),
    width: range(0.5, 6, 0.5, 'Pixels across.'),
    trail: range(0.2, 4, 0.1, 'How many seconds of its way each trail shows.'),
    speed: range(
      0.1,
      5,
      0.1,
      'How fast they run on screen: at 1, 75 pixels a second at `rampMax`.',
    ),
    opacity: range(0, 1, 0.05, 'How solid they are.'),
    heightMin: range(
      -90,
      5000,
      10,
      'The least height they lie at, metres over the sea (`height`); negative, under it.',
    ),
    heightMax: range(
      -90,
      5000,
      10,
      'The greatest: each trail lies at a height of its own between the two.',
    ),
    colorRamp: {
      control: { type: 'select' },
      options: ['portland', 'rainbow', 'jet', 'plasma', 'salinity', 'gray'],
      description: 'The colours of the current’s speed.',
      table: { category: 'Trails' },
    },
    rampMax: range(
      0.1,
      2,
      0.05,
      'The speed the colours end at, in m/s, and which runs at full pace.',
    ),
    pipeline: PARTICLE_ARG_TYPES.pipeline,
    antialias: PARTICLE_ARG_TYPES.antialias,
  },
} satisfies Meta<typeof FlowStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The whole current, from some 800 km up. */
export const Current: Story = {};

/** From 400 m over it: the trails as dense and as long on screen. */
export const CloseBy: Story = {
  parameters: {
    cameraPosition: [0, 400, 900],
    cameraTarget: [0, 0, 0],
  },
};
