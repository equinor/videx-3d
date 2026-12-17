import type { Meta, StoryObj } from '@storybook/react-vite';
import { useCallback, useMemo } from 'react';
import type { GeoFeature } from '../../sdk/layers/geo-features';
import {
  demoInService,
  useDemoFacilities,
  useDemoPipelines,
  type DemoFacility,
  type DemoPipeline,
} from '../../storybook/components/demo-pipelines';
import { orderControls } from '../../storybook/components/order-controls';
import {
  reportReliefProgress,
  SCENERY_DEMO_RELIEF_LAYERS,
  sceneryReliefBaseArgs,
  sceneryReliefBaseArgTypes,
  type SceneryReliefBaseArgs,
} from '../../storybook/components/scenery-controls';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import { SceneryGenerators } from '../../storybook/decorators/scenery-generators';
import { Scenery } from '../Scenery/Scenery';
import { ScenerySea } from '../Scenery/ScenerySea';
import { SceneryStage } from '../Scenery/SceneryStage';
import { World } from '../World/World';
import { GeoLines, type GeoLineStyle } from './GeoLines';
import { GeoPoints, type GeoPointShape, type GeoPointStyle } from './GeoPoints';
import { GeoRelief } from './GeoRelief';
import type { GeoTileSide } from './GeoTileLayer';

// Lines and points drawn per pixel (GeoLines, GeoPoints): the demo pipelines and facilities on
// the Norwegian continental shelf (demo-pipelines.tsx), about the demo field at Volve.

const LEVEL = 0;
const DEPTH = 100;
const STAGE_BOUNDS: [number, number, number, number] = [
  -8000, -8000, 8000, 8000,
];

const MEDIUM_COLORS: Record<string, string> = {
  Gas: '#e5383b',
  Oil: '#2fbf4a',
  Condensate: '#f59f00',
  'Co2 injection': '#4dabf7',
};

type Shape = GeoPointShape | 'by kind';

type VectorArgs = {
  relief: boolean;
  sea: boolean;
  drape: boolean;
  height: number;
  water: 'fog' | 'clear';
  side: GeoTileSide;
  opacity: number;
  lines: boolean;
  lineWidth: number;
  casingWidth: number;
  outOfService: 'faded' | 'dashed' | 'hidden';
  dash: number;
  gap: number;
  cap: 'butt' | 'round' | 'square';
  points: boolean;
  shape: Shape;
  size: number;
  outlineWidth: number;
  rotation: number;
  spacing: number;
  priority: 'surface first' | 'data order';
} & SceneryReliefBaseArgs;

// A facility's shape by what it is: onshore and landfalls squares, floaters triangles, subsea
// structures crosses, templates circles, the rest at the surface diamonds.
function shapeOf({ kind, surface }: DemoFacility): GeoPointShape {
  if (kind === 'ONSHORE FACILITY' || kind === 'LANDFALL') return 'square';
  if (/FPSO|FSU|SEMISUB|TLP|SPAR|WIND/.test(kind)) return 'triangle';
  if (kind === 'SUBSEA STRUCTURE') return 'cross';
  if (surface !== 'Y') return 'circle';
  return 'diamond';
}

// Onshore first, then at the surface, then subsea.
const rankOf = ({ kind, surface }: DemoFacility) =>
  kind === 'ONSHORE FACILITY' ? 2 : surface === 'Y' ? 1 : 0;

const VectorStory = ({
  relief,
  sea,
  reliefBaseDepth,
  drape,
  height,
  water,
  side,
  opacity,
  lines,
  lineWidth,
  casingWidth,
  outOfService,
  dash,
  gap,
  cap,
  points,
  shape,
  size,
  outlineWidth,
  rotation,
  spacing,
  priority,
}: VectorArgs) => {
  const pipelines = useDemoPipelines();
  const facilities = useDemoFacilities();
  const shownPipelines = useMemo(
    () =>
      pipelines && outOfService === 'hidden'
        ? {
            ...pipelines,
            features: pipelines.features.filter(f =>
              demoInService(f.properties.phase),
            ),
          }
        : pipelines,
    [pipelines, outOfService],
  );

  // By what they carry; out of service faded or dashed.
  const lineStyle = useCallback(
    (feature: GeoFeature<DemoPipeline>): GeoLineStyle => {
      const inService = demoInService(feature.properties.phase);
      return {
        color: MEDIUM_COLORS[feature.properties.medium] ?? '#999999',
        opacity: inService || outOfService !== 'faded' ? 1 : 0.45,
        width: lineWidth,
        casing: '#1b1b1b',
        casingWidth,
        dash: inService || outOfService !== 'dashed' ? undefined : [dash, gap],
        cap,
      };
    },
    [lineWidth, casingWidth, outOfService, dash, gap, cap],
  );

  // At the surface yellow, subsea light blue, onshore white; out of service, grey.
  const pointStyle = useCallback(
    (feature: GeoFeature<DemoFacility>): GeoPointStyle => {
      const { kind, phase, surface } = feature.properties;
      const onshore = kind === 'ONSHORE FACILITY';
      const tint = onshore
        ? '#ffffff'
        : surface === 'Y'
          ? '#ffd43b'
          : '#74c0fc';
      return {
        shape: shape === 'by kind' ? shapeOf(feature.properties) : shape,
        color: demoInService(phase) ? tint : '#777777',
        size: onshore ? size * 1.5 : surface === 'Y' ? size : size * 0.75,
        outline: '#1b1b1b',
        outlineWidth,
        rotation,
      };
    },
    [shape, size, outlineWidth, rotation],
  );
  const rank = useCallback(
    (feature: GeoFeature<DemoFacility>) => rankOf(feature.properties),
    [],
  );

  const layers = relief ? SCENERY_DEMO_RELIEF_LAYERS : [];
  const placed = { drape, height, water, side, opacity };
  return (
    <World frame={demoFrame}>
      <SceneryGenerators>
        <Scenery>
          <ScenerySea level={LEVEL} depth={DEPTH} water={sea} />
          <SceneryStage boundary={STAGE_BOUNDS} />
          <GeoRelief
            layers={layers}
            depth={DEPTH}
            color={{ ramp: 'terrain' }}
            baseDepth={reliefBaseDepth}
            onProgress={reportReliefProgress}
          />
          {lines && (
            <GeoLines data={shownPipelines} style={lineStyle} {...placed} />
          )}
          {points && (
            <GeoPoints
              data={facilities}
              style={pointStyle}
              spacing={spacing}
              priority={priority === 'surface first' ? rank : undefined}
              {...placed}
            />
          )}
        </Scenery>
      </SceneryGenerators>
    </World>
  );
};

/**
 * Lines and points in longitude and latitude drawn per pixel, on the relief (`drape`) or flat at
 * a height: here the pipelines and facilities on the Norwegian continental shelf (Sodir, NLOD
 * 2.0, with a made-up hub at the demo field).
 *
 * - `GeoLines` draws each pipeline a width in pixels, coloured by what it carries, with a casing,
 *   dashes laid along it in metres (out of service, here) and caps at its ends.
 * - `GeoPoints` draws each facility a shape of a size in pixels: by what it is, onshore larger,
 *   subsea smaller. Thinned as the view zooms out (`spacing`), those at the surface and onshore
 *   kept first (`priority`).
 *
 * Both are worked out per pixel from each square's vector cells, as `GeoPolygons` is: sharp at
 * any zoom and angle, the same width on screen near and far. For tubes and symbols sized in
 * metres, standing in the scene, see the Pipelines story (`GeoTubes`, `GeoSymbols`).
 */
const meta = {
  title: 'Components/Geo layers/GeoLines and GeoPoints',
  component: VectorStory,
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
  ],
  parameters: {
    scale: 1000,
    far: 3000000,
    autoClear: true,
    cameraPosition: [2000, 9000, 16000],
    cameraTarget: [0, -DEPTH, 6000],
    ownLighting: () => true,
  },
  ...orderControls<VectorArgs>(
    {
      args: {
        relief: true,
        sea: true,
        ...sceneryReliefBaseArgs,
        drape: true,
        height: 0,
        water: 'clear',
        side: 'front',
        opacity: 1,
        lines: true,
        lineWidth: 2.5,
        casingWidth: 1,
        outOfService: 'dashed',
        dash: 8,
        gap: 6,
        cap: 'round',
        points: true,
        shape: 'by kind',
        size: 5,
        outlineWidth: 1,
        rotation: 0,
        spacing: 12,
        priority: 'surface first',
      },
      argTypes: {
        relief: {
          description:
            'The stage\u2019s relief (`GeoRelief`): the seabed and the land the layers are draped on.',
          table: { category: 'Scene' },
        },
        sea: {
          description:
            'The sea\u2019s water (`ScenerySea`\u2019s `water`): off, the seabed lies dry and in plain view.',
          table: { category: 'Scene' },
        },
        reliefBaseDepth: {
          ...sceneryReliefBaseArgTypes('relief').reliefBaseDepth,
          table: { category: 'Scene' },
        },
        drape: {
          description:
            'On the relief (`drape`), composited into its colour; off, flat at `height`.',
          table: { category: 'Layers' },
        },
        height: {
          control: { type: 'range', min: -4000, max: 2000, step: 10 },
          description:
            'Metres over the sea\u2019s level, flat (and where no relief is drawn).',
          table: { category: 'Layers' },
          if: { arg: 'drape', truthy: false },
        },
        water: {
          control: 'inline-radio',
          options: ['fog', 'clear'],
          description:
            '`clear`: drawn as they are, over the sea. `fog`: seen through the sea as the seabed is.',
          table: { category: 'Layers' },
        },
        side: {
          control: 'inline-radio',
          options: ['front', 'back', 'both'],
          description:
            'Flat: seen from above (`front`, the default), from below (`back`) or both: from under a layer at a height, or from the subsurface under one laid deeper than the ground.',
          table: { category: 'Layers' },
          if: { arg: 'drape', truthy: false },
        },
        opacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          table: { category: 'Layers' },
        },
        lines: {
          description:
            'The pipelines (`GeoLines`), coloured by what they carry.',
          table: { category: 'Lines' },
        },
        lineWidth: {
          control: { type: 'range', min: 0.5, max: 12, step: 0.5 },
          description: 'Pixels.',
          table: { category: 'Lines' },
          if: { arg: 'lines' },
        },
        casingWidth: {
          control: { type: 'range', min: 0, max: 4, step: 0.25 },
          description: 'Pixels either side of the line, dark.',
          table: { category: 'Lines' },
          if: { arg: 'lines' },
        },
        outOfService: {
          control: 'inline-radio',
          options: ['faded', 'dashed', 'hidden'],
          description:
            'Pipelines out of service: faded, dashed (`dash`, laid along the line in metres: they stay put as you move), or left out.',
          table: { category: 'Lines' },
          if: { arg: 'lines' },
        },
        dash: {
          control: { type: 'range', min: 1, max: 40, step: 1 },
          description:
            'Pixels, kept within a factor of two as you zoom (by powers of two metres, faded between).',
          table: { category: 'Lines' },
          if: { arg: 'outOfService', eq: 'dashed' },
        },
        gap: {
          control: { type: 'range', min: 1, max: 40, step: 1 },
          description: 'Pixels between dashes.',
          table: { category: 'Lines' },
          if: { arg: 'outOfService', eq: 'dashed' },
        },
        cap: {
          control: 'inline-radio',
          options: ['butt', 'round', 'square'],
          description:
            'At each line\u2019s own ends: none where a line runs on into the next square.',
          table: { category: 'Lines' },
          if: { arg: 'lines' },
        },
        points: {
          description:
            'The facilities (`GeoPoints`): at the surface yellow, subsea light blue, onshore white, out of service grey.',
          table: { category: 'Points' },
        },
        shape: {
          control: 'select',
          options: [
            'by kind',
            'circle',
            'square',
            'diamond',
            'triangle',
            'cross',
          ],
          description:
            'By kind: onshore and landfalls squares, floaters and wind turbines triangles, subsea structures crosses, templates circles, other platforms diamonds.',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
        size: {
          control: { type: 'range', min: 1, max: 20, step: 0.5 },
          description:
            'Pixels from the middle to the edge, at the surface (onshore 1.5 times it, subsea 0.75).',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
        outlineWidth: {
          control: { type: 'range', min: 0, max: 4, step: 0.25 },
          description: 'Pixels, outside the shape, dark.',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
        rotation: {
          control: { type: 'range', min: 0, max: 180, step: 5 },
          description: 'Degrees clockwise on the screen.',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
        spacing: {
          control: { type: 'range', min: 0, max: 40, step: 1 },
          description:
            'Thinned as you zoom out: about the least pixels apart the points drawn lie (0: all of them). Zoom out to see the subsea templates go first.',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
        priority: {
          control: 'inline-radio',
          options: ['surface first', 'data order'],
          description:
            'Which are kept where they are thinned: onshore, then at the surface, then subsea; or the data\u2019s order.',
          table: { category: 'Points' },
          if: { arg: 'points' },
        },
      },
    },
    'alphabetical',
  ),
} satisfies Meta<typeof VectorStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The pipelines and facilities about the demo field, draped on the seabed and drawn over the sea.
 * Out of service, the pipelines are dashed.
 */
export const OnTheSeabed: Story = {
  name: 'On the seabed',
};

/**
 * From 150 km up, the routes to the coast and the facilities along the shelf, thinned to
 * `spacing`: zoom in for more.
 */
export const FromAfar: Story = {
  name: 'From afar',
  parameters: {
    cameraPosition: [100000, 150000, 100000],
    cameraTarget: [120000, -DEPTH, -50000],
  },
};
