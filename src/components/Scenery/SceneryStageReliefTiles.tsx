import { useFrame, useThree } from '@react-three/fiber';
import {
  createRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useCameraProbe } from '../../hooks/useCameraSite';
import {
  CAMERA_PROBE_ORDER,
  type CameraProbe,
} from '../../sdk/utils/camera-site';
import {
  Frustum,
  InstancedBufferAttribute,
  Matrix4,
  Mesh,
  Quaternion,
  Texture,
  Vector2,
  Vector3,
} from 'three';
import { useGenerator } from '../../hooks/useGenerator';
import {
  releaseMaterial,
  type PrecompileOptions,
} from '../../rendering/precompile';
import {
  geoReliefTileHeightAt,
  RELIEF_PATCH_STEPS,
  RELIEF_TILE_CELLS,
  ReliefLayersSource,
  ReliefTile,
} from '../../sdk/geometries/relief-tiles';
import type { HeightFieldTile } from '../../sdk/geometries/height-field-clip';
import type { HeightFieldClip } from '../../sdk/materials/height-field-clip';
import {
  type QuadtreeLayout,
  type QuadtreeSelection,
  type QuadtreeTileInfo,
} from '../../sdk/tiles/quadtree';
import {
  geoTileKeyAt,
  geoTileNeighbour,
  geoTileNeighbours,
  geoTileRegion,
} from '../../sdk/tiles/geo-tile-keys';
import {
  geoAt,
  geoSquareOver,
  geoTileLayout,
  geoTileOffsets,
  geoTileSquare,
  GeoTileView,
} from '../../sdk/tiles/geo-tile-globe';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileNearestIn,
  tileParent,
} from '../../sdk/tiles/tile-keys';
import { TileStreamer, type TileWant } from '../../sdk/tiles/tile-streamer';
import { TileCommits } from '../../sdk/tiles/tile-commits';
import { setFrustumFromMatrix } from '../../sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../../sdk/utils/lod';
import type { Globe } from '../../sdk/projection/globe';
import { sceneryReliefTile, SceneryReliefTileResponse } from './scenery-defs';
import type { SceneryMaterial } from './scenery-material';
import { sceneryHollowHoldsTile } from './scenery-hollow';
import type { SceneryReliefLoading } from './scenery-progress';
import type { SceneryReliefHub } from './scenery-relief-hub';
import { geoWarp } from './scenery-relief-geo';
import { SceneryReliefAtlas } from './scenery-relief-atlas';
import {
  chooseReliefTiles,
  reliefChoiceRules,
  reliefOverviewRegion,
  reliefPinning,
  RELIEF_CELL_MIN_SLOPE,
  RELIEF_MAX_DEPTH,
  RELIEF_OVERVIEW_CELL_PIXELS,
  RELIEF_OVERVIEW_MAX_ENTRIES,
  type ReliefChoiceInput,
} from './scenery-relief-choice';
import {
  createReliefDisplay,
  reliefTileDisplay,
} from './scenery-relief-display';
import { reliefLoading } from './scenery-relief-loading';
import {
  manualReliefCoarser,
  manualReliefFiner,
  manualReliefSelection,
  reliefRayDistance,
} from './scenery-relief-manual';
import {
  createReliefSampler,
  ReliefPins,
  ReliefSampler,
} from './scenery-relief-sampler';
import {
  createReliefTilePlainMaterial,
  createReliefTileWireframeMaterial,
  createSceneryReliefTileFromBelowMaterial,
  createSceneryReliefTileMaterial,
  createSceneryReliefTilePatch,
  createSceneryReliefTileSeeThroughMaterial,
  createSceneryReliefTileSubset,
  SCENERY_RELIEF_MAX_TILES,
  SCENERY_RELIEF_TILE_ATTRIBUTES,
  SceneryReliefRegion,
  SceneryReliefRegions,
  SceneryReliefTileDebug,
  SceneryReliefTileGround,
  SceneryReliefTileGroundTile,
  SceneryReliefTileOccupants,
  SceneryReliefTileTextures,
  setReliefPlainSeabed,
  setReliefRegions,
} from './scenery-relief-tiles';
import type { ReliefSeabed } from './scenery-relief-look';
import type { Boundary } from '../../sdk/geometries/boundary';
import type { SceneryStageBounds } from './scenery-stage';
import {
  SceneryStageReliefOverview,
  type SceneryReliefOverviewState,
} from './SceneryStageReliefOverview';

/** The most tiles in at once: a layer of each tile texture per tile. */
const MAX_SLOTS = 1024;
// The most the tiles' textures may hold together, in bytes: past it, fewer slots (a finer
// `detail` holds more a tile): 1024 tiles at detail 2 (41 MB), 434 at 4.
const MAX_TEXTURE_BYTES = 64 * 1024 * 1024;
// What one tile holds at `detail`: heights, normals and layer ids per node.
const tileBytes = (detail: number) =>
  (RELIEF_TILE_CELLS * detail + 3) ** 2 * (4 + 4 + 1);
// Triangles a tile draws with a patch `step` of the full one's cells apart.
const patchTriangles = (step: number) => 2 * (RELIEF_TILE_CELLS / step) ** 2;
// Frames between reports.
const STATS_EVERY = 15;
// What a click on a tile does (see the clicks after the frame loop).
type TileClick = 'inspect' | 'finer' | 'coarser';
// The share of the slots the streamer keeps tiles in (its budget, below): what is shown,
// pinned, chosen near and in the overview, and asked for must fit in it together.
const STREAM_SHARE = 0.9;
// The nearest the overview starts, as a share of the tiles' reach (its shader's
// uReliefHandoverMin, the same): where the view meets the deepest ground past the reach, but
// not nearer. From low over deep water that point comes near the camera, and the overview
// chose every tile out to it at its own detail. Over a dry sea nearer: the views that pass
// over ground deeper than the floor allows reach it past the tiles, and a gap showed between
// the two (0.70 wanted from 13 km over 5.8 km, 2026-11-19); under water the sea hides it.
const OVERVIEW_HANDOVER_MIN = 0.8;
const OVERVIEW_HANDOVER_MIN_DRY = 0.25;
// A frustum plane every point lies in front of: the overview's frustum has no far plane.
const NO_PLANE_NORMAL = new Vector3();
// A draw's hook without a sky: the plain relief reads none of the camera's globe uniforms.
const NO_DRAW_HOOK = () => {};
// The tiles are chosen for a view wider than the camera's by this share of its half-width and
// half-height, and chosen again only once the camera has turned, and moved, past that margin:
// the angle it turned, and the distance it moved over its height above the ground (how far the
// ground nearest in view shifts, and the share its detail changes by) together. A camera on
// the move does not choose every frame (until 2026-12-03 it did, 10–48 ms a frame orbiting at
// 1.8 km over Lysefjorden). Tiles coming in choose again at most every CHOICE_ARRIVALS_MS;
// their swaps are committed as they come.
const CHOICE_FRUSTUM_MARGIN = 0.25;
const CHOICE_ARRIVALS_MS = 100;

/**
 * A relief tile clicked in a debug view (`GeoRelief`'s `debug` or `manualTiles`), in short: the
 * full account goes to the console.
 *
 * @group Components
 */
export type SceneryReliefTilePick = {
  key: number;
  depth: number;
  /** its cells' width north–south, metres */
  cell: number;
  /** what its data says (the tile drawn in its place while it is not in) */
  leaf: boolean;
  edge: boolean;
  /** the layers that gave its nodes, by id, most nodes first; `base` where none did */
  layers: string[];
  /** whether the view's choice would split it, and why (or why not), as last chosen */
  splits: boolean;
  why: string;
};

/**
 * What a stage's tiled relief draws and holds, for a debug view.
 *
 * @group Components
 */
export type SceneryReliefTileStats = {
  /** tiles drawn this frame, and their triangles */
  drawn: number;
  triangles: number;
  /** of the tiles drawn, those whose data says nothing finer lies under them (`leaf`) */
  leaves: number;
  /** of the tiles drawn, those drawn meanwhile from a tile two or more levels coarser */
  coarse: number;
  /** tiles shown whose data is not in or has no slot: holes, 0 while the swaps hold */
  missing: number;
  /**
   * tiles chosen more than a level coarser than one touching them, which the choice can never
   * split (`selectQuadtreeTiles`'s `unbalanced`): where seams may show
   */
  unbalanced: number;
  /** the deepest tile drawn, and its cells' width */
  depth: number;
  cell: number;
  /** the budget: tiles held and asked for together, of how many (`fitTileBudget`), and the step it went coarser to (0: none) */
  budgetUsed: number;
  budgetCapacity: number;
  budgetStep: number;
  /** tiles in with no texture slot to draw them from: 0 while the budget holds */
  slotless: number;
  /** tiles in, loading and waiting */
  resident: number;
  loading: number;
  queued: number;
  /** what the tiles in hold, in bytes */
  bytes: number;
  /** the tile last clicked (see `GeoRelief`'s `manualTiles`) */
  picked?: SceneryReliefTilePick;
};

type SceneryStageReliefTilesProps = {
  /**
   * the sky that shades it (sea, air, void), or null to draw it plainly, lit by the scene's
   * lights (see `createReliefTilePlainMaterial`): a change swaps its materials, its tiles kept
   */
  scenery: SceneryMaterial | null;
  /** the globe it lies on, the sky's if any (a `World`'s); it needs a frame (`Globe.setFrame`): the tiles are placed by latitude and longitude */
  globe: Globe;
  source: ReliefLayersSource;
  /** its looks (`SceneryReliefLooks.texture`): the relief's own and its layers' */
  looks: Texture;
  /** how far from the camera to draw it */
  reach: number;
  /** the sea's level, which heights are measured from */
  level: number;
  /** the most a tile's error may show on screen, in pixels */
  pixelError: number;
  /** the most a tile's cell may span on screen, in pixels, where finer data lies under it */
  cellPixels: number;
  /**
   * each tile's heights and slopes per cell of its patch, along a side (`ReliefTile.detail`):
   * what is shaded per pixel — the coast, contours, colour and light — is that much finer
   * than the triangles drawn. 1, 2 or 4
   */
  detail: number;
  /** ms a swap between levels of detail takes (see `SceneryStage`'s `relief.transition`); 0 at once */
  transition: number;
  /**
   * ms a region of tiles may wait for the rest of its tiles before it shows what is in so far
   * (`TileCommits.settleTimeout`); 0, never: it shows the final tiles once all are in
   */
  settleTimeout: number;
  /** what it compiles with from the sky, as a key (`ScenerySeaState.definesKey`): a new one needs a new material */
  definesKey?: string;
  /** drawn: while not, it chooses and loads nothing, the tiles in kept (see the frame loop) */
  visible: boolean;
  onStats?: (stats: SceneryReliefTileStats) => void;
  /** told of the tiles as they load (see `SceneryReliefLoading`) whenever that changes, and null once gone */
  onLoading?: (loading: SceneryReliefLoading | null) => void;
  /** a compile count's tracker (`createPrecompileCount`'s `track`): its overview's compile is reported through it */
  trackCompile?: () => NonNullable<PrecompileOptions['onProgress']>;
  /**
   * Whether this relief tells the camera site its ground under the camera (`CameraSite.ground`,
   * `underground`), on the finest tile in there: while the relief is shown.
   */
  cameraGround?: boolean;
  /** the anchored stage's area (its `boundary`), world X/Z: a see-through region with `seeThrough`; none when null */
  stage: Boundary | null;
  /** the loaded fields (`WorldField`): each a see-through region too, in its own frame (`setReliefRegions`) */
  fields?: readonly SceneryReliefRegion[];
  /**
   * so is the relief over the regions (`stage`, `fields`): with a sky while the sea's seabed
   * is (the relief's `fieldOpacity` below 1), at its opacity; without one at `fieldOpacity`
   */
  seeThrough: boolean;
  /**
   * without a sky, how much of what lies beneath it is hidden, everywhere: below 1 every
   * tile is drawn see-through, the regions at the lower of this and `fieldOpacity`.
   * Default 1
   */
  opacity?: number;
  /** without a sky, the same over the regions, drawn see-through with `seeThrough`. Default 1 */
  fieldOpacity?: number;
  /** without a sky, the seabed's look (with one, the sky's: the same, from the relief) */
  seabed?: ReliefSeabed;
  /** a debug view of the tiles; Alt+click a tile for its account in the console */
  debug?: SceneryReliefTileDebug;
  /** a debug view: the triangles drawn, as lines over them (from above the ground) */
  wireframe?: boolean;
  /**
   * Tiles drawn by hand, a debugging aid: from when it is set, the tiles drawn stay as they
   * are whatever the view, none chosen; Ctrl+click one to draw its four children instead (a
   * leaf's too), Ctrl+right-click to draw its parent in place of it and its siblings. Off, the
   * view chooses again. Alt+click accounts for a tile in the console, as with `debug`.
   */
  manualTiles?: boolean;
  /**
   * Hand out the ground as drawn over each of these regions (min X, min Z, max X, max Z),
   * as a `HeightFieldClip`, and null once gone. Over a region a tile's error then shows
   * no more than half a pixel, so what ends at it — a column built on the relief — never
   * stands off it visibly.
   */
  grounds?: SceneryReliefTileGroundRequest[];
  /** the ground is drawn: the clips are live only while it is */
  groundLive?: boolean;
  /** the stage's occupants' outlines, and the cut of one of them (see `SceneryReliefTileOccupants`) */
  occupants?: SceneryReliefTileOccupants;
  /** told the relief's sampler (see `ReliefSampler`): a new one whenever pinned tiles come in, and null once gone */
  onSampler?: (sampler: ReliefSampler | null) => void;
  /** the sky's `renderOrder`: the overview past the tiles draws before its background */
  sceneryOrder: number;
  /** told the tiles drawn, each time they are chosen, for what lies on them (`ScenerySeaState.reliefTiles`) */
  hub?: SceneryReliefHub;
};

/** A region a relief drawn from tiles hands out its ground over (see `grounds`). */
type SceneryReliefTileGroundRequest = {
  bounds: SceneryStageBounds;
  onGround: (clip: HeightFieldClip | null) => void;
};

/**
 * The relief (`GeoRelief`) drawn from geographic tiles (see documents/tiles.md and world.md, step
 * 6): each frame the tiles to draw are chosen by their error and their cells' size on
 * screen, those wanted are loaded from the `sceneryReliefTile` generator, and every tile drawn
 * is one instance of the same patch, its nodes placed by their latitude and longitude on
 * the globe. With a see-through seabed the tiles over the stage's own area are drawn
 * again, see-through, and the opaque draw leaves that area to them. With a sky it is shaded
 * by it, drawn from below as the void's lid and past the far plane as an overview; without
 * one plainly, and neither. Its tiles stay in whichever.
 */
export const SceneryStageReliefTiles = ({
  scenery,
  globe,
  source,
  looks,
  reach,
  level,
  pixelError,
  cellPixels,
  detail,
  transition,
  settleTimeout,
  definesKey,
  visible,
  onStats,
  onLoading,
  trackCompile,
  cameraGround,
  stage,
  fields,
  seeThrough,
  opacity = 1,
  fieldOpacity = 1,
  seabed,
  debug,
  wireframe = false,
  manualTiles = false,
  grounds,
  groundLive = false,
  occupants,
  onSampler,
  sceneryOrder,
  hub,
}: SceneryStageReliefTilesProps) => {
  const gl = useThree(state => state.gl);
  const slots = useMemo(() => {
    const context = gl.getContext() as WebGL2RenderingContext;
    return Math.min(
      MAX_SLOTS,
      Math.floor(MAX_TEXTURE_BYTES / tileBytes(detail)),
      context.getParameter(context.MAX_ARRAY_TEXTURE_LAYERS) as number,
    );
  }, [gl, detail]);
  const textures = useMemo(
    () =>
      new SceneryReliefTileTextures(RELIEF_TILE_CELLS * detail, slots, detail),
    [slots, detail],
  );
  useEffect(() => () => textures.dispose(), [textures]);
  // The overview past the tiles' reach: tiles of the same streamer, coarser, chosen in the
  // frame loop and indexed over the globe for it to read per pixel.
  const overviewAtlas = useMemo(
    () => new SceneryReliefAtlas(textures),
    [textures],
  );
  useEffect(() => () => overviewAtlas.dispose(), [overviewAtlas]);
  const overviewState = useMemo<SceneryReliefOverviewState>(
    () => ({ beyond: false, lowest: 0, handover: OVERVIEW_HANDOVER_MIN }),
    [],
  );
  // The patches a tile is drawn with (`reliefTilePatch`): the full, a half and a quarter as many
  // cells along a side, each a draw of its own. The full one's instances are every tile's, in
  // the order the display writes them; the others take theirs, a range of them, each frame.
  const patches = useMemo(
    () =>
      RELIEF_PATCH_STEPS.map(step =>
        createSceneryReliefTilePatch(
          RELIEF_TILE_CELLS / step,
          SCENERY_RELIEF_MAX_TILES,
          step,
        ),
      ),
    [],
  );
  useEffect(
    () => () => {
      for (const patch of patches) patch.dispose();
    },
    [patches],
  );
  const geometry = patches[0];

  // Without a sky, see-through everywhere below an opacity of 1: one draw of every tile,
  // instead of the opaque one.
  const seeAll = !scenery && opacity < 1;
  const material = useMemo(
    () =>
      scenery
        ? createSceneryReliefTileMaterial(
            scenery,
            textures,
            looks,
            seeThrough ? 'around' : undefined,
            debug,
            occupants,
          )
        : createReliefTilePlainMaterial(globe, textures, looks, {
            stage: seeThrough && !seeAll ? 'around' : undefined,
            debug,
          }),
    // The sky's defines are compiled in (the seabed's detail): new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      scenery,
      globe,
      textures,
      looks,
      definesKey,
      seeThrough,
      seeAll,
      debug,
      occupants,
    ],
  );
  useEffect(() => () => releaseMaterial(gl, material), [gl, material]);
  // Without a sky, the seabed's look is its own (the sky's are the sky's uniforms).
  useEffect(() => setReliefPlainSeabed(material, seabed), [material, seabed]);
  const seeThroughMaterial = useMemo(
    () =>
      seeAll
        ? createSceneryReliefTileSeeThroughMaterial(material, 'all')
        : seeThrough
          ? createSceneryReliefTileSeeThroughMaterial(material)
          : null,
    [material, seeThrough, seeAll],
  );
  useEffect(
    () => () => {
      if (seeThroughMaterial) releaseMaterial(gl, seeThroughMaterial);
    },
    [gl, seeThroughMaterial],
  );
  // From under the ground, the void's lid: the same tiles' undersides, drawn instead (see
  // the frame loop). Compiled with the stage's, hidden or not. Without a sky, nothing.
  const belowMaterial = useMemo(
    () => (scenery ? createSceneryReliefTileFromBelowMaterial(material) : null),
    [scenery, material],
  );
  useEffect(
    () => () => {
      if (belowMaterial) releaseMaterial(gl, belowMaterial);
    },
    [gl, belowMaterial],
  );
  const belowSeeThroughMaterial = useMemo(
    () =>
      belowMaterial && seeThrough
        ? createSceneryReliefTileSeeThroughMaterial(belowMaterial)
        : null,
    [belowMaterial, seeThrough],
  );
  useEffect(
    () => () => {
      if (belowSeeThroughMaterial) releaseMaterial(gl, belowSeeThroughMaterial);
    },
    [gl, belowSeeThroughMaterial],
  );
  // The triangles drawn, as lines over them (wireframe): made only while asked for.
  const wireMaterial = useMemo(
    () => (wireframe ? createReliefTileWireframeMaterial(material) : null),
    [wireframe, material],
  );
  useEffect(
    () => () => {
      if (wireMaterial) releaseMaterial(gl, wireMaterial);
    },
    [gl, wireMaterial],
  );
  // Per patch, its draws.
  const wireMeshes = useMemo(
    () => patches.map(() => createRef<Mesh>()),
    [patches],
  );
  const aboveMeshes = useMemo(
    () => patches.map(() => createRef<Mesh>()),
    [patches],
  );
  const aboveSeeThroughMesh = useRef<Mesh>(null);
  const belowMeshes = useMemo(
    () => patches.map(() => createRef<Mesh>()),
    [patches],
  );
  const belowSeeThroughMesh = useRef<Mesh>(null);
  // The tiles over the stage's area, drawn again see-through.
  const subset = useMemo(
    () => createSceneryReliefTileSubset(geometry),
    [geometry],
  );
  // Its own tiles only: the vertices and triangles are the patch's.
  useEffect(
    () => () => {
      for (const name of SCENERY_RELIEF_TILE_ATTRIBUTES)
        subset.deleteAttribute(name);
      subset.dispose();
    },
    [subset],
  );
  // The see-through regions: the anchored stage's area in world X/Z, and each loaded field's
  // in its own frame, read through its placement each frame; their shapes made ready (the
  // polygons' outlines as fields) once, as they change.
  const regions = useMemo(
    () =>
      new SceneryReliefRegions([
        ...(stage ? [{ boundary: stage } as SceneryReliefRegion] : []),
        ...(fields ?? []),
      ]),
    [stage, fields],
  );
  useEffect(() => () => regions.dispose(), [regions]);
  useEffect(() => {
    material.uniforms.uReliefReach.value = reach;
  }, [material, reach]);
  // Without a sky, its own opacities, and where its seabed darkens from: its base.
  const base = source.base;
  useEffect(() => {
    const { uReliefOpacity, uReliefBedDepth } = material.uniforms;
    (uReliefOpacity?.value as Vector2 | undefined)?.set(opacity, fieldOpacity);
    if (uReliefBedDepth) uReliefBedDepth.value = Math.max(-base, 0);
  }, [material, opacity, fieldOpacity, base]);
  // Where the tiles draw the seabed, it hides what lies below it by depth (scenerySeaCover); the
  // background's own, where none is drawn, takes their look.
  useEffect(() => {
    if (!scenery) return;
    scenery.seaReliefReach = visible ? reach : 0;
    scenery.seaReliefLooks = looks;
    return () => {
      scenery.seaReliefReach = 0;
      scenery.seaReliefLooks = null;
    };
  }, [scenery, reach, visible, looks]);

  const generate = useGenerator<SceneryReliefTileResponse>(sceneryReliefTile);
  // What is placed on the relief pins the ground under it (see `ReliefSampler`).
  const pins = useMemo(() => new ReliefPins(), []);
  // The pins' squares in the tiles' coordinates (geoTileSquare's), kept with the squares
  // they were found from.
  const geoPins = useRef<{
    from: unknown;
    squares: [number, number, number, number][];
  }>({ from: null, squares: [] });
  const pinnedSquares = () => {
    const squares = pins.squares;
    if (geoPins.current.from !== squares) {
      geoPins.current = {
        from: squares,
        squares: globe.frame
          ? squares.map(square => geoSquareOver(globe, square))
          : [],
      };
    }
    return geoPins.current.squares;
  };
  // By its content: a source written inline is a new object every render.
  const sourceKey = JSON.stringify(source);
  const streaming = useMemo(() => {
    const plain = JSON.parse(sourceKey) as ReliefLayersSource;
    const slotOf = new Map<number, number>();
    // The highest ground in so far, for the horizon; and the lowest, for what lies on it.
    const reached = { highest: 0, lowest: 0 };
    // Tiles loaded or let go: what the ground's index is up to; and whether a tile under
    // a pin came in, which the sampler follows.
    const resident = { changes: 0, pinnedIn: false };
    const streamer = new TileStreamer<ReliefTile>(
      {
        load: key =>
          generate(plain, key, textures.cells, false, textures.detail),
        bytes: tile =>
          tile.heights.byteLength +
          tile.normals.byteLength +
          tile.layers.byteLength,
      },
      {
        budget: Math.floor(slots * STREAM_SHARE) * tileBytes(textures.detail),
        onLoad: (key, tile) => {
          slotOf.set(key, textures.put(tile));
          reached.highest = Math.max(reached.highest, tile.max);
          reached.lowest = Math.min(reached.lowest, tile.min);
          resident.changes++;
          const [x0, z0, width] = geoTileSquare(key);
          for (const [a0, b0, a1, b1] of pinnedSquares()) {
            if (a0 <= x0 + width && b0 <= z0 + width && a1 >= x0 && b1 >= z0)
              resident.pinnedIn = true;
          }
        },
        onEvict: key => {
          textures.release(slotOf.get(key) ?? -1);
          slotOf.delete(key);
          resident.changes++;
        },
      },
    );
    // The ground over a geographic tile: from the finest tile in over it, whose range holds it.
    const rangeAt = (key: number): [number, number] | null => {
      const at = tileNearestIn(key, k => streamer.get(k) !== undefined);
      const tile = at === null ? undefined : streamer.get(at);
      return tile ? [tile.min, tile.max] : null;
    };
    // The ground at a point, from the finest tile in there, on its triangles.
    const heightAt = (longitude: number, latitude: number): number | null => {
      for (let depth = RELIEF_MAX_DEPTH; depth >= 0; depth--) {
        const tile = streamer.get(geoTileKeyAt(depth, longitude, latitude));
        if (tile) return geoReliefTileHeightAt(tile, longitude, latitude, true);
      }
      return null;
    };
    const tileAt = (key: number): ReliefTile | null =>
      streamer.get(key) ?? null;
    return {
      streamer,
      slotOf,
      reached,
      resident,
      rangeAt,
      heightAt,
      tileAt,
      split: new Set<number>(),
      overviewSplit: new Set<number>(),
      // The tiles waited for with nothing drawn in their place, and how many such came in
      // (see the frame loop's report of the loading).
      awaited: { keys: new Set<number>(), settled: 0 },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pinnedSquares reads refs
  }, [generate, sourceKey, textures, slots, pins]);
  useEffect(() => () => streaming.streamer.dispose(), [streaming]);
  // The relief's ground under the camera, for the camera site (`CameraSite.ground`), and
  // whether the camera is under it (`underground`, which the sky and the tiles both take):
  // while it is wanted (`cameraGround`, while the relief is shown).
  const groundAt = useMemo(() => ({ latitude: 0, longitude: 0 }), []);
  const groundProbe = useCallback<CameraProbe>(
    site => {
      if (!globe.frame) return;
      const at = globe.geographic(site.position, groundAt);
      const height = streaming.heightAt(at.longitude, at.latitude);
      if (height === null) return;
      site.ground = level + height;
      site.underground = globe.altitude(site.position) < height;
    },
    [globe, streaming, level, groundAt],
  );
  const cameraSite = useCameraProbe(
    cameraGround ? groundProbe : null,
    CAMERA_PROBE_ORDER.ground,
  );
  // Who tells the hub: once gone, what lay on these tiles lies flat again.
  const hubOwner = useMemo(() => ({}), []);
  useEffect(() => () => hub?.publish(hubOwner, null), [hub, hubOwner]);

  // The relief's sampler: a new one whenever a pinned tile comes in, for what settled on
  // the ground to settle again. Its tiles are what is in, whatever the GPU holds.
  const [samplerVersion, setSamplerVersion] = useState(0);
  const sampler = useMemo(() => {
    const there = { latitude: 0, longitude: 0 };
    return createReliefSampler(
      (x, z) => {
        if (!globe.frame) return undefined;
        const { latitude, longitude } = geoAt(globe, x, z, there);
        for (let depth = RELIEF_MAX_DEPTH; depth >= 0; depth--) {
          const key = geoTileKeyAt(depth, longitude, latitude);
          const tile = streaming.streamer.get(key);
          if (!tile) continue;
          const [west, north, span] = geoTileRegion(key);
          const cells = tile.cells;
          const east = ((((longitude - west + 180) % 360) + 360) % 360) - 180;
          const cellV = ((span / cells) * Math.PI * globe.radius) / 180;
          const north2 = globe.north;
          return {
            tile,
            u: (east / span) * cells,
            v: ((north - latitude) / span) * cells,
            cellU: cellV * Math.cos((latitude * Math.PI) / 180),
            cellV,
            east: [-north2.z, north2.x],
          };
        }
        return undefined;
      },
      level,
      pins,
    );
    // A new sampler is the signal to settle again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streaming, level, pins, samplerVersion, globe]);
  const announceSampler = useRef(onSampler);
  useEffect(() => {
    announceSampler.current = onSampler;
  });
  const handsSampler = !!onSampler;
  useEffect(() => {
    if (handsSampler) announceSampler.current?.(sampler);
  }, [sampler, handsSampler]);
  useEffect(() => () => announceSampler.current?.(null), []);

  // The ground as drawn over each region asked for, handed out while asked for. Keyed by
  // the regions: a request written inline is a new object every render.
  const groundsKey = JSON.stringify(grounds?.map(g => g.bounds) ?? []);
  const requests = useRef(grounds);
  useEffect(() => {
    requests.current = grounds;
  });
  const handed = useMemo(
    () =>
      (JSON.parse(groundsKey) as SceneryStageBounds[]).map(bounds => ({
        bounds,
        clip: new SceneryReliefTileGround(textures),
        // What it was indexed from last: the tiles drawn there, and those in.
        indexed: '',
        // The region in the tiles' coordinates, and its warp (see the frame loop), with
        // the globe they were found on.
        globeKey: '',
        square: [0, 0, 0, 0] as [number, number, number, number],
        origin: [0, 0] as [number, number],
        scale: 1,
        warp: new Matrix4(),
      })),
    [groundsKey, textures],
  );
  useEffect(() => {
    handed.forEach(({ clip }, i) => requests.current?.[i]?.onGround(clip));
    return () => {
      handed.forEach(({ clip }, i) => {
        requests.current?.[i]?.onGround(null);
        clip.dispose();
      });
    };
  }, [handed]);
  useEffect(() => {
    for (const ground of handed) {
      ground.indexed = '';
      ground.globeKey = '';
    }
  }, [handed, streaming, level]);

  const stats = useRef(onStats);
  useEffect(() => {
    stats.current = onStats;
  });
  const loadingRef = useRef(onLoading);
  useEffect(() => {
    loadingRef.current = onLoading;
  });
  // What was last told of the tiles' loading; a new streamer starts over.
  const loadingTold = useRef('');
  useEffect(
    () => () => {
      loadingTold.current = '';
      loadingRef.current?.(null);
    },
    [streaming],
  );
  const frame = useRef(0);
  // The tiles drawn by hand (`manualTiles`): the view's choice when it is set, then changed only
  // by clicks (each a new `version`); a new streamer takes them afresh.
  const manual = useRef({ tiles: null as Set<number> | null, version: 0 });
  useEffect(() => {
    manual.current.tiles = null;
  }, [streaming]);
  const view = useMemo(() => {
    const frustum = new Frustum();
    const eye = { latitude: 0, longitude: 0 };
    const layout: GeoTileView = {
      globe,
      eye: new Vector3(),
      eyeAt: eye,
      altitude: 0,
      frustum,
      seen: 0,
      level: 0,
    };
    // The overview's: the same view without a far plane, out to the horizon, its tiles
    // left out where they lie wholly within the tiles' reach.
    const overviewFrustum = new Frustum();
    const overviewLayout: GeoTileView = {
      ...layout,
      frustum: overviewFrustum,
    };
    const overviewGeo = geoTileLayout(overviewLayout);
    const overview: {
      frustum: Frustum;
      layout: GeoTileView;
      /** where its tiles start: tiles wholly within it are the tiles'. Short of their reach by as much as the view meets the sea's level before the deepest ground (see relief-fragment.glsl's hand-over) */
      reach: number;
      /** the deepest ground of the tiles it last drew, metres over the sea (0 or below) */
      lowest: number;
      /** the cells' most pixels it last chose by (RELIEF_OVERVIEW_CELL_PIXELS, coarser over its share): the tiles take it toward their reach */
      pixels: number;
      tiles: QuadtreeLayout;
      /** what its index was last built from */
      indexed: string;
    } = {
      frustum: overviewFrustum,
      layout: overviewLayout,
      reach: 0,
      lowest: 0,
      pixels: RELIEF_OVERVIEW_CELL_PIXELS,
      tiles: {
        ...overviewGeo,
        // A tile's farthest point lies no farther than its nearest and twice its width.
        shows: (key, minY, maxY) =>
          overviewGeo.shows(key, minY, maxY) &&
          overviewGeo.distance(key, minY, maxY) + 2 * overviewGeo.width(key) >
            overview.reach,
      },
      indexed: '',
    };
    return {
      frustum,
      matrix: new Matrix4(),
      eye,
      warp: new Matrix4(),
      regions: {
        // Each region's box in world X/Z (setReliefRegions), and the geographic squares
        // over them, found again when the boxes or the globe change.
        boxes: [] as [number, number, number, number][],
        squaresKey: '',
        squares: [] as [number, number, number, number][],
      },
      layout,
      tiles: geoTileLayout(layout),
      overview,
      // Soft swaps between levels of detail; the relief appears at once where nothing was.
      // Swaps between levels of detail, a region at a time once it has settled.
      commits: new TileCommits(transition, settleTimeout),
      // The tiles drawn, as instances (`reliefTileDisplay`): their order, the data drawn over
      // each (a fill's, its source: what a click finds the ground and the tile under the
      // pointer by) and its depth.
      display: createReliefDisplay(),
      // Which tiles the hollow's open opening holds wholly (see the frame loop), per tile
      // while the globe and the hollow's radius hold.
      hollowHolds: new Map<number, boolean>(),
      hollowHoldsKey: '',

      // The overview's last choice: with the tiles drawn by hand (`manualTiles`), held.
      lastOverview: null as QuadtreeSelection | null,
      // The budget's last fit (`fitTileBudget`): its step, and the tiles held and in all.
      budget: { step: 0, held: 0, used: 0, over: false },
      // How the view chose last (see the frame loop), for a click's account of a tile.
      choice: null as {
        perUnit: (distance: number) => number;
        cellLimit: ((distance: number) => number) | null;
        info: (key: number) => QuadtreeTileInfo | undefined;
      } | null,
      // The tile last clicked, and the stats last told (see `onStats`).
      picked: undefined as SceneryReliefTilePick | undefined,
      stats: null as SceneryReliefTileStats | null,
      // What the tiles were last chosen for (see the frame loop): nothing changed, nothing to do.
      chosen: {
        key: '',
        pins: null as readonly [number, number, number, number][] | null,
        streaming: null as unknown,
        handed: null as unknown,
        // the camera's pose then, how far it may turn before choosing again, its height over
        // the ground then (a move over it counts as a turn), when, and the tiles in then
        position: new Vector3(),
        quaternion: new Quaternion(),
        turn: 0,
        height: 1,
        at: -Infinity,
        changes: -1,
      },
      // The tiles in when the swaps were last committed.
      committed: -1,
      // What the hub was last told, told again as the blends move on.
      published: null as Parameters<SceneryReliefHub['publish']>[1],
      // Per instance of the see-through draw, the instance of the tiles' it copies.
      inStage: [] as number[],
      // The view chosen for: the camera's, wider by CHOICE_FRUSTUM_MARGIN.
      projection: new Matrix4(),
      // The last choice, kept while the camera stays within it.
      last: null as {
        selection: QuadtreeSelection;
        overviewSelection: QuadtreeSelection | null;
        prefetching: boolean;
        wanted: TileWant[];
        pinning: ReturnType<typeof reliefPinning>;
      } | null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its duration and timeout are set each frame
  }, [globe]);
  const tiles = geometry.getAttribute('reliefTile') as InstancedBufferAttribute;
  const chis = geometry.getAttribute(
    'reliefTileChi',
  ) as InstancedBufferAttribute;
  const froms = geometry.getAttribute(
    'reliefTileFrom',
  ) as InstancedBufferAttribute;
  const blends = geometry.getAttribute(
    'reliefTileBlend',
  ) as InstancedBufferAttribute;
  const edges = geometry.getAttribute(
    'reliefTileEdges',
  ) as InstancedBufferAttribute;

  useFrame(({ camera, size, viewport }) => {
    const { streamer, slotOf } = streaming;
    // Placed by latitude and longitude: nothing without the map the scene is in.
    if (!globe.frame) {
      geometry.instanceCount = 0;
      subset.instanceCount = 0;
      hub?.publish(hubOwner, null);
      return;
    }
    // The camera: where it is over the Earth, and its altitude over the globe.
    const eye = globe.geographic(camera.position, view.eye);
    const altitude = globe.altitude(camera.position);
    const y = level + altitude;
    // Controls move the camera before this runs but leave its matrices to the render: last
    // frame's frustum culls the tiles a quick turn or zoom-out brings in at the edges.
    camera.updateMatrixWorld();

    // The ground under the camera, from the finest tile in there, whether drawn or not:
    // the one under a camera looking level is out of view. On its triangles, so a camera
    // just over the ground drawn is never taken to be in it. The camera site's while it is
    // wanted (`cameraGround`): worked out once a frame for all that asks.
    let ground: number | null;
    let under: boolean;
    if (cameraGround) {
      const site = cameraSite.get(camera);
      ground = site.ground;
      under = site.underground;
    } else {
      const height = streaming.heightAt(eye.longitude, eye.latitude);
      ground = height === null ? null : level + height;
      under = ground !== null && y < ground;
    }
    // Under it — in the void, or in rock above the sea's own seabed — the relief is the
    // void's lid: its undersides are drawn instead of its tops. Without a sky, nothing is:
    // what lies under the ground is seen unhindered. The camera site's answer while it is
    // wanted, the one the sky takes too (`buried`, `trench`).
    for (const [mesh, shows] of [
      [aboveSeeThroughMesh, !under],
      [belowSeeThroughMesh, under],
    ] as const) {
      if (mesh.current) mesh.current.visible = visible && shows;
    }
    for (const [meshes, shows] of [
      [aboveMeshes, !under],
      [wireMeshes, !under],
      [belowMeshes, under],
    ] as const) {
      for (const mesh of meshes)
        if (mesh.current) mesh.current.visible = visible && shows;
    }
    // Not drawn (hidden, or its sky's background off): nothing chosen or loaded. The tiles in
    // stay in, and what was handed out — the hub's tiles, the grounds — stands until it is
    // drawn again, when the key below has changed and it chooses afresh.
    if (!visible) return;

    // No farther than can be seen: past the horizon of what hides the ground beyond it — the
    // sea where it is water, else the deepest ground in (a dry sea's seabed is seen far past
    // the sea's own horizon) — the highest ground's own, and the disc's flat sea, over which
    // a view runs on level. Without a sky there is no water.
    const wet = scenery?.seaWater ?? false;
    const floor = wet ? 0 : streaming.reached.lowest;
    let seen = reach;
    let horizon = Infinity;
    if (globe.enabled) {
      const R = globe.radius;
      const over = altitude - floor;
      horizon =
        globe.discRadius +
        Math.sqrt(2 * R * Math.max(over, 0) + over * over) +
        Math.sqrt(2 * R * Math.max(streaming.reached.highest - floor, 0));
      seen = Math.min(reach, horizon);
    }
    // The ground in view reaches past the tiles: with a sky, the overview draws it.
    overviewState.beyond = !!scenery && horizon > reach;
    // Where the overview starts, as a share of the tiles' reach: nearer over a dry sea. The
    // near tiles ease toward its rules, past half their reach (`reliefChoiceRules`).
    overviewState.handover = wet
      ? OVERVIEW_HANDOVER_MIN
      : OVERVIEW_HANDOVER_MIN_DRY;

    // Over the ground handed out, which must meet what is drawn exactly.
    const overHanded = (key: number) => {
      if (handed.length === 0) return false;
      const [a, b, width] = geoTileSquare(key);
      return handed.some(
        ({ square: [a0, b0, a1, b1] }) =>
          a < a1 && b < b1 && a + width > a0 && b + width > b0,
      );
    };
    // Seen from over it, the hollow's open opening peels the ground away (relief-fragment): a
    // tile wholly inside is never seen. From under the ground it is the lid, seen as any.
    // Per tile while the globe and the opening hold.
    const opening = scenery?.hollowOpen ? scenery.hollowRadius : 0;
    const wander = scenery?.hollowRimWander ?? 0;
    const holdsKey = `${globe.version},${opening},${wander}`;
    if (view.hollowHoldsKey !== holdsKey) {
      view.hollowHoldsKey = holdsKey;
      view.hollowHolds.clear();
    }
    const inOpening = (key: number) => {
      if (opening <= 0) return false;
      let inside = view.hollowHolds.get(key);
      if (inside === undefined) {
        inside = sceneryHollowHoldsTile(globe, opening, wander, key);
        view.hollowHolds.set(key, inside);
      }
      return inside;
    };

    // Where the tiles lie: on the globe by their latitudes and longitudes.
    view.layout.globe = globe;
    view.layout.eye = camera.position;
    view.layout.altitude = altitude;
    view.layout.seen = seen;
    view.layout.level = level;
    view.layout.floor = floor;
    const layout = view.tiles;

    // Nothing moved, nothing came in or went, nothing asked for changed: the tiles chosen,
    // their instances and the grounds handed out stand. A view held still costs nothing
    // here once the swaps' blends are done (GeoPolygons does the same). A camera that stays
    // within the view chosen for (CHOICE_FRUSTUM_MARGIN) keeps the choice.
    const pinnedNow = pinnedSquares();
    // The see-through regions, where they lie now (a switch of the anchor moves them): every
    // frame, a handful of matrices, into the uniforms the materials share.
    setReliefRegions(
      material.uniforms,
      regions,
      [camera.position.x, camera.position.z],
      view.regions.boxes,
    );
    const regionKey = `${view.regions.boxes.map(box => box.join(',')).join(';')}|${globe.version}`;
    // By hand: none chosen, the set kept; off, the view chooses again.
    if (!manualTiles) manual.current.tiles = null;
    const manualSet = manual.current.tiles;
    const chosenKey = `${camera.projectionMatrix.elements.join(',')}|${size.width}x${size.height}x${viewport.dpr}|${pixelError}|${cellPixels}|${transition}|${settleTimeout}|${under}|${globe.version}|${groundsKey}|${groundLive}|${visible}|${!!seeThroughMaterial}|${seeAll}|${regionKey}|${wet}|${!!scenery}|${opening}|${manualTiles ? manual.current.version : -1}`;
    const chosen = view.chosen;
    const now = performance.now();
    const changes = streaming.resident.changes;
    const choose =
      !view.last ||
      chosenKey !== chosen.key ||
      pinnedNow !== chosen.pins ||
      streaming !== chosen.streaming ||
      handed !== chosen.handed ||
      camera.quaternion.angleTo(chosen.quaternion) +
        camera.position.distanceTo(chosen.position) / chosen.height >
        chosen.turn ||
      (changes !== chosen.changes && now - chosen.at >= CHOICE_ARRIVALS_MS);
    // Between the commits' changes (`changesAt`), with nothing chosen or come in anew, only the
    // swaps' blends move on: those instances' `blends` are written again, nothing else.
    const commits = view.commits;
    if (!choose && changes === view.committed && now < commits.changesAt) {
      if (!commits.active) return;
      const blendArray = blends.array as Float32Array;
      const { blending, keys: shownKeys, count } = view.display;
      for (const i of blending)
        blendArray[i] = commits.blendOf(shownKeys[i], now);
      if (count > 0) {
        blends.clearUpdateRanges();
        blends.addUpdateRange(0, count);
        blends.needsUpdate = true;
      }
      for (let p = 1; p < patches.length; p++) {
        const n = view.display.patchCount[p];
        if (n === 0) continue;
        const start = view.display.patchStart[p];
        const to = patches[p].getAttribute(
          'reliefTileBlend',
        ) as InstancedBufferAttribute;
        (to.array as Float32Array).set(blendArray.subarray(start, start + n));
        to.clearUpdateRanges();
        to.addUpdateRange(0, n);
        to.needsUpdate = true;
      }
      if (view.inStage.length > 0) {
        const to = subset.getAttribute(
          'reliefTileBlend',
        ) as InstancedBufferAttribute;
        const into = to.array as Float32Array;
        view.inStage.forEach((i, at) => (into[at] = blendArray[i]));
        to.clearUpdateRanges();
        to.addUpdateRange(0, view.inStage.length);
        to.needsUpdate = true;
      }
      hub?.publish(hubOwner, view.published);
      return;
    }
    view.committed = changes;

    const perUnit = pixelsPerUnit(camera, size.height * viewport.dpr);
    const overview = view.overview;
    let selection: QuadtreeSelection;
    let overviewSelection: QuadtreeSelection | null;
    let prefetching = true;
    let wanted: TileWant[];
    let pinning: ReturnType<typeof reliefPinning>;
    if (choose) {
      chosen.key = chosenKey;
      chosen.pins = pinnedNow;
      chosen.streaming = streaming;
      chosen.handed = handed;
      chosen.at = now;
      chosen.changes = changes;
      chosen.position.copy(camera.position);
      chosen.quaternion.copy(camera.quaternion);
      chosen.height = Math.max(Math.abs(y - (ground ?? level)), 1);
      // Chosen for a view wider than the camera's: a perspective one by the margin, and it may
      // turn and move until an edge of its own reaches that view's. Any other chooses as it
      // turns or moves at all.
      const projection = view.projection.copy(camera.projectionMatrix);
      const p = projection.elements;
      const perspective = p[15] === 0;
      chosen.turn = 0;
      if (perspective) {
        const widen = 1 + CHOICE_FRUSTUM_MARGIN;
        chosen.turn = Math.min(
          Math.atan(widen / p[0]) - Math.atan(1 / p[0]),
          Math.atan(widen / p[5]) - Math.atan(1 / p[5]),
        );
        p[0] /= widen;
        p[5] /= widen;
      }
      view.matrix.multiplyMatrices(projection, camera.matrixWorldInverse);
      setFrustumFromMatrix(view.frustum, view.matrix, camera);
      // One frame's inputs to the choice (`chooseReliefTiles`): the near tiles, the overview
      // past their reach while ground lies there, the pinned, within the budget — what is shown
      // (and blended from), pinned and never let go stays.
      const keep = new Set<number>(view.commits.keep);
      for (const key of streamer.keys())
        if (tileDepth(key) <= streamer.keptDepth) keep.add(key);
      const choiceInput: ReliefChoiceInput = {
        y,
        perUnit,
        seen,
        reach,
        horizon,
        level,
        wet,
        under,
        pixelError,
        cellPixels,
        detail,
        layout,
        neighbours: geoTileNeighbours,
        tile: key =>
          (slotOf.get(key) ?? -1) >= 0 ? streamer.get(key) : undefined,
        resident: key => streamer.get(key),
        hidden: key => !under && inOpening(key) && !overHanded(key),
        handed: handed.map(({ square }) => square),
        pinned: pinnedNow,
        overview:
          overviewState.beyond && visible
            ? {
                prepare: lowest => {
                  overview.frustum.copy(view.frustum);
                  overview.frustum.planes[4].set(NO_PLANE_NORMAL, 1);
                  overview.layout.globe = globe;
                  overview.layout.eye = camera.position;
                  overview.layout.altitude = altitude;
                  overview.layout.seen = horizon;
                  overview.layout.level = level;
                  overview.layout.floor = floor;
                  overview.reach =
                    reach *
                    Math.max(
                      Math.max(altitude, 1) / (Math.max(altitude, 1) - lowest),
                      overviewState.handover,
                    );
                  return overview.tiles;
                },
              }
            : null,
        history: {
          split: streaming.split,
          overviewSplit: streaming.overviewSplit,
          overviewLowest: overview.lowest,
          overviewPixels: overview.pixels,
        },
        budget: { capacity: Math.floor(slots * STREAM_SHARE), keep },
      };

      if (manualSet) {
        selection = manualReliefSelection(
          manualSet,
          key => (slotOf.get(key) ?? -1) >= 0,
        );
        pinning = reliefPinning(choiceInput);
        // By hand, as it last chose: its tiles kept in, none wanted.
        overviewSelection = view.lastOverview && {
          ...view.lastOverview,
          want: [],
        };
        wanted = pinning ? [...pinning.want] : [];
        view.budget = { step: 0, held: 0, used: 0, over: false };
        // How it chose, for a click's account of a tile: as the view would, by hand too.
        view.choice = {
          perUnit,
          ...reliefChoiceRules(choiceInput, overviewState.beyond),
        };
        overviewState.lowest = overviewState.beyond ? overview.lowest : 0;
        for (const key of selection.draw)
          overviewState.lowest = Math.min(
            overviewState.lowest,
            streamer.get(key)?.min ?? 0,
          );
        for (const fill of selection.fills)
          overviewState.lowest = Math.min(
            overviewState.lowest,
            streamer.get(fill.source)?.min ?? 0,
          );
        if (!overviewSelection) {
          overview.lowest = 0;
          view.lastOverview = null;
        }
      } else {
        const choice = chooseReliefTiles(choiceInput);
        selection = choice.near;
        overviewSelection = choice.overview;
        prefetching = choice.prefetching;
        wanted = choice.want;
        pinning = choice.pinning;
        view.budget = choice.budget;
        view.choice = {
          perUnit,
          info: choice.info,
          cellLimit: choice.cellLimit,
        };
        overviewState.lowest = choice.lowest;
        streaming.split = selection.split;
        if (overviewSelection) {
          streaming.overviewSplit = overviewSelection.split;
          overview.pixels = choice.overviewPixels;
          overview.lowest = choice.overviewLowest;
          view.lastOverview = overviewSelection;
        } else {
          overview.lowest = 0;
          view.lastOverview = null;
        }
        // Set just now: what the view chose is drawn by hand from here on.
        if (manualTiles) {
          manual.current.tiles = new Set([
            ...selection.draw,
            ...selection.fills.map(({ key }) => key),
          ]);
          manual.current.version++;
        }
      }
      view.last = {
        selection,
        overviewSelection,
        prefetching,
        wanted,
        pinning,
      };
    } else {
      ({ selection, overviewSelection, prefetching, wanted, pinning } =
        view.last!);
    }
    // The overview's index over the region its tiles cover, built again only when they
    // change; tiles deeper than the region allows (the last choice's, past its attempts)
    // stand in for by their ancestors, in as a tile is split only once in.
    const indexOverview = (draw: number[]) => {
      const { bounds, depth } = reliefOverviewRegion(draw);
      const keys = new Set<number>();
      for (let key of draw) {
        while (tileDepth(key) > depth) key = tileParent(key);
        keys.add(key);
      }
      const squares: HeightFieldTile[] = [];
      let indexed = '';
      for (const key of keys) {
        const slot = slotOf.get(key) ?? -1;
        if (slot < 0) continue;
        const [minX, minZ, width] = geoTileSquare(key);
        squares.push({ minX, minZ, width, slot });
        indexed += `${key}:${slot},`;
      }
      if (indexed === overview.indexed) return;
      overview.indexed = indexed;
      // Two more for the region's ends, aligned to the entries.
      overviewAtlas.set(squares, bounds, RELIEF_OVERVIEW_MAX_ENTRIES + 2);
    };
    // Over the ground handed out, which must meet what is drawn exactly: no soft swaps, and
    // no edges blended toward a parent.
    const onHanded = handed.length > 0 ? overHanded : undefined;
    // What is shown changes a region at a time, once the choice there has settled: the
    // levels the choice passes through as tiles come in are never shown. Each swap blends
    // from what it replaces; neighbours are shown no more than a level apart. Over the ground
    // handed out, as chosen at once, which must meet what is drawn exactly.
    commits.duration = transition;
    commits.settleTimeout = settleTimeout;
    const drawnTiles = commits.update(selection, now, {
      isIn: key => (slotOf.get(key) ?? -1) >= 0,
      neighbours: geoTileNeighbours,
      fixed: onHanded,
    });
    // What the budget let it ask for: the pinned first, the overview's in a lane of their own
    // (they load beside the tiles', not after them).
    streamer.update(
      [
        ...selection.draw,
        ...selection.split,
        ...(prefetching ? selection.prefetched : []),
        ...(pinning ? pinning.keep : []),
        ...commits.keep,
        ...(overviewSelection
          ? [...overviewSelection.draw, ...overviewSelection.split]
          : []),
      ],
      wanted,
    );
    if (overviewSelection) indexOverview(overviewSelection.draw);
    if (streaming.resident.pinnedIn) {
      streaming.resident.pinnedIn = false;
      setSamplerVersion(version => version + 1);
    }
    if (loadingRef.current) {
      const report = reliefLoading(
        wanted,
        key => (slotOf.get(key) ?? -1) >= 0,
        key => streamer.pending(key),
        streaming.awaited,
      );
      const told = `${report.settled}|${report.loading}|${report.queued}`;
      if (told !== loadingTold.current) {
        loadingTold.current = told;
        loadingRef.current(report);
      }
    }

    // The regions drawn again see-through (`seeThrough`): their tiles are drawn with the full
    // patch, which that draw's own patch is.
    const regionsSeeThrough = !!seeThroughMaterial && !seeAll;
    if (regionsSeeThrough && view.regions.squaresKey !== regionKey) {
      view.regions.squaresKey = regionKey;
      view.regions.squares = view.regions.boxes.map(box =>
        geoSquareOver(globe, box),
      );
    }
    const overRegions = regionsSeeThrough
      ? (key: number) => {
          const [a, b, width] = geoTileSquare(key);
          return view.regions.squares.some(
            ([s0, t0, s1, t1]) =>
              a < s1 && b < t1 && a + width > s0 && b + width > t0,
          );
        }
      : undefined;
    const array = tiles.array as Float32Array;
    const chiArray = chis.array as Float32Array;
    const fromArray = froms.array as Float32Array;
    const blendArray = blends.array as Float32Array;
    const edgeArray = edges.array as Float32Array;
    // Each tile shown as an instance. Seen from over it, the hollow's open opening peels the
    // ground away (relief-fragment): the tiles wholly inside it go last and are not drawn,
    // which spares their vertices and their pixels, each of which would only be discarded.
    // Still told to the hub: what lies on the relief takes its ground from them. From under
    // the ground they are the lid.
    const display = reliefTileDisplay(
      {
        shown: drawnTiles,
        tile: key => streamer.get(key),
        slot: key => slotOf.get(key) ?? -1,
        hidden: scenery?.hollowOpen && !under ? inOpening : undefined,
        fixed: onHanded,
        neighbour: geoTileNeighbour,
        place: (key, into, at, chiInto, chiAt) =>
          geoTileOffsets(globe, key, into, at, chiInto, chiAt),
        maxTiles: SCENERY_RELIEF_MAX_TILES,
        // Each with the coarsest patch whose triangles stay within the limit, as seen from here.
        perUnit: (key, tile) =>
          perUnit(layout.distance(key, level + tile.min, level + tile.max)),
        pixelError,
        full: overRegions,
      },
      {
        tiles: array,
        chis: chiArray,
        froms: fromArray,
        blends: blendArray,
        edges: edgeArray,
      },
      view.display,
    );
    const { count, keys: drawnKeys } = display;
    // The full patch draws its range of the instances; the others take theirs.
    geometry.instanceCount = display.patchCount[0];
    for (let p = 1; p < patches.length; p++) {
      const patch = patches[p];
      const start = display.patchStart[p];
      const n = display.patchCount[p];
      patch.instanceCount = n;
      if (n === 0) continue;
      for (const name of SCENERY_RELIEF_TILE_ATTRIBUTES) {
        const to = patch.getAttribute(name) as InstancedBufferAttribute;
        const from = geometry.getAttribute(name) as InstancedBufferAttribute;
        const step = to.itemSize;
        (to.array as Float32Array).set(
          (from.array as Float32Array).subarray(
            step * start,
            step * (start + n),
          ),
        );
        to.clearUpdateRanges();
        to.addUpdateRange(0, step * n);
        to.needsUpdate = true;
      }
    }
    // What lies on the relief (a draped GeoTileLayer) meets these tiles, as drawn now. With
    // none drawn — past the far plane — still told: the ground in (heightAt), the overview's
    // tiles too, is what lies on it there stands on.
    view.published = visible
      ? {
          heights: textures.heights,
          cells: textures.cells,
          detail: textures.detail,
          keys: drawnKeys,
          tiles: array,
          froms: fromArray,
          blends: blendArray,
          edges: edgeArray,
          lowest: streaming.reached.lowest,
          highest: streaming.reached.highest,
          floor,
          rangeAt: streaming.rangeAt,
          heightAt: streaming.heightAt,
          tileAt: streaming.tileAt,
          resident: streaming.resident.changes,
        }
      : null;
    hub?.publish(hubOwner, view.published);
    // ⚠️ An empty update range uploads the whole array's tail instead.
    if (count > 0) {
      for (const [attribute, itemSize] of [
        [tiles, 4],
        [chis, 3],
        [froms, 4],
        [blends, 1],
        [edges, 2],
      ] as const) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, itemSize * count);
        attribute.needsUpdate = true;
      }
    }

    // The tiles that touch any region, again, for the see-through draw: each once.
    let inStage = 0;
    const stageOf = view.inStage;
    stageOf.length = 0;
    if (regionsSeeThrough) {
      const squares = view.regions.squares;
      const into = SCENERY_RELIEF_TILE_ATTRIBUTES.map(name => {
        const attribute = subset.getAttribute(name) as InstancedBufferAttribute;
        const from = geometry.getAttribute(name) as InstancedBufferAttribute;
        return {
          attribute,
          step: attribute.itemSize,
          to: attribute.array as Float32Array,
          from: from.array as Float32Array,
        };
      });
      for (let i = 0; i < count; i++) {
        const [a, b, width] = geoTileSquare(drawnKeys[i]);
        const over = squares.some(
          ([s0, t0, s1, t1]) =>
            a < s1 && b < t1 && a + width > s0 && b + width > t0,
        );
        if (!over) continue;
        for (const { step, to, from } of into)
          to.set(from.subarray(step * i, step * (i + 1)), step * inStage);
        stageOf.push(i);
        inStage++;
      }
      if (inStage > 0) {
        for (const { attribute, step } of into) {
          attribute.clearUpdateRanges();
          attribute.addUpdateRange(0, step * inStage);
          attribute.needsUpdate = true;
        }
      }
    }
    subset.instanceCount = inStage;

    // The ground handed out over each region: the tiles there, in their squares scaled to
    // metres about the region's middle (the warp's coordinates), the warp from the world's
    // X/Z fitted when the region or the globe changes.
    for (const handout of handed) {
      const globeKey = `${globe.version}`;
      if (handout.globeKey !== globeKey) {
        handout.globeKey = globeKey;
        handout.square = geoSquareOver(globe, handout.bounds);
        const [a0, b0, a1, b1] = handout.square;
        handout.origin = [(a0 + a1) / 2, (b0 + b1) / 2];
        handout.scale = (Math.PI / 180) * globe.radius;
        geoWarp(
          globe,
          handout.bounds,
          handout.origin[0],
          -handout.origin[1],
          handout.scale,
          handout.warp,
        );
        handout.indexed = '';
      }
      const [a0, b0, a1, b1] = handout.square;
      const [oa, ob] = handout.origin;
      const k = handout.scale;
      const scaled = (key: number): [number, number, number] => {
        const [a, b, width] = geoTileSquare(key);
        return [(a - oa) * k, (b - ob) * k, width * k];
      };
      // Out of view, the finest tile in: a face in view may stand on ground that is not.
      const finestAt = (
        qa: number,
        qb: number,
      ): SceneryReliefTileGroundTile | undefined => {
        const longitude = oa + qa / k;
        const latitude = -(ob + qb / k);
        for (let depth = RELIEF_MAX_DEPTH; depth >= 0; depth--) {
          const key = geoTileKeyAt(depth, longitude, latitude);
          const tile = streamer.get(key);
          const slot = slotOf.get(key);
          if (!tile || slot === undefined || slot < 0) continue;
          const [minX, minZ, width] = scaled(key);
          return { square: { minX, minZ, width, slot }, tile };
        }
        return undefined;
      };
      // Indexed again only when the tiles drawn there, or those in, change.
      const there: SceneryReliefTileGroundTile[] = [];
      let indexed = `${streaming.resident.changes}`;
      // What is drawn there (`reliefTileDisplay`), which the ground must meet: the tiles drawn
      // from their own data first, then what the fills there are drawn from — the first
      // indexed over a square wins, so a fill's source answers only where no tile of its own
      // does. A source counts only for its fills there: beside the ground handed out, its
      // other squares wait to swap as theirs, and a fill's source may reach into it.
      const over = (key: number) => {
        const [a, b, width] = geoTileSquare(key);
        return a < a1 && b < b1 && a + width > a0 && b + width > b0;
      };
      const own: number[] = [];
      const sources = new Set<number>();
      display.data.forEach((data, key) => {
        if (!over(key)) return;
        if (data === key) own.push(key);
        else sources.add(data);
      });
      for (const key of [...own, ...sources]) {
        const tile = streamer.get(key);
        const slot = slotOf.get(key);
        if (!tile || slot === undefined || slot < 0) continue;
        const [minX, minZ, w] = scaled(key);
        there.push({ square: { minX, minZ, width: w, slot }, tile });
        indexed += `,${key}`;
      }
      if (indexed !== handout.indexed) {
        handout.indexed = indexed;
        handout.clip.set(
          there,
          [(a0 - oa) * k, (b0 - ob) * k, (a1 - oa) * k, (b1 - ob) * k],
          level,
          handout.warp,
          finestAt,
        );
      }
      handout.clip.setLive(groundLive && visible);
    }

    const streamed = streamer.stats;
    view.stats = {
      drawn: count,
      triangles: display.patchCount.reduce(
        (sum, n, p) => sum + n * patchTriangles(RELIEF_PATCH_STEPS[p]),
        0,
      ),
      leaves: display.leaves,
      coarse: display.coarse,
      missing: display.missing,
      unbalanced: selection.unbalanced.length,
      budgetUsed: view.budget.used,
      budgetCapacity: Math.floor(slots * STREAM_SHARE),
      budgetStep: view.budget.step,
      slotless: [...slotOf.values()].filter(slot => slot < 0).length,
      depth: display.deepest,
      cell:
        ((180 / 2 ** display.deepest / textures.cells) *
          Math.PI *
          globe.radius) /
        180,
      resident: streamed.resident,
      loading: streamed.loading,
      queued: streamed.queued,
      bytes: streamed.bytes,
      picked: view.picked,
    };
  });

  // Report on rendered frames, even when the tile choice above is cached.
  useFrame(() => {
    if (!stats.current || !view.stats || frame.current++ % STATS_EVERY !== 0)
      return;
    const streamed = streaming.streamer.stats;
    view.stats = {
      ...view.stats,
      resident: streamed.resident,
      loading: streamed.loading,
      queued: streamed.queued,
      bytes: streamed.bytes,
      picked: view.picked,
    };
    stats.current(view.stats);
  });

  // Clicks on the canvas, while a debug view or the tiles drawn by hand are on: Alt+click
  // accounts for the tile drawn under the pointer in the console; by hand, Ctrl+click draws it
  // finer and Ctrl+right-click coarser. A drag is the camera's.
  const get = useThree(state => state.get);
  const pick = useRef<(event: MouseEvent, action: TileClick) => void>(() => {});
  useEffect(() => {
    // The tile `key` drawn: what it is, what its data says, and whether the view's choice
    // splits it (as `selectQuadtreeTiles` does, before its hysteresis, finer regions and
    // balance).
    const reliefTileAccount = (key: number) => {
      const { streamer, slotOf } = streaming;
      const data = view.display.data.get(key) ?? key;
      const tile = streamer.get(data);
      const names = source.layers.map(layer => layer.id);
      const nameOf = (index: number) => names[index] ?? `layer ${index}`;
      // Its own nodes by the layer that gave each.
      const given = new Map<string, number>();
      if (tile) {
        const n = tile.cells + 3;
        for (let v = 1; v <= tile.cells + 1; v++) {
          for (let u = 1; u <= tile.cells + 1; u++) {
            const id = tile.layers[v * n + u];
            const name = id === 0 ? 'base' : nameOf(id - 1);
            given.set(name, (given.get(name) ?? 0) + 1);
          }
        }
      }
      const layers = [...given].sort((a, b) => b[1] - a[1]);
      const depth = tileDepth(key);
      const stateOf = (at: number) => {
        const held = streamer.get(at);
        if (held) return held.leaf ? 'in, a leaf' : 'in';
        return streamer.pending(at) ?? 'not in';
      };

      let splits = false;
      let why: string;
      let verdict: Record<string, unknown> | null = null;
      const choice = view.choice;
      const known = data === key ? choice?.info(key) : undefined;
      if (data !== key) {
        why = `not in (${stateOf(key)}): drawn from ${data}, depth ${tileDepth(data)}, meanwhile`;
      } else if (!known || !choice) {
        why = 'not in';
      } else {
        const distance = view.tiles.distance(key, known.minY, known.maxY);
        const scale = choice.perUnit(distance);
        const errorPixels = known.error * scale;
        const cellMetres = view.tiles.width(key) / RELIEF_TILE_CELLS;
        const cellShown = cellMetres * scale;
        const cellLimit = choice.cellLimit?.(distance) ?? null;
        const sloped =
          !!known.rough ||
          known.error > (RELIEF_CELL_MIN_SLOPE * cellMetres) / 2;
        const byError = errorPixels > pixelError;
        const byCells =
          cellLimit !== null &&
          !known.sharp &&
          !known.leaf &&
          sloped &&
          cellShown > cellLimit;
        const hidden = known.leaf && !tile?.leaf;
        splits = depth < RELIEF_MAX_DEPTH && (byError || byCells);
        why =
          depth >= RELIEF_MAX_DEPTH
            ? 'the deepest level'
            : hidden
              ? 'inside the open hollow, seen from over it'
              : byError
                ? `its error shows ${errorPixels.toFixed(1)} px, over ${pixelError}${known.leaf ? ' (a leaf: split by its error alone)' : ''}`
                : byCells
                  ? `its cells span ${cellShown.toFixed(1)} px, over ${cellLimit!.toFixed(1)}`
                  : `under both limits: error ${errorPixels.toFixed(2)} px of ${pixelError}, cells ${cellShown.toFixed(1)} px of ${cellLimit === null ? 'none (from below)' : cellLimit.toFixed(1)}${known.leaf ? ', a leaf: no layer under it is finer than its cells, nor crosses the sea there too coarse for them, the cell limit does not apply' : known.sharp ? ', sharp: its own nodes hold all the data, the cell limit does not apply' : sloped || cellLimit === null ? '' : ', flat: the cell limit does not apply'}`;
        verdict = {
          distance,
          pixelsPerMetre: scale,
          errorPixels,
          pixelError,
          cellMetres,
          cellPixels: cellShown,
          cellLimit,
          rough: known.rough,
          sharp: known.sharp,
          sloped,
        };
      }

      const [, column, row] = tileAddress(key);
      const [west, north, span] = geoTileRegion(key);
      const reads = (tile?.reads ?? []).map(read => ({
        layer: nameOf(read.layer),
        level: read.level,
        spacing: Math.round(read.spacing),
        across: Number(read.across.toFixed(3)),
        finer: read.finer,
        coast: read.coast,
        low: Math.round(read.low),
        high: Math.round(read.high),
        gave: read.gave,
        whole: read.whole,
      }));
      const summary: SceneryReliefTilePick = {
        key,
        depth,
        cell:
          ((180 / 2 ** depth / RELIEF_TILE_CELLS) * Math.PI * globe.radius) /
          180,
        leaf: tile?.leaf ?? false,
        edge: tile?.edge ?? false,
        layers: layers.map(([name]) => name),
        splits,
        why,
      };
      const details = {
        key,
        depth,
        column,
        row,
        degrees: { west, north, south: north - span, east: west + span },
        cellMetres: summary.cell,
        state:
          data === key
            ? `drawn, slot ${slotOf.get(key) ?? -1}`
            : `filled from ${data}`,
        manual: manual.current.tiles !== null,
        splitLastChoice: streaming.split.has(key),
        data: tile && {
          key: data,
          leaf: tile.leaf,
          edge: tile.edge,
          error: tile.error,
          min: tile.min,
          max: tile.max,
        },
        nodesByLayer: Object.fromEntries(layers),
        verdict,
        parent:
          depth > 0 ? `${tileParent(key)}: ${stateOf(tileParent(key))}` : null,
        children: tileChildren(key).map(child => `${child}: ${stateOf(child)}`),
      };
      return { summary, details, reads };
    };
    pick.current = (event, action) => {
      if (!globe.frame) return;
      const { streamer } = streaming;
      const { camera } = get();
      const rect = gl.domElement.getBoundingClientRect();
      const direction = new Vector3(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((event.clientY - rect.top) / rect.height) * 2,
        0.5,
      )
        .unproject(camera)
        .sub(camera.position)
        .normalize();
      // The tile drawn over a point, and the ground there as it is drawn.
      const there = { latitude: 0, longitude: 0 };
      const drawnAt = (longitude: number, latitude: number) => {
        for (let depth = RELIEF_MAX_DEPTH; depth >= 0; depth--) {
          const square = geoTileKeyAt(depth, longitude, latitude);
          if (view.display.data.has(square)) return square;
        }
        return null;
      };
      const distance = reliefRayDistance(
        camera.position,
        direction,
        camera.far,
        at => {
          const { longitude, latitude } = globe.geographic(at, there);
          const square = drawnAt(longitude, latitude);
          const tile =
            square === null
              ? undefined
              : streamer.get(view.display.data.get(square)!);
          return tile
            ? globe.altitude(at) -
                geoReliefTileHeightAt(tile, longitude, latitude, true)
            : null;
        },
      );
      if (distance === null) {
        console.info('GeoRelief: no tile drawn under the pointer');
        return;
      }
      const hit = globe.geographic(
        camera.position.clone().addScaledVector(direction, distance),
        there,
      );
      const key = drawnAt(hit.longitude, hit.latitude);
      if (key === null) return;
      const account = reliefTileAccount(key);
      if (action !== 'inspect') {
        const manualKeys = manual.current.tiles;
        const changed =
          !!manualKeys &&
          (action === 'finer'
            ? manualReliefFiner(manualKeys, key, RELIEF_MAX_DEPTH)
            : manualReliefCoarser(manualKeys, key));
        if (!changed) {
          console.info(
            `GeoRelief: tile ${key} (depth ${tileDepth(key)}) cannot be drawn ${action}`,
          );
          return;
        }
        manual.current.version++;
      }
      const verb =
        action === 'inspect'
          ? 'tile'
          : action === 'finer'
            ? 'drawn finer:'
            : 'drawn coarser:';
      console.groupCollapsed(
        `GeoRelief ${verb} ${key}, depth ${account.summary.depth}, ${account.summary.leaf ? 'a leaf' : 'not a leaf'}; ${account.summary.splits ? 'splits' : 'not split'}: ${account.summary.why}`,
      );
      console.log(account.details);
      if (account.reads.length) console.table(account.reads);
      console.groupEnd();
      view.picked = account.summary;
      if (stats.current && view.stats)
        stats.current({ ...view.stats, picked: account.summary });
    };
  });
  const clicks = !!debug || manualTiles;
  useEffect(() => {
    if (!clicks) return;
    const element = gl.domElement;
    let down: { x: number; y: number; button: number } | null = null;
    const onDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY, button: event.button };
    };
    const onUp = (event: PointerEvent) => {
      const pressed = down;
      down = null;
      if (
        !pressed ||
        pressed.button !== event.button ||
        Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 4
      )
        return;
      const action: TileClick | null =
        event.altKey && !event.ctrlKey
          ? 'inspect'
          : event.ctrlKey && !event.altKey && manualTiles
            ? event.button === 0
              ? 'finer'
              : event.button === 2
                ? 'coarser'
                : null
            : null;
      if (action) pick.current(event, action);
    };
    // By hand a Ctrl+right-click is a click, not the page's menu.
    const onMenu = (event: MouseEvent) => {
      if (event.ctrlKey && manualTiles) event.preventDefault();
    };
    element.addEventListener('pointerdown', onDown);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('contextmenu', onMenu);
    return () => {
      element.removeEventListener('pointerdown', onDown);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('contextmenu', onMenu);
    };
  }, [gl, clicks, manualTiles]);

  // Shown each frame: the tops from above the ground, the undersides from under it; and
  // past the tiles' reach, the overview. With a sky, each draw sets its camera's uniforms.
  const beforeDraw = scenery ? scenery.onBeforeDraw : NO_DRAW_HOOK;
  const aboveMaterial =
    seeAll && seeThroughMaterial ? seeThroughMaterial : material;
  return (
    <>
      {scenery && (
        <SceneryStageReliefOverview
          scenery={scenery}
          atlas={overviewAtlas}
          told={overviewState}
          base={source.base}
          looks={looks}
          reach={reach}
          definesKey={definesKey}
          sceneryOrder={sceneryOrder}
          visible={visible}
          trackCompile={trackCompile}
        />
      )}
      {patches.map((patch, p) => (
        <mesh
          key={patch.uuid}
          ref={aboveMeshes[p]}
          geometry={patch}
          material={aboveMaterial}
          frustumCulled={false}
          visible={false}
          onBeforeRender={beforeDraw}
        />
      ))}
      {wireMaterial &&
        patches.map((patch, p) => (
          <mesh
            key={patch.uuid}
            ref={wireMeshes[p]}
            geometry={patch}
            material={wireMaterial}
            frustumCulled={false}
            visible={false}
            onBeforeRender={beforeDraw}
          />
        ))}
      {belowMaterial &&
        patches.map((patch, p) => (
          <mesh
            key={patch.uuid}
            ref={belowMeshes[p]}
            geometry={patch}
            material={belowMaterial}
            frustumCulled={false}
            visible={false}
            onBeforeRender={beforeDraw}
          />
        ))}
      {seeThroughMaterial && !seeAll && (
        <mesh
          ref={aboveSeeThroughMesh}
          geometry={subset}
          material={seeThroughMaterial}
          frustumCulled={false}
          visible={false}
          onBeforeRender={beforeDraw}
        />
      )}
      {belowSeeThroughMaterial && (
        <mesh
          ref={belowSeeThroughMesh}
          geometry={subset}
          material={belowSeeThroughMaterial}
          frustumCulled={false}
          visible={false}
          onBeforeRender={beforeDraw}
        />
      )}
    </>
  );
};
