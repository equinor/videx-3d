import type { Meta, StoryObj } from '@storybook/react-vite';
import { useMemo } from 'react';
import {
  GeoValuePointIndex,
  packGeoValuePoints,
} from '../../sdk/layers/geo-value-tiles';
import {
  useDemoHeatFlow,
  useDemoKrigedHeatFlow,
  useDemoSediments,
  ValueLegend,
  type ValueLegendRow,
} from '../../storybook/components/demo-heat';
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
import { Overlay } from '../Html/Overlay/Overlay';
import { OverlayItem } from '../Html/Overlay/OverlayItem';
import { Scenery } from '../Scenery/Scenery';
import { ScenerySea } from '../Scenery/ScenerySea';
import { SceneryStage } from '../Scenery/SceneryStage';
import { World } from '../World/World';
import { GeoGridLayer } from './GeoGridLayer';
import { GeoPointHeatMap } from './GeoPointHeatMap';
import { GeoRelief } from './GeoRelief';

// Two subsurface datasets over the northern North Sea and southern Norway (npm run
// generate-heat-data; public/data/heat/NOTICE.md): GlobSed's sediment thickness, a grid, and
// the Global Heat Flow Database's heat flow, measured at scattered sites.

const LEVEL = 0;
const DEPTH = 100;
const STAGE_BOUNDS: [number, number, number, number] = [
  -8000, -8000, 8000, 8000,
];
// The value ramps (`builtInColorRamps`' first ten).
const RAMPS = [
  'plasma',
  'rainbow',
  'jet',
  'portland',
  'earth',
  'salinity',
  'seismic',
  'seismic2',
  'spectrum',
  'gray',
];

type HeatMapArgs = {
  scenery: boolean;
  relief: boolean;
  drape: boolean;
  height: number;
  legend: boolean;
  sediments: boolean;
  sedimentsRamp: string;
  sedimentsMin: number;
  sedimentsMax: number;
  sedimentsReverse: boolean;
  sedimentsInterpolate: boolean;
  sedimentsOpacity: number;
  sedimentsSeabedOnly: boolean;
  heatFlow: boolean;
  heatFlowMode: 'mean' | 'density';
  heatFlowRadius: number;
  heatFlowMinWeight: number;
  heatFlowRamp: string;
  heatFlowMin: number;
  heatFlowMax: number;
  heatFlowReverse: boolean;
  heatFlowOpacity: number;
  heatFlowKriged: boolean;
  contours: 'off' | 'lines' | 'labels';
  contourInterval: number;
} & SceneryReliefBaseArgs;

const HeatMapStory = (args: HeatMapArgs) => {
  const { scenery, relief, reliefBaseDepth, drape, height } = args;
  const sediments = useDemoSediments(args.sediments);
  const heatFlow = useDemoHeatFlow(args.heatFlow);
  const kriged = useDemoKrigedHeatFlow(args.heatFlowKriged);
  const density = args.heatFlowMode === 'density';
  // Every layer's contours alike; an interval of 0 takes the default (about ten over the ramp).
  const contours =
    args.contours === 'off'
      ? undefined
      : {
          interval: args.contourInterval > 0 ? args.contourInterval : undefined,
          labels: args.contours === 'labels',
        };
  const radius = args.heatFlowRadius * 1000;
  // A density's ramp: up to the densest place's, as the layer's own default.
  const densest = useMemo(
    () =>
      heatFlow && density
        ? new GeoValuePointIndex(
            packGeoValuePoints(heatFlow.data),
            radius,
          ).densityMax()
        : 1,
    [heatFlow, density, radius],
  );
  const heatFlowLow = density ? 0 : args.heatFlowMin;
  const heatFlowHigh = density ? densest : args.heatFlowMax;

  const rows = useMemo(() => {
    const list: ValueLegendRow[] = [];
    if (sediments)
      list.push({
        title: 'Sediment thickness',
        units: sediments.units,
        colorRamp: args.sedimentsRamp,
        min: args.sedimentsMin,
        max: args.sedimentsMax,
        reverse: args.sedimentsReverse,
        attribution: 'GlobSed v3, NOAA NCEI (CC0)',
      });
    if (heatFlow)
      list.push({
        title: density ? 'Heat flow sites, density' : 'Heat flow',
        units: density ? 'sites' : heatFlow.units,
        colorRamp: args.heatFlowRamp,
        min: heatFlowLow,
        max: heatFlowHigh,
        reverse: args.heatFlowReverse,
        attribution:
          'Global Heat Flow Database, Release 2024, GFZ Data Services (CC BY 4.0)',
      });
    if (kriged)
      list.push({
        title: 'Heat flow, kriged',
        units: kriged.units,
        colorRamp: args.heatFlowRamp,
        min: args.heatFlowMin,
        max: args.heatFlowMax,
        reverse: args.heatFlowReverse,
        attribution:
          'GHFDB v2024 kriged 0.5\u00b0 grid, GFZ Data Services (CC BY 4.0)',
      });
    return list;
  }, [
    sediments,
    heatFlow,
    kriged,
    args.heatFlowMin,
    args.heatFlowMax,
    density,
    args.sedimentsRamp,
    args.sedimentsMin,
    args.sedimentsMax,
    args.sedimentsReverse,
    args.heatFlowRamp,
    args.heatFlowReverse,
    heatFlowLow,
    heatFlowHigh,
  ]);

  const placed = { drape, height: drape ? -DEPTH : height };
  return (
    <World frame={demoFrame}>
      <SceneryGenerators>
        {scenery && (
          <Scenery>
            <ScenerySea level={LEVEL} depth={DEPTH} />
            <SceneryStage boundary={STAGE_BOUNDS} />
          </Scenery>
        )}
        {(relief || scenery) && (
          <GeoRelief
            layers={relief ? SCENERY_DEMO_RELIEF_LAYERS : []}
            depth={DEPTH}
            color={{ ramp: 'terrain' }}
            baseDepth={reliefBaseDepth}
            onProgress={reportReliefProgress}
          />
        )}
        {args.sediments && (
          <GeoGridLayer
            grid={sediments?.data ?? null}
            colorRamp={args.sedimentsRamp}
            rampMin={args.sedimentsMin}
            rampMax={args.sedimentsMax}
            reverseRamp={args.sedimentsReverse}
            interpolate={args.sedimentsInterpolate}
            opacity={args.sedimentsOpacity}
            contours={contours}
            maxGround={args.sedimentsSeabedOnly ? 0 : undefined}
            {...placed}
          />
        )}
        {args.heatFlow && (
          <GeoPointHeatMap
            points={heatFlow?.data ?? null}
            mode={args.heatFlowMode}
            radius={radius}
            minWeight={args.heatFlowMinWeight}
            colorRamp={args.heatFlowRamp}
            rampMin={density ? undefined : args.heatFlowMin}
            rampMax={density ? undefined : args.heatFlowMax}
            reverseRamp={args.heatFlowReverse}
            opacity={args.heatFlowOpacity}
            contours={contours}
            {...placed}
          />
        )}
        {args.heatFlowKriged && (
          <GeoGridLayer
            grid={kriged?.data ?? null}
            colorRamp={args.heatFlowRamp}
            rampMin={args.heatFlowMin}
            rampMax={args.heatFlowMax}
            reverseRamp={args.heatFlowReverse}
            opacity={args.heatFlowOpacity}
            contours={contours}
            {...placed}
          />
        )}
        {args.legend && (
          <Overlay>
            <OverlayItem anchor="top-left">
              <ValueLegend rows={rows} />
            </OverlayItem>
          </Overlay>
        )}
      </SceneryGenerators>
    </World>
  );
};

const ramp = (category: string) => ({
  control: { type: 'select' as const },
  options: RAMPS,
  description:
    'The colour ramp (`colorRamp`): its palette\u2019s first colour at the low end.',
  table: { category },
});

/**
 * Value layers over the Earth: data — not colours — in their tiles, interpolated and coloured
 * per pixel through a colour ramp whose ends move at once.
 *
 * - `GeoGridLayer` draws values on a grid of longitude and latitude: here GlobSed\u2019s total
 *   sediment thickness (NOAA NCEI, CC0), 5 arc-minutes, with none on land.
 * - `GeoPointHeatMap` draws values measured at scattered points as a field, each place the
 *   points about it averaged by how near they are (`'mean'`), or how densely they lie
 *   (`'density'`): here the heat flow at the Global Heat Flow Database\u2019s sites (Release
 *   2024, GFZ Data Services, CC BY 4.0).
 *
 * Both lie on the relief (`drape`) or flat at a height, and need neither a relief nor a
 * `Scenery`. Data: `public/data/heat/NOTICE.md`.
 */
const meta = {
  title: 'Components/Geo layers/GeoHeatMap',
  component: HeatMapStory,
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
  ],
  parameters: {
    scale: 1000,
    far: 5000000,
    autoClear: true,
    // Over the North Sea, looking north up the coast of Norway.
    cameraPosition: [180000, 520000, 420000],
    cameraTarget: [180000, LEVEL, -120000],
    ownLighting: (args: HeatMapArgs) => args.scenery,
  },
  ...orderControls<HeatMapArgs>(
    {
      args: {
        scenery: true,
        relief: true,
        ...sceneryReliefBaseArgs,
        drape: true,
        height: 0,
        legend: true,
        sediments: true,
        sedimentsRamp: 'plasma',
        sedimentsMin: 0,
        sedimentsMax: 10000,
        sedimentsReverse: false,
        sedimentsInterpolate: true,
        sedimentsOpacity: 0.85,
        sedimentsSeabedOnly: true,
        heatFlow: false,
        heatFlowMode: 'mean',
        heatFlowRadius: 25,
        heatFlowMinWeight: 0.5,
        heatFlowRamp: 'rainbow',
        heatFlowMin: 30,
        heatFlowMax: 110,
        heatFlowReverse: false,
        heatFlowOpacity: 0.85,
        heatFlowKriged: false,
        contours: 'off',
        contourInterval: 0,
      },
      argTypes: {
        scenery: {
          description:
            'Inside a `Scenery` (over its sea and relief), or in a `World` alone: the layers lie in the same place either way.',
          table: { category: 'Scene' },
        },
        relief: {
          description:
            'The relief (`GeoRelief`), which the layers lie on (`drape`).',
          table: { category: 'Scene' },
        },
        reliefBaseDepth: {
          ...sceneryReliefBaseArgTypes('relief').reliefBaseDepth,
          table: { category: 'Scene' },
        },
        drape: {
          description:
            'On the relief (`drape`, the default), else flat at `height`.',
          table: { category: 'Placement' },
        },
        height: {
          control: { type: 'range', min: -400, max: 1000, step: 10 },
          description:
            'Not draped: metres over the sea\u2019s level (0 on the sea, \u2212100 the flat seabed).',
          if: { arg: 'drape', truthy: false },
          table: { category: 'Placement' },
        },
        legend: {
          description:
            'Each layer\u2019s ramp from its low end to its high end, and its data\u2019s credit.',
          table: { category: 'Placement' },
        },
        sediments: {
          description:
            'GlobSed\u2019s total sediment thickness (`GeoGridLayer`): 0 to some 14 km over the cropped area, the deepest in the Viking and Central Grabens; none on land.',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsRamp: ramp('Sediment thickness (grid)'),
        sedimentsMin: {
          control: { type: 'range', min: 0, max: 14000, step: 100 },
          description: 'Metres at the ramp\u2019s low end (`rampMin`).',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsMax: {
          control: { type: 'range', min: 0, max: 14000, step: 100 },
          description: 'Metres at its high end (`rampMax`).',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsReverse: {
          description: 'The ramp the other way (`reverseRamp`).',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsInterpolate: {
          description:
            'Between the grid\u2019s nodes, bilinear (`interpolate`); off, each node\u2019s cell as a block.',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsOpacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          description: 'The layer\u2019s opacity (`opacity`).',
          table: { category: 'Sediment thickness (grid)' },
        },
        sedimentsSeabedOnly: {
          description:
            'Only on the seabed (`maxGround` 0): cut where the relief\u2019s ground is above the sea, per pixel, so the coast and the skerries are the relief\u2019s, not GlobSed\u2019s 9 km cells. Draped only.',
          if: { arg: 'drape' },
          table: { category: 'Sediment thickness (grid)' },
        },
        heatFlow: {
          description:
            'The heat flow at 346 sites of the Global Heat Flow Database (`GeoPointHeatMap`), 11 to 142 mW/m\u00b2.',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowMode: {
          control: { type: 'inline-radio' },
          options: ['mean', 'density'],
          description:
            '`mean`: the values about each place averaged by how near each site is; `density`: how densely the sites lie (1 at a lone site), its ramp up to the densest place\u2019s.',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowRadius: {
          control: { type: 'range', min: 2, max: 100, step: 1 },
          description:
            'How far a site reaches, km: its Gaussian kernel\u2019s \u03c3 (`radius`). A change makes the tiles again.',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowMinWeight: {
          control: { type: 'range', min: 0.05, max: 3, step: 0.05 },
          description:
            'Faded out where the kernels summed fall under it (`minWeight`): higher shows only where sites lie close.',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowRamp: ramp('Heat flow (points)'),
        heatFlowMin: {
          control: { type: 'range', min: 0, max: 150, step: 1 },
          description:
            'mW/m\u00b2 at the ramp\u2019s low end (`rampMin`; `mean`).',
          if: { arg: 'heatFlowMode', eq: 'mean' },
          table: { category: 'Heat flow (points)' },
        },
        heatFlowMax: {
          control: { type: 'range', min: 0, max: 150, step: 1 },
          description: 'mW/m\u00b2 at its high end (`rampMax`; `mean`).',
          if: { arg: 'heatFlowMode', eq: 'mean' },
          table: { category: 'Heat flow (points)' },
        },
        heatFlowReverse: {
          description: 'The ramp the other way (`reverseRamp`).',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowKriged: {
          description:
            'The same database\u2019s heat flow kriged on a grid of half a degree (`GeoGridLayer`; GFZ Data Services, CC BY 4.0), over 10\u00b0W\u201330\u00b0E, 50\u201372\u00b0N: a smooth map of land and sea alike, on the heat flow\u2019s ramp.',
          table: { category: 'Heat flow (points)' },
        },
        heatFlowOpacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          description: 'The layer\u2019s opacity (`opacity`).',
          table: { category: 'Heat flow (points)' },
        },
        contours: {
          control: { type: 'inline-radio' },
          options: ['off', 'lines', 'labels'],
          description:
            'Contour lines over every layer\u2019s values (`contours`, as the relief\u2019s), and with LABELS their values written along them.',
          table: { category: 'Contours' },
        },
        contourInterval: {
          control: { type: 'number', min: 0, step: 1 },
          description:
            'Between the lines, in the data\u2019s units (`contours.interval`): 0 for the default, a round step for about ten over the ramp.',
          if: { arg: 'contours', neq: 'off' },
          table: { category: 'Contours' },
        },
      },
    },
    'alphabetical',
  ),
} satisfies Meta<typeof HeatMapStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * GlobSed\u2019s total sediment thickness draped on the seabed: the Viking Graben\u2019s 8 km and
 * more down the middle of the northern North Sea, the Central Graben\u2019s to the south, thinning
 * toward Norway. Move the ramp\u2019s ends; nothing loads again.
 */
export const SedimentThickness: Story = {};

/**
 * The heat flow measured at the Global Heat Flow Database\u2019s sites, as a field averaged about
 * each place (`mean`), faded out where sites are few. Try `density` to see where they lie, and
 * the `radius`.
 */
export const HeatFlow: Story = {
  args: { sediments: false, heatFlow: true },
};

/**
 * The heat flow kriged on a grid of half a degree (GHFDB v2024, GFZ Data Services): a smooth map
 * over land and sea out to the Barents Sea, where the sites alone (`HeatFlow`) leave gaps. On the
 * same ramp, to compare: tick `heatFlow` for the sites over it.
 */
export const HeatFlowKriged: Story = {
  args: { sediments: false, heatFlowKriged: true },
};
