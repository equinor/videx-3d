import type { Meta, StoryObj } from '@storybook/react-vite';
import {
  reportReliefProgress,
  reportSceneryProgress,
  SCENERY_DEMO_RELIEF_LAYERS,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../storybook/components/scenery-controls';
import { SceneryDemoField } from '../../storybook/components/scenery-features';
import {
  PARTICLE_ARG_TYPES,
  PARTICLE_ARGS,
  type ParticleStoryArgs,
  ParticlesStoryPipeline,
  particlesFromArgs,
} from '../../storybook/components/particles-controls';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import storyArgs from '../../storybook/story-args.json';
import { GeoRelief } from '../Layers/GeoRelief';
import { Scenery } from '../Scenery/Scenery';
import { ScenerySea } from '../Scenery/ScenerySea';
import { SceneryStage } from '../Scenery/SceneryStage';
import type { SceneryStageBounds } from '../Scenery/scenery-stage';
import { World } from '../World/World';
import { SubsurfaceParticles } from './SubsurfaceParticles';

const DEPTH = storyArgs.waterDepth;
// The stage's area, scene X/Z about the field's origin: wide enough to hold its wellbores.
const FIELD_BOUNDS: SceneryStageBounds = [-10000, -10000, 10000, 10000];

type SubsurfaceParticlesArgs = ParticleStoryArgs & {
  particles: boolean;
  everywhere: boolean;
  sparse: number;
  denseFrom: number;
  denseTo: number;
  mantle: boolean;
  mantleColor: string;
  mantleOpacity: number;
  mantleFrom: number;
  mantleTo: number;
  reservoirOpacity: number;
} & ProgressArgs;

const SubsurfaceParticlesStory = ({
  particles,
  everywhere,
  sparse,
  denseFrom,
  denseTo,
  mantle,
  mantleColor,
  mantleOpacity,
  mantleFrom,
  mantleTo,
  reservoirOpacity,
  pipeline,
  antialias,
  ...args
}: SubsurfaceParticlesArgs) => (
  <>
    <World frame={demoFrame}>
      <Scenery onProgress={reportSceneryProgress}>
        <ScenerySea level={0} depth={DEPTH} />
        <SceneryStage boundary={FIELD_BOUNDS} />
      </Scenery>
      <GeoRelief
        layers={SCENERY_DEMO_RELIEF_LAYERS}
        depth={DEPTH}
        onProgress={reportReliefProgress}
      />
      <SceneryDemoField reservoir reservoirOpacity={reservoirOpacity} />
      {particles && (
        <SubsurfaceParticles
          {...particlesFromArgs(args)}
          everywhere={everywhere}
          density={{ sparse, from: denseFrom, to: denseTo }}
          mantle={
            mantle && {
              color: mantleColor,
              opacity: mantleOpacity,
              from: mantleFrom,
              to: mantleTo,
            }
          }
        />
      )}
    </World>
    <ParticlesStoryPipeline pipeline={pipeline} antialias={antialias} />
  </>
);

/**
 * Ash-like dust in the subsurface (`<SubsurfaceParticles>`), rising slowly away from the Earth's
 * centre: which way is up, and how one moves, where the seabed is out of sight. There is little
 * of it where the wells are and more from 5 km down, so dust thickening tells that one is leaving
 * the field. From 25 km down it glows as the mantle, the more the deeper (`mantle`).
 *
 * Seen at any scale: zoom in to a wellbore, or out past the field. It shows only while the camera
 * is below the seabed, unless `everywhere`.
 */
const meta = {
  title: 'Components/Particles/SubsurfaceParticles',
  component: SubsurfaceParticlesStory,
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 50000000,
    // Under the seabed, level with the wells.
    cameraPosition: [-7000, -1800, 7000],
    cameraTarget: [0, -2200, 0],
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    ...PARTICLE_ARGS,
    particles: true,
    everywhere: false,
    sparse: 0.15,
    denseFrom: 5000,
    denseTo: 25000,
    mantle: true,
    mantleColor: '#ff6a2b',
    mantleOpacity: 0.6,
    mantleFrom: 25000,
    mantleTo: 2900000,
    reservoirOpacity: 1,
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    ...PARTICLE_ARG_TYPES,
    particles: { description: 'Draw them.', table: { category: 'Particles' } },
    everywhere: {
      description:
        'Show them with the camera above the seabed too (`everywhere`).',
      table: { category: 'Particles' },
    },
    sparse: {
      control: { type: 'range', min: 0, max: 1, step: 0.05 },
      description: 'The share of them shown down to `denseFrom`.',
      table: { category: 'Density' },
    },
    denseFrom: {
      control: { type: 'range', min: 0, max: 20000, step: 500 },
      description: 'Metres under the seabed they grow denser from.',
      table: { category: 'Density' },
    },
    denseTo: {
      control: { type: 'range', min: 1000, max: 200000, step: 1000 },
      description: 'Metres under the seabed all of them show from.',
      table: { category: 'Density' },
    },
    mantle: {
      description: 'Deep down they take on the glow of the mantle (`mantle`).',
      table: { category: 'Mantle' },
    },
    mantleColor: {
      control: { type: 'color' },
      if: { arg: 'mantle' },
      table: { category: 'Mantle' },
    },
    mantleOpacity: {
      control: { type: 'range', min: 0, max: 1, step: 0.01 },
      if: { arg: 'mantle' },
      description: 'How solid the most solid of them are, where it is whole.',
      table: { category: 'Mantle' },
    },
    mantleFrom: {
      control: { type: 'range', min: 1000, max: 200000, step: 1000 },
      if: { arg: 'mantle' },
      description: 'Metres under the seabed it begins at.',
      table: { category: 'Mantle' },
    },
    mantleTo: {
      control: { type: 'range', min: 100000, max: 6300000, step: 100000 },
      if: { arg: 'mantle' },
      description:
        'Metres under the seabed it is whole from; between, as much more for each doubling of the depth.',
      table: { category: 'Mantle' },
    },
    reservoirOpacity: {
      control: { type: 'range', min: 0.1, max: 1, step: 0.05 },
      description:
        'The reservoir’s surface: see-through, it is drawn with the particles by the `oit` pipeline.',
      table: { category: 'Scene' },
    },
  },
} satisfies Meta<typeof SubsurfaceParticlesStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Among the wells, some 2 km down. */
export const Default: Story = {};

/**
 * 30 km down, far under the field, looking level: dust all about, denser below than above. Follow
 * it up to get back.
 */
export const TooDeep: Story = {
  parameters: {
    cameraPosition: [-9000, -30000, 9000],
    cameraTarget: [0, -30000, 0],
  },
};

/** 1000 km down, looking a little toward the centre: the dust glows, more so below. */
export const Mantle: Story = {
  parameters: {
    cameraPosition: [-300000, -1000000, 300000],
    cameraTarget: [0, -1100000, 0],
  },
};
