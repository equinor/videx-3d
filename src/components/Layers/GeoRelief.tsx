import { useThree } from '@react-three/fiber';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Group, Vector3, type PerspectiveCamera, type Vector2 } from 'three';
import { GeneratorsContext } from '../../contexts/GeneratorsContext';
import { useCameraProbe } from '../../hooks/useCameraSite';
import { useCompanionTask } from '../../hooks/useCompanionTask';
import { useGenerator } from '../../hooks/useGenerator';
import { releaseMaterial } from '../../rendering/precompile';
import {
  DATA_TILE_MESHES,
  DATA_TILE_PARTS,
  dataTileBytes,
  dataTileWithMeshes,
  type DataTile,
  type DataTileMeshPart,
} from '../../sdk/geometries/data-tile';
import {
  geoReliefTileHeightAt,
  plainReliefLayer,
  reliefSourceKey,
  type ReliefInterpolation,
  type ReliefLayer,
} from '../../sdk/geometries/relief-tiles';
import { DATA_TILE_TRANSITION } from '../../sdk/tiles/data-tile-draws';
import {
  dataTileFrameTask,
  type DataTileFrameInit,
} from '../../sdk/tiles/data-tile-frame';
import {
  DATA_TILE_BASE_DEPTH,
  DataTileSelection,
} from '../../sdk/tiles/data-tile-selection';
import { geoSquareOver, geoTileSquare } from '../../sdk/tiles/geo-tile-globe';
import { TileStore } from '../../sdk/tiles/tile-store';
import {
  CAMERA_PROBE_ORDER,
  type CameraProbe,
} from '../../sdk/utils/camera-site';
import { nearPlaneReach } from '../../sdk/utils/camera';
import type { ProgressReport } from '../Progress/progress-store';
import { dataTileAccount, dataTileUnder } from '../Scenery/data-tile-account';
import { DataTileGround } from '../Scenery/data-tile-ground';
import { DataTilesView, type DataTilesStats } from '../Scenery/data-tiles-view';
import type { DrapeOverlayOptions } from '../Scenery/drape-overlay';
import { dataTile, dataTileMeshes } from '../Scenery/scenery-defs';
import { sceneryDefaults } from '../Scenery/scenery-model';
import {
  createReliefProgress,
  RELIEF_PROGRESS_LABELS,
  type ReliefProgressLabels,
} from '../Scenery/scenery-progress';
import {
  dataTileLoading,
  type ReliefAwaited,
} from '../Scenery/scenery-relief-loading';
import {
  contourLabelStep,
  resolveReliefContourLabels,
  resolveReliefContours,
  type ReliefColor,
  type ReliefContours,
  type ReliefLook,
  type ReliefSeabed,
} from '../Scenery/scenery-relief-look';
import {
  createDataTileReliefSampler,
  ReliefPins,
  type ReliefSampler,
} from '../Scenery/scenery-relief-sampler';
import {
  RELIEF_STORE_SLOTS,
  reliefDrawSlots,
  reliefStoreSlots,
} from '../Scenery/scenery-relief-store';
import {
  createReliefTilePlainMaterial,
  createReliefTileWireframeMaterial,
  createSceneryReliefTileFromBelowMaterial,
  createSceneryReliefTileMaterial,
  createSceneryReliefTileSeeThroughMaterial,
  SceneryReliefRegions,
  setReliefPlainSeabed,
  type ReliefWaterline,
  type SceneryReliefTileDebug,
} from '../Scenery/scenery-relief-tiles';
import { SceneryStageReliefOverview } from '../Scenery/SceneryStageReliefOverview';
import { useReliefLooks } from '../Scenery/useReliefLooks';
import { useWorld } from '../World/world-context';
import { useWorldFields } from '../World/world-fields';
import { useWorldRelief, type WorldReliefGround } from '../World/world-relief';
import {
  RELIEF_TILES,
  RELIEF_TILES_MAIN,
  useTilesUnit,
  useWorldTiles,
} from '../World/world-tiles';
import {
  GeoReliefContourLabels,
  type ReliefContourLabelLook,
} from './GeoReliefContourLabels';

// No layers: the flat seabed alone. One array, so the default compares the same each render.
const NO_LAYERS: ReliefLayer[] = [];
// The relief's unit reads no other's.
const NO_READS: readonly string[] = [];

/** What a {@link GeoRelief} drew and holds (its `onStats`), for a debug display. */
export type GeoReliefStats = DataTilesStats;

/**
 * GeoRelief props
 * @expand
 */
export type GeoReliefProps = {
  /**
   * The reliefs in the store — `relief-meta` records (`ReliefMeta`) and their
   * `relief-values`. Where several have data the finest wins, then the later in the list,
   * unless a layer's `priority` ranks it higher (`ReliefLayer.priority`). Merged onto tiles
   * by the `dataTile` and `dataTileMeshes` generators, so it needs a `GeneratorsProvider`; any
   * number, of any size: only the tiles in view are read. None (the default): the flat seabed at
   * `depth` alone, drawn from tiles that read nothing and are never split (cheap), so what is
   * draped on it lies on the seabed as on any relief.
   */
  layers?: ReliefLayer[];
  /**
   * the flat seabed its tiles lie on where no layer has data, metres below the sea. Default
   * the sea's depth: the last a `Scenery` gave, `sceneryDefaults.sea.depth` until one does. A
   * change loads every tile again: give it to keep them as a `Scenery` with another depth
   * comes in
   */
  depth?: number;
  /**
   * How the ground runs between the data's values, seen from closer than they lie apart
   * ({@link ReliefInterpolation}): `'smooth'` (the default), along smooth curves through them;
   * `'linear'`, straight from one to the next, which shows the data's cells as blocks. A map given
   * the same shares its tiles. A change loads every tile again
   */
  interpolation?: ReliefInterpolation;
  /** The most a tile's mesh may lie off its data on screen, at its nearest point, in pixels. Default 2 */
  pixelError?: number;
  /**
   * the most a cell of a tile may span on screen, in pixels, where finer data lies under it.
   * The relief is shaded per pixel from its tiles' cells — slopes, the coast, the colour by
   * height — so this, not the mesh's error, keeps it sharp from high up, where the error shows
   * as next to nothing. Default 4
   */
  cellPixels?: number;
  /** The deepest tile chosen. Default 20 */
  maxDepth?: number;
  /**
   * The base level: every tile down to this depth (2 tiles at 0, four times as many each level
   * further) is loaded first and kept for good, the least detail drawn anywhere. Nothing is
   * drawn before all of it is in. Deeper, the ground from afar is finer before any other tile
   * loads, at a cost that grows four times a level: some 40 tiles (7 MB) at 2, 170 (27 MB) at 3,
   * 680 (108 MB) at 4, 2 700 (430 MB) at 5. No deeper than `maxDepth`. A change loads every tile
   * again. Default 3 (tiles 22.5° across)
   */
  baseDepth?: number;
  /**
   * Texture slots for its tiles in the renderer: their heights, normals and layers, some 154 KB
   * each on the GPU, and as much in memory. A `Scenery`'s ground maps share them, taking up to
   * 192 in the frame they are drawn; the relief draws from no more tiles than the rest (`draws`),
   * and where a view would need more it is drawn coarser (a `pixelError` and `cellPixels` 1.5
   * times larger, in steps), never with holes. No more than the GPU's array textures hold (2048
   * layers on most, 256 on some). A change loads every tile again. Default 512
   */
  slots?: number;
  /**
   * The most tiles it draws from at once: fewer draws, and the view drawn coarser where it would
   * need more, as for the `slots`. No more than the `slots` leave the ground's maps (the
   * default). A change loads nothing again
   */
  draws?: number;
  /**
   * Tiles loaded at a time (each built by the generators): fewer wastes less building on tiles
   * no longer wanted once the view moves on, more keeps the generators busier. A change loads
   * nothing again. Default 4
   */
  loads?: number;
  /**
   * ms a swap takes: each square is drawn from the finest tile in over it, and a finer tile is
   * swapped in as soon as it is in, its vertices moving from the ground it replaces to their own
   * (its shading, the coast with it, its own at once). 0 swaps at once. Default 150
   */
  transition?: number;
  /**
   * How the land and seabed are coloured: one colour for the land, the seabed in its own
   * (`seabed`); or by height through a colour ramp — a terrain ramp, or any other, such as
   * `'rainbow'` — over a range of heights, the seabed in its own, the same ramp, or a ramp of
   * its own (see {@link ReliefColorRamp}). `'ramp'` is `{ ramp: 'terrain' }`. Changing it
   * builds nothing again. Default `#34433b`, a dark green-grey
   */
  color?: ReliefColor;
  /**
   * The seabed's look (see {@link ReliefSeabed}): its colour where `color` gives it no ramp,
   * its shine, and the detail of the flat seabed. Defaults `sceneryDefaults.relief.seabed`
   */
  seabed?: ReliefSeabed;
  /**
   * contour lines over it (see {@link ReliefContours}); `true` for the defaults. With
   * `labels`, their heights written along them on the ground. Default none
   */
  contours?: boolean | ReliefContours;
  /**
   * a look of its own for a layer, by its id: its `color` and `contours` where it gave the
   * ground, over the relief's (a local survey by a rainbow and 10 m contours, say). Where
   * layers overlap, the ground is the one that gave most of it, node by node.
   */
  layerLooks?: Record<string, ReliefLook>;
  /**
   * draw it. Default true. Hidden — or with a `Scenery`, while the sky is not drawn (its
   * `background` off) — it chooses and loads no tiles: those in stay in, so it shows again at
   * once. Hidden, a `Scenery`'s sea has no seabed (the subsurface lies below the water)
   */
  visible?: boolean;
  /**
   * Without a `Scenery`, how much of what lies beneath the relief it hides, everywhere, 0 to
   * 1: below 1 all of it is drawn see-through. With one, the sky decides. Default 1
   */
  opacity?: number;
  /**
   * How much of what lies beneath the seabed it hides over the fields — the anchored stage's
   * area (the `World`'s `boundary`) and each field loaded in the `World` (a `UtmArea` with a
   * `boundary`), in its own frame, each of its own shape — 0 to 1, so the data under it there
   * shows through: without a `Scenery` the lower of this and `opacity` there. The seabed
   * outside them is solid. Default 1
   */
  fieldOpacity?: number;
  /**
   * `'tiles'` tints each tile by its depth and outlines it, in red where its data says it is a
   * leaf (nothing finer lies under it); `'layers'` colours each node by the layer that gave it
   * (grey for the flat base). Recompiles its material. With either, Alt+click a tile for its
   * account in the browser's console: what is drawn there, its data, each layer under it, and
   * why the view's choice splits it or not (told in `onStats` as `picked`)
   */
  debug?: SceneryReliefTileDebug;
  /**
   * Draw the tiles' triangles as lines over them, a debugging aid: where the triangles lie
   * (the silhouettes, the depth the water and what enters the ground meet), apart from the
   * cells each pixel is shaded from. From above the ground; under the sea the seabed's lines
   * lie behind the water's depth (turn the sea off to see them)
   */
  wireframe?: boolean;
  /**
   * A line where the ground crosses the sea's level, from the data's heights per pixel, a few
   * pixels wide and antialiased: its colour and width, or `true` for the defaults. Default none
   */
  waterline?: ReliefWaterline | boolean;
  /**
   * The skirts hung below the tiles' edges, closing the cracks between neighbours drawn at
   * different depths or meshes, a debugging aid: false collapses them (the cracks seen),
   * 'highlight' paints them magenta. See-through ground (`opacity`, `fieldOpacity`) has none: they
   * would show through it. Default true
   */
  skirts?: boolean | 'highlight';
  /**
   * How the layers draped on it (`GeoTileLayer` with `drape`: `GeoPolygons`, `GeoGridLayer`,
   * `GeoPointHeatMap` …) are composited into its colour. They are drawn on its own geometry into
   * an overlay the size of the view, which it takes where the overlay lies on the surface it draws,
   * so nothing of them meets its depth (see `DrapeOverlayOptions`): `water` 'clear' over the
   * water and the air it is seen through, 'fog' under them; `scale` the overlay's size; `shade`
   * them as the ground under them (a hillshade, or the scene's lights) and draw its `contours`
   * over them, all the layers alike. A change compiles nothing. Default
   * `{ water: 'clear', scale: 1 }`, unshaded
   */
  drape?: DrapeOverlayOptions;
  /** Told what the tiles draw and hold, every few frames */
  onStats?: (stats: GeoReliefStats) => void;
  /**
   * told the relief's sampler (see `ReliefSampler`), for what is placed on the relief: a new one
   * whenever a tile under a pin comes in, and null once gone
   */
  onSampler?: (sampler: ReliefSampler | null) => void;
  /**
   * Told how its tiles load whenever that changes, for a progress display (see
   * `ProgressStore.source`): a run while its base level loads (nothing is drawn before), and
   * again while the view is drawn from tiles two levels coarser or more than it asks for (the
   * first load, a long jump); tiles that only sharpen ground already loaded, or are held under
   * what is placed on the ground, are not waited for. Nothing while hidden; once more with no
   * items when it goes away
   */
  onProgress?: (report: ProgressReport) => void;
  /** the texts of its progress (see `RELIEF_PROGRESS_LABELS`) */
  progressLabels?: Partial<ReliefProgressLabels>;
};

/**
 * The ground — land and seabed — from the store, drawn from tiles: Earth data, as the geographic
 * layers are, placed on the enclosing `World`'s globe by latitude and longitude. Its layers are
 * merged — global, regional, local — onto data tiles of one geographic quadtree, each drawn as a
 * mesh of its own data: as fine as the data where the camera is and no finer anywhere else,
 * covering everything out to the horizon; where none has data the seabed lies flat at `depth`.
 * The globe's coarse tiles are loaded first and kept (the base level): nothing is drawn before
 * they are in, and each square of the ground is then drawn from the finest tile in over it. With
 * no layers it is that flat seabed alone. See [Relief](/videx-3d/docs/documents/relief.html).
 *
 * Its tiles are the `World`'s (a store and the camera's selection of it, `RELIEF_TILES` and
 * `RELIEF_TILES_MAIN`): what to load is chosen on the companion (`dataTileFrameTask`, among the
 * library's companion tasks), the tiles built by the `dataTile` and `dataTileMeshes` generators,
 * which the host's generators' worker registers. A `Scenery`'s sea and clouds read the ground
 * from the same tiles, and a `Minimap` draws them.
 *
 * Place it anywhere inside a `World`, beside the `Scenery` or in it. It is the `Scenery`'s
 * seabed: without one (or hidden) the subsurface lies below the sea's water. With a `Scenery` and
 * its sea it is drawn with the sky: land where it rises above the sea, lit and fading into the
 * air as the far sea does, and seabed below it, seen through the water; from under it, the
 * subsurface's lid; past the camera's far plane, out to the horizon, flat on the sea (the
 * overview: the same tiles, read per pixel). With no layers it is the flat seabed alone, from
 * tiles that read nothing and are never split. Without a `Scenery` it is drawn plainly: its looks lit
 * by the scene's lights, out to the far plane, nothing of it from under the ground. Its tiles
 * stay in as the `Scenery` comes and goes.
 *
 * Contour labels are found on the tiles drawn; a `GeoTileLayer` with `drape` draws its draws
 * again; `GeoSymbols`, labels lifted over land, the sea's depth and the camera's navigation read
 * its heights (`WorldReliefHeights`); `onSampler` hands out a sampler of its tiles, which what is
 * placed with it pins; a `SceneryStage`'s occupants are handed the ground as drawn, held still
 * there, and keep the cutaway off it inside their outlines (one may cut it with its own cut). Over
 * the fields and the stage's area it is see-through at `fieldOpacity`.
 *
 * One `GeoRelief` to a `World`.
 *
 * @example
 * <World frame={frame} boundary={boundary}>
 *   <Scenery>
 *     <ScenerySea level={0} depth={120} />
 *     <SceneryStage />
 *   </Scenery>
 *   <GeoRelief
 *     layers={[{ id: 'etopo-2022-nordic' }, { id: 'my-survey', feather: 500 }]}
 *     color={{ ramp: 'terrain' }}
 *   />
 * </World>
 *
 * @group Components
 */
export const GeoRelief = ({
  layers = NO_LAYERS,
  depth,
  interpolation = 'smooth',
  pixelError = 2,
  cellPixels = 4,
  maxDepth = 20,
  baseDepth = DATA_TILE_BASE_DEPTH,
  slots = RELIEF_STORE_SLOTS,
  draws,
  loads = 4,
  transition = DATA_TILE_TRANSITION,
  color,
  contours,
  layerLooks,
  seabed,
  visible = true,
  opacity = 1,
  fieldOpacity = 1,
  debug,
  wireframe = false,
  waterline,
  skirts = true,
  drape,
  onStats,
  onSampler,
  onProgress,
  progressLabels,
}: GeoReliefProps) => {
  const world = useWorld();
  const relief = useWorldRelief();
  const registry = useWorldTiles();
  const provided = useContext(GeneratorsContext) !== null;
  const generate = useGenerator<DataTile>(dataTile);
  const generateMeshes = useGenerator<DataTileMeshPart>(dataTileMeshes);
  const gl = useThree(state => state.gl);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const globe = world?.globe ?? null;

  useEffect(() => {
    if (!world)
      console.warn(
        'GeoRelief draws nothing outside a <World>: it says where the relief lies on the Earth',
      );
  }, [world]);

  // Its looks, and its layers', as its shaders read them: a texture, so a change of colour or
  // contours is an upload, never a new program. Compared by value.
  const idsKey = JSON.stringify(layers.map(layer => layer.id));
  const layerIds = useMemo(() => JSON.parse(idsKey) as string[], [idsKey]);
  const { looks, key: lookKey } = useReliefLooks(
    { color, contours, layerLooks },
    layerIds,
  );

  // What each look's contour labels label (`ReliefContours.labels`): by its place in the
  // looks, as its tiles mark their nodes — the relief's, then each layer's (its own look's
  // contours, else the relief's).
  const contourLabels = useMemo(() => {
    const [, base, own, ids] = JSON.parse(lookKey) as [
      unknown,
      boolean | ReliefContours | null,
      Record<string, ReliefLook> | null,
      string[],
    ];
    const resolve = (
      given: boolean | ReliefContours | null | undefined,
    ): ReliefContourLabelLook | null => {
      const lines = resolveReliefContours(given ?? undefined);
      const labels = resolveReliefContourLabels(lines);
      if (!lines || !labels) return null;
      return {
        step: contourLabelStep(lines, labels),
        seabed: lines.seabed,
        labels,
      };
    };
    const first = resolve(base);
    return [
      first,
      ...ids.map(id => {
        const look = own?.[id];
        return look && look.contours !== undefined
          ? resolve(look.contours)
          : first;
      }),
    ];
  }, [lookKey]);
  const labelled = contourLabels.some(Boolean);

  // The World knows it draws tiles: a stage draws no seabed of its own then, and lies on it.
  // With no layers too: flat at its depth, never split (nothing finer under it), so the layers
  // draped on it lie on the seabed, out to the horizon, as on any relief.
  const scenery = relief?.scenery ?? null;
  // What a stage asks of it: see-through over its area, its occupants' outlines and cut.
  const stage = relief?.stage ?? null;
  // The fields loaded in the World: it is see-through over each, as over the stage's area.
  const fields = useWorldFields()?.fields;
  const mounted = !!world && !!relief && !!registry && provided;
  const addRelief = relief?.addRelief;
  useLayoutEffect(
    () => (mounted ? addRelief?.() : undefined),
    [addRelief, mounted],
  );

  // Its ground, the Scenery's seabed: the seabed's look and the opacity over the fields,
  // compared by value (an inline look is new every render). None while hidden: then the
  // subsurface lies below the sea's water.
  const groundKey = JSON.stringify([seabed ?? null, fieldOpacity]);
  const ground = useMemo<WorldReliefGround>(() => {
    const [look, opacityOver] = JSON.parse(groundKey) as [
      ReliefSeabed | null,
      number,
    ];
    return { seabed: look ?? {}, fieldOpacity: opacityOver };
  }, [groundKey]);
  const provideGround = relief?.provideGround;
  useLayoutEffect(
    () => (world && visible ? provideGround?.(ground) : undefined),
    [world, visible, provideGround, ground],
  );

  // The sea's depth where no layer has data, as the sky last gave it: the tiles' base, which
  // would load them all again were it to change as the sky goes.
  const [seaDepth, setSeaDepth] = useState<number>(sceneryDefaults.sea.depth);
  const sceneryDepth = scenery?.depth;
  useEffect(() => {
    if (sceneryDepth !== undefined) setSeaDepth(sceneryDepth);
  }, [sceneryDepth]);
  const base = -(depth ?? sceneryDepth ?? seaDepth);
  const sourceKey = reliefSourceKey(layers, base, interpolation);
  const layerKey = JSON.stringify(layers.map(plainReliefLayer));
  // No deeper than the deepest tile chosen.
  const baseLevel = Math.max(0, Math.min(Math.round(baseDepth), maxDepth));
  // No more than the GPU's array textures hold: the slots are their layers.
  const maxSlots = useMemo(() => {
    // three draws with WebGL2 only.
    const context = gl.getContext() as WebGL2RenderingContext;
    return context.getParameter(context.MAX_ARRAY_TEXTURE_LAYERS) as number;
  }, [gl]);
  const slotCount = Math.max(Math.min(Math.round(slots), maxSlots), 1);
  // No more tiles drawn from than its slots leave the ground's maps, nor than `draws`.
  const drawSlots = Math.min(
    Math.max(Math.round(draws ?? Infinity), 0),
    reliefDrawSlots(slotCount),
  );

  // The World's relief store, the camera's selection of it, and their drawing: anew for new tiles.
  const tiles = useMemo(() => {
    if (!globe || !mounted || !registry) return null;
    const source = {
      layers: JSON.parse(layerKey) as ReliefLayer[],
      base,
      interpolation,
    };
    const store = new TileStore<DataTile>(
      {
        key: sourceKey,
        // Its relief alone for a map; its meshes built onto a relief in, from its heights.
        load: (key, parts = DATA_TILE_PARTS, have) =>
          have
            ? (
                generateMeshes(
                  source,
                  key,
                  have.final,
                  have.spacing,
                  have.relief.heights,
                ) as Promise<DataTileMeshPart | null>
              ).then(meshes => meshes && dataTileWithMeshes(have, meshes))
            : (generate(source, key, parts) as Promise<DataTile | null>),
        bytes: dataTileBytes,
        parts: { all: DATA_TILE_PARTS, of: tile => tile.parts },
        baseDepth: baseLevel,
        heightAt: (tile, longitude, latitude) =>
          geoReliefTileHeightAt(tile.relief, longitude, latitude, true),
      },
      { room: registry.budgetBytes },
    );
    // At most what its slots leave the ground's maps until `draws` is configured (below): a
    // change of it loads nothing again.
    const selection = new DataTileSelection(store, {
      slots: reliefDrawSlots(slotCount),
    });
    return {
      store,
      selection,
      // Its slots made here first, as many as asked: the Scenery's maps share them.
      view: new DataTilesView(
        globe,
        store,
        selection,
        reliefStoreSlots(store, gl, slotCount),
      ),
    };
  }, [
    globe,
    mounted,
    registry,
    generate,
    generateMeshes,
    layerKey,
    base,
    interpolation,
    sourceKey,
    gl,
    slotCount,
    baseLevel,
  ]);
  // What is loaded is chosen by these on the companion: started over when any changes, or for
  // new tiles (what it knows of them is the old store's). The room it has comes with each run
  // (the store's, within the World's budget).
  const init = useMemo<DataTileFrameInit>(
    () => ({
      pixelError,
      cellPixels,
      maxDepth,
      slots: drawSlots,
      source: sourceKey,
    }),
    // A new object for new tiles: `useCompanionTask` starts over for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pixelError, cellPixels, maxDepth, drawSlots, sourceKey, tiles],
  );
  useEffect(() => {
    if (!tiles || !registry) return;
    const releases = [
      registry.addStore(RELIEF_TILES, tiles.store),
      registry.addSelection(RELIEF_TILES_MAIN, tiles.selection),
    ];
    return () => {
      for (const release of releases) release();
      tiles.view.dispose();
      tiles.selection.dispose();
      tiles.store.dispose();
    };
  }, [tiles, registry]);
  const view = tiles?.view ?? null;
  // Loads at a time, from the next flush.
  useEffect(() => tiles?.store.setConcurrency(loads), [tiles, loads]);
  // What is drawn is chosen by the same, here: the next frame draws by them.
  useEffect(
    () =>
      view?.configure({
        pixelError,
        cellPixels,
        maxDepth,
        slots: drawSlots,
        transition,
      }),
    [view, pixelError, cellPixels, maxDepth, drawSlots, transition],
  );

  // The relief's materials: with a sky, its own (and from below, the lid); without, the plain
  // one. See-through over the regions (the stage's area,
  // the fields) while the seabed is there — with a sky, the sea's seabed; without one, at
  // `fieldOpacity` — the opaque draw leaving them out; without a sky below an `opacity` of 1,
  // see-through everywhere, drawn instead of the opaque.
  const sceneryMaterial = scenery?.material ?? null;
  const seeThrough = scenery ? scenery.seabedOpacity < 1 : fieldOpacity < 1;
  const seeAll = !scenery && opacity < 1;
  const occupants = scenery ? stage?.occupants : undefined;
  const waterlineKey = JSON.stringify(waterline ?? false);
  const material = useMemo(() => {
    if (!view || !globe) return null;
    const line = JSON.parse(waterlineKey) as ReliefWaterline | boolean;
    return sceneryMaterial
      ? createSceneryReliefTileMaterial(
          sceneryMaterial,
          view.textures,
          looks.texture,
          seeThrough ? 'around' : undefined,
          debug,
          occupants,
          line,
        )
      : createReliefTilePlainMaterial(globe, view.textures, looks.texture, {
          stage: seeThrough && !seeAll ? 'around' : undefined,
          debug,
          waterline: line,
        });
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    view,
    globe,
    sceneryMaterial,
    scenery?.definesKey,
    looks,
    debug,
    waterlineKey,
    seeThrough,
    seeAll,
    occupants,
  ]);
  useEffect(
    () => () => {
      if (material) releaseMaterial(gl, material);
    },
    [gl, material],
  );
  const below = useMemo(
    () =>
      material && sceneryMaterial
        ? createSceneryReliefTileFromBelowMaterial(material)
        : null,
    [material, sceneryMaterial],
  );
  useEffect(
    () => () => {
      if (below) releaseMaterial(gl, below);
    },
    [gl, below],
  );
  const seeMaterial = useMemo(
    () =>
      !material
        ? null
        : seeAll
          ? createSceneryReliefTileSeeThroughMaterial(material, 'all')
          : seeThrough
            ? createSceneryReliefTileSeeThroughMaterial(material)
            : null,
    [material, seeThrough, seeAll],
  );
  useEffect(
    () => () => {
      if (seeMaterial) releaseMaterial(gl, seeMaterial);
    },
    [gl, seeMaterial],
  );
  const seeBelow = useMemo(
    () =>
      below && seeThrough
        ? createSceneryReliefTileSeeThroughMaterial(below)
        : null,
    [below, seeThrough],
  );
  useEffect(
    () => () => {
      if (seeBelow) releaseMaterial(gl, seeBelow);
    },
    [gl, seeBelow],
  );
  const wire = useMemo(
    () =>
      material && wireframe
        ? createReliefTileWireframeMaterial(material)
        : null,
    [material, wireframe],
  );
  useEffect(
    () => () => {
      if (wire) releaseMaterial(gl, wire);
    },
    [gl, wire],
  );
  const reach = camera.far;
  useEffect(() => {
    if (!material) return;
    const { uniforms } = material;
    uniforms.uReliefReach.value = reach;
    // Shared by the undersides' material, and the wireframe's through its prototype.
    uniforms.uDataSkirts.value = skirts ? 1 : 0;
    uniforms.uDataSkirtHighlight.value = skirts === 'highlight' ? 1 : 0;
    setReliefPlainSeabed(material, seabed);
    // Without a sky, its own opacities, and where its seabed darkens from: its base.
    (uniforms.uReliefOpacity?.value as Vector2 | undefined)?.set(
      opacity,
      fieldOpacity,
    );
    if (uniforms.uReliefBedDepth)
      uniforms.uReliefBedDepth.value = Math.max(-base, 0);
  }, [material, reach, seabed, base, skirts, opacity, fieldOpacity]);
  useLayoutEffect(() => {
    if (view && material)
      view.setMaterials(
        {
          above: seeAll && seeMaterial ? seeMaterial : material,
          below,
          wire,
          seeThrough:
            seeMaterial && !seeAll
              ? { above: seeMaterial, below: seeBelow }
              : null,
        },
        sceneryMaterial?.onBeforeDraw,
      );
  }, [
    view,
    material,
    below,
    wire,
    seeMaterial,
    seeBelow,
    seeAll,
    sceneryMaterial,
  ]);
  // How its draped layers are composited (its overlay's options).
  const drapeWater = drape?.water ?? 'clear';
  const drapeScale = drape?.scale ?? 1;
  const drapeDebug = drape?.debug;
  // Compared by value: an inline shade is new every render.
  const drapeShadeKey = JSON.stringify([
    drape?.shade ?? false,
    !!drape?.contours,
  ]);
  useEffect(() => {
    if (!view) return;
    view.overlay.water = drapeWater;
    view.overlay.scale = drapeScale;
    view.overlay.debug = drapeDebug;
  }, [view, drapeWater, drapeScale, drapeDebug]);
  useEffect(() => {
    if (!view) return;
    const [shade, lines] = JSON.parse(drapeShadeKey) as [
      NonNullable<DrapeOverlayOptions['shade']>,
      boolean,
    ];
    view.overlay.setShade(shade, lines);
  }, [view, drapeShadeKey]);
  // The see-through regions: the stage's area in world X/Z (the World's `boundary` without a
  // stage), and each loaded field's in its own frame, placed where they lie each frame; their
  // shapes made ready (the polygons' outlines as fields) once, as they change.
  const boundary = stage?.boundary ?? world?.boundary ?? null;
  const regions = useMemo(
    () =>
      new SceneryReliefRegions([
        ...(boundary ? [{ boundary }] : []),
        ...(fields ?? []),
      ]),
    [boundary, fields],
  );
  useEffect(() => () => regions.dispose(), [regions]);
  useLayoutEffect(() => {
    view?.setRegions(regions);
    return () => view?.setRegions(null);
  }, [view, regions]);
  // Where the tiles draw the seabed, the sea hides what lies below it (scenerySeaCover); none
  // while its base level loads, when the sea's own seabed stands in.
  const groundPending = !!relief?.groundPending;
  useEffect(() => {
    if (!sceneryMaterial || !material) return;
    sceneryMaterial.seaReliefReach = visible && !groundPending ? reach : 0;
    sceneryMaterial.seaReliefLooks = looks.texture;
    // Its draped layers, where it leaves the seabed to the sea (relief-drape.glsl).
    sceneryMaterial.seaDrape = view?.overlay.uniforms ?? null;
    return () => {
      sceneryMaterial.seaReliefReach = 0;
      sceneryMaterial.seaReliefLooks = null;
      sceneryMaterial.seaDrape = null;
    };
  }, [sceneryMaterial, material, reach, visible, groundPending, looks, view]);

  // With a sky, drawn only where the sea has a seabed (without one the subsurface lies below the
  // water), and chosen and loaded only while the sky is drawn (its `background`).
  const shown = scenery ? scenery.seabed : true;
  const active = visible && shown && (!scenery || scenery.visible);

  // Its ground still to come while it is shown: its base level loading, or under a `Scenery` its
  // program compiling (its parts are compiled with the sky's, `ScenerySeaState.stage`: a new one
  // as its layers change). A `Scenery`'s sea draws its own flat seabed meanwhile, the stage's
  // area too (`WorldReliefState.groundPending`). Said from mounting, before its view is made,
  // and again by its unit as the base level comes in.
  const [compiled, setCompiled] = useState(false);
  const compiling = !!scenery?.stage && !compiled;
  const compilingNow = useRef(compiling);
  const reportGroundPending = relief?.reportGroundPending;
  const pendingSaid = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    compilingNow.current = compiling;
    if (!mounted || !reportGroundPending) return;
    const pending = active && (!tiles?.store.baseReady || compiling);
    pendingSaid.current = pending;
    reportGroundPending(pending);
    return () => {
      pendingSaid.current = null;
      reportGroundPending(false);
    };
  }, [mounted, active, tiles, compiling, reportGroundPending]);

  // How its tiles load, for a progress display: the base level, then what the view wants where
  // what is drawn is two levels coarser or more (`dataTileLoading`), counted from what the
  // frame's last answer wants and the tiles in; nothing while it is not chosen for (hidden, or the
  // sky not drawn), when nothing loads.
  const reportRef = useRef(onProgress);
  const labelsRef = useRef(progressLabels);
  useEffect(() => {
    reportRef.current = onProgress;
    labelsRef.current = progressLabels;
  });
  const [progress] = useState(() =>
    createReliefProgress(
      report => reportRef.current?.(report),
      () => ({ ...RELIEF_PROGRESS_LABELS, ...labelsRef.current }),
    ),
  );
  // Told again on mounting: a remount (React's strict mode) follows a report of none.
  useEffect(() => {
    progress.emit();
    return () => progress.close();
  }, [progress]);
  const counted = useRef<{
    awaited: ReliefAwaited;
    answer: unknown;
    version: string;
  } | null>(null);
  // New tiles: a run of their own, counted from none.
  useEffect(() => {
    counted.current = null;
    progress.loading(null);
  }, [tiles, progress]);
  const countLoading = () => {
    if (!tiles || !reportRef.current) return;
    if (!active) {
      if (counted.current) {
        counted.current = null;
        progress.loading(null);
      }
      return;
    }
    const { store, selection } = tiles;
    const answer = selection.loading;
    const version = `${store.version}|${store.baseSettledCount}`;
    const known = counted.current;
    if (known && known.answer === answer && known.version === version) return;
    const awaited = known?.awaited ?? { keys: new Set<number>(), settled: 0 };
    counted.current = { awaited, answer, version };
    progress.loading(
      dataTileLoading(
        store,
        answer?.want ?? [],
        key => selection.info(key) !== undefined,
        awaited,
      ),
    );
  };

  // The ground under the camera as drawn, for the camera site and the sky (`underground`): lower by
  // the near plane's reach, which would cut the ground away over a camera any closer under it, and
  // show what lies above it.
  const level = scenery?.level ?? globe?.level ?? 0;
  const groundAt = useMemo(() => ({ latitude: 0, longitude: 0 }), []);
  const groundProbe = useCallback<CameraProbe>(
    (site, probeCamera) => {
      if (!view || !globe?.frame) return;
      const at = globe.geographic(site.position, groundAt);
      const drawn = view.heightUnder(at.longitude, at.latitude, site.position);
      if (drawn === null) return;
      const height = drawn - nearPlaneReach(probeCamera);
      site.ground = level + height;
      site.underground = globe.altitude(site.position) < height;
    },
    [view, globe, level, groundAt],
  );
  const cameraSite = useCameraProbe(
    mounted && visible ? groundProbe : null,
    CAMERA_PROBE_ORDER.ground,
  );

  // Compiled with the sky's own, and told when it is; again when its parts may have changed.
  const root = useRef<Group>(null);
  const register = scenery?.stage;
  useLayoutEffect(() => {
    if (!register || !root.current || !material) return;
    return register(root.current, setCompiled);
  }, [
    register,
    material,
    below,
    wire,
    seeMaterial,
    seeBelow,
    scenery?.definesKey,
  ]);

  // What is placed on the relief pins the ground under it (see `ReliefSampler`): its squares
  // (world X/Z on the level plane) laid on the tiles' (`geoTileSquare`'s), found again when the
  // pins or the globe change, and held in down to the final tiles by the selection.
  const pins = useMemo(() => new ReliefPins(), []);
  const geoPins = useRef<{
    from: unknown;
    version: number;
    squares: [number, number, number, number][];
  }>({ from: null, version: -1, squares: [] });
  const pinnedSquares = () => {
    const squares = pins.squares;
    const known = geoPins.current;
    if (globe && (known.from !== squares || known.version !== globe.version))
      geoPins.current = {
        from: squares,
        version: globe.version,
        squares: globe.frame
          ? squares.map(square => geoSquareOver(globe, square))
          : [],
      };
    return geoPins.current.squares;
  };
  // A tile in with its meshes under a pin: the sampler made anew (once a frame, in `read`), the
  // signal for what settled on the ground to settle again.
  const pinnedIn = useRef(false);
  useEffect(() => {
    if (!tiles) return;
    return tiles.store.onChange((key, tile) => {
      if (!tile || !(tile.parts & DATA_TILE_MESHES)) return;
      const [x0, z0, size] = geoTileSquare(key);
      for (const [a0, b0, a1, b1] of geoPins.current.squares)
        if (a0 <= x0 + size && b0 <= z0 + size && a1 >= x0 && b1 >= z0) {
          pinnedIn.current = true;
          return;
        }
    });
  }, [tiles]);
  const [samplerVersion, setSamplerVersion] = useState(0);
  const store = tiles?.store ?? null;
  const sampler = useMemo(
    () =>
      store && globe
        ? createDataTileReliefSampler(store, globe, pins, maxDepth)
        : null,
    // A new one is the signal to settle again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, globe, pins, maxDepth, samplerVersion],
  );
  const announceSampler = useRef(onSampler);
  useEffect(() => {
    announceSampler.current = onSampler;
  });
  const handsSampler = !!onSampler;
  useEffect(() => {
    if (handsSampler) announceSampler.current?.(sampler);
  }, [sampler, handsSampler]);
  useEffect(() => () => announceSampler.current?.(null), []);

  // The ground as drawn over each region a stage asks for (an occupant's), handed out while
  // asked for, keyed by the regions (a request written inline is new every render): what is
  // drawn over them held still and chosen to half a pixel (`DataTileSelection.setGrounds`),
  // baked as drawn (`DataTileGround`), live while the stage's ground is drawn and the relief
  // shown.
  const groundRequests = stage?.grounds;
  const groundLive = stage?.groundLive ?? false;
  const groundsKey = JSON.stringify(groundRequests?.map(g => g.bounds) ?? []);
  const requests = useRef(groundRequests);
  useEffect(() => {
    requests.current = groundRequests;
  });
  const handed = useMemo(
    () =>
      (JSON.parse(groundsKey) as [number, number, number, number][]).map(
        bounds => new DataTileGround(bounds),
      ),
    [groundsKey],
  );
  useEffect(() => {
    handed.forEach((clip, i) => requests.current?.[i]?.onGround(clip));
    return () => {
      handed.forEach((clip, i) => {
        requests.current?.[i]?.onGround(null);
        clip.dispose();
      });
    };
  }, [handed]);
  // Without tiles, nothing is drawn there.
  useEffect(() => {
    if (!tiles) for (const clip of handed) clip.setLive(false);
  }, [tiles, handed]);
  const groundSquares = useRef<{
    from: unknown;
    version: number;
    squares: [number, number, number, number][];
  }>({ from: null, version: -1, squares: [] });
  const groundsOn = () => {
    const known = groundSquares.current;
    if (
      globe?.frame &&
      (known.from !== handed || known.version !== globe.version)
    )
      groundSquares.current = {
        from: handed,
        version: globe.version,
        squares: handed.map(clip => clip.squareOn(globe)),
      };
    return groundSquares.current.squares;
  };

  const generation = useRef(0);
  const instance = useCompanionTask(dataTileFrameTask, init, () =>
    view!.input(generation.current),
  );
  generation.current = instance?.generation ?? 0;

  // With `debug`, Alt+click a tile for its account in the console (`dataTileAccount`): what is
  // drawn there, its data, each layer under it, and why the view's choice splits it or not; told
  // in `onStats` as `picked`. A click, not a drag: the camera's controls take those.
  const statsRef = useRef(onStats);
  useEffect(() => {
    statsRef.current = onStats;
  });
  const inspects = !!debug && !!tiles && !!view && !!globe;
  useEffect(() => {
    if (!inspects) return;
    const element = gl.domElement;
    let down: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    };
    const onUp = (event: PointerEvent) => {
      const pressed = down;
      down = null;
      if (
        !pressed ||
        event.button !== 0 ||
        !event.altKey ||
        event.ctrlKey ||
        Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 4 ||
        !globe!.frame
      )
        return;
      const rect = element.getBoundingClientRect();
      const direction = new Vector3(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
        0.5,
      )
        .unproject(camera)
        .sub(camera.position)
        .normalize();
      const hit = dataTileUnder(
        tiles!.selection,
        globe!,
        camera.position,
        direction,
        camera.far,
      );
      if (!hit) {
        console.info('GeoRelief: no tile drawn under the pointer');
        return;
      }
      const account = dataTileAccount(
        hit.key,
        tiles!.selection,
        tiles!.store,
        layerIds,
        hit,
      );
      const { summary } = account;
      console.groupCollapsed(
        `GeoRelief tile ${hit.key}, depth ${summary.depth}${summary.final ? ', final' : ''}; ${summary.splits ? 'splits' : 'not split'}: ${summary.why}`,
      );
      console.log(account.details);
      if (account.reads.length) console.table(account.reads);
      console.groupEnd();
      view!.picked = summary;
      if (view!.stats) statsRef.current?.({ ...view!.stats, picked: summary });
    };
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointerup', onUp);
    return () => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointerup', onUp);
    };
  }, [inspects, gl, camera, tiles, view, globe, layerIds]);

  const frames = useRef(0);
  // A unit of the World's tiles, `relief/main` (reading nothing): what to load and draw chosen,
  // while drawn, then laid out to draw; what reads its drawing runs after it.
  useTilesUnit(
    RELIEF_TILES_MAIN,
    NO_READS,
    view
      ? state => {
          if (active) {
            camera.updateMatrixWorld();
            tiles?.selection.pin(pinnedSquares());
            tiles?.selection.setGrounds(groundsOn());
            view.select(
              camera,
              state.size.height * state.viewport.dpr,
              camera.far,
              instance,
              scenery,
            );
          }
          view.read(
            cameraSite.get(camera).underground,
            visible && shown,
            camera.position,
          );
          if (pinnedIn.current) {
            pinnedIn.current = false;
            setSamplerVersion(version => version + 1);
          }
          // The ground handed out, as drawn this frame.
          if (tiles && globe?.frame)
            for (const clip of handed) {
              clip.update(
                globe,
                tiles.selection.draws,
                key => tiles.store.get(key),
                globe.level,
                tiles.store.version,
                maxDepth,
              );
              clip.setLive(groundLive && active);
            }
          countLoading();
          // Its base level come in (or gone again): told once, as it changes.
          if (pendingSaid.current !== null) {
            const pending =
              active && (!tiles?.store.baseReady || compilingNow.current);
            if (pending !== pendingSaid.current) {
              pendingSaid.current = pending;
              reportGroundPending?.(pending);
            }
          }
          if (onStats && view.stats && frames.current++ % 10 === 0)
            onStats(view.stats);
        }
      : null,
  );

  if (!tiles || !view || !material || !globe) return null;
  return (
    <group
      ref={root}
      visible={scenery ? scenery.visible && scenery.ready && compiled : true}
    >
      <primitive object={view.group} />
      {/* Past the camera's far plane under a sky: the ground flat on the sea, out to the horizon,
          from the squares the same choice put there. */}
      {scenery && sceneryMaterial && (
        <SceneryStageReliefOverview
          scenery={sceneryMaterial}
          atlas={view.atlas}
          told={view.told}
          base={base}
          looks={looks.texture}
          reach={reach}
          definesKey={scenery.definesKey}
          sceneryOrder={scenery.renderOrder}
          visible={active}
          trackCompile={progress.compiles.track}
        />
      )}
      {labelled && (
        <GeoReliefContourLabels
          tiles={tiles}
          globe={globe}
          looks={contourLabels}
          water={!!scenery?.water}
          visible={
            visible &&
            shown &&
            (scenery ? scenery.visible && scenery.ready && compiled : true)
          }
          // On screen, a tile's rows (its own nodes') are at most this tall.
          cellPixels={cellPixels}
        />
      )}
    </group>
  );
};
