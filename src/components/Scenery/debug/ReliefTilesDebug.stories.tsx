import { useThree } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useCallback, useEffect, useRef } from 'react';
import {
  useDemoHeatFlow,
  useDemoKrigedHeatFlow,
  useDemoSediments,
} from '../../../storybook/components/demo-heat';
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
  sceneryReliefBaseArgs,
  SceneryReliefBaseArgs,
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
  demoFacilityStyle,
  demoPipelineStyle,
  useDemoFacilities,
  useDemoPipelines,
} from '../../../storybook/components/demo-pipelines';
import {
  useDemoDiscoveries,
  useDemoDiscoveryStyle,
  type DemoDiscoveryPattern,
} from '../../../storybook/components/demo-discoveries';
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
import { GeoGraticule } from '../../Layers/GeoGraticule';
import { GeoGridLayer } from '../../Layers/GeoGridLayer';
import type { GeoValueDebug } from '../../Layers/geo-value-layer';
import { GeoPointHeatMap } from '../../Layers/GeoPointHeatMap';
import { GeoPolygons } from '../../Layers/GeoPolygons';
import { GeoRelief, type GeoReliefStats } from '../../Layers/GeoRelief';
import { GeoSymbols } from '../../Layers/GeoSymbols';
import { GeoTubes } from '../../Layers/GeoTubes';
import { World } from '../../World/World';
import { RELIEF_TILES_MAIN } from '../../World/world-tiles';
import { Scenery } from '../Scenery';
import { SceneryBelowGround } from '../SceneryGroundSides';
import { SceneryStage } from '../SceneryStage';
import { RELIEF_STORE_SLOTS } from '../scenery-relief-store';
import type { SceneryReliefTileDebug } from '../scenery-relief-tiles';
import type { SceneryStageBounds } from '../scenery-stage';
import { useLevelHorizon, type LevelHorizonMode } from '../useLevelHorizon';

// The relief drawn from tiles, to debug their choice, their levels of detail, their seams and the
// overview past them (documents/working/tiles.md). The demo reliefs are made on demand by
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

// The triangles drawn: each tile's mesh as chosen, a few at sea (a flat seabed needs its
// coarsest), where "0.00 M" said nothing.
const triangles = (count: number) =>
  count >= 1e6
    ? `${(count / 1e6).toFixed(2)} M`
    : count >= 1e4
      ? `${(count / 1e3).toFixed(0)} k`
      : `${count}`;

// Bytes in a megabyte, as the budget's control has them.
const MB = 2 ** 20;
// The controls' group for what the tiles choose, hold and load within.
const LIMITS = 'Relief limits';

// What the tiles draw and hold (`GeoRelief`'s `onStats`), the limits they draw and hold to, and
// the tile last clicked.
function useTileStats(shown: boolean) {
  const element = useHud(shown);
  return useCallback(
    (stats: GeoReliefStats) => {
      if (!element.current) return;
      const picked = stats.picked;
      setHudText(
        element.current,
        `tiles ${stats.drawn} (${stats.fills} fills) from ${stats.drawnFrom} of ${stats.drawsOf}${stats.overview > 0 ? `  ·  overview ${stats.overview}` : ''}  ·  ${triangles(stats.triangles)} triangles  ·  deepest ${stats.deepest}  ·  swapping ${stats.blending}${stats.slotless > 0 ? `  ·  ${stats.slotless} slotless` : ''}${stats.base < stats.baseOf ? `  ·  base ${stats.base} of ${stats.baseOf}` : ''}\n` +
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
  followUp: boolean;
  levelHorizon: boolean;
  levelHorizonMode: LevelHorizonMode;
  cellPixels: number;
  maxDepth: number;
  slots: number;
  draws: number;
  tileBudget: number;
  loads: number;
  waterline: boolean;
  pixelError: number;
  transition: number;
  skirts: 'on' | 'off' | 'highlight';
  seabedDepth: number;
  stageWidth: number;
  tileDebug: 'none' | SceneryReliefTileDebug;
  tileWireframe: boolean;
  tileStats: boolean;
  pipelines: boolean;
  symbols: boolean;
  polygons: boolean;
  polygonsFollow: number;
  polygonsBlend: boolean;
  polygonsPattern: DemoDiscoveryPattern;
  graticule: boolean;
  heatMap:
    | 'none'
    | 'sediments'
    | 'heatFlow'
    | 'heatFlowDensity'
    | 'heatFlowKriged';
  heatMapDebug: 'none' | GeoValueDebug;
  heatMapOpacity: number;
  heatMapContours: 'off' | 'lines' | 'labels';
  heatMapContourInterval: number;
  drapeWater: 'clear' | 'fog';
  drapeScale: number;
  drapeDebug: 'none' | 'overlay' | 'mismatch';
  drapeShade: 'off' | 'hillshade' | 'scene';
  drapeShadeStrength: number;
  drapeContours: boolean;
  field: boolean;
  minimap: boolean;
  hide: string[];
  panel: boolean;
} & SceneryArgs &
  SceneryReliefArgs &
  SceneryReliefBaseArgs &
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

// The demo facilities standing on the relief, as the Pipelines story stands them.
const StorySymbols = () => {
  const facilities = useDemoFacilities();
  return (
    <GeoSymbols
      data={facilities ?? null}
      style={demoFacilityStyle}
      height={-DEPTH}
    />
  );
};

// The demo discoveries draped on the relief, as the GeoLayers story fills them: on the relief's
// own squares, or following them `follow` levels deeper (-1: not, the default); their overlaps
// blended or not; patterned or not.
const StoryPolygons = ({
  follow,
  blend,
  pattern,
}: {
  follow: number;
  blend: boolean;
  pattern: DemoDiscoveryPattern;
}) => {
  const discoveries = useDemoDiscoveries();
  const style = useDemoDiscoveryStyle(0.35, pattern);
  return (
    <GeoPolygons
      data={discoveries ?? null}
      style={style}
      height={-DEPTH}
      drape
      blendOverlaps={blend}
      follow={follow >= 0 ? RELIEF_TILES_MAIN : undefined}
      followLevels={Math.max(follow, 0)}
    />
  );
};

// The demo heat map data on the relief (as the GeoHeatMap story draws it): GlobSed's sediment
// thickness (`GeoGridLayer`), or the heat flow at the Global Heat Flow Database's sites
// (`GeoPointHeatMap`), averaged or as their density.
const StoryHeatMap = ({
  show,
  view,
  opacity,
  lines,
  interval,
}: {
  show: Exclude<ReliefTilesArgs['heatMap'], 'none'>;
  view: ReliefTilesArgs['heatMapDebug'];
  opacity: number;
  lines: ReliefTilesArgs['heatMapContours'];
  interval: number;
}) => {
  const debug = view === 'none' ? undefined : view;
  const contours =
    lines === 'off'
      ? undefined
      : {
          interval: interval > 0 ? interval : undefined,
          labels: lines === 'labels',
        };
  const sediments = useDemoSediments(show === 'sediments');
  const heatFlow = useDemoHeatFlow(
    show === 'heatFlow' || show === 'heatFlowDensity',
  );
  const kriged = useDemoKrigedHeatFlow(show === 'heatFlowKriged');
  if (show === 'heatFlowKriged')
    return (
      <GeoGridLayer
        grid={kriged?.data ?? null}
        colorRamp="rainbow"
        rampMin={30}
        rampMax={110}
        opacity={opacity}
        contours={contours}
        height={-DEPTH}
        debug={debug}
      />
    );
  return show === 'sediments' ? (
    <GeoGridLayer
      grid={sediments?.data ?? null}
      rampMax={10000}
      opacity={opacity}
      contours={contours}
      maxGround={0}
      height={-DEPTH}
      debug={debug}
    />
  ) : (
    <GeoPointHeatMap
      points={heatFlow?.data ?? null}
      aggregate={show === 'heatFlow' ? 'mean' : 'density'}
      radius={25000}
      colorRamp="rainbow"
      rampMin={show === 'heatFlow' ? 30 : undefined}
      rampMax={show === 'heatFlow' ? 110 : undefined}
      opacity={opacity}
      contours={contours}
      height={-DEPTH}
      debug={debug}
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
  const onStats = useTileStats(args.tileStats);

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
          {args.symbols && <StorySymbols />}
          {args.polygons && (
            <StoryPolygons
              follow={args.polygonsFollow}
              blend={args.polygonsBlend}
              pattern={args.polygonsPattern}
            />
          )}
          {args.graticule && <GeoGraticule />}
          {args.heatMap !== 'none' && (
            <StoryHeatMap
              show={args.heatMap}
              view={args.heatMapDebug}
              opacity={args.heatMapOpacity}
              lines={args.heatMapContours}
              interval={args.heatMapContourInterval}
            />
          )}
        </Scenery>
        <GeoRelief
          {...relief}
          depth={args.seabedDepth}
          pixelError={args.pixelError}
          cellPixels={args.cellPixels}
          maxDepth={args.maxDepth}
          slots={args.slots}
          draws={args.draws > 0 ? args.draws : undefined}
          loads={args.loads}
          transition={args.transition}
          skirts={
            args.skirts === 'highlight' ? 'highlight' : args.skirts === 'on'
          }
          debug={args.tileDebug === 'none' ? undefined : args.tileDebug}
          wireframe={args.tileWireframe}
          waterline={args.waterline}
          drape={{
            water: args.drapeWater,
            scale: args.drapeScale,
            debug: args.drapeDebug === 'none' ? undefined : args.drapeDebug,
            shade:
              args.drapeShade === 'off'
                ? false
                : { light: args.drapeShade, strength: args.drapeShadeStrength },
            contours: args.drapeContours,
          }}
          onStats={args.tileStats ? onStats : undefined}
        />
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
 * Alt+click a tile for its account in the browser's console. Under Relief limits, what the tiles
 * choose, hold and load within: the base level every tile is loaded and kept down to
 * (`reliefBaseDepth`), the levels of detail (`pixelError`, `cellPixels`, `maxDepth`), the
 * texture slots and the tiles drawn from (`slots`, `draws`), the `World`'s memory budget
 * (`tileBudget`) and the loads at a time (`loads`). Set how a swap moves a tile's vertices
 * (`transition`), and fly from the field over the Norwegian Trench to the fjords with the debug
 * `panel`. Turn the `relief` off for the flat seabed alone. Under Tile consumers, what else reads
 * the relief's tiles: the demo pipelines, facilities and discoveries on it, and a minimap. Under
 * Camera, turn off the keys'
 * navigation turning the camera's up to the globe's as it moves (`followUp`), or level the
 * horizon (`levelHorizon`). Documented in documents/working/tiles.md.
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
        ...sceneryReliefBaseArgs,
        ...sceneryProgressArgs,
        reliefLayers: SCENERY_DEMO_RELIEF_LAYERS.map(layer => layer.id),
        reliefColor: 'ramp',
        followUp: true,
        levelHorizon: false,
        levelHorizonMode: 'rest',
        cellPixels: 4,
        maxDepth: 20,
        slots: RELIEF_STORE_SLOTS,
        draws: 0,
        tileBudget: TILE_BUDGET / MB,
        loads: 4,
        waterline: false,
        pixelError: 2,
        transition: DATA_TILE_TRANSITION,
        skirts: 'on',
        seabedDepth: DEPTH,
        stageWidth: 16,
        tileDebug: 'none',
        tileWireframe: false,
        tileStats: true,
        pipelines: false,
        symbols: false,
        polygons: false,
        polygonsFollow: -1,
        polygonsBlend: true,
        polygonsPattern: 'none',
        graticule: false,
        heatMap: 'none',
        heatMapDebug: 'none',
        heatMapOpacity: 0.85,
        heatMapContours: 'off',
        heatMapContourInterval: 0,
        drapeWater: 'clear',
        drapeScale: 1,
        drapeDebug: 'none',
        drapeShade: 'off',
        drapeShadeStrength: 0.5,
        drapeContours: false,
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
        cellPixels: {
          control: { type: 'range', min: 1, max: 16, step: 0.5 },
          description:
            'The most pixels a cell of a tile not holding all the data may span before it splits (`cellPixels`): what keeps the shading sharp. Its meshes\u2019 error splits it apart, at `pixelError`. Larger draws fewer tiles, shaded coarser; 2 draws up to four times as many where the cells decide, within `draws`. Past a short far plane, the overview\u2019s too.',
          table: { category: LIMITS },
        },
        maxDepth: {
          control: { type: 'range', min: 0, max: 20, step: 1 },
          description:
            'The deepest tile chosen (`maxDepth`). At the base level (`reliefBaseDepth`, 3 by default: tiles 22.5\u00b0 across, some 20 km between data nodes) the base level alone, every tile always in; step up to see where each coast resolves.',
          table: { category: LIMITS },
        },
        slots: {
          control: { type: 'range', min: 256, max: 2048, step: 64 },
          description:
            'Texture slots for the relief\u2019s tiles in the renderer (`slots`): their heights, normals and layers, some 154 KB each on the GPU and as much in memory (2048: some 315 MB of each). The Scenery\u2019s ground maps take up to 192 of them, the relief draws from the rest (`draws`). No more than the GPU\u2019s array textures hold (2048 layers on most). A change loads every tile again.',
          table: { category: LIMITS },
        },
        draws: {
          control: { type: 'range', min: 0, max: 1856, step: 16 },
          description:
            'The most tiles the relief draws from at once (`draws`; in the stats, \u201cfrom \u2026 of \u2026\u201d). 0: as many as the slots leave the ground maps (`slots` less 192), the default and the most. Where a view would need more it is drawn coarser, a step at a time (\u201cdraw step\u201d). A change loads nothing again.',
          table: { category: LIMITS },
        },
        tileBudget: {
          control: { type: 'range', min: 64, max: 2048, step: 64 },
          description:
            'Megabytes the tiles may hold, their base level not counted (the `World`\u2019s `tileBudget`; in the stats, \u201cbudget \u2026 of \u2026\u201d): past it the least recently used are let go, and a view that would need more is chosen coarser (\u201cload step\u201d). A change loads nothing again.',
          table: { category: LIMITS },
        },
        loads: {
          control: { type: 'range', min: 1, max: 16, step: 1 },
          description:
            'Tiles loaded at a time (`loads`), each built on the generators\u2019 worker: fewer wastes less building on tiles no longer wanted as the view moves on, more keeps the worker busier. The minimap\u2019s stay one at a time beside them. A change loads nothing again.',
          table: { category: LIMITS },
        },
        waterline: {
          description:
            'A line where the ground crosses the sea\u2019s level, from the data\u2019s heights per pixel, antialiased (`waterline`). Recompiles the relief\u2019s materials.',
          table: { category: 'Relief' },
        },
        pixelError: {
          control: { type: 'range', min: 0.5, max: 16, step: 0.5 },
          description:
            'The most a tile\u2019s mesh may lie off its data on screen, in pixels (`pixelError`): larger draws coarser tiles and meshes.',
          table: { category: LIMITS },
        },
        transition: {
          control: { type: 'range', min: 0, max: 1000, step: 10 },
          description:
            'Milliseconds a swap moves a tile\u2019s vertices over, from the coarser ground drawn there before to their own (`transition`); its shading is its own at once. 0 swaps at once.',
          table: { category: 'Relief' },
        },
        skirts: {
          control: { type: 'inline-radio' },
          options: ['on', 'off', 'highlight'],
          description:
            'The skirts hung below the tiles\u2019 edges to close the cracks between neighbours (`skirts`). OFF collapses them onto their edges: what they close shows as cracks. HIGHLIGHT paints them magenta, as `tileDebug` TILES does.',
          table: { category: 'Debug' },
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
        tileWireframe: {
          description:
            'The triangles drawn, as lines over the ground (`wireframe`): where they lie apart from the finer heights each pixel is shaded from. Under the sea the seabed\u2019s lines lie behind the water\u2019s depth: turn the sea off to see them.',
          table: { category: 'Debug' },
        },
        tileStats: {
          description:
            'What the tiles draw and hold, bottom left (`onStats`): the tiles drawn (and filled from coarser ones), the tiles they are drawn from of the most (`draws`), the overview\u2019s past a short far plane, triangles, the deepest tile, swaps under way; the tiles in and their memory, the budget held (`tileBudget`), loading, the companion\u2019s and the choice\u2019s time, and the steps taken coarser to keep within the limits; and the tile last clicked.',
          table: { category: 'Debug' },
        },
        pipelines: {
          description:
            'The demo pipelines (`GeoTubes`, as the Pipelines story lays them: 20 times as wide, free spans of 60 m) lying on the relief, on the triangles as drawn, through the morph and the swaps (`DataTileDrawnPoints`).',
          table: { category: 'Tile consumers' },
        },
        symbols: {
          description:
            'The demo facilities (`GeoSymbols`, as the Pipelines story stands them) on the relief (`onGround`): the ground under each read from its tiles in (`TileStore.heightAt`) as they change.',
          table: { category: 'Tile consumers' },
        },
        polygons: {
          description:
            'The demo discoveries (`GeoPolygons`, as the GeoLayers story fills them) draped on the relief (`drape`): worked out per pixel from each square\u2019s edges (`buildVectorCells`, on a worker), on the relief\u2019s own squares, a draw each; a square still building drawn from its nearest ancestor built.',
          table: { category: 'Tile consumers' },
        },
        polygonsFollow: {
          control: { type: 'range', min: -1, max: 3, step: 1 },
          description:
            'How the draped discoveries are laid out: -1 on the relief\u2019s own squares, their cells per square (the default); 0\u20133 following the relief\u2019s squares (`follow` `relief/main`) that many levels deeper (`followLevels`), on tiles of their own, stored and swapped: to compare.',
          if: { arg: 'polygons' },
          table: { category: 'Tile consumers' },
        },
        polygonsBlend: {
          description:
            'Where the discoveries overlap, their fills blended in the data\u2019s order (`blendOverlaps`); off, the later\u2019s fill alone. Every outline shows either way.',
          if: { arg: 'polygons' },
          table: { category: 'Tile consumers' },
        },
        polygonsPattern: {
          control: 'select',
          options: ['none', 'hatch', 'crosshatch', 'dots', 'by status'],
          description:
            'A pattern over the draped discoveries\u2019 fills (`GeoPolygonStyle.pattern`), laid on the map: it runs on across the relief\u2019s squares, and a stand-in square draws it where its own would.',
          if: { arg: 'polygons' },
          table: { category: 'Tile consumers' },
        },
        graticule: {
          description:
            'Latitude and longitude (`GeoGraticule`, its defaults) draped on the relief: drawn from its shader alone, on the relief\u2019s own squares, a draw each (as following `relief/main` at 0), with no tiles or swaps of its own.',
          table: { category: 'Tile consumers' },
        },
        heatMap: {
          control: { type: 'select' },
          options: [
            'none',
            'sediments',
            'heatFlow',
            'heatFlowDensity',
            'heatFlowKriged',
          ],
          description:
            'Demo heat map data draped on the relief (as the GeoHeatMap story draws it): GlobSed\u2019s sediment thickness (`GeoGridLayer`, a grid, on the seabed only: `maxGround` 0), or the heat flow at the Global Heat Flow Database\u2019s sites (`GeoPointHeatMap`, points made into tiles on a worker), averaged or as their density, or that heat flow kriged on a grid of half a degree (`GeoGridLayer`). Tiles of their own, chosen, stored and swapped as any texel layer\u2019s, holding the data (not colours).',
          table: { category: 'Tile consumers' },
        },
        heatMapDebug: {
          control: { type: 'select' },
          options: ['none', 'tiles', 'weight', 'data'],
          description:
            'The heat map\u2019s debug view (`debug`): `tiles` each of its tiles tinted by its depth, its edges outlined (how it splits); `weight` how much data is about each place, grey, 1 white (where it fades); `data` the values with no fade, opaque wherever any site or node reaches.',
          if: { arg: 'heatMap', neq: 'none' },
          table: { category: 'Tile consumers' },
        },
        drapeWater: {
          control: { type: 'inline-radio' },
          options: ['clear', 'fog'],
          description:
            'How the relief composites the layers draped on it (`GeoRelief`\u2019s `drape.water`): CLEAR over the water and the air the ground is seen through, as a map; FOG into the ground\u2019s own colour, dimmed by them as the seabed is.',
          table: { category: 'Tile consumers' },
        },
        drapeScale: {
          control: { type: 'range', min: 0.25, max: 1, step: 0.25 },
          description:
            'The draped layers\u2019 overlay\u2019s size as a share of the view\u2019s (`drape.scale`): lower costs less and is coarser.',
          table: { category: 'Tile consumers' },
        },
        drapeDebug: {
          control: { type: 'inline-radio' },
          options: ['none', 'overlay', 'mismatch'],
          description:
            'The draped layers\u2019 overlay (`drape.debug`): OVERLAY composites it at every pixel, whatever part of the relief it was drawn on (what lies behind a hill shows through it); MISMATCH paints magenta where it holds a layer the relief leaves out, its nearest surface there not the one drawn.',
          table: { category: 'Tile consumers' },
        },
        drapeShade: {
          control: { type: 'inline-radio' },
          options: ['off', 'hillshade', 'scene'],
          description:
            'Shade the draped layers as the ground under them (`drape.shade`), all alike: HILLSHADE by a light of its own from the north-west on the relief\u2019s normals, level ground keeping the layers\u2019 colours; SCENE lit by the scene\u2019s lights as the ground is.',
          table: { category: 'Tile consumers' },
        },
        heatMapOpacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          description:
            'The heat map\u2019s `opacity`: how much of its colour is mixed over the relief\u2019s own (lit, with its contours), per layer.',
          if: { arg: 'heatMap', neq: 'none' },
          table: { category: 'Tile consumers' },
        },
        heatMapContours: {
          control: { type: 'inline-radio' },
          options: ['off', 'lines', 'labels'],
          description:
            'The heat map\u2019s own contour lines over its values (`contours`), and with LABELS their values written along them. The relief\u2019s, over the layers, are `drapeContours`.',
          if: { arg: 'heatMap', neq: 'none' },
          table: { category: 'Tile consumers' },
        },
        heatMapContourInterval: {
          control: { type: 'number', min: 0, step: 1 },
          description:
            'Between the heat map\u2019s lines, in its data\u2019s units: 0 for the default, a round step for about ten over the ramp.',
          if: { arg: 'heatMapContours', neq: 'off' },
          table: { category: 'Tile consumers' },
        },
        drapeShadeStrength: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          description:
            'How much the draped layers are shaded (`drape.shade.strength`).',
          if: { arg: 'drapeShade', neq: 'off' },
          table: { category: 'Tile consumers' },
        },
        drapeContours: {
          description:
            'Draw the relief\u2019s contour lines and waterline again over the draped layers (`drape.contours`). Needs the relief\u2019s `contours` (or `waterline`).',
          table: { category: 'Tile consumers' },
        },
        minimap: {
          description:
            'An inlet map (`Minimap`), bottom right, of the ticked reliefs, from the relief store\u2019s tiles (`TopDownTileSelection`), what it lacks loaded with their relief alone, a load at a time beside the main view\u2019s.',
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
 * and past it the overview draws the ground flat on the sea, out to the horizon, from the same
 * choice (its tiles in the stats as `overview`).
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
