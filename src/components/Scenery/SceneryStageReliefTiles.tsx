import { useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  selectPinnedTiles,
  selectQuadtreeTiles,
} from '../../sdk/tiles/quadtree';
import { fitTileBudget } from '../../sdk/tiles/tile-budget';
import {
  GEO_TILE_ROOT_SPAN,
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
  geoTileWidth,
  GeoTileView,
} from '../../sdk/tiles/geo-tile-globe';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileNearestIn,
  tileParent,
} from '../../sdk/tiles/tile-keys';
import { tileCoarserEdges, TILE_EDGE_SIDES } from '../../sdk/tiles/tile-edges';
import { TileStreamer, type TileWant } from '../../sdk/tiles/tile-streamer';
import {
  tileOffsetIn,
  type TileTransitionDraw,
} from '../../sdk/tiles/tile-transitions';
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
// Triangles a tile draws: its grid, and its skirts.
const TILE_TRIANGLES = 2 * RELIEF_TILE_CELLS ** 2 + 8 * RELIEF_TILE_CELLS;
// The deepest tile: about 1 m cells north–south (geographic tiles, 180° / 2^19 / 32).
const MAX_DEPTH = 19;
// A tile blending from nothing: `reliefTileFrom` with no source's slot.
const NO_SOURCE = [0, 0, 1, -1];
// The slope a tile's surface may stray from the ground's before its cells' size on screen
// splits it too: about 0.6°. Flat seabed is shaded alike at any depth.
const CELL_MIN_SLOPE = 0.01;
// Over the ground handed out (`onGround`), the most a tile's error may show on screen:
// a gap between a face and the ground is then never seen.
const GROUND_PIXEL_ERROR = 0.5;
// Frames between reports.
const STATS_EVERY = 15;
// What a click on a tile does (see the clicks after the frame loop).
type TileClick = 'inspect' | 'finer' | 'coarser';
// The deepest tile the overview past the tiles' reach draws: 180° / 2^14 / 32, about 38 m
// cells north–south. A wide region is drawn coarser (see OVERVIEW_MAX_ENTRIES).
const OVERVIEW_MAX_DEPTH = 14;
// The most a cell of the overview's may span on screen, in pixels: it is coloured, lit and
// its coast drawn per pixel from the tiles' heights, so they must be about as fine as the
// pixels — the tiles', drawn as geometry and lit from filtered normals, need not be.
const OVERVIEW_CELL_PIXELS = 2;
// The steps the budget goes coarser by, in turn, until what is held and asked for fits the
// streamer's (`fitTileBudget`): first nothing fetched ahead, then the overview's cells larger
// on screen (by half, three times), then the near tiles no longer eased toward its rules,
// then their limits larger (by half, three times). The near tiles go last: they never go
// without for the overview.
const BUDGET_STEPS: readonly {
  prefetch: boolean;
  overview: number;
  easing: boolean;
  near: number;
}[] = [
  { prefetch: true, overview: 1, easing: true, near: 1 },
  { prefetch: false, overview: 1, easing: true, near: 1 },
  { prefetch: false, overview: 1.5, easing: true, near: 1 },
  { prefetch: false, overview: 2.25, easing: true, near: 1 },
  { prefetch: false, overview: 3.375, easing: true, near: 1 },
  { prefetch: false, overview: 3.375, easing: false, near: 1 },
  { prefetch: false, overview: 3.375, easing: false, near: 1.5 },
  { prefetch: false, overview: 3.375, easing: false, near: 2.25 },
  { prefetch: false, overview: 3.375, easing: false, near: 3.375 },
];
// The streamer's lane the overview's tiles load in (`TileWant.lane`), beside the tiles'.
const OVERVIEW_LANE = 1;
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
// The most entries along a side of the overview's index (`SceneryReliefAtlas`): tiles no
// narrower than an entry are drawn deeper than this allows over a wide region, so a region
// that would need more is drawn from coarser tiles. 512 x 512 entries are 4 MB.
const OVERVIEW_MAX_ENTRIES = 512;
// A frustum plane every point lies in front of: the overview's frustum has no far plane.
const NO_PLANE_NORMAL = new Vector3();
// A draw's hook without a sky: the plain relief reads none of the camera's globe uniforms.
const NO_DRAW_HOOK = () => {};

// The region the overview's tiles cover (min X, min Z, max X, max Z in `geoTileSquare`'s
// coordinates), and the deepest tile its index holds over it: no narrower than an entry of
// at most OVERVIEW_MAX_ENTRIES along a side.
function overviewRegion(draw: number[]) {
  let west = Infinity;
  let north = Infinity;
  let east = -Infinity;
  let south = -Infinity;
  for (const key of draw) {
    const [a, b, width] = geoTileSquare(key);
    west = Math.min(west, a);
    north = Math.min(north, b);
    east = Math.max(east, a + width);
    south = Math.max(south, b + width);
  }
  const extent = Math.max(east - west, south - north);
  const depth =
    extent > 0 && Number.isFinite(extent)
      ? Math.max(
          Math.min(
            OVERVIEW_MAX_DEPTH,
            Math.floor(
              Math.log2((OVERVIEW_MAX_ENTRIES * GEO_TILE_ROOT_SPAN) / extent),
            ),
          ),
          0,
        )
      : OVERVIEW_MAX_DEPTH;
  return {
    bounds: [west, north, east, south] as [number, number, number, number],
    depth,
  };
}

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
  const geometry = useMemo(
    () => createSceneryReliefTilePatch(RELIEF_TILE_CELLS),
    [],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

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
  const aboveMesh = useRef<Mesh>(null);
  const aboveSeeThroughMesh = useRef<Mesh>(null);
  const belowMesh = useRef<Mesh>(null);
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
      for (let depth = MAX_DEPTH; depth >= 0; depth--) {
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
        for (let depth = MAX_DEPTH; depth >= 0; depth--) {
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
      /** the cells' most pixels it last chose by (OVERVIEW_CELL_PIXELS, coarser over its share): the tiles take it toward their reach */
      pixels: number;
      tiles: QuadtreeLayout;
      /** what its index was last built from */
      indexed: string;
    } = {
      frustum: overviewFrustum,
      layout: overviewLayout,
      reach: 0,
      lowest: 0,
      pixels: OVERVIEW_CELL_PIXELS,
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
      // The tiles drawn, in the order of their instances.
      drawnKeys: [] as number[],
      // Per tile drawn, how deep the data drawn over it is (a fill's, its source's).
      drawnDepth: new Map<number, number>(),
      // The tiles in the order of their instances while the hollow is open: those it peels
      // wholly away last, past the draw (see the frame loop), and which those are, per tile
      // while the globe and the hollow's radius hold.
      hollowOrder: [] as TileTransitionDraw[],
      hollowCut: [] as TileTransitionDraw[],
      hollowHolds: new Map<number, boolean>(),
      hollowHoldsKey: '',
      // The fills chosen this frame: each tile not in, and the ancestor it is drawn from.
      fillSource: new Map<number, number>(),
      // Per tile drawn, the tile whose data is drawn over it (a fill's, its source): what a
      // click finds the ground and the tile under the pointer by.
      drawnData: new Map<number, number>(),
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
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- its duration and timeout are set each frame
  }, [globe]);
  const tiles = geometry.getAttribute('reliefTile') as InstancedBufferAttribute;
  const chis = geometry.getAttribute(
    'reliefTileChi',
  ) as InstancedBufferAttribute;
  const skirts = geometry.getAttribute(
    'reliefTileSkirt',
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
    view.matrix.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    setFrustumFromMatrix(view.frustum, view.matrix, camera);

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
      [aboveMesh, !under],
      [aboveSeeThroughMesh, !under],
      [belowMesh, under],
      [belowSeeThroughMesh, under],
    ] as const) {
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
    // Toward their reach, where the overview takes over, the tiles take its rules, eased in
    // from half the reach: cells as fine on screen as its (as it last chose them), and every
    // tile split by them where it colours by height — with the water off, or above the sea —
    // so the two meet at the same detail. Nearer, as before. Not where the budget cannot hold
    // it (`BUDGET_STEPS`, below).
    overviewState.handover = wet
      ? OVERVIEW_HANDOVER_MIN
      : OVERVIEW_HANDOVER_MIN_DRY;
    let easing = overviewState.beyond;
    const towardOverview = (distance: number) =>
      easing ? Math.min(Math.max((2 * distance) / reach - 1, 0), 1) : 0;
    // The overview's limit is on the tiles' own nodes, theirs on their patches' cells.
    const finest = Math.min(view.overview.pixels * detail, cellPixels);
    const tileCellPixels = (distance: number) =>
      cellPixels * (finest / cellPixels) ** towardOverview(distance);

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

    const info = (key: number) => {
      const tile = streamer.get(key);
      const slot = slotOf.get(key);
      if (!tile || slot === undefined || slot < 0) return undefined;
      const hidden = !under && inOpening(key) && !overHanded(key);
      return {
        // Never seen inside the open opening from over it: no finer tiles loaded there, as if
        // none lay under it and it matched its data, but over the ground handed out. What is
        // pinned is held apart.
        error: hidden ? 0 : tile.error,
        minY: level + tile.min,
        maxY: level + tile.max,
        leaf: tile.leaf || hidden,
        // Its own nodes hold all the data under it: its cells' size does not split it.
        sharp: tile.sharp ?? tile.leaf,
        // Across the coast, land and sea are shaded apart however flat the tile; and across
        // where a finer layer ends, or over one between its nodes.
        rough: tile.edge || (tile.min < 0 && tile.max > 0),
      };
    };
    // The tiles' own choice: rough as the overview's toward their reach (above).
    const toward = (key: number, known: QuadtreeTileInfo | undefined) => {
      if (
        known &&
        !known.rough &&
        (!wet || known.maxY > level) &&
        towardOverview(view.tiles.distance(key, known.minY, known.maxY)) > 0
      )
        known.rough = true;
      return known;
    };
    const tilesInfo = (key: number) => toward(key, info(key));
    // Where the tiles lie: on the globe by their latitudes and longitudes. Their lowest
    // reaches a skirt lower.
    view.layout.globe = globe;
    view.layout.eye = camera.position;
    view.layout.altitude = altitude;
    view.layout.seen = seen;
    view.layout.level = level;
    view.layout.floor = floor;
    const layout = view.tiles;

    // Nothing moved, nothing came in or went, nothing asked for changed: the tiles chosen,
    // their instances and the grounds handed out stand. A view held still costs nothing
    // here once the swaps' blends are done (GeoPolygons does the same).
    const e = view.matrix.elements;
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
    const chosenKey = `${e.join(',')}|${size.width}x${size.height}x${viewport.dpr}|${streaming.resident.changes}|${y}|${seen}|${pixelError}|${cellPixels}|${transition}|${settleTimeout}|${under}|${globe.version}|${groundsKey}|${groundLive}|${visible}|${!!seeThroughMaterial}|${seeAll}|${regionKey}|${wet}|${!!scenery}|${opening}|${manualTiles ? manual.current.version : -1}`;
    if (
      chosenKey === view.chosen.key &&
      pinnedNow === view.chosen.pins &&
      streaming === view.chosen.streaming &&
      handed === view.chosen.handed &&
      !view.commits.active
    )
      return;
    view.chosen.key = chosenKey;
    view.chosen.pins = pinnedNow;
    view.chosen.streaming = streaming;
    view.chosen.handed = handed;

    const perUnit = pixelsPerUnit(camera, size.height * viewport.dpr);
    // The tiles' own choice, eased toward the overview or not, its limits `scale` times
    // coarser (the budget's steps, below); each asked once a frame.
    const nearChoices = new Map<string, QuadtreeSelection>();
    const chooseNear = (ease: boolean, scale: number) => {
      const key = `${ease}|${scale}`;
      let chosen = nearChoices.get(key);
      if (chosen) return chosen;
      // `towardOverview` and `tilesInfo` read it.
      easing = ease;
      chosen = selectQuadtreeTiles({
        eye: [0, y, 0],
        reach: seen,
        pixelsPerUnit: perUnit,
        pixelError: pixelError * scale,
        // Under the ground the tiles' tops face away: their shading is not seen.
        cellPixels: under
          ? undefined
          : {
              cells: RELIEF_TILE_CELLS,
              pixels: ease
                ? (distance: number) => tileCellPixels(distance) * scale
                : cellPixels * scale,
              minSlope: CELL_MIN_SLOPE,
            },
        maxDepth: MAX_DEPTH,
        info: tilesInfo,
        split: streaming.split,
        // Over the ground handed out, what ends at it never stands off it visibly.
        finer: handed.map(({ square }) => ({
          bounds: square,
          pixelError: GROUND_PIXEL_ERROR,
        })),
        layout,
        // After a zoom-out, finer tiles in stay drawn; the squares still loading are filled
        // from the nearest tile in over them. The level a zoom-out goes to next is fetched
        // ahead, last: drawn in the meantime over what turns into view.
        fill: true,
        prefetch: true,
        // No tile more than a level coarser than one touching it: each blends its edges
        // toward its parent where a coarser one touches it (reliefTileEdges), and so meets it.
        balance: geoTileNeighbours,
      });
      nearChoices.set(key, chosen);
      return chosen;
    };

    // The deepest ground in view, metres over the sea (0 or below): of the tiles drawn (a fill
    // by its source) and the overview's as it last chose them, where a view past the reach can
    // meet ground. Where the overview hands over follows it. Not of every tile in
    // (`reached.lowest`, the hub's): a coarse one in holds an ocean's deepest, and with the dry
    // floor the overview then started as near as it may wherever the sea was dry (135 more
    // tiles at 2 km over the North Sea, for nothing seen; 2026-11-19).
    const overview = view.overview;
    const lowestOf = (near: QuadtreeSelection) => {
      let lowest = overviewState.beyond ? overview.lowest : 0;
      for (const key of near.draw)
        lowest = Math.min(lowest, streamer.get(key)?.min ?? 0);
      for (const fill of near.fills)
        lowest = Math.min(lowest, streamer.get(fill.source)?.min ?? 0);
      return lowest;
    };
    // Past the tiles' reach, while the ground in view lies farther: the overview's tiles, by
    // the same rules, out to the horizon, its cells `coarser` times larger on screen (the
    // budget's steps), and no deeper than its index allows over the region it covers (chosen
    // again in the same frame where it would be).
    const overviewChoices = new Map<
      QuadtreeSelection,
      Map<number, QuadtreeSelection>
    >();
    const chooseOverview = (near: QuadtreeSelection, coarser: number) => {
      let byFactor = overviewChoices.get(near);
      if (!byFactor) overviewChoices.set(near, (byFactor = new Map()));
      const known = byFactor.get(coarser);
      if (known) return known;
      const lowest = lowestOf(near);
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
      // Land is coloured by its height per pixel, and with the water off so is the seabed:
      // their cells split by their size on screen however flat. Under the water only a
      // slope's shading would show — and the water hides it.
      const overviewInfo = (key: number) => {
        const tile = info(key);
        if (!tile) return undefined;
        tile.rough ||= !wet || tile.maxY > level;
        return tile;
      };
      const pixels = OVERVIEW_CELL_PIXELS * coarser;
      let maxDepth = OVERVIEW_MAX_DEPTH;
      let chosen: QuadtreeSelection;
      for (let attempt = 0; ; attempt++) {
        chosen = selectQuadtreeTiles({
          eye: [0, y, 0],
          reach: horizon,
          pixelsPerUnit: perUnit,
          pixelError,
          // Read per pixel from the tiles' own nodes, which its limit is on.
          cellPixels: under
            ? undefined
            : {
                cells: RELIEF_TILE_CELLS * detail,
                pixels,
                minSlope: CELL_MIN_SLOPE,
              },
          maxDepth,
          info: overviewInfo,
          split: streaming.overviewSplit,
          layout: overview.tiles,
        });
        if (attempt > 0) break;
        const allowed = overviewRegion(chosen.draw).depth;
        const deepest = Math.max(
          0,
          ...chosen.draw.map(key => tileDepth(key)),
          ...chosen.want.map(({ key }) => tileDepth(key)),
        );
        if (deepest <= allowed) break;
        maxDepth = allowed;
      }
      byFactor.set(coarser, chosen);
      return chosen;
    };

    // What is pinned is held in down to the finest, whatever the view.
    const pinning =
      pinnedNow.length > 0
        ? selectPinnedTiles({
            squares: pinnedNow,
            info: key => {
              const tile = streamer.get(key);
              return tile ? { leaf: tile.leaf } : undefined;
            },
            maxDepth: MAX_DEPTH,
            layout,
          })
        : null;

    let selection: QuadtreeSelection;
    let overviewSelection: QuadtreeSelection | null = null;
    let prefetching = true;
    let wanted: TileWant[];
    const overviewWanted = overviewState.beyond && visible;
    if (manualSet) {
      selection = manualReliefSelection(
        manualSet,
        key => (slotOf.get(key) ?? -1) >= 0,
      );
      easing = overviewState.beyond;
      // By hand, as it last chose: its tiles kept in, none wanted.
      overviewSelection = view.lastOverview && {
        ...view.lastOverview,
        want: [],
      };
      wanted = pinning ? [...pinning.want] : [];
      view.budget = { step: 0, held: 0, used: 0, over: false };
    } else {
      // The budget: what is shown (and blended from) and pinned stays; with it, what the near
      // tiles and the overview hold and ask for must fit the streamer's budget, or each goes
      // coarser in turn (BUDGET_STEPS). From the first step every frame: a pose has one choice
      // whatever came before it. Until 2026-12-02 the overview went coarser alone, against a
      // share of its own, and the near tiles were chosen again without easing past theirs:
      // nothing bounded the two, and at `detail` 4 over steep ground the tiles came in with no
      // texture slot left to draw them from.
      const keep = new Set<number>(view.commits.keep);
      if (pinning) for (const key of pinning.keep) keep.add(key);
      for (const key of streamer.keys())
        if (tileDepth(key) <= streamer.keptDepth) keep.add(key);
      const fit = fitTileBudget({
        capacity: Math.floor(slots * STREAM_SHARE),
        keep,
        steps: BUDGET_STEPS.length - 1,
        choose: step => {
          const {
            prefetch,
            overview: coarser,
            easing: ease,
            near,
          } = BUDGET_STEPS[step];
          const chosen = chooseNear(ease && overviewState.beyond, near);
          const beyond = overviewWanted
            ? chooseOverview(chosen, coarser)
            : null;
          const held: number[] = [...chosen.draw, ...chosen.split];
          if (prefetch) held.push(...chosen.prefetched);
          if (beyond) held.push(...beyond.draw, ...beyond.split);
          // Pinned first, then the near tiles', then the overview's: kept in that order
          // where not all fit.
          const want: TileWant[] = pinning ? [...pinning.want] : [];
          for (const entry of [...chosen.want].sort(
            (a, b) => b.priority - a.priority,
          ))
            if (prefetch || entry.priority >= 0) want.push(entry);
          if (beyond)
            for (const { key, priority } of [...beyond.want].sort(
              (a, b) => b.priority - a.priority,
            ))
              want.push({ key, priority, lane: OVERVIEW_LANE });
          return { held, want, near: chosen, beyond, prefetch, ease, coarser };
        },
      });
      selection = fit.choice.near;
      overviewSelection = fit.choice.beyond;
      prefetching = fit.choice.prefetch;
      easing = fit.choice.ease && overviewState.beyond;
      wanted = fit.want;
      view.budget = {
        step: fit.step,
        held: fit.held,
        used: fit.used,
        over: fit.over,
      };
      streaming.split = selection.split;
      if (overviewSelection) {
        streaming.overviewSplit = overviewSelection.split;
        overview.pixels = OVERVIEW_CELL_PIXELS * fit.choice.coarser;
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
    // How it chose, for a click's account of a tile: as the view would, by hand too.
    view.choice = {
      perUnit,
      cellLimit: under ? null : easing ? tileCellPixels : () => cellPixels,
      info: tilesInfo,
    };
    overviewState.lowest = lowestOf(selection);
    if (overviewSelection && !manualSet) {
      overview.lowest = 0;
      for (const key of overviewSelection.draw)
        overview.lowest = Math.min(
          overview.lowest,
          streamer.get(key)?.min ?? 0,
        );
      view.lastOverview = overviewSelection;
    } else if (!overviewSelection) {
      overview.lowest = 0;
      view.lastOverview = null;
    }
    // The overview's index over the region its tiles cover, built again only when they
    // change; tiles deeper than the region allows (the last choice's, past its attempts)
    // stand in for by their ancestors, in as a tile is split only once in.
    const indexOverview = (draw: number[]) => {
      const { bounds, depth } = overviewRegion(draw);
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
      overviewAtlas.set(squares, bounds, OVERVIEW_MAX_ENTRIES + 2);
    };
    const fillSource = view.fillSource;
    fillSource.clear();
    for (const fill of selection.fills) fillSource.set(fill.key, fill.source);
    // Over the ground handed out, which must meet what is drawn exactly: no soft swaps, and
    // no edges blended toward a parent.
    const onHanded = handed.length > 0 ? overHanded : undefined;
    // What is shown changes a region at a time, once the choice there has settled: the
    // levels the choice passes through as tiles come in are never shown. Each swap blends
    // from what it replaces; neighbours are shown no more than a level apart. Over the ground
    // handed out, as chosen at once, which must meet what is drawn exactly.
    const commits = view.commits;
    commits.duration = transition;
    commits.settleTimeout = settleTimeout;
    const drawnTiles = commits.update(selection, performance.now(), {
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
      // What a progress display waits for: the tiles wanted with nothing drawn in their place
      // (neither they nor a tile above them in), prefetches aside. A tile under one that is in
      // only sharpens what is drawn: moving about ground already loaded waits for none. Until
      // 2026-11-18 every tile loaded counted, and each move showed a run. One counts as
      // settled once something there is in; one no longer wanted, or back without a tile, is
      // let go uncounted.
      const awaited = streaming.awaited;
      const isIn = (key: number) => (slotOf.get(key) ?? -1) >= 0;
      const holes = new Set<number>();
      for (const { key, priority } of wanted)
        if (priority >= 0 && tileNearestIn(key, isIn) === null) holes.add(key);
      for (const key of awaited.keys) {
        if (tileNearestIn(key, isIn) !== null) {
          awaited.keys.delete(key);
          awaited.settled++;
        } else if (!holes.has(key)) awaited.keys.delete(key);
      }
      let loading = 0;
      let queued = 0;
      for (const key of holes) {
        const state = streamer.pending(key);
        if (state === null) {
          awaited.keys.delete(key);
          continue;
        }
        awaited.keys.add(key);
        if (state === 'loading') loading++;
        else queued++;
      }
      const settled = awaited.settled;
      const told = `${settled}|${loading}|${queued}`;
      if (told !== loadingTold.current) {
        loadingTold.current = told;
        loadingRef.current({ settled, loading, queued });
      }
    }

    const array = tiles.array as Float32Array;
    const chiArray = chis.array as Float32Array;
    const drops = skirts.array as Float32Array;
    const fromArray = froms.array as Float32Array;
    const blendArray = blends.array as Float32Array;
    const edgeArray = edges.array as Float32Array;
    const drawnKeys = view.drawnKeys;
    drawnKeys.length = 0;
    const drawnData = view.drawnData;
    drawnData.clear();
    // How deep the data drawn over each tile is: what its neighbours' edges meet.
    const drawnDepth = view.drawnDepth;
    drawnDepth.clear();
    let coarse = 0;
    for (const { key, proxy } of drawnTiles) {
      const data = proxy ?? key;
      if ((slotOf.get(data) ?? -1) >= 0 && streamer.get(data)) {
        drawnDepth.set(key, tileDepth(data));
        if (tileDepth(key) - tileDepth(data) >= 2) coarse++;
      }
    }
    const depthOf = (key: number) => drawnDepth.get(key);
    // Seen from over it, the hollow's open opening peels the ground away (relief-fragment):
    // the tiles wholly inside it go last and are not drawn, which spares their vertices and
    // their pixels, each of which would only be discarded. Still told to the hub: what lies
    // on the relief takes its ground from them. From under the ground they are the lid.
    let order = drawnTiles;
    let kept = drawnTiles.length;
    if (scenery?.hollowOpen && !under) {
      order = view.hollowOrder;
      const cut = view.hollowCut;
      order.length = 0;
      cut.length = 0;
      for (const tile of drawnTiles)
        (inOpening(tile.key) ? cut : order).push(tile);
      kept = order.length;
      for (const tile of cut) order.push(tile);
    }
    let count = 0;
    let drawn = -1;
    let deepest = 0;
    let leaves = 0;
    for (let at = 0; at < order.length; at++) {
      if (at === kept) drawn = count;
      const { key, from, blend, proxy } = order[at];
      if (count >= SCENERY_RELIEF_MAX_TILES) break;
      // A fill: its own square, all of it drawn from the ancestor in its place.
      const data = proxy ?? key;
      const tile = streamer.get(data);
      const slot = slotOf.get(data);
      if (!tile || slot === undefined || slot < 0) continue;
      const depth = tileDepth(key);
      deepest = Math.max(deepest, tileDepth(data));
      if (proxy === undefined && tile.leaf) leaves++;
      geoTileOffsets(globe, key, array, 4 * count, chiArray, 3 * count);
      // Its depth, + 0.5 where its data says it is a leaf: only the debug view reads it.
      array[4 * count + 2] = depth + (tile.leaf ? 0.5 : 0);
      array[4 * count + 3] = slot;
      // Deep enough to close the crack to a neighbour a level coarser.
      const parent =
        proxy === undefined && depth > 0
          ? streamer.get(tileParent(key))
          : undefined;
      drops[count] =
        Math.max(tile.error, parent?.error ?? 0) +
        (geoTileWidth(globe, key) / RELIEF_TILE_CELLS) * 0.05;
      const blendSource = proxy ?? from;
      const fromSlot =
        blendSource === null ? -1 : (slotOf.get(blendSource) ?? -1);
      if (fromSlot >= 0) {
        fromArray.set(tileOffsetIn(key, blendSource!), 4 * count);
        fromArray[4 * count + 3] = fromSlot;
        // Blending from a coarser tile, its skirt drops as deep as that tile's error.
        drops[count] = Math.max(
          drops[count],
          streamer.get(blendSource!)?.error ?? 0,
        );
      } else {
        fromArray.set(NO_SOURCE, 4 * count);
      }
      blendArray[count] = proxy !== undefined ? 0 : fromSlot >= 0 ? blend : 1;
      // Toward the edges and corners a coarser tile touches, its parent's surface, which
      // meets that tile (tileCoarserEdges). Not a fill's, drawn from its parent already,
      // nor over the ground handed out.
      const parentSlot =
        proxy === undefined && depth > 0 && !onHanded?.(key)
          ? (slotOf.get(tileParent(key)) ?? -1)
          : -1;
      const mask =
        parentSlot >= 0
          ? tileCoarserEdges(key, depth, depthOf, geoTileNeighbour)
          : 0;
      edgeArray[2 * count] = mask;
      edgeArray[2 * count + 1] = mask & TILE_EDGE_SIDES ? parentSlot : -1;
      drawnKeys.push(key);
      drawnData.set(key, data);
      count++;
    }
    geometry.instanceCount = drawn < 0 ? count : drawn;
    // What lies on the relief (a draped GeoTileLayer) meets these tiles, as drawn now. With
    // none drawn — past the far plane — still told: the ground in (heightAt), the overview's
    // tiles too, is what lies on it there stands on.
    hub?.publish(
      hubOwner,
      visible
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
        : null,
    );
    // ⚠️ An empty update range uploads the whole array's tail instead.
    if (count > 0) {
      for (const [attribute, itemSize] of [
        [tiles, 4],
        [chis, 3],
        [skirts, 1],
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
    if (seeThroughMaterial && !seeAll) {
      if (view.regions.squaresKey !== regionKey) {
        view.regions.squaresKey = regionKey;
        view.regions.squares = view.regions.boxes.map(box =>
          geoSquareOver(globe, box),
        );
      }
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
        for (let depth = MAX_DEPTH; depth >= 0; depth--) {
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
      // The tiles drawn first, then what the fills there are drawn from: the first indexed
      // over a square wins, so a fill's source answers only where no drawn tile does.
      const sources = [...new Set(fillSource.values())];
      for (const key of [...selection.draw, ...sources]) {
        const [a, b, width] = geoTileSquare(key);
        if (a >= a1 || b >= b1 || a + width <= a0 || b + width <= b0) continue;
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
      triangles: count * TILE_TRIANGLES,
      leaves,
      coarse,
      unbalanced: selection.unbalanced.length,
      budgetUsed: view.budget.used,
      budgetCapacity: Math.floor(slots * STREAM_SHARE),
      budgetStep: view.budget.step,
      slotless: [...slotOf.values()].filter(slot => slot < 0).length,
      depth: deepest,
      cell:
        ((180 / 2 ** deepest / textures.cells) * Math.PI * globe.radius) / 180,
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
      const data = view.drawnData.get(key) ?? key;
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
          !!known.rough || known.error > (CELL_MIN_SLOPE * cellMetres) / 2;
        const byError = errorPixels > pixelError;
        const byCells =
          cellLimit !== null &&
          !known.sharp &&
          !known.leaf &&
          sloped &&
          cellShown > cellLimit;
        const hidden = known.leaf && !tile?.leaf;
        splits = depth < MAX_DEPTH && (byError || byCells);
        why =
          depth >= MAX_DEPTH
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
        for (let depth = MAX_DEPTH; depth >= 0; depth--) {
          const square = geoTileKeyAt(depth, longitude, latitude);
          if (view.drawnData.has(square)) return square;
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
              : streamer.get(view.drawnData.get(square)!);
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
            ? manualReliefFiner(manualKeys, key, MAX_DEPTH)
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
      <mesh
        ref={aboveMesh}
        geometry={geometry}
        material={aboveMaterial}
        frustumCulled={false}
        visible={false}
        onBeforeRender={beforeDraw}
      />
      {belowMaterial && (
        <mesh
          ref={belowMesh}
          geometry={geometry}
          material={belowMaterial}
          frustumCulled={false}
          visible={false}
          onBeforeRender={beforeDraw}
        />
      )}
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
