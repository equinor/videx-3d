import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
import {
  GeoRelief,
  type GeoReliefProps,
} from '../../../components/Layers/GeoRelief';
import { World } from '../../../components/World/World';
import {
  reportReliefProgress,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../../storybook/components/scenery-controls';
import { demoFrame } from '../../../storybook/data/demo-crs';
import {
  RELIEF_SOURCE_DEPTH,
  reliefSourceId,
  type ReliefSourceKind,
  type ReliefSourceOptions,
} from '../../../storybook/data/relief-sources';
import { Canvas3dDecorator } from '../../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../../storybook/decorators/progress-decorator';
import { SceneryGenerators } from '../../../storybook/decorators/scenery-generators';

// The reliefs are made in the demo store (src/storybook/data/relief-sources.ts), as a host's
// store would make its own.

type ReliefSourcesArgs = ReliefSourceOptions & {
  feather: number;
  contours: boolean;
} & ProgressArgs;

const TERRAIN: GeoReliefProps['color'] = {
  ramp: 'terrain',
  min: 0,
  max: 1000,
  seabed: { ramp: 'bathymetry', min: -200, max: 0 },
};
// The Hugin top lies 2725 to 3397 m down: the ground about it as deep as its deepest, and its
// colours over its own range.
const HORIZON_DEPTH = 3400;
const HORIZON: GeoReliefProps['color'] = {
  ramp: 'rainbow',
  min: -HORIZON_DEPTH,
  max: -2700,
  seabed: 'ramp',
};

const ReliefSourcesStory = ({
  source,
  field,
  clip,
  feather,
  contours,
}: ReliefSourcesArgs) => {
  const layers = useMemo(
    () => [{ id: reliefSourceId({ source, field, clip }), feather }],
    [source, field, clip, feather],
  );
  const horizon = source === 'surface';
  return (
    <World frame={demoFrame}>
      <hemisphereLight args={['#dfe9f5', '#5a5348', 1.6]} />
      <directionalLight position={[-3, 2.5, -1]} intensity={3} />
      <SceneryGenerators>
        <GeoRelief
          layers={layers}
          depth={horizon ? HORIZON_DEPTH : RELIEF_SOURCE_DEPTH}
          color={horizon ? HORIZON : TERRAIN}
          contours={contours && { interval: 50 }}
          onProgress={reportReliefProgress}
        />
      </SceneryGenerators>
    </World>
  );
};

const SOURCE = 'Source';
const LOOK = 'Look';

const SOURCE_LABELS: Record<ReliefSourceKind, string> = {
  function: 'functionRelief',
  grid: 'gridToRelief',
  irapbin: 'irapbinToRelief',
  surface: 'surfaceToRelief',
};

/**
 * How to get elevation data of your own into a `GeoRelief`. A relief is two answers from your
 * data store: `relief-meta`, a record saying where its grid lies and in which map, and
 * `relief-values`, a window of its heights. The sdk has a helper for each kind of source, and
 * all of them give you both:
 *
 * | You have | Use |
 * | --- | --- |
 * | a grid of heights, from a file or a service | `gridToRelief` |
 * | an IRAP binary file | `irapbinToRelief` |
 * | a depth surface already in your store | `surfaceToRelief` |
 * | a formula, or test data | `functionRelief` |
 *
 * ```ts
 * import { gridToRelief, reliefWindow } from '@equinor/videx-3d/sdk';
 *
 * // In your store: made once, and every window cut from it.
 * const relief = gridToRelief(
 *   { values, size: [nx, ny], origin: [west, south], cell: [dx, dy], crs: 'EPSG:4326' },
 *   { id: 'my-survey', name: 'My survey', noData: -9999 },
 * );
 *
 * async function get(dataType, key, args) {
 *   if (dataType === 'relief-meta') return relief.meta;
 *   if (dataType === 'relief-values') return reliefWindow(relief, args);
 * }
 *
 * // In your scene:
 * <GeoRelief layers={[{ id: 'my-survey', feather: 500 }]} />
 * ```
 *
 * The map may be any that proj4 knows: the relief is laid out in longitude and latitude the
 * first time it is read. `clipReliefToOutline` keeps only what lies inside an outline, and
 * `reprojectRelief` lays a large relief out ahead of time.
 */
const meta = {
  title: 'SDK/Relief sources',
  component: ReliefSourcesStory,
  decorators: [
    Canvas3dDecorator,
    // The relief's tiles, built from the store by a generator.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 1000000,
    autoClear: true,
    background: '#10161c',
    cameraPosition: [-6500, 5500, 9000],
    cameraTarget: [0, -400, 600],
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    source: 'grid',
    field: 'ridges',
    clip: false,
    feather: 500,
    contours: true,
  },
  argTypes: {
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
    source: {
      control: { type: 'inline-radio', labels: SOURCE_LABELS },
      options: Object.keys(SOURCE_LABELS),
      description:
        'The helper the relief is made with. `gridToRelief`: a grid in longitude and latitude, rows from the south, heights in feet, and a lake of no-data values. `irapbinToRelief`: an IRAP file of depths on a UTM grid turned 30\u00b0, one corner without data. `surfaceToRelief`: a depth surface from the demo store (the top of the Hugin formation, 2.7 to 3.4 km down), drawn as ground. `functionRelief`: a height function, with nothing held in memory.',
      table: { category: SOURCE },
    },
    field: {
      control: { type: 'inline-radio' },
      options: ['ridges', 'dunes', 'ramp', 'dome'],
      description:
        'The procedural field the height function returns (`evaluateRelief`): rough RIDGES, rolling DUNES, a RAMP rising to the east as a coast does, or a DOME.',
      table: { category: SOURCE },
      if: { arg: 'source', eq: 'function' },
    },
    clip: {
      control: { type: 'boolean' },
      description:
        'Keep only what lies inside an outline: `clipReliefToOutline`, given it in the relief\u2019s own map. A height function clips itself: it returns NaN outside (`pointInPolygon`).',
      table: { category: SOURCE },
    },
    feather: {
      control: { type: 'range', min: 0, max: 3000, step: 100 },
      description:
        'How far the data fades in from where it ends, metres (the layer\u2019s `feather`), its holes too: 0 leaves a cliff.',
      table: { category: LOOK },
    },
    contours: {
      control: { type: 'boolean' },
      description: 'Contour lines every 50 m, a heavier one every 250 m.',
      table: { category: LOOK },
    },
  },
} satisfies Meta<typeof ReliefSourcesStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * An island about the demo field, drawn on the World's globe without a `Scenery`, on a flat
 * seabed 100 m down. Switch the `source` to see the same component draw what each helper makes,
 * `clip` it to an outline, and drag `feather` to 0 to see where the data really ends.
 */
export const Default: Story = {};
