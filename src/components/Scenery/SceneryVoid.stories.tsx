import type { ArgTypes, Meta, StoryObj } from '@storybook/react-vite';
import {
  reportReliefProgress,
  reportSceneryProgress,
  SCENERY_DEMO_RELIEF_LAYERS,
  SCENERY_VOID_LOOK_ARGS,
  sceneryArgs,
  sceneryArgTypes,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
  sceneryVoidLookFromArgs,
  type SceneryVoidLookArgs,
} from '../../storybook/components/scenery-controls';
import { SceneryDemoField } from '../../storybook/components/scenery-features';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import storyArgs from '../../storybook/story-args.json';
import { GeoRelief } from '../Layers/GeoRelief';
import { World } from '../World/World';
import { Scenery } from './Scenery';
import { ScenerySea } from './ScenerySea';
import { SceneryStage } from './SceneryStage';
import { SceneryVoid } from './SceneryVoid';
import type { SceneryStageBounds } from './scenery-stage';

// See documents/scenery.md, the void.

// The field's water depth: the sea's seabed, the void's lid.
const DEPTH = storyArgs.waterDepth;
// The stage's area, scene X/Z about the field's origin: wide enough to hold its wellbores.
const FIELD_BOUNDS: SceneryStageBounds = [-10000, -10000, 10000, 10000];

// How the void looks from under the seabed (its lid, fog and eye adaptation), with the controls
// every scenery story has.
const LOOK_ARGS = Object.fromEntries(
  SCENERY_VOID_LOOK_ARGS.map(key => [key, sceneryArgs[key]]),
) as SceneryVoidLookArgs;
const sharedArgTypes = sceneryArgTypes();
const LOOK_ARG_TYPES = Object.fromEntries(
  SCENERY_VOID_LOOK_ARGS.map(key => [key, sharedArgTypes[key]]),
) as ArgTypes<SceneryVoidLookArgs>;

type VoidArgs = {
  water: boolean;
  relief: boolean;
} & SceneryVoidLookArgs &
  ProgressArgs;

const VoidStory = ({ water, relief, ...look }: VoidArgs) => (
  <World frame={demoFrame}>
    <Scenery onProgress={reportSceneryProgress}>
      <ScenerySea level={0} depth={DEPTH} water={water} />
      <SceneryVoid
        {...sceneryVoidLookFromArgs(look)}
        colors={{ lid: look.voidLid, lidTint: look.voidLidTint }}
      />
      <SceneryStage boundary={FIELD_BOUNDS} />
    </Scenery>
    {relief && (
      <GeoRelief
        layers={SCENERY_DEMO_RELIEF_LAYERS}
        depth={DEPTH}
        onProgress={reportReliefProgress}
      />
    )}
    <SceneryDemoField reservoir />
  </World>
);

const toggle = (category: string, description: string) => ({
  control: { type: 'boolean' as const },
  description,
  table: { category },
});

/**
 * The void under a `Scenery`'s seabed (`<SceneryVoid>`). On the globe its lid, the seabed's
 * underside, is the inside of a sphere all round the camera: rock near, washing out to its plain
 * colour (`voidRockFade`), tinted with distance (`voidLidTint`, `voidTintFade`), its light
 * falling to black at `voidReach` in the shape `voidLightShape` gives. On a flat world the same
 * lid lies level, black below the horizon. Changing any of it recompiles and bakes nothing.
 */
const meta = {
  title: 'Components/Scenery/SceneryVoid',
  component: VoidStory,
  decorators: [
    Canvas3dDecorator,
    // The surfaces' and the relief's, read from the store by generators.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    // Out to the lid's far side, across the Earth.
    far: 50000000,
    // Over the field from some 6 km, looking down past its wellbores.
    cameraPosition: [-10000, 6000, 9000],
    cameraTarget: [0, -2500, 0],
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    // Drained: the seabed seen bare.
    water: false,
    relief: true,
    ...LOOK_ARGS,
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    water: toggle(
      'Sea',
      'The sea\u2019s water (`ScenerySea` `water`): the seabed is seen through it, or the void where there is no seabed.',
    ),
    relief: toggle(
      'Relief',
      'The relief (`GeoRelief`), the sea\u2019s seabed: the demo reliefs about the field, land and seabed. Off, there is no seabed: the void lies below the water.',
    ),
    ...LOOK_ARG_TYPES,
  },
} satisfies Meta<typeof VoidStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Over the demo field from some 6 km, the sea drained. Fly under the seabed to see the void's
 * lid, and shape how its light falls (`voidReach`, `voidLightShape` and the rest).
 */
export const Default: Story = {};
