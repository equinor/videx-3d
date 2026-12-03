import { useThree } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useCallback, useEffect, useRef } from 'react';
import { orderControls } from '../../../storybook/components/order-controls';
import {
  sceneryArgs,
  SceneryArgs,
  sceneryArgTypes,
  sceneryDecorators,
  sceneryHideArgType,
  sceneryHideFromArgs,
  sceneryProgressArgs,
  sceneryPropsFromArgs,
  sceneryReliefArgs,
  SceneryReliefArgs,
  sceneryReliefArgTypes,
  sceneryReliefFromArgs,
  SCENERY_DEMO_RELIEF_LAYERS,
} from '../../../storybook/components/scenery-controls';
import {
  SceneryDebugPanel,
  useSceneryTimelapse,
} from '../../../storybook/components/scenery-debug-panel';
import { SceneryArgsFeatures } from '../../../storybook/components/scenery-features';
import { SceneryStoryRendering } from '../../../storybook/components/scenery-story-rendering';
import { demoFrame } from '../../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../../storybook/decorators/generators-provider-decorator';
import {
  ProgressArgs,
  progressArgTypes,
} from '../../../storybook/decorators/progress-decorator';
import { SceneryGenerators } from '../../../storybook/decorators/scenery-generators';
import { setHudText } from '../../Html/hud';
import { GeoRelief } from '../../Layers/GeoRelief';
import { World } from '../../World/World';
import { Scenery } from '../Scenery';
import { SceneryStage } from '../SceneryStage';
import type { SceneryReliefTileDebug } from '../scenery-relief-tiles';
import type { SceneryStageBounds } from '../scenery-stage';
import type { SceneryReliefTileStats } from '../SceneryStageReliefTiles';

// The relief drawn from tiles, to debug their choice, their levels of detail, their seams and the
// overview past them (documents/tiles.md). The demo reliefs are made on demand by
// `npm run generate-relief`.

const LEVEL = 0;
const DEPTH = 100;

// From Volve: east over the Norwegian Trench to the coast and the fjords.
const POSITIONS: Record<string, [number, number]> = {
  Volve: [0, 0],
  'Volve edge': [30000, 0],
  trench: [123000, -7000],
  coast: [215000, -40000],
  Lysefjord: [256000, -62000],
};

// What the tiles draw and hold, as text over the canvas, bottom left, and the tile last clicked:
// told every few frames (`onStats`), so written straight into the element rather than through
// React.
function useTileStats(shown: boolean) {
  const gl = useThree(state => state.gl);
  const element = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!shown) return;
    const host = document.createElement('div');
    Object.assign(host.style, {
      position: 'absolute',
      left: '10px',
      bottom: '10px',
      maxWidth: '70%',
      zIndex: '10',
      padding: '4px 8px',
      font: '12px monospace',
      color: '#fff',
      background: 'rgba(0, 0, 0, 0.55)',
      borderRadius: '3px',
      pointerEvents: 'none',
      whiteSpace: 'pre-wrap',
    });
    (gl.domElement.parentElement ?? document.body).appendChild(host);
    element.current = host;
    return () => {
      element.current = null;
      host.remove();
    };
  }, [gl, shown]);
  return useCallback((stats: SceneryReliefTileStats) => {
    if (!element.current) return;
    const metres = (value: number) =>
      value >= 1000
        ? `${(value / 1000).toFixed(1)} km`
        : `${value.toFixed(0)} m`;
    const picked = stats.picked;
    setHudText(
      element.current,
      `tiles ${stats.drawn} (${stats.leaves} leaves, ${stats.coarse} coarse, ${stats.unbalanced} unbalanced)  ·  ${(stats.triangles / 1e6).toFixed(2)} M triangles  ·  deepest ${stats.depth} (${metres(stats.cell)} cells)\n` +
        `in ${stats.resident} (${(stats.bytes / 1e6).toFixed(1)} MB)  ·  budget ${stats.budgetUsed} of ${stats.budgetCapacity}${stats.budgetStep > 0 ? ` (step ${stats.budgetStep})` : ''}${stats.slotless > 0 ? `  ·  ${stats.slotless} slotless` : ''}${stats.missing > 0 ? `  ·  ${stats.missing} missing` : ''}  ·  loading ${stats.loading}  ·  waiting ${stats.queued}` +
        (picked
          ? `\npicked ${picked.key}: depth ${picked.depth} (${metres(picked.cell)} cells)  ·  ${picked.leaf ? 'leaf' : 'not a leaf'}${picked.edge ? '  ·  edge' : ''}  ·  ${picked.layers.join(', ')}\n${picked.splits ? 'splits' : 'not split'}: ${picked.why}`
          : ''),
    );
  }, []);
}

type ReliefTilesArgs = {
  pixelError: number;
  cellPixels: number;
  detail: 1 | 2 | 4;
  transition: number;
  settleTimeout: number;
  baseDepth: number;
  stageWidth: number;
  tileDebug: 'none' | SceneryReliefTileDebug;
  tileManual: boolean;
  tileWireframe: boolean;
  tileStats: boolean;
  hide: string[];
  panel: boolean;
} & SceneryArgs &
  SceneryReliefArgs &
  ProgressArgs;

const ReliefTilesDebug = (storyArgs: ReliefTilesArgs) => {
  const { args, timelapse } = useSceneryTimelapse(storyArgs);
  const hide = sceneryHideFromArgs(args.hide);
  const half = args.stageWidth * 500;
  const bounds: SceneryStageBounds = [-half, -half, half, half];
  const onStats = useTileStats(args.tileStats);
  const relief = sceneryReliefFromArgs(args);

  return (
    <World frame={demoFrame} globe={args.globe}>
      <SceneryStoryRendering args={args} />
      {args.panel && (
        <SceneryDebugPanel
          args={args}
          level={LEVEL}
          positions={POSITIONS}
          timelapse={timelapse}
        />
      )}
      {/* The relief's tiles built on a worker of their own. */}
      <SceneryGenerators>
        <Scenery
          {...sceneryPropsFromArgs(args)}
          debug={{
            tint: args.tint,
            hide: hide.scenery,
            environment: args.showEnvironment,
          }}
        >
          <SceneryArgsFeatures
            args={args}
            sea={{ level: LEVEL, depth: DEPTH }}
            void={{}}
          />
          <SceneryStage boundary={bounds} debug={{ hide: hide.stage }} />
        </Scenery>
        {relief && (
          <GeoRelief
            {...relief}
            depth={args.baseDepth}
            pixelError={args.pixelError}
            cellPixels={args.cellPixels}
            detail={args.detail}
            transition={args.transition}
            settleTimeout={args.settleTimeout}
            debug={args.tileDebug === 'none' ? undefined : args.tileDebug}
            manualTiles={args.tileManual}
            wireframe={args.tileWireframe}
            onStats={args.tileStats ? onStats : undefined}
          />
        )}
      </SceneryGenerators>
    </World>
  );
};

/**
 * The relief drawn from tiles (`<GeoRelief>`) under a `Scenery`, to debug them: the demo reliefs
 * merged about the field, a stage over it, and the sea, the void and the sky as the scenery's
 * controls set them. See which tiles are drawn and how deep (`tileDebug` `tiles`: each tinted by
 * its depth and outlined, red where it is a leaf), which relief gave the ground (`layers`: grey
 * for the flat base), and what they draw and hold (`tileStats`, bottom left). Alt+click a tile
 * for its account in the browser's console; draw the tiles by hand with `tileManual`. Set the
 * levels of detail (`pixelError`, `cellPixels`), how much finer than the triangles the heights
 * are shaded from (`detail`), how a swap between them blends (`transition`),
 * and fly from the field over the Norwegian Trench to the fjords with the debug `panel`.
 */
const meta = {
  title: 'Debug/Scenery/Relief tiles',
  component: ReliefTilesDebug,
  decorators: [
    Canvas3dDecorator,
    // The relief's, read from the store by a generator.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    // Past the horizon from 100 km up (1130 km).
    far: 3000000,
    // With every layer hidden nothing else clears the frame, and the last one stays up.
    autoClear: true,
    cameraPosition: [9000, 2500, 9000],
    cameraTarget: [0, LEVEL - DEPTH, 0],
    ownLighting: () => true,
  },
  // The groups A to Z.
  ...orderControls<ReliefTilesArgs>(
    {
      args: {
        ...sceneryArgs,
        ...sceneryReliefArgs,
        ...sceneryProgressArgs,
        reliefLayers: SCENERY_DEMO_RELIEF_LAYERS.map(layer => layer.id),
        reliefColor: 'ramp',
        pixelError: 2,
        cellPixels: 8,
        detail: 2,
        transition: 300,
        settleTimeout: 0,
        baseDepth: DEPTH,
        stageWidth: 16,
        tileDebug: 'none',
        tileManual: false,
        tileWireframe: false,
        tileStats: true,
        hide: [],
        panel: true,
      },
      argTypes: {
        // Every control, advanced and debug ones included.
        ...sceneryArgTypes({ debug: true }),
        ...progressArgTypes,
        ...sceneryReliefArgTypes(),
        // Always drawn here; and there are no fields over it.
        relief: { table: { disable: true } },
        reliefFieldOpacity: { table: { disable: true } },
        pixelError: {
          control: { type: 'range', min: 0.5, max: 16, step: 0.5 },
          description:
            'The most a tile\u2019s error may show on screen, in pixels (`pixelError`): larger draws coarser tiles.',
          table: { category: 'Relief' },
        },
        cellPixels: {
          control: { type: 'range', min: 1, max: 64, step: 1 },
          description:
            'The most a tile\u2019s cell may span on screen, in pixels, where finer data lies under it (`cellPixels`): what keeps the shading and the coast sharp from high up, where the error alone splits nothing. Larger draws fewer, blurrier tiles.',
          table: { category: 'Relief' },
        },
        detail: {
          control: { type: 'inline-radio' },
          options: [1, 2, 4],
          description:
            'How much finer than the triangles drawn each tile\u2019s heights and slopes are, along a side (`detail`): the coast, contours, colour and light are read per pixel from them, so a swap moves them less, and narrow land stays drawn. Each tile takes about `detail\u00b2` the memory and building. Changing it loads every tile again.',
          table: { category: 'Relief' },
        },
        transition: {
          control: { type: 'range', min: 0, max: 2000, step: 50 },
          description:
            'Milliseconds a swap between levels of detail takes (`transition`): a region at a time, once all its tiles are in, its tiles blend their heights, slopes and colour from the ones they replace. 0 swaps at once.',
          table: { category: 'Relief' },
        },
        settleTimeout: {
          control: { type: 'range', min: 0, max: 3000, step: 100 },
          description:
            'Milliseconds a region may wait for the rest of its tiles before it shows those in so far (`settleTimeout`). 0: the final tiles once all are in, the coarse ground until then.',
          table: { category: 'Relief' },
        },
        baseDepth: {
          control: { type: 'range', min: 0, max: 500, step: 10 },
          description:
            'The flat seabed where no relief has data, metres below the sea (`depth`). The sea\u2019s own depth stays 100 m. Changing it loads every tile again.',
          table: { category: 'Relief' },
        },
        stageWidth: {
          control: { type: 'range', min: 2, max: 80, step: 1 },
          description:
            'The width of the stage (`SceneryStage`) about the field, in km: the relief\u2019s tiles cover it too.',
          table: { category: 'Stage' },
        },
        tileDebug: {
          control: { type: 'inline-radio' },
          options: ['none', 'tiles', 'layers'],
          description:
            'A debug view of the tiles (`debug`): TILES tints each tile by its depth and outlines it, in red where its data says it is a leaf (nothing finer under it); LAYERS colours the ground by the relief that gave it, grey for the flat base. Recompiles the relief\u2019s materials. With either, Alt+click a tile for its account in the browser\u2019s console: its data, each layer under it, and why the view splits it or not.',
          table: { category: 'Debug' },
        },
        tileManual: {
          description:
            'Draw the tiles by hand (`manualTiles`): the tiles drawn now stay whatever the view. Ctrl+click a tile to draw its four children instead (a leaf\u2019s too, to compare), Ctrl+right-click to draw its parent in place of it and its siblings, Alt+click for its account in the console. Off, the view chooses again.',
          table: { category: 'Debug' },
        },
        tileWireframe: {
          description:
            'The triangles drawn, as lines over the ground (`wireframe`): where they lie apart from the finer heights each pixel is shaded from (`detail`). Under the sea the seabed\u2019s lines lie behind the water\u2019s depth: turn the sea off to see them.',
          table: { category: 'Debug' },
        },
        tileStats: {
          description:
            'What the tiles draw and hold, bottom left (`onStats`): tiles drawn and how many are leaves, triangles, the deepest tile and its cells, tiles in, their memory, loading and waiting; and the tile last clicked.',
          table: { category: 'Debug' },
        },
        hide: sceneryHideArgType,
        panel: {
          description:
            'Buttons over the view: the camera\u2019s height, moves to set altitudes, places from Volve over the Norwegian Trench to the fjords, and views.',
          table: { category: 'Debug' },
        },
      },
    },
    'alphabetical',
  ),
} satisfies Meta<typeof ReliefTilesDebug>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 2.5 km up over the field, every demo relief ticked, with the tiles' stats and the debug panel. */
export const Default: Story = {};

/**
 * A far plane of 200 km, short of the horizon from a few hundred metres up: the tiles end there,
 * and past it the overview draws the same tiles, coarser, flat on the sea, out to the horizon.
 */
export const ShortFarPlane: Story = {
  parameters: { far: 200000 },
};

/**
 * The whole Earth from some 20 000 km: the world relief, the finer ones about the field, and the
 * tiles chosen for the globe. Zoom in to fly down to the field.
 */
export const Earth: Story = {
  parameters: {
    far: 50000000,
    cameraPosition: [0, 14000000, 14000000],
    // The Earth's centre, so the globe sits in the middle and the controls orbit it.
    cameraTarget: [0, -6371000, 0],
  },
};
