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
  sceneryReliefBaseArgTypes,
  sceneryReliefFromArgs,
  SCENERY_DEMO_RELIEF_LAYERS,
} from '../../../storybook/components/scenery-controls';
import {
  SceneryDebugPanel,
  useSceneryTimelapse,
} from '../../../storybook/components/scenery-debug-panel';
import {
  SceneryArgsFeatures,
  SceneryArgsMinimap,
  SceneryDemoField,
} from '../../../storybook/components/scenery-features';
import {
  demoPipelineStyle,
  useDemoPipelines,
} from '../../../storybook/components/demo-pipelines';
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
import { CameraNavigation } from '../../CameraNavigation/CameraNavigation';
import { setHudText } from '../../Html/hud';
import { DATA_TILE_TRANSITION } from '../../../sdk/tiles/data-tile-draws';
import { TILE_BUDGET } from '../../../sdk/tiles/tile-store';
import { TodayRelief } from './TodayRelief';
import { GeoRelief, type GeoReliefStats } from '../../Layers/GeoRelief';
import { GeoTubes } from '../../Layers/GeoTubes';
import { World } from '../../World/World';
import { Scenery } from '../Scenery';
import { SceneryBelowGround } from '../SceneryGroundSides';
import { SceneryStage } from '../SceneryStage';
import { RELIEF_STORE_SLOTS } from '../scenery-relief-store';
import type { SceneryReliefTileDebug } from '../scenery-relief-tiles';
import type { SceneryStageBounds } from '../scenery-stage';
import type { SceneryReliefTileStats } from '../SceneryStageReliefTiles';
import { useLevelHorizon, type LevelHorizonMode } from '../useLevelHorizon';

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

// Text over the canvas, bottom left, while `shown`: written straight into the element rather than
// through React, as it is told every few frames.
function useHud(shown: boolean) {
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
  return element;
}

const metres = (value: number) =>
  value >= 1000 ? `${(value / 1000).toFixed(1)} km` : `${value.toFixed(0)} m`;

// What the tiles draw and hold, and the tile last clicked (`onStats`).
function useTileStats(shown: boolean) {
  const element = useHud(shown);
  return useCallback(
    (stats: SceneryReliefTileStats) => {
      if (!element.current) return;
      const picked = stats.picked;
      setHudText(
        element.current,
        `tiles ${stats.drawn} (${stats.leaves} leaves, ${stats.coarse} coarse, ${stats.unbalanced} unbalanced)  ·  ${(stats.triangles / 1e6).toFixed(2)} M triangles  ·  deepest ${stats.depth} (${metres(stats.cell)} cells)\n` +
          `in ${stats.resident} (${(stats.bytes / 1e6).toFixed(1)} MB)  ·  budget ${stats.budgetUsed} of ${stats.budgetCapacity}${stats.budgetStep > 0 ? ` (step ${stats.budgetStep})` : ''}${stats.slotless > 0 ? `  ·  ${stats.slotless} slotless` : ''}${stats.missing > 0 ? `  ·  ${stats.missing} missing` : ''}  ·  loading ${stats.loading}  ·  waiting ${stats.queued}` +
          (picked
            ? `\npicked ${picked.key}: depth ${picked.depth} (${metres(picked.cell)} cells)  ·  ${picked.leaf ? 'leaf' : 'not a leaf'}${picked.edge ? '  ·  edge' : ''}  ·  ${picked.layers.join(', ')}\n${picked.splits ? 'splits' : 'not split'}: ${picked.why}`
            : ''),
      );
    },
    [element],
  );
}

// Bytes in a megabyte, as the budget's control has them.
const MB = 2 ** 20;
// The controls' group for what the data tiles choose, hold and load within.
const LIMITS = 'Relief limits';

// What the data tiles draw and hold (`GeoRelief`'s `onStats`), and the limits they draw and hold to.
function useDataTileStats(shown: boolean) {
  const element = useHud(shown);
  return useCallback(
    (stats: GeoReliefStats) => {
      if (!element.current) return;
      const picked = stats.picked;
      setHudText(
        element.current,
        `data tiles ${stats.drawn} (${stats.fills} fills) from ${stats.drawnFrom} of ${stats.drawsOf}${stats.overview > 0 ? `  ·  overview ${stats.overview}` : ''}  ·  ${(stats.triangles / 1e6).toFixed(2)} M triangles  ·  deepest ${stats.deepest}  ·  swapping ${stats.blending}${stats.slotless > 0 ? `  ·  ${stats.slotless} slotless` : ''}${stats.base < stats.baseOf ? `  ·  base ${stats.base} of ${stats.baseOf}` : ''}\n` +
          `in ${stats.resident} (${(stats.bytes / MB).toFixed(1)} MB)  ·  budget ${(stats.budgetBytes / MB).toFixed(0)} of ${(stats.budgetOf / MB).toFixed(0)} MB  ·  loading ${stats.loading}  ·  companion ${stats.companionMs.toFixed(1)} ms  ·  choice ${stats.chooseMs.toFixed(2)} ms  ·  update ${stats.updateMs.toFixed(2)} ms${stats.step > 0 ? `  ·  load step ${stats.step}` : ''}${stats.drawStep > 0 ? `  ·  draw step ${stats.drawStep}` : ''}` +
          (picked
            ? `\npicked ${picked.key}: depth ${picked.depth} (${metres(picked.cell)} cells)  ·  ${picked.data === picked.key ? `mesh ${picked.mesh + 1} of ${picked.meshes}` : `filled from ${picked.data}`}  ·  ${picked.final ? 'final' : 'not final'}  ·  ${picked.layers.join(', ')}\n${picked.splits ? 'splits' : 'not split'}: ${picked.why}`
            : ''),
      );
    },
    [element],
  );
}

type ReliefTilesArgs = {
  tiles: 'today' | 'data';
  followUp: boolean;
  levelHorizon: boolean;
  levelHorizonMode: LevelHorizonMode;
  dataCellPixels: number;
  dataMaxDepth: number;
  dataSlots: number;
  dataDraws: number;
  tileBudget: number;
  dataLoads: number;
  waterline: boolean;
  pixelError: number;
  cellPixels: number;
  detail: 1 | 2 | 4;
  transition: number;
  dataTransition: number;
  dataSkirts: 'on' | 'off' | 'highlight';
  settleTimeout: number;
  seabedDepth: number;
  stageWidth: number;
  tileDebug: 'none' | SceneryReliefTileDebug;
  tileManual: boolean;
  tileWireframe: boolean;
  tileStats: boolean;
  pipelines: boolean;
  field: boolean;
  minimap: boolean;
  hide: string[];
  panel: boolean;
} & SceneryArgs &
  SceneryReliefArgs &
  ProgressArgs;

// The demo pipelines lying on the relief, as the Pipelines story lays them.
const StoryPipelines = () => {
  const pipelines = useDemoPipelines();
  return (
    <GeoTubes
      data={pipelines ?? null}
      style={demoPipelineStyle}
      height={-DEPTH}
      span={60}
      exaggeration={20}
    />
  );
};

// The host's side of levelling the horizon (`useLevelHorizon`), in the World: mounted only while
// asked for, so turning it off puts the camera's own up back.
const LevelHorizon = ({ mode }: { mode: LevelHorizonMode }) => {
  useLevelHorizon({ mode });
  return null;
};

const ReliefTilesDebug = (storyArgs: ReliefTilesArgs) => {
  const { args, timelapse } = useSceneryTimelapse(storyArgs);
  const hide = sceneryHideFromArgs(args.hide);
  const half = args.stageWidth * 500;
  const bounds: SceneryStageBounds = [-half, -half, half, half];
  const relief = sceneryReliefFromArgs(args);
  const data = args.tiles === 'data';
  const onStats = useTileStats(args.tileStats && !data);
  const onDataStats = useDataTileStats(args.tileStats && data);

  return (
    <World
      frame={demoFrame}
      globe={args.globe}
      tileBudget={args.tileBudget * MB}
    >
      <SceneryStoryRendering args={args} />
      {/* The keys' navigation, the story's own (`parameters.cameraNavigation` false), so its up
          may be left alone while moving; and the horizon levelled, while asked for. */}
      <CameraNavigation followUp={args.followUp} />
      {args.levelHorizon && <LevelHorizon mode={args.levelHorizonMode} />}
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
            subsurface={{}}
          />
          <SceneryStage boundary={bounds} debug={{ hide: hide.stage }} />
          {args.pipelines && <StoryPipelines />}
        </Scenery>
        {data && (
          <GeoRelief
            {...relief}
            depth={args.seabedDepth}
            pixelError={args.pixelError}
            cellPixels={args.dataCellPixels}
            maxDepth={args.dataMaxDepth}
            slots={args.dataSlots}
            draws={args.dataDraws > 0 ? args.dataDraws : undefined}
            loads={args.dataLoads}
            transition={args.dataTransition}
            skirts={
              args.dataSkirts === 'highlight'
                ? 'highlight'
                : args.dataSkirts === 'on'
            }
            debug={args.tileDebug === 'none' ? undefined : args.tileDebug}
            wireframe={args.tileWireframe}
            waterline={args.waterline}
            onStats={args.tileStats ? onDataStats : undefined}
          />
        )}
        {!data && (
          <TodayRelief
            {...relief}
            depth={args.seabedDepth}
            pixelError={args.pixelError}
            cellPixels={args.cellPixels}
            detail={args.detail}
            transition={args.transition}
            settleTimeout={args.settleTimeout}
            debug={args.tileDebug === 'none' ? undefined : args.tileDebug}
            manualTiles={args.tileManual}
            wireframe={args.tileWireframe}
            waterline={args.waterline}
            onStats={args.tileStats ? onStats : undefined}
          />
        )}
      </SceneryGenerators>
      {/* Under the seabed: left out while the closed seabed hides it, the wells' tops too. */}
      {args.field && (
        <SceneryBelowGround>
          <SceneryDemoField reservoir reservoirRamp="rainbow" />
        </SceneryBelowGround>
      )}
      {args.minimap && (
        <SceneryArgsMinimap
          frame={demoFrame}
          reliefLayers={args.reliefLayers}
          level={LEVEL}
          depth={args.seabedDepth}
        />
      )}
    </World>
  );
};

/**
 * The relief drawn from tiles (`<GeoRelief>`) under a `Scenery`, to debug them: the demo reliefs
 * merged about the field, a stage over it, the field's wellbores and reservoir top (`field`),
 * and the sea, the subsurface and the sky as the scenery's
 * controls set them. See which tiles are drawn and how deep (`tileDebug` `tiles`: each tinted by
 * its depth and outlined, red where it is a leaf), which relief gave the ground (`layers`: grey
 * for the flat base), and what they draw and hold (`tileStats`, bottom left). With `tileDebug`,
 * Alt+click a tile for its account in the browser's console; draw TODAY's tiles by hand with
 * `tileManual`. Under Relief limits, what the data tiles choose, hold and load within: the base
 * level every tile is loaded and kept down to (`reliefBaseDepth`), the levels of detail
 * (`pixelError`, `dataCellPixels`, `dataMaxDepth`), the texture slots and the tiles drawn from
 * (`dataSlots`, `dataDraws`), the `World`'s memory budget (`tileBudget`) and the loads at a time
 * (`dataLoads`). Set how much finer than TODAY's triangles the heights
 * are shaded from (`detail`), how a swap between them blends (`transition`),
 * and fly from the field over the Norwegian Trench to the fjords with the debug `panel`. Drawn
 * by the data tiles, `GeoRelief`'s (`tiles` DATA, documents/tiles-redesign.md); today's tiles,
 * kept for comparison until the data tiles do all they did, with `tiles` TODAY (`TodayRelief`).
 * Turn the `relief` off for the flat seabed alone. Under Camera, turn off the keys' navigation
 * turning the camera's up to the globe's as it moves (`followUp`), or level the horizon
 * (`levelHorizon`).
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
    // The story mounts its own, with `followUp` from its controls.
    cameraNavigation: false,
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
        tiles: 'data',
        followUp: true,
        levelHorizon: false,
        levelHorizonMode: 'rest',
        dataCellPixels: 4,
        dataMaxDepth: 20,
        dataSlots: RELIEF_STORE_SLOTS,
        dataDraws: 0,
        tileBudget: TILE_BUDGET / MB,
        dataLoads: 4,
        waterline: false,
        pixelError: 2,
        cellPixels: 8,
        detail: 2,
        transition: 300,
        dataTransition: DATA_TILE_TRANSITION,
        dataSkirts: 'on',
        settleTimeout: 0,
        seabedDepth: DEPTH,
        stageWidth: 16,
        tileDebug: 'none',
        tileManual: false,
        tileWireframe: false,
        tileStats: true,
        pipelines: false,
        field: true,
        minimap: false,
        hide: [],
        panel: true,
      },
      argTypes: {
        // Every control, advanced and debug ones included.
        ...sceneryArgTypes({ debug: true }),
        ...progressArgTypes,
        ...sceneryReliefArgTypes(),
        reliefBaseDepth: {
          ...sceneryReliefBaseArgTypes().reliefBaseDepth,
          table: { category: LIMITS },
        },
        // There are no fields over it.
        reliefFieldOpacity: { table: { disable: true } },
        tiles: {
          control: { type: 'inline-radio' },
          options: ['today', 'data'],
          description:
            'Which tiles draw the relief: DATA, `GeoRelief`\u2019s (documents/tiles-redesign.md): one Delatin mesh per tile of its data, chosen on the companion and drawn in one batched draw with today\u2019s materials, so it looks as today\u2019s tiles do: only the triangles and the choice differ; past a short far plane, the overview drawn from the same choice; or TODAY\u2019s, as `GeoRelief` drew it before (`TodayRelief`), kept for comparison until the data tiles do all it did. `pixelError`, `tileDebug`, `tileWireframe` and `waterline` apply to both; `transition` is TODAY\u2019s, `dataTransition` DATA\u2019s.',
          table: { category: 'Relief' },
        },
        followUp: {
          description:
            'Over the globe, the camera\u2019s up follows the globe\u2019s as it moves with the keys (`CameraNavigation` `followUp`): each time it has drifted 0.2\u00b0, it is set to it and the controls\u2019 orbit re-based on it. Off, it keeps its up while moving; L levels it.',
          table: { category: 'Camera' },
        },
        levelHorizon: {
          description:
            'Level the camera\u2019s horizon on the globe (`useLevelHorizon`), as the Scenery stories could until 2026-11-25; when, in `levelHorizonMode`. Off (the default), the camera\u2019s own up is put back.',
          table: { category: 'Camera' },
        },
        levelHorizonMode: {
          control: { type: 'inline-radio' },
          options: ['rest', 'continuous'],
          description:
            'When the horizon is levelled (`mode`): REST once the camera has come to rest, the view rolled level over 0.6 s; CONTINUOUS all the while it moves, a little each frame, the orbit re-based at rest.',
          if: { arg: 'levelHorizon' },
          table: { category: 'Camera' },
        },
        dataCellPixels: {
          control: { type: 'range', min: 1, max: 16, step: 0.5 },
          description:
            'DATA tiles: the most pixels a cell of a tile not holding all the data may span before it splits (`cellPixels`): what keeps the shading sharp. Its meshes\u2019 error splits it apart, at `pixelError`. Larger draws fewer tiles, shaded coarser; 2 draws up to four times as many where the cells decide, within `dataDraws`.',
          table: { category: LIMITS },
        },
        dataMaxDepth: {
          control: { type: 'range', min: 0, max: 20, step: 1 },
          description:
            'DATA tiles: the deepest tile chosen (`maxDepth`). At the base level (`reliefBaseDepth`, 3 by default: tiles 22.5\u00b0 across, some 20 km between data nodes) the base level alone, every tile always in; step up to see where each coast resolves.',
          table: { category: LIMITS },
        },
        dataSlots: {
          control: { type: 'range', min: 256, max: 2048, step: 64 },
          description:
            'DATA tiles: texture slots for the relief\u2019s tiles in the renderer (`slots`): their heights, normals and layers, some 154 KB each on the GPU and as much in memory (2048: some 315 MB of each). The Scenery\u2019s ground maps take up to 192 of them, the relief draws from the rest (`dataDraws`). No more than the GPU\u2019s array textures hold (2048 layers on most). A change loads every tile again.',
          table: { category: LIMITS },
        },
        dataDraws: {
          control: { type: 'range', min: 0, max: 1856, step: 16 },
          description:
            'DATA tiles: the most tiles the relief draws from at once (`draws`; in the stats, \u201cfrom \u2026 of \u2026\u201d). 0: as many as the slots leave the ground maps (`dataSlots` less 192), the default and the most. Where a view would need more it is drawn coarser, a step at a time (\u201cdraw step\u201d). A change loads nothing again.',
          table: { category: LIMITS },
        },
        tileBudget: {
          control: { type: 'range', min: 64, max: 2048, step: 64 },
          description:
            'DATA tiles: megabytes the tiles may hold, their base level not counted (the `World`\u2019s `tileBudget`; in the stats, \u201cbudget \u2026 of \u2026\u201d): past it the least recently used are let go, and a view that would need more is chosen coarser (\u201cload step\u201d). TODAY\u2019s tiles keep a budget of their own. A change loads nothing again.',
          table: { category: LIMITS },
        },
        dataLoads: {
          control: { type: 'range', min: 1, max: 16, step: 1 },
          description:
            'DATA tiles: tiles loaded at a time (`loads`), each built on the generators\u2019 worker: fewer wastes less building on tiles no longer wanted as the view moves on, more keeps the worker busier. The minimap\u2019s stay one at a time beside them. A change loads nothing again.',
          table: { category: LIMITS },
        },
        waterline: {
          description:
            'A line where the ground crosses the sea\u2019s level, from the data\u2019s heights per pixel, antialiased (waterline), on either tiles. Recompiles the relief\u2019s materials.',
          table: { category: 'Relief' },
        },
        pixelError: {
          control: { type: 'range', min: 0.5, max: 16, step: 0.5 },
          description:
            'The most a tile\u2019s error may show on screen, in pixels (`pixelError`): larger draws coarser tiles.',
          table: { category: LIMITS },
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
            'TODAY\u2019s tiles: milliseconds a swap between levels of detail takes (`transition`): a region at a time, once all its tiles are in, its tiles blend their heights, slopes and colour from the ones they replace. 0 swaps at once.',
          table: { category: 'Relief' },
        },
        dataTransition: {
          control: { type: 'range', min: 0, max: 1000, step: 10 },
          description:
            'DATA tiles: milliseconds a swap moves a tile\u2019s vertices over, from the coarser ground drawn there before to their own (`transition`); its shading is its own at once. 0 swaps at once.',
          table: { category: 'Relief' },
        },
        dataSkirts: {
          control: { type: 'inline-radio' },
          options: ['on', 'off', 'highlight'],
          description:
            'DATA tiles: the skirts hung below the tiles\u2019 edges to close the cracks between neighbours (`skirts`). OFF collapses them onto their edges: what they close shows as cracks. HIGHLIGHT paints them magenta, as `tileDebug` TILES does.',
          table: { category: 'Debug' },
        },
        settleTimeout: {
          control: { type: 'range', min: 0, max: 3000, step: 100 },
          description:
            'Milliseconds a region may wait for the rest of its tiles before it shows those in so far (`settleTimeout`). 0: the final tiles once all are in, the coarse ground until then.',
          table: { category: 'Relief' },
        },
        seabedDepth: {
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
            'A debug view of the tiles (`debug`): TILES tints each tile by its depth and outlines it, in red where its data says it is a leaf (nothing finer under it); LAYERS colours the ground by the relief that gave it, grey for the flat base. Recompiles the relief\u2019s materials. With either, Alt+click a tile for its account in the browser\u2019s console: what is drawn over it, its data, each layer under it, and why the view splits it or not (with `tileStats`, in short bottom left too).',
          table: { category: 'Debug' },
        },
        tileManual: {
          description:
            'TODAY tiles: draw them by hand (`manualTiles`): the tiles drawn now stay whatever the view. Ctrl+click a tile to draw its four children instead (a leaf\u2019s too, to compare), Ctrl+right-click to draw its parent in place of it and its siblings, Alt+click for its account in the console. Off, the view chooses again.',
          table: { category: 'Debug' },
        },
        tileWireframe: {
          description:
            'The triangles drawn, as lines over the ground (`wireframe`): where they lie apart from the finer heights each pixel is shaded from (`detail`). Under the sea the seabed\u2019s lines lie behind the water\u2019s depth: turn the sea off to see them.',
          table: { category: 'Debug' },
        },
        tileStats: {
          description:
            'What the tiles draw and hold, bottom left (`onStats`): tiles drawn and how many are leaves, triangles, the deepest tile and its cells, tiles in, their memory, loading and waiting; and the tile last clicked. DATA\u2019s against their limits too: the tiles drawn from of the most (`dataDraws`), the memory held of the budget (`tileBudget`), and the steps taken coarser to keep within them.',
          table: { category: 'Debug' },
        },
        pipelines: {
          description:
            'The demo pipelines (`GeoTubes`, as the Pipelines story lays them: 20 times as wide, free spans of 60 m) lying on the relief: on TODAY\u2019s tiles through their heights, on DATA\u2019s on the triangles as drawn, through the morph and the swaps (`DataTileDrawnPoints`).',
          table: { category: 'Tile consumers' },
        },
        minimap: {
          description:
            'An inlet map (`Minimap`), bottom right, of the ticked reliefs: on TODAY\u2019s tiles from tiles of its own; on DATA\u2019s from the relief store\u2019s (`TopDownTileSelection`), what it lacks loaded with their relief alone, a load at a time beside the main view\u2019s.',
          table: { category: 'Tile consumers' },
        },
        field: {
          description:
            'The demo field (`SceneryDemoField`): its wellbores, coloured by well, and the top of its reservoir (the Hugin Fm.), some 3 km down, on a rainbow over its depths. Under the seabed (`SceneryBelowGround`): left out while the closed seabed hides it, from above, the wells\u2019 tops too.',
          table: { category: 'Field' },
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
 * and past it the overview draws the ground flat on the sea, out to the horizon: on the data
 * tiles from the same choice (its squares in the stats as `overview`), on today's (`tiles` TODAY)
 * from a choice of its own, coarser.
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
