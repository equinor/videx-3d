import { useFrame, useThree, type RootState } from '@react-three/fiber';
import { useEffect, useId, useMemo, useRef } from 'react';
import {
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  Vector2,
  Vector3,
  type IUniform,
  type Object3D,
  type ShaderMaterial,
} from 'three';
import type { PointerEvents } from '../../events/interaction-events';
import { createLayers, LAYERS } from '../../layers/layers';
import {
  layerRevealAt,
  type LayerReveal,
  type LayerVisibility,
} from '../../sdk/layers/layer-visibility';
import type { GeoFrame } from '../../sdk/projection/geo-frame';
import {
  geoTileLayout,
  geoTileOffsets,
  geoTileWidth,
  type GeoTileView,
} from '../../sdk/tiles/geo-tile-globe';
import { QuadtreeScratch, selectQuadtreeTiles } from '../../sdk/tiles/quadtree';
import {
  composeTileOffsetsInto,
  followedTilesInto,
  tilesUnderInto,
} from '../../sdk/tiles/tile-cover';
import type { DataTileSelection } from '../../sdk/tiles/data-tile-selection';
import { tileDepth } from '../../sdk/tiles/tile-keys';
import { SquareContents } from '../../sdk/tiles/square-contents';
import {
  PublishedTileSelection,
  type TileDrawnSquare,
} from '../../sdk/tiles/tile-registry';
import type { TileStore } from '../../sdk/tiles/tile-store';
import {
  tileOffsetInto,
  TileTransitions,
} from '../../sdk/tiles/tile-transitions';
import {
  frustumPastFar,
  setFrustumFromMatrix,
} from '../../sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../../sdk/utils/lod';
import {
  useEventEmitter,
  type EventEmitterCallback,
} from '../EventEmitter/EventEmitterContext';
import { useScenery, useScenerySea } from '../Scenery/scenery-context';
import { useCameraSite } from '../../hooks/useCameraSite';
import { dataTilesViewOf } from '../Scenery/data-tiles-view';
import { ReliefChoiceGate } from '../Scenery/scenery-relief-gate';
import { useWorldRelief } from '../World/world-relief';
import {
  layerTilesName,
  RELIEF_TILES_MAIN,
  useSharedTileStore,
  useTileSelection,
  useTilesUnit,
  useWorldTiles,
} from '../World/world-tiles';
import {
  GEO_TILE_DATA_TEXELS,
  GeoTileDataMirror,
  geoTileAcrossInto,
} from './geo-tile-data-mirror';
import {
  createGeoTileMaterial,
  createGeoTilePatch,
  createGeoTileStore,
  GEO_TILE_ATTRIBUTES,
  GEO_TILE_FLAT_CELLS,
  GEO_TILE_IDENTITY,
  GEO_TILE_MAX_INSTANCES,
  GeoTileBounds,
  geoTileBytes,
  geoTileSlotOf,
  geoTilePlaceAnchor,
  geoTilePlaceInto,
  geoTileSlots,
  geoTileStoreName,
  GeoTileTextures,
  GeoTilePickingMaterial,
  type GeoTileContent,
  type GeoTileFormat,
  type GeoTilePlaceAnchor,
  type GeoTileSide,
} from './geo-tile-layer';
import {
  geoSquareSlotsOf,
  releaseGeoSquareSlots,
  retainGeoSquareSlots,
} from './geo-square-slots';
import {
  drawOverSea,
  layerShownAt,
  OVER_SEA_ORDER,
  useLayerGlobe,
} from './layer-globe';

export type {
  GeoTileContent,
  GeoTileFormat,
  GeoTileSide,
} from './geo-tile-layer';

// The choice depends on no objects beyond its settings (ReliefChoiceGate's `deps`).
const NO_DEPS: readonly unknown[] = [];
// Nothing wanted of a store: built per square, its squares are asked of its contents instead.
const NO_WANTS: { key: number; priority: number }[] = [];
const NO_SQUARES: ReadonlySet<number> = new Set();
// Slots of contents made per square in a renderer, shared by every such layer of a size and
// format: some 320 relief squares drawn and their stand-ins (at 62 texels a side in floats,
// 64 KB each: 24 MB).
const SQUARE_SLOTS = 384;
// Made per square: how many levels deeper than a square followed its content is made again, where
// it holds too much for one square (GeoTileContent's `overflow`): Natural Earth's countries over
// Europe fit at 5.6° squares, four levels under the 90° ones the overview draws from 30 000 km.
const SPLIT_LEVELS = 4;
const footAt = { latitude: 0, longitude: 0 };

// `parts[at]` set to `value`: whether it was another (or not set yet).
function settingAt(parts: unknown[], at: number, value: unknown): boolean {
  if (at < parts.length && parts[at] === value) return false;
  parts[at] = value;
  return true;
}

// A tile drawn at once, nothing blended (`perSquare`): the square `key`, drawn from tile `tile`'s
// content — its own, or (built per square) its nearest ancestor built while it builds.
type AtOnceDraw = {
  key: number;
  from: number | null;
  blend: number;
  tile: number;
};

// Each of `targets` drawn at once, into `drawn` from the draws kept in `pool`: no swap. Built per
// square (`contents`), each from what `find` gives, and only once that is in a slot.
function drawnAtOnce(
  targets: readonly number[],
  pool: AtOnceDraw[],
  drawn: AtOnceDraw[],
  contents: SquareContents<GeoTileContent> | null,
  slotIn: (key: number) => number,
): AtOnceDraw[] {
  drawn.length = 0;
  for (let i = 0; i < targets.length; i++) {
    const key = targets[i];
    const tile = contents ? contents.find(key) : key;
    if (tile < 0 || (contents && slotIn(tile) < 0)) continue;
    const draw = (pool[drawn.length] ??= {
      key: 0,
      from: null,
      blend: 1,
      tile: 0,
    });
    draw.key = key;
    draw.tile = tile;
    drawn.push(draw);
  }
  return drawn;
}

/**
 * Where a {@link GeoTileLayer}'s tiles come from.
 *
 * @group Layers
 */
export type GeoTileLayerSource = {
  /**
   * what the tiles are made from — the data, and anything else their texels depend on — with
   * `load`: in a `World`, layers whose sources have the same key, `size` and `format` share one
   * store of tiles (`TileRegistry.shareStore`), loaded once and kept within the World's budget.
   * Without, the layer's tiles are its own
   */
  key?: string;
  /**
   * texels along a tile's side, its border aside. Without `load`, how finely the layer is
   * split all the same: a tile until `size` cells of it span no more than `texelPixels`
   */
  size: number;
  /** the texels' format. Default RGBA, 8 bits, filtered */
  format?: GeoTileFormat;
  /** whether anything lies over the geographic tile `key`: tiles with nothing are neither chosen, loaded nor drawn */
  covers: (key: number) => boolean;
  /**
   * the tile `key` (see `geo-tile-keys`): on a worker (`useGenerator`), or here. Left out,
   * the layer is drawn from its shader alone — a formula of where a pixel lies, say (see
   * `GeoTileLayerShader`'s `vGeoTileWorld`): every tile chosen is drawn at once, never
   * loaded and holding no texels
   */
  load?: (key: number) => Promise<GeoTileContent>;
  /**
   * with `load`: made per geographic square, for layers worked out per pixel from their content
   * (`GeoPolygons`' vector cells). Draped on a relief and following nothing given, drawn on the
   * relief's own squares, a draw each, `load` asked for each square as it is first drawn and its
   * content kept per square (`SquareContents`), in texture slots shared with every such layer
   * of the same size and format; a square still loading is drawn from its nearest ancestor in.
   * No tiles of its own chosen, stored or swapped. Flat, its tiles are chosen as any layer's.
   * Its shader takes the derivatives it needs before any branch: drawn with `transition` 0
   */
  perSquare?: boolean;
};

/**
 * How a {@link GeoTileLayer} draws its tiles: GLSL defining
 * `vec4 geoTileSample(float slot, vec2 uv, float texelMetres)`, the premultiplied colour at
 * `uv` (0…1 east and south) across the tile in `slot`, whose texels are `texelMetres` wide
 * along a meridian. It may read the tiles through `geoTileRead(slot, uv)` (filtered),
 * `geoTileFetch(slot, uv)` (the texel under it) and `geoTileTexel(uv)` (where it lies in
 * them, the border counted), where the pixel lies in the world before the lift toward the
 * camera (`vGeoTileWorld`: on the Earth, as `globe.glsl` places it), and its own `uniforms`
 * (their objects kept: set their values). A tile and the one it blends from are both
 * sampled, so the colour must depend on nothing but the arguments, `vGeoTileWorld` and the
 * uniforms. ⚠️ Derivatives (`fwidth`) only before any branch that is not the same over a
 * tile, and, as the tile it blends from is sampled in a branch, only with `transition` 0.
 *
 * With `pick`, GLSL defining `float geoTilePick(float slot, vec2 uv, float texelMetres)` — the id
 * of what lies at `uv` (0 to the layer's `pickIds` − 1), negative for nothing — the layer
 * answers the pointer (its `onPointerEnter` and the like, inside an `EventEmitter`): what is
 * drawn there, picked on the GPU as it is drawn, the id the events' `instanceIndex`. It may use
 * what the sample does (its functions and uniforms), and is compiled only to pick.
 *
 * @group Layers
 */
export type GeoTileLayerShader = {
  /** GLSL that defines how a pixel is coloured from the tile's data. */
  sample: string;
  /** GLSL that tells which thing a pixel belongs to, for pointer events. */
  pick?: string;
  /** Uniforms of your own. */
  uniforms?: Record<string, IUniform>;
};

/**
 * What every geographic tile layer takes: where it lies, how it is seen, how its tiles are
 * chosen. See {@link GeoTileLayer}.
 *
 * @expand
 * @group Layers
 */
export type GeoTileLayerOptions = LayerVisibility & {
  /** metres over the sea's level, along up (negative below: a flat seabed's depth); draped, where no relief is drawn. Default 0, on the sea */
  height?: number;
  /**
   * lie on the relief the `World`'s `GeoRelief` draws — its seabed and its land — exactly as
   * drawn, through its swaps between levels of detail too: the relief's own draws drawn again
   * (`GeoTileDataMirror`), into the relief's overlay, which the relief composites into its own
   * colour where the overlay lies on the surface it draws (its `drape`: `DrapeOverlayOptions`).
   * With a `floor`, or revealed, drawn over the relief instead, lifted toward the camera and
   * tested against its depth. Where no relief is drawn, flat at `height`. Default false
   */
  drape?: boolean;
  /**
   * never lower than this many metres over the sea's level: draped, 0 lies on the land where
   * it is above the sea and on the sea's level over the sea. Default none
   */
  floor?: number;
  /**
   * draped: drawn only where the relief's ground lies at most this many metres over the sea's
   * level, cut per pixel (smoothed over one): 0 keeps it to the seabed, coasts and islands as the
   * relief draws them — for marine data coarser than the coast. Flat, not used. Default none
   */
  maxGround?: number;
  /**
   * inside a `Scenery` with a sea: `'fog'` is seen through the water as the seabed is,
   * dimmed with the depth and the water in front, and drawn under the sea's surface;
   * `'clear'` is drawn over everything see-through, as a map is. Outside a `Scenery`,
   * always `'clear'`. Draped on the relief (in its overlay), only for what is drawn flat: the
   * relief's `drape.water` decides for what lies on it. Default 'fog'
   */
  water?: 'fog' | 'clear';
  /**
   * flat: which of its faces are drawn: `'front'` seen from above, `'back'` from below, `'both'`
   * either. ⚠️ From above only by default: to see a layer from under it — one at a height from
   * below, one laid deeper than the ground (a reservoir's depth, say) from the subsurface — set
   * `'both'` (or `'back'`). Draped, always its front: from under the ground the relief draws its
   * lid. Default 'front'
   */
  side?: GeoTileSide;
  /**
   * with `water` 'fog' inside a `Scenery` with a sea, revealed as a map: lifted to the sea's
   * level where it lies below it, and drawn over the sea, through its surface and seabed.
   * `true` always, or by the camera's height (see `LayerReveal`)
   */
  reveal?: LayerReveal;
  /** the whole layer's. Default 1 */
  opacity?: number;
  /** drawn this far toward the camera, in world units, so the surface it lies on does not cut through (not in the relief's overlay, which needs none). Default 0.5 */
  lift?: number;
  /** and this much more per world unit from the camera. Default 0.001 */
  liftPerDistance?: number;
  /** split a tile while its texels span more than this many pixels. Lower is sharper and loads more. Default 2 */
  texelPixels?: number;
  /**
   * the coarsest a tile may be brought in to stand in while finer ones load, as its texels'
   * span in pixels: past it such tiles are not loaded at all — the layer goes straight to the
   * detail the view needs. What is drawn already stays drawn until its replacements are in,
   * however coarse it has become, so nothing goes missing while they load. A leaf tile (see
   * `GeoTileContent.leaf`) is drawn at any size. Default 4 x `texelPixels`
   */
  fallbackPixels?: number;
  /**
   * the shallowest geographic tile ever loaded or drawn: a floor on the detail, whatever
   * the view — shallower tiles are split down to it, however far (a depth-`d` tile spans
   * `180 / 2^d` degrees). Default 0
   */
  minDepth?: number;
  /**
   * ms a swap between levels of detail takes: a tile blends from the look of the one it
   * replaces (`TileTransitions`), and the layer fades in where nothing was drawn. 0 swaps at
   * once. Default 300
   */
  transition?: number;
  /** the deepest geographic tile. Default 18 (texels of about a metre, at 64 a side) */
  maxDepth?: number;
  /**
   * how far tiles are chosen: `'far'`, no farther than the camera's far plane; `'horizon'`,
   * out to the globe's horizon past it, drawn at the far plane's depth there (as `GeoTubes`
   * and `GeoSymbols` are), over the background. Draped, in the relief's overlay, it reaches the
   * horizon wherever the relief's overview draws past the far plane, following its squares or
   * choosing its own tiles; draped with no `GeoRelief` in the `World`, flat, it reaches the
   * horizon too. Default 'far'
   */
  reach?: 'far' | 'horizon';
  /**
   * in a `World`, the name of a selection of its tiles whose squares it draws, rather than
   * choosing its tiles by their texels: `'relief/main'`, the relief's (`GeoRelief`), or
   * `'layer/<id>'`, another layer's (see `id`). Each square drawn from its tiles `followLevels`
   * deeper, nearest loaded first; with `reach` 'horizon', past a short far plane the relief's
   * overview's squares too. Nothing is drawn where the selection draws nothing. Until there is
   * a selection of that name (or outside a `World`), chosen by its texels, with a warning after
   * two seconds. Default none
   */
  follow?: string;
  /** following, how many levels deeper than the squares followed its tiles are (negative: coarser). Default 0 */
  followLevels?: number;
  /**
   * in a `World`, publishes what it draws as the selection `layer/<id>` of its tiles, for
   * other layers to follow. One drawn from its shader alone, which has no store, publishes
   * nothing
   */
  id?: string;
  /** where the scene lies on the Earth, without a `World` or `Scenery` to say */
  frame?: GeoFrame;
  /**
   * the order among see-through objects drawn without an `OITRenderPass`. Default 0.5 with
   * `water` 'fog' (after the relief, before the sea's surface), else 999. Draped on the relief (in
   * its overlay), the order among the layers draped there, whatever the pipeline: higher over
   * lower, and at a tie the later mounted over the earlier (default 0). Its flat parts keep the
   * order above
   */
  renderOrder?: number;
};

/**
 * GeoTileLayer props
 * @expand
 */
export type GeoTileLayerProps = GeoTileLayerOptions &
  PointerEvents & {
    /** the tiles: a new one loads them all again. Null draws nothing */
    source: GeoTileLayerSource | null;
    /** how they are drawn: a new one makes a new material. Keep it stable (`useMemo`) */
    shader: GeoTileLayerShader;
    /** with `shader.pick`, how many ids it gives (0 to `pickIds` − 1). Default 1 */
    pickIds?: number;
    /** what the pointer events' `ref` holds */
    pickRef?: unknown;
    /**
     * @internal told what it draws, its store's tiles (a value layer's contour labels): the same
     * selection while its store is, null once gone. None drawn from its shader alone
     */
    /** Told which tiles are drawn, each time they change. */
    onSelection?: (
      drawn: {
        selection: PublishedTileSelection;
        store: TileStore<GeoTileContent>;
      } | null,
    ) => void;
  };

const LAYERS_OVERLAY = createLayers(LAYERS.OVERLAY, LAYERS.NOT_EMITTER);
const LAYERS_FOG = createLayers(LAYERS.NOT_EMITTER);
// Answering the pointer: the same, picked.
const LAYERS_OVERLAY_PICKED = createLayers(LAYERS.OVERLAY);
const LAYERS_FOG_PICKED = createLayers();
// The layers its meshes in the scene are on: seen through the sea (`scenery`) or over all, and
// picked or not.
const layersOf = (scenery: unknown, picked: boolean) =>
  scenery
    ? picked
      ? LAYERS_FOG_PICKED
      : LAYERS_FOG
    : picked
      ? LAYERS_OVERLAY_PICKED
      : LAYERS_OVERLAY;
// The most tiles in at once with something drawn on them: a layer of the tiles' texture
// each. Empty tiles hold none.
const MAX_SLOTS = 512;
// A tile blending from nothing.
const NO_SOURCE = [0, 0, 1, -1];
// No floor under a draped layer.
const NO_FLOOR = -1e9;
// Following nothing: no selection has this name.
const NO_FOLLOW = '';
// Drawing nothing, published.
const NO_DRAWN: { key: number; blend: number }[] = [];
// ms a followed selection may be missing before a warning.
const FOLLOW_WARN_MS = 2000;

// A number per source object, for the store of a source with no key: its own.
const sourceIds = new WeakMap<object, number>();
let lastSourceId = 0;
function sourceId(source: object): number {
  let id = sourceIds.get(source);
  if (id === undefined) {
    id = ++lastSourceId;
    sourceIds.set(source, id);
  }
  return id;
}

// A relief's lowest and highest ground over a geographic tile.
type RangeAt = (key: number) => [low: number, high: number] | null;

// The squares written into one draw's instanced attributes, and how many so far.
type Squares = {
  geometry: InstancedBufferGeometry;
  count: number;
  tiles: Float32Array;
  chis: Float32Array;
  uvs: Float32Array;
  froms: Float32Array;
  places: Float32Array;
  placeSpans: Float32Array;
};

function squaresInto(geometry: InstancedBufferGeometry): Squares {
  const attribute = (name: (typeof GEO_TILE_ATTRIBUTES)[number][0]) =>
    (geometry.getAttribute(name) as InstancedBufferAttribute)
      .array as Float32Array;
  return {
    geometry,
    count: 0,
    tiles: attribute('layerTile'),
    chis: attribute('layerTileChi'),
    uvs: attribute('layerTileUv'),
    froms: attribute('layerTileFrom'),
    places: attribute('layerTilePlace'),
    placeSpans: attribute('layerTilePlaceSpan'),
  };
}

// Draw the squares written: as many instances, and only the attributes' written ranges
// uploaded. Nothing to draw hides the mesh.
function squaresDrawn({ geometry, count }: Squares, mesh: Mesh | null) {
  geometry.instanceCount = count;
  if (mesh) mesh.visible = count > 0;
  if (count === 0) return;
  for (const [name, itemSize] of GEO_TILE_ATTRIBUTES) {
    const instanced = geometry.getAttribute(name) as InstancedBufferAttribute;
    instanced.clearUpdateRanges();
    instanced.addUpdateRange(0, itemSize * count);
    instanced.needsUpdate = true;
  }
}

/**
 * Anything drawn on the Earth from geographic tiles of its own: a quadtree in longitude and
 * latitude (`geo-tile-keys`), each tile's texels made by `source` — on a worker or here —
 * and coloured per pixel by `shader`. `GeoPolygons`, `GeoLines` and `GeoPoints` are this layer with
 * vector cells of their own per square (their edges and points, worked out per pixel); it takes any
 * other area data: a raster, a heat map. ⚠️ Lines or points rasterised into a tile's texels break
 * up at a grazing angle, where the texels are squeezed one way: draw them as vector cells.
 *
 * Tiles are chosen only where `source.covers` says there is something, and split until a
 * texel spans no more than `texelPixels` pixels — or, following another selection of the
 * `World`'s tiles (`follow`: the relief's, another layer's), under the squares it draws; loaded
 * as wanted, nearest first, into a store — in a `World`, shared by every layer of the same
 * source `key`, within the World's tile budget — and kept in while there is room; swapped
 * softly between levels of detail. A view held still costs nothing; nothing is drawn or loaded
 * while the layer is out of its heights (`minHeight`, `maxHeight`). A source with no `load` is
 * drawn from the shader alone, every tile at once (`GeoGraticule`'s lines, say); draped on the
 * relief and following nothing of its own, it draws on the relief's own squares, a draw each, as
 * following `relief/main` at 0 does, with no swaps (`transition` aside). A source made per square
 * (`perSquare`, `GeoPolygons`' vector cells) draws so too, its content per relief square. In a
 * `World`
 * its frame is a unit of the World's tiles, after what it reads, and with an `id` it publishes
 * what it draws (`layer/<id>`).
 *
 * Placed on the globe by latitude and longitude: inside a `Scenery`, on its globe; inside a
 * `World` alone, flat on its frame; outside both, on `frame`. Flat at `height` over the
 * sea — seen from above by default; from below too with `side` 'both' — or, with `drape`, on the
 * relief the `World`'s `GeoRelief` draws. With a `Scenery` in its `World`, nothing of it shows
 * through the Earth: what lies past the globe's horizon is left out. With `water` 'fog' inside a
 * `Scenery` it is seen through the sea as the seabed is.
 *
 * With a `shader.pick` and pointer handlers (`onPointerEnter` and the like), inside an
 * `EventEmitter`, it answers the pointer: what it draws is picked on the GPU as it is drawn —
 * flat, draped and in the relief's overlay alike — the id the shader gives the pixel the events'
 * `instanceIndex` (`pickIds` of them), their `ref` its `pickRef`.
 *
 * See [Geographic layers](/videx-3d/docs/documents/layers.html).
 *
 * @group Components
 */
// A mirror draw's row (geo-tile-data-vertex.glsl), filled anew for each.
const mirrorRow = new Float32Array(GEO_TILE_DATA_TEXELS * 4);
// A flat square's tile's place for patterns (geoTilePlaceInto), before it is split up.
const placeOf = new Float32Array(5);

/**
 * Draws area data over the Earth from tiles of your own: a function loads each tile, finer near
 * the camera, and a piece of GLSL gives each pixel its colour. The layers for areas, lines,
 * points and values are built on it; use it for raster data in a format of your own.
 */
export const GeoTileLayer = ({
  source,
  shader,
  height = 0,
  drape = false,
  floor,
  water = 'fog',
  side = 'front',
  reveal,
  opacity = 1,
  maxGround = Infinity,
  lift = 0.5,
  liftPerDistance = 0.001,
  texelPixels = 2,
  fallbackPixels,
  minDepth = 0,
  transition = 300,
  maxDepth = 18,
  reach = 'far',
  follow: followGiven,
  followLevels: followLevelsGiven = 0,
  id,
  frame,
  renderOrder,
  visible = true,
  minHeight,
  maxHeight,
  fade,
  onSelection,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  onPointerClick,
  pickIds = 1,
  pickRef,
}: GeoTileLayerProps) => {
  const gl = useThree(state => state.gl);
  const placed = useLayerGlobe(frame);
  const globe = placed?.globe ?? null;
  const scenerySea = useScenerySea();
  const cameraSite = useCameraSite();
  const scenery = water === 'fog' && scenerySea ? scenerySea.material : null;
  const worldRelief = useWorldRelief();
  // A Scenery about it (around it, or its sea in the World): the Earth hides what lies past its
  // horizon, flat squares too, where no depth does (past the far plane, in the relief's overlay).
  const sky = useScenery();
  const occluded = !!(sky || scenerySea || worldRelief?.scenery);
  // Draped on the World's data tiles, where it has them: their draws drawn again (a mirror).
  const dataTiles = useTileSelection<DataTileSelection>(RELIEF_TILES_MAIN);
  const onData = drape && !!dataTiles;
  // Lying where the relief draws (no floor, not revealed): drawn into the relief's overlay, which
  // the relief composites (DrapeOverlay), its order among the draped layers its `renderOrder`.
  const overlaid = onData && floor === undefined && !(reveal && scenery);
  // Answering the pointer: a pick in its shader, handlers, and an EventEmitter about it.
  const eventHandler = useEventEmitter();
  const pickable =
    !!shader.pick &&
    !!eventHandler &&
    !!(onPointerEnter || onPointerLeave || onPointerMove || onPointerClick);
  // Drawn from its shader alone: no texels, one placeholder slot for the sampler.
  const shaded = !!source && !source.load;
  // Made per square (`perSquare`): its content per relief square, not tiles of its own.
  const builtPerSquare = !!source?.load && !!source.perSquare;
  // Drawn from its shader alone, or made per square, and draped, following nothing of its own:
  // on the relief's own squares, a draw each, as they are — no tiles of its own to choose by
  // their texels, and nothing to swap (TileTransitions): each drawn at once. Its CPU on the
  // move is the rows written again as the relief's squares change (2026-12-15).
  const perSquare = (shaded || builtPerSquare) && onData && !followGiven;
  const squareBuilt = perSquare && builtPerSquare;
  const follow = perSquare ? RELIEF_TILES_MAIN : followGiven;
  const followLevels = perSquare ? 0 : followLevelsGiven;
  // The selection whose squares it draws, while there is one.
  const followed = useTileSelection(follow ?? NO_FOLLOW);
  const registry = useWorldTiles();
  // On the data tiles, the relief's heights where its tiles are in: how high each tile lies.
  const reliefHeights = onData
    ? (worldRelief?.heights ?? scenerySea?.reliefHeights ?? null)
    : null;
  const heightsRange = useMemo(
    () => (reliefHeights ? (key: number) => reliefHeights.rangeAt(key) : null),
    [reliefHeights],
  );
  const size = source?.size ?? 1;
  const formatKey = shaded
    ? '{"channels":1}'
    : JSON.stringify(source?.format ?? {});

  const slots = useMemo(() => {
    const context = gl.getContext() as WebGL2RenderingContext;
    return Math.min(
      MAX_SLOTS,
      context.getParameter(context.MAX_ARRAY_TEXTURE_LAYERS) as number,
    );
  }, [gl]);
  // Its tiles' store: in a World, shared by every layer of the same source key, size and format
  // (a source with no key: its own, by the source object); outside one, the layer's own, as
  // many tiles as most of its slots hold. None drawn from its shader alone.
  const load = source?.load;
  const storeName =
    source && load && !squareBuilt
      ? geoTileStoreName(
          source.key ?? `#${sourceId(source)}`,
          size,
          JSON.parse(formatKey) as GeoTileFormat,
        )
      : null;
  const createStore =
    source && load && !squareBuilt
      ? () =>
          createGeoTileStore(
            storeName!,
            { covers: source.covers, load },
            Math.floor(slots * 0.9) *
              geoTileBytes(size, JSON.parse(formatKey) as GeoTileFormat),
          )
      : null;
  const shared = useSharedTileStore(storeName, createStore);
  const store = shared?.store ?? null;
  // Its texels: the store's slots in this renderer, shared by its layers here; drawn from its
  // shader alone, one placeholder slot for the sampler.
  const fieldSlots = useMemo(
    () =>
      store
        ? geoTileSlots(
            store,
            gl,
            slots,
            size,
            JSON.parse(formatKey) as GeoTileFormat,
          )
        : null,
    [store, gl, slots, size, formatKey],
  );
  const placeholder = useMemo(
    () =>
      shaded
        ? new GeoTileTextures(1, 1, JSON.parse(formatKey) as GeoTileFormat)
        : null,
    [shaded, formatKey],
  );
  useEffect(() => () => placeholder?.dispose(), [placeholder]);
  // Made per square: its contents per relief square, and their slots in this renderer, shared
  // with every such layer of the same size and format (its own slots in them, by its contents).
  const squareContents = useMemo(
    () =>
      squareBuilt && source?.load
        ? new SquareContents<GeoTileContent>({
            key: source.key ?? `#${sourceId(source)}`,
            covers: source.covers,
            build: source.load,
            bytes: content => Math.max(content.data.byteLength, 64),
            split: content => !!content.overflow,
          })
        : null,
    [squareBuilt, source],
  );
  useEffect(() => () => squareContents?.dispose(), [squareContents]);
  const squareSlots = useMemo(
    () =>
      squareBuilt
        ? geoSquareSlotsOf(
            gl,
            Math.min(SQUARE_SLOTS, slots),
            size,
            JSON.parse(formatKey) as GeoTileFormat,
          )
        : null,
    [squareBuilt, gl, slots, size, formatKey],
  );
  useEffect(() => {
    if (!squareSlots) return;
    retainGeoSquareSlots(gl, squareSlots);
    return () => releaseGeoSquareSlots(gl, squareSlots);
  }, [gl, squareSlots]);
  useEffect(
    () => () => {
      if (squareSlots && squareContents) squareSlots.release(squareContents);
    },
    [squareSlots, squareContents],
  );
  const textures =
    placeholder ?? squareSlots?.textures ?? fieldSlots?.textures ?? null;
  // Flat: where no relief is drawn under it, and every square without `drape`.
  const geometry = useMemo(() => createGeoTilePatch(GEO_TILE_FLAT_CELLS), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const definesKey = scenery ? scenerySea?.definesKey : '';
  const material = useMemo(
    () =>
      globe && textures
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            pick: shader.pick,
            uniforms: shader.uniforms,
            cells: GEO_TILE_FLAT_CELLS,
            scenery,
            side,
          })
        : null,
    // The sky's defines are compiled in: new ones need a new material; so is its side (its OIT
    // variants are copied from it as first drawn).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, textures, shader, scenery, definesKey, side],
  );
  useEffect(() => () => material?.dispose(), [material]);
  // Draped on the data tiles: the relief's draws drawn again with this, its squares where no
  // relief is drawn flat (`material`). In the relief's overlay, nothing of the sky: the relief
  // composites it into its own colour, seen through the water and the air as it says.
  const dataMaterial = useMemo(
    () =>
      globe && textures && onData
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            pick: shader.pick,
            uniforms: shader.uniforms,
            cells: GEO_TILE_FLAT_CELLS,
            data: true,
            overlay: overlaid,
            scenery: overlaid ? null : scenery,
          })
        : null,
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, textures, shader, onData, overlaid, scenery, definesKey],
  );
  useEffect(() => () => dataMaterial?.dispose(), [dataMaterial]);
  // Drawn into the relief's overlay: its squares past the relief's draws there too, flat, which the
  // relief's overview composites past the far plane (and the sky's sea over its seabed), as it
  // composites the mirror: nothing draped drawn over the scene on its own.
  const overlayGeometry = useMemo(
    () => (overlaid ? createGeoTilePatch(GEO_TILE_FLAT_CELLS) : null),
    [overlaid],
  );
  useEffect(() => () => overlayGeometry?.dispose(), [overlayGeometry]);
  const overlayMaterial = useMemo(
    () =>
      globe && textures && overlaid
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            pick: shader.pick,
            uniforms: shader.uniforms,
            cells: GEO_TILE_FLAT_CELLS,
            overlay: true,
            scenery: null,
          })
        : null,
    [globe, textures, shader, overlaid],
  );
  useEffect(() => () => overlayMaterial?.dispose(), [overlayMaterial]);
  const overlayFlat = useMemo(() => {
    if (!overlayGeometry || !overlayMaterial) return null;
    const flatMesh = new Mesh(overlayGeometry, overlayMaterial);
    flatMesh.frustumCulled = false;
    flatMesh.visible = false;
    flatMesh.layers.enableAll();
    return { mesh: flatMesh, squares: squaresInto(overlayGeometry) };
  }, [overlayGeometry, overlayMaterial]);
  useEffect(() => {
    if (overlayFlat) overlayFlat.mesh.renderOrder = renderOrder ?? 0;
  }, [overlayFlat, renderOrder]);
  useEffect(
    () => () => {
      overlayFlat?.mesh.removeFromParent();
    },
    [overlayFlat],
  );
  const mirror = useMemo(
    () =>
      dataMaterial
        ? new GeoTileDataMirror(dataMaterial, GEO_TILE_MAX_INSTANCES)
        : null,
    [dataMaterial],
  );
  useEffect(
    () => () => {
      // Out of the relief's overlay, or the scene.
      mirror?.mesh.removeFromParent();
      mirror?.dispose();
    },
    [mirror],
  );
  useEffect(() => {
    if (!mirror) return;
    const { mesh } = mirror;
    if (overlaid) {
      // Seen by any camera the relief is drawn for; ordered among the overlay's layers.
      mesh.layers.enableAll();
      if (pickable) mesh.layers.disable(LAYERS.NOT_EMITTER);
      mesh.renderOrder = renderOrder ?? 0;
      mesh.onBeforeRender = () => {};
      return;
    }
    mesh.layers.mask = layersOf(scenery, pickable).mask;
    mesh.renderOrder = renderOrder ?? (scenery ? 0.5 : OVER_SEA_ORDER);
    // Its draws are set by the layer, never three's: the sky's camera uniforms, or nothing.
    mesh.onBeforeRender = scenery ? scenery.onBeforeDraw : () => {};
  }, [mirror, scenery, renderOrder, overlaid, pickable]);
  useEffect(() => {
    for (const m of [material, dataMaterial, overlayMaterial]) {
      if (!m) continue;
      const u = m.uniforms;
      u.uGeoTileHeight.value = height;
      u.uGeoTileFloor.value = floor ?? NO_FLOOR;
      (u.uGeoTileLift.value as Vector2).set(lift, liftPerDistance);
      u.uGeoTileOcclude.value = occluded ? 1 : 0;
    }
  }, [
    material,
    dataMaterial,
    overlayMaterial,
    height,
    floor,
    lift,
    liftPerDistance,
    occluded,
  ]);

  // How the frame reads the tiles: the store's (null drawn from its shader alone, every tile
  // in, in the placeholder slot), each tile's slot, and the tiles split last.
  const streaming = useMemo(() => {
    if (!source) return null;
    if (squareBuilt) {
      if (!squareContents || !squareSlots) return null;
      // Said once: a square refused a slot is left out of the frame.
      let full = false;
      return {
        store: null,
        own: false,
        slotIn: (key: number) => {
          const content = squareContents.get(key);
          if (!content || content.empty) return -1;
          const slot = squareSlots.slotOf(squareContents, key, content);
          if (slot < 0 && !full) {
            full = true;
            console.warn(
              `GeoTileLayer: all ${squareSlots.textures.slots} slots for contents made per square are drawn; squares are left out (too many such layers or squares at once)`,
            );
          }
          return slot;
        },
        split: new Set<number>(),
      };
    }
    if (!source.load)
      return {
        store: null,
        own: false,
        slotIn: () => 0,
        split: new Set<number>(),
      };
    if (!store || !fieldSlots) return null;
    return {
      store,
      own: shared!.own,
      slotIn: (key: number) => geoTileSlotOf(store, fieldSlots, key),
      split: new Set<number>(),
    };
  }, [
    source,
    store,
    shared,
    fieldSlots,
    squareBuilt,
    squareContents,
    squareSlots,
  ]);

  const mesh = useRef<Mesh>(null);
  const view = useMemo(() => {
    const frustum = new Frustum();
    const layout: GeoTileView = {
      // Set each frame before it is read.
      globe: globe!,
      eye: new Vector3(),
      eyeAt: { latitude: 0, longitude: 0 },
      altitude: 0,
      frustum,
      seen: 0,
      level: 0,
    };
    const tiles = geoTileLayout(layout);
    const bounds = new GeoTileBounds();
    // What this frame reads its tiles' slots through (the store, the layer's slots), each
    // tile's slot looked up once a frame (TileSlots.slotOf): the choice, the swaps and the
    // squares ask for the same tiles some thousands of times a frame. A slot taken in a frame is
    // never let go in it.
    const live = {
      streaming: null as {
        store: TileStore<GeoTileContent> | null;
        slotIn: (key: number) => number;
      } | null,
    };
    const slotsNow = new Map<number, number>();
    const slotIn = (key: number) => {
      let slot = slotsNow.get(key);
      if (slot === undefined) {
        slot = live.streaming ? live.streaming.slotIn(key) : -1;
        slotsNow.set(key, slot);
      }
      return slot;
    };
    const chosen = {
      targets: [] as number[],
      drawable: new Set<number>(),
      used: [] as number[],
      want: [] as { key: number; priority: number }[],
      // Kept between frames: the following branch's tiles and wants, the own choice's list held.
      followed: [] as number[],
      followedFound: new Set<number>(),
      // Made per square: the followed squares, those whose content holds too much as their
      // children (SquareContents.refineInto).
      refined: [] as number[],
      followedWants: [] as { key: number; priority: number }[],
      wantPool: [] as { key: number; priority: number }[],
      ownUsed: [] as number[],
      // Its own choice's: the tiles' records (`info`: a tile, a leaf, one always split) and what
      // the quadtree chooses in.
      infos: {
        inner: { error: 0, minY: 0, maxY: 0, leaf: false },
        leaf: { error: 0, minY: 0, maxY: 0, leaf: true },
        // Its content holding too much for one tile: an error that always shows, so it is split.
        overflow: { error: Infinity, minY: 0, maxY: 0, leaf: false },
      },
      quadtree: new QuadtreeScratch(),
    };
    return {
      frustum,
      matrix: new Matrix4(),
      layout,
      bounds,
      // Only where there is something; by the tiles' own bounds, kept between frames.
      tiles: {
        ...tiles,
        distance: (key: number) => bounds.distance(key, layout.eye),
        shows: (key: number) =>
          !!source?.covers(key) &&
          bounds.distance(key, layout.eye) <= layout.seen &&
          bounds.shows(key, layout.eye, frustum, layout.floor),
      },
      // What the tiles were last chosen for (ReliefChoiceGate: the settings, the tiles in, and a
      // view wider than the camera's, chosen again once it turns and moves through its margin,
      // or at most every RELIEF_CHOICE_ARRIVALS_MS as tiles come or go — a tile in is drawn that
      // much later, then blends in; until 2026-12-14 every frame the camera moved or a tile
      // came chose, some 5 ms draped). What was chosen to draw, and what to keep in or load.
      gate: new ReliefChoiceGate(1),
      // The settings chosen for, value by value, and as the gate's key: made again only as one
      // changes.
      settingsParts: [] as unknown[],
      settings: '',
      chosen,
      live,
      slotsNow,
      slotIn,
      // The swaps' questions about the tiles (TileTransitions.update), asked every frame.
      transitionTiles: {
        isIn: (key: number) => slotIn(key) >= 0,
        drawable: (key: number) => slotIn(key) >= 0 && chosen.drawable.has(key),
        isBlank: (key: number) =>
          !source?.covers(key) || !!live.streaming?.store?.get(key)?.empty,
      },
      transitions: new TileTransitions(),
      // What was drawn last, to lay on the relief again as it changes.
      drawn: [] as {
        key: number;
        from: number | null;
        blend: number;
        tile?: number;
      }[],
      // Its tiles and the tiles they blend from: their slots kept every frame, as other layers
      // of the store in this renderer may take any not used.
      slotted: [] as number[],
      // What it keeps in this frame: its choice's tiles and the swaps' sources.
      held: [] as number[],
      // The squares followed, at a choice.
      squares: [] as number[],
      // compose's: the squares of a tile over the relief's and the relief tile under each, and
      // the offsets it works out (u, v, scale each), written again for every part.
      coverSquares: [] as number[],
      coverUnders: [] as number[],
      // Drawn at once (`perSquare`): a draw a target, kept and written again.
      atOnce: [] as AtOnceDraw[],
      atOnceDrawn: [] as AtOnceDraw[],
      offsets: {
        from: [0, 0, 1],
        own: [0, 0, 1],
        across: [0, 0, 1],
        fromAcross: [0, 0, 1],
        clip: [0, 0, 1],
        composed: [0, 0, 1],
        // The relief's draw of a square (DataTileBatch.squareInto).
        triangles: { row: 0, start: 0, count: 0 },
      },
      // The data tiles' drawing it was last laid on (their selection's version).
      dataVersion: -1,
      // Following: the overview's squares last seen (a new list as they change), counted; and
      // since when (ms) the selection to follow has been missing, -1 while it is there.
      followed: {
        overview: undefined as readonly TileDrawnSquare[] | undefined,
        overviews: 0,
        missingSince: -1,
        warned: false,
      },
    };
  }, [globe, source]);
  // What it draws, published as `layer/<id>` in a World's tiles.
  const published = useMemo(
    () => (store ? new PublishedTileSelection(store) : null),
    [store],
  );
  useEffect(() => {
    if (!registry || id === undefined || !published) return;
    return registry.addSelection(layerTilesName(id), published);
  }, [registry, id, published]);
  useEffect(() => {
    if (!onSelection || !published || !store) return;
    onSelection({ selection: published, store });
    return () => onSelection(null);
  }, [onSelection, published, store]);
  const visibility = useRef<LayerVisibility>({});
  visibility.current = { visible, minHeight, maxHeight, fade };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  // What it keeps and wants of its store, let go of with the store or the view.
  useEffect(() => () => store?.release(view), [store, view]);

  // The squares drawn: each tile drawn, or, draped, its parts over the relief's tiles drawn
  // under it, each lying on its own. Again whenever either changes, into the flat squares'
  // attributes, kept with the geometry.
  const flatSquares = useMemo(() => squaresInto(geometry), [geometry]);
  // The relief's range over a tile, never below the floor: the same function while neither
  // changes, as GeoTileBounds keeps its boxes by it.
  const flooredRange = useRef<{
    of: RangeAt | null;
    floor: number;
    range: RangeAt | null;
  }>({ of: null, floor: NaN, range: null });
  const flooredRangeAt = (of: RangeAt, at: number): RangeAt => {
    if (at <= NO_FLOOR) return of;
    const last = flooredRange.current;
    if (last.of !== of || last.floor !== at || !last.range) {
      last.of = of;
      last.floor = at;
      last.range = key => {
        const range = of(key);
        return range ? [Math.max(range[0], at), Math.max(range[1], at)] : null;
      };
    }
    return last.range;
  };
  // Where its patterns are measured from: the whole degree about the globe's place, made again
  // only as that moves.
  const placeAnchor = useRef<{
    location: object | null;
    anchor: GeoTilePlaceAnchor;
  }>({ location: null, anchor: geoTilePlaceAnchor(0, 0) });
  const placeAnchorOf = (
    location: { latitude: number; longitude: number } | null,
  ) => {
    const held = placeAnchor.current;
    if (location && held.location !== location) {
      held.location = location;
      const next = geoTilePlaceAnchor(location.longitude, location.latitude);
      const last = held.anchor;
      if (next.longitude !== last.longitude || next.latitude !== last.latitude)
        held.anchor = next;
    }
    return held.anchor;
  };
  const compose = (slotIn: (key: number) => number) => {
    if (!mesh.current || !globe || !streaming) return;
    const anchor = placeAnchorOf(globe.location);
    for (const m of [material, dataMaterial, overlayMaterial])
      if (m) m.uniforms.uGeoTilePlaceEast.value = anchor.east;
    // Flat: where no relief's draw is drawn again under it.
    const flat = flatSquares;
    flat.count = 0;
    // On the data tiles: the batch their draws are in, drawn again by the mirror.
    const tilesView = mirror && dataTiles ? dataTilesViewOf(dataTiles) : null;
    const batch = tilesView?.batch ?? null;
    // Drawn into the relief's overlay: held there, also after the relief's view is made again
    // (which takes it off the emitters: picked, put back on).
    if (overlaid && mirror && tilesView) {
      tilesView.overlay.hold(mirror.mesh);
      if (pickable) mirror.mesh.layers.disable(LAYERS.NOT_EMITTER);
    }
    const inOverlay = overlaid && overlayFlat && tilesView ? overlayFlat : null;
    if (inOverlay) {
      tilesView!.overlay.hold(inOverlay.mesh);
      if (pickable) inOverlay.mesh.layers.disable(LAYERS.NOT_EMITTER);
      inOverlay.squares.count = 0;
    }
    // The squares the data tiles draw, by key, and their ancestors: the selection's own.
    const squares = batch && dataTiles ? dataTiles.squaresByKey : null;
    const squaresAbove = dataTiles?.squaresAbove ?? NO_SQUARES;
    mirror?.begin(batch);
    const { coverSquares, coverUnders, offsets } = view;
    for (const drawn of view.drawn) {
      const { key, from, blend } = drawn;
      // What it is drawn from: itself, or (built per square) the stand-in it lies in.
      const content = drawn.tile ?? key;
      const slot = slotIn(content);
      if (slot < 0) continue;
      const fromSlot = from === null ? -1 : slotIn(from);
      if (fromSlot >= 0) tileOffsetInto(key, from!, offsets.from);
      coverSquares.length = 0;
      coverUnders.length = 0;
      // Wholly at or below the floor (open sea under a layer on the sea's level): one flat
      // square on it, rather than one per relief tile under it. Otherwise one square per
      // relief tile drawn under it, and flat squares over what no relief tile is drawn
      // under (past the far plane, say): none of the tile left out.
      const range = squares && heightsRange ? heightsRange(key) : null;
      const onFloor = !!range && floor !== undefined && range[1] <= floor;
      if (squares && !onFloor)
        tilesUnderInto(
          key,
          squares,
          squaresAbove,
          coverSquares,
          coverUnders,
          true,
        );
      if (coverSquares.length === 0) {
        coverSquares.push(key);
        coverUnders.push(-1);
      }
      for (let c = 0; c < coverSquares.length; c++) {
        const square = coverSquares[c];
        const under = coverUnders[c];
        // On the data tiles: the part of the relief's draw under it, drawn again, where the
        // batch has it; else flat.
        const draw = squares && under >= 0 ? squares.get(under) : undefined;
        const triangles =
          draw && batch ? batch.squareInto(under, offsets.triangles) : null;
        if (draw && triangles) {
          const tile = draw.data;
          const across = geoTileAcrossInto(tile, content, offsets.across);
          const fromAcross = offsets.fromAcross;
          if (fromSlot >= 0) geoTileAcrossInto(tile, from!, fromAcross);
          else {
            fromAcross[0] = 0;
            fromAcross[1] = 0;
            fromAcross[2] = 1;
          }
          const clip = tileOffsetInto(square, tile, offsets.clip);
          // Cut only inside the relief square: at its own edges its triangles end anyway. With
          // MSAA a pixel partly covered there is shaded at its centre, off the triangle, its
          // place across the square extrapolated past 0 or 1, so a cut there left the pixels
          // along every square's edge to neither draw (faint lines across the drape).
          const clipEnd = clip[0] + clip[2];
          const clipSouth = clip[1] + clip[2];
          mirrorRow[0] = triangles.row;
          mirrorRow[1] = slot;
          mirrorRow[2] = blend;
          mirrorRow[3] = fromSlot;
          mirrorRow[4] = across[0];
          mirrorRow[5] = across[1];
          mirrorRow[6] = across[2];
          mirrorRow[7] = fromAcross[2];
          mirrorRow[8] = fromAcross[0];
          mirrorRow[9] = fromAcross[1];
          mirrorRow[10] = 0;
          mirrorRow[11] = 0;
          mirrorRow[12] = clip[0] <= 0 ? -1 : clip[0];
          mirrorRow[13] = clip[1] <= 0 ? -1 : clip[1];
          mirrorRow[14] = clipEnd >= 1 ? 2 : clipEnd;
          mirrorRow[15] = clipSouth >= 1 ? 2 : clipSouth;
          geoTilePlaceInto(content, anchor, mirrorRow, 16);
          if (mirror!.add(triangles, mirrorRow)) continue;
        }
        // Lying on no relief draw: flat. Drawn into the relief's overlay, there too (the open sea on
        // the floor aside, which lies on no surface of the relief's).
        const into = inOverlay && !onFloor ? inOverlay.squares : flat;
        if (into.count >= GEO_TILE_MAX_INSTANCES) continue;
        const i = into.count++;
        const { tiles, chis, uvs, froms, places, placeSpans } = into;
        const own =
          square === content
            ? GEO_TILE_IDENTITY
            : tileOffsetInto(square, content, offsets.own);
        geoTileOffsets(globe, square, tiles, 4 * i, chis, 3 * i);
        tiles[4 * i + 2] = blend;
        tiles[4 * i + 3] = slot;
        uvs[3 * i] = own[0];
        uvs[3 * i + 1] = own[1];
        uvs[3 * i + 2] = own[2];
        if (fromSlot >= 0) {
          composeTileOffsetsInto(own, offsets.from, froms, 4 * i);
          froms[4 * i + 3] = fromSlot;
        } else {
          froms.set(NO_SOURCE, 4 * i);
        }
        geoTilePlaceInto(content, anchor, placeOf);
        places[4 * i] = placeOf[0];
        places[4 * i + 1] = placeOf[1];
        places[4 * i + 2] = placeOf[2];
        places[4 * i + 3] = placeOf[3];
        placeSpans[i] = placeOf[4];
      }
    }
    squaresDrawn(flat, mesh.current);
    if (inOverlay) squaresDrawn(inOverlay.squares, inOverlay.mesh);
    else if (overlayFlat) overlayFlat.mesh.visible = false;
    if (mirror && dataMaterial && batch) {
      dataMaterial.uniforms.uDataDraws.value = batch.draws;
      dataMaterial.uniforms.uGeoTileDraws.value = mirror.draws;
      // Its height texels, for `maxGround`: the relief's, as its batch draws them.
      const relief = (batch.mesh.material as ShaderMaterial).uniforms;
      if (relief?.uReliefTileHeights) {
        dataMaterial.uniforms.uReliefTileHeights.value =
          relief.uReliefTileHeights.value;
        dataMaterial.uniforms.uReliefTileNodes.value =
          relief.uReliefTileNodes.value;
      }
    }
    mirror?.end();
  };

  // Each frame: in a World, a unit of its tiles, after what it reads (the selection it follows,
  // the relief's drawing it is draped on), its store flushed after it in the same frame; outside
  // one, its own frame task.
  const frameLayer = ({ camera, size: canvas, viewport, clock }: RootState) => {
    if (!mesh.current || !material) return;
    // Made per square: the shared slots' frame, and the builds wanted started.
    squareSlots?.advance(clock.elapsedTime);
    squareContents?.update();
    const transitions = view.transitions;
    const hide = () => {
      geometry.instanceCount = 0;
      mesh.current!.visible = false;
      if (mirror) {
        mirror.begin(null);
        mirror.end();
      }
      if (overlayFlat) {
        overlayFlat.squares.geometry.instanceCount = 0;
        overlayFlat.mesh.visible = false;
      }
      view.gate.reset();
      view.drawn = [];
      view.slotted = [];
      published?.update(NO_DRAWN);
      // Keeping nothing in: the room is the other stores' while it is hidden.
      streaming?.store?.release(view);
      // Shown again, it fades in again.
      transitions.clear();
    };
    // Placed by latitude and longitude: nothing without the map the scene is in.
    if (!globe || !globe.frame || !streaming || !source) return hide();
    const altitude = globe.altitude(camera.position);
    // Revealed as a map: on the sea where it lies under it, over the sea, fading in.
    const revealed = scenery ? layerRevealAt(altitude, revealRef.current) : 0;
    const floorAt = floor ?? NO_FLOOR;
    const laid = Math.max(revealed > 0 ? Math.max(height, 0) : height, floorAt);
    const shown =
      layerShownAt(
        cameraSite.get(camera),
        globe,
        visibility.current,
        onData ? 'ground' : laid,
      ) * opacity;
    if (shown <= 0) return hide();
    // Only a 'fog' layer is revealed; a 'clear' one stays on LAYERS.OVERLAY as made, or an
    // OITRenderPass draws it with the opaque, under a stage's sea surface.
    if (scenery) {
      const order = renderOrder ?? 0.5;
      drawOverSea(mesh.current, revealed > 0, order);
      if (mirror && !overlaid) drawOverSea(mirror.mesh, revealed > 0, order);
    }
    for (const m of [material, dataMaterial, overlayMaterial]) {
      if (!m) continue;
      (m.uniforms.uGeoReveal.value as Vector2).set(
        revealed > 0 ? 1 : 0,
        revealed > 0 ? revealed : 1,
      );
      m.uniforms.uGeoTileOpacity.value = shown * (revealed > 0 ? revealed : 1);
      m.uniforms.uGeoTileMaxGround.value = Math.min(maxGround, 1e9);
    }
    transitions.duration = transition;

    const level = placed!.level;
    const y = level + laid;
    // Draped, each tile lies on the ground under it (GeoTileBounds, by the relief's range
    // there, never below the floor); the highest ground reaches farthest past the horizon.
    const high = reliefHeights ? Math.max(laid, reliefHeights.highest) : laid;
    const rangeAt = heightsRange ? flooredRangeAt(heightsRange, floorAt) : null;
    const heightsVersion = reliefHeights?.version ?? undefined;
    // Controls move the camera before this runs but leave its matrices to the render: last
    // frame's frustum culls the tiles a quick turn brings in at the edges.
    camera.updateMatrixWorld();
    // Nothing moved, nothing came in or went: the tiles chosen last time stand. A view held
    // still costs nothing, once the swaps' blends are done, but keeping its tiles' slots.
    const { store: tileStore } = streaming;
    // Each tile's slot looked up once this frame (a slot taken this frame is never let go in it).
    view.live.streaming = streaming;
    view.slotsNow.clear();
    const slotIn = view.slotIn;
    // Following: chosen again as the squares followed change.
    const following = follow ? followed : null;
    const known = view.followed;
    if (following?.overview !== known.overview) {
      known.overview = following?.overview;
      known.overviews++;
    }
    if (follow && !following) {
      const since = performance.now();
      if (known.missingSince < 0) known.missingSince = since;
      else if (!known.warned && since - known.missingSince > FOLLOW_WARN_MS) {
        known.warned = true;
        console.warn(
          `GeoTileLayer: no selection '${follow}' to follow in the World's tiles; its tiles are chosen by their texels until there is.`,
        );
      }
    } else known.missingSince = -1;
    // The settings chosen for, as the gate's key: made again only as one of them changes (a
    // string a frame otherwise).
    const parts = view.settingsParts;
    let changedSettings = parts.length === 0;
    changedSettings = settingAt(parts, 0, canvas.width) || changedSettings;
    changedSettings = settingAt(parts, 1, canvas.height) || changedSettings;
    changedSettings = settingAt(parts, 2, viewport.dpr) || changedSettings;
    changedSettings = settingAt(parts, 3, laid) || changedSettings;
    changedSettings = settingAt(parts, 4, heightsVersion) || changedSettings;
    changedSettings = settingAt(parts, 5, texelPixels) || changedSettings;
    changedSettings = settingAt(parts, 6, fallbackPixels) || changedSettings;
    changedSettings = settingAt(parts, 7, minDepth) || changedSettings;
    changedSettings = settingAt(parts, 8, maxDepth) || changedSettings;
    changedSettings = settingAt(parts, 9, reach) || changedSettings;
    changedSettings = settingAt(parts, 10, globe.version) || changedSettings;
    changedSettings =
      settingAt(parts, 11, following ? follow : undefined) || changedSettings;
    changedSettings =
      settingAt(parts, 12, following ? followLevels : undefined) ||
      changedSettings;
    changedSettings =
      settingAt(parts, 13, following?.keysVersion) || changedSettings;
    changedSettings =
      settingAt(parts, 14, following ? known.overviews : undefined) ||
      changedSettings;
    if (changedSettings) {
      const followKey = following
        ? `${follow}:${followLevels}:${following.keysVersion}:${known.overviews}`
        : '-';
      view.settings = `${canvas.width}x${canvas.height}x${viewport.dpr}|${laid}|${heightsVersion ?? '-'}|${texelPixels}|${fallbackPixels}|${minDepth}|${maxDepth}|${reach}|${globe.version}|${followKey}`;
    }
    const settings = view.settings;
    const now = performance.now();
    const changes = tileStore?.version ?? squareContents?.version ?? 0;
    const choose = view.gate.due(settings, NO_DEPS, camera, changes, now);
    // On the data tiles, laid on their draws again as these change.
    const relaid =
      !!dataTiles && onData && dataTiles.version !== view.dataVersion;
    if (!choose && !transitions.active && !relaid) {
      fieldSlots?.touch(view.slotted);
      if (squareContents && squareSlots) {
        squareSlots.touch(squareContents, view.slotted);
        squareContents.touch(view.slotted);
      }
      return;
    }
    if (dataTiles) view.dataVersion = dataTiles.version;

    if (choose) {
      // For a view wider than the camera's, its height over the ground under it the scale its
      // moves are measured by.
      const foot = globe.geographic(camera.position, footAt);
      const ground = reliefHeights?.heightAt(foot.longitude, foot.latitude);
      view.gate.choose(
        settings,
        NO_DEPS,
        camera,
        Math.max(Math.abs(altitude - Math.max(ground ?? laid, laid)), 1),
        changes,
        now,
        view.matrix,
      );
      setFrustumFromMatrix(view.frustum, view.matrix, camera);
      // Reaching for the horizon: past the far plane too.
      // Drawn into the relief's overlay: out to the horizon wherever the relief's overview draws, as
      // it composites the overlay past the far plane — whether the layer follows the relief's
      // squares or chooses its own tiles (a value layer: until 2026-12-17 those stopped at the far
      // plane, gone from the overview). Draped with no relief in the World (no `GeoRelief`): flat,
      // but over all the ground in view, as it would be draped.
      const pastFar =
        (reach === 'horizon' ||
          (overlaid &&
            (!!following?.overview?.length || !!dataTiles?.overview?.length)) ||
          (drape && !dataTiles)) &&
        globe.enabled;
      if (pastFar) frustumPastFar(view.frustum);
      const layout = view.layout;
      layout.globe = globe;
      layout.eye = camera.position;
      layout.altitude = altitude;
      layout.level = level;
      // No farther than the camera sees (unless reaching for the horizon), nor past the
      // horizon of the sea, which hides the ground beyond it.
      const far = pastFar
        ? Infinity
        : ((camera as { far?: number }).far ?? Infinity);
      layout.floor = 0;
      layout.seen = globe.enabled
        ? Math.min(
            far,
            globe.discRadius +
              Math.sqrt(
                2 * globe.radius * Math.max(altitude, 0) + altitude * altitude,
              ) +
              Math.sqrt(2 * globe.radius * Math.max(high, 0)),
          )
        : far;

      view.bounds.prepare(globe, laid, laid, rangeAt, heightsVersion);
      const perUnit = pixelsPerUnit(camera, canvas.height * viewport.dpr);
      if (following) {
        // The squares followed, each drawn from its tiles `followLevels` deeper, those in view;
        // drawn as they are in, wanted nearest first. Its own choice starts afresh after.
        const squares = view.squares;
        squares.length = 0;
        for (const { key } of following.draws) squares.push(key);
        if (following.overview)
          for (const { key } of following.overview) squares.push(key);
        const squaresFollowed = followedTilesInto(
          squares,
          Math.round(followLevels),
          source.covers,
          minDepth,
          maxDepth,
          view.chosen.followed,
          view.chosen.followedFound,
        );
        // Made per square: a square whose content holds too much (some of what lies over it left
        // out) drawn as its children, each made and drawn from it until it is.
        const targets = squareContents
          ? squareContents.refineInto(
              squaresFollowed,
              SPLIT_LEVELS,
              maxDepth,
              view.chosen.refined,
            )
          : squaresFollowed;
        let kept = 0;
        for (let i = 0; i < targets.length; i++)
          if (view.tiles.shows(targets[i])) targets[kept++] = targets[i];
        targets.length = kept;
        streaming.split.clear();
        view.chosen.targets = targets;
        const drawable = view.chosen.drawable;
        drawable.clear();
        for (const key of targets)
          if (!tileStore || slotIn(key) >= 0) drawable.add(key);
        view.chosen.used = targets;
        if (squareContents) {
          // Made per square: each not built yet asked of its contents, nearest first.
          squareContents.clearWants();
          for (const key of targets)
            if (!squareContents.known(key))
              squareContents.want(
                key,
                perUnit(view.bounds.distance(key, camera.position)),
              );
          view.chosen.want = NO_WANTS;
        } else if (tileStore) {
          const { followedWants: wants, wantPool: pool } = view.chosen;
          wants.length = 0;
          for (const key of targets) {
            if (tileStore.get(key)) continue;
            const want = (pool[wants.length] ??= { key: 0, priority: 0 });
            want.key = key;
            want.priority = perUnit(view.bounds.distance(key, camera.position));
            wants.push(want);
          }
          view.chosen.want = wants;
        } else view.chosen.want = NO_WANTS;
      } else {
        const coarsest = fallbackPixels ?? 4 * texelPixels;
        // A tile's texels across on screen, in pixels, at its nearest point.
        const texelShown = (key: number) =>
          (geoTileWidth(globe, key) / size) *
          perUnit(view.bounds.distance(key, camera.position));
        // Too coarse to draw: shallower than `minDepth`, or its texels wider on screen than
        // `fallbackPixels`. Such a tile is never waited for: it is passed through as if in,
        // so the choice goes straight to the detail the view needs.
        const tooCoarse = (key: number) =>
          tileDepth(key) < minDepth || texelShown(key) > coarsest;
        const infos = view.chosen.infos;
        infos.inner.minY = infos.inner.maxY = y;
        infos.leaf.minY = infos.leaf.maxY = y;
        infos.overflow.minY = infos.overflow.maxY = y;
        const selection = selectQuadtreeTiles({
          eye: [0, y, 0],
          reach: layout.seen,
          pixelsPerUnit: perUnit,
          pixelError: 1,
          cellPixels: { cells: size, pixels: texelPixels },
          maxDepth,
          // Three records, kept: a leaf, a tile split by its size on screen, and one always split.
          info: key => {
            const deepest = tileDepth(key) >= maxDepth;
            // Shallower than `minDepth`: never drawn, split down to it however small on screen.
            // Until 2026-12-17 such a tile was taken as in and split by its size alone: far out
            // it was chosen, never loaded nor drawn, and the layer was gone.
            if (!deepest && tileDepth(key) < minDepth) return infos.overflow;
            // Drawn from its shader alone: always in, split by its size on screen alone.
            if (!tileStore) return deepest ? infos.leaf : infos.inner;
            const tile = tileStore.get(key);
            if (!tile) {
              if (!tooCoarse(key)) return undefined;
              return deepest ? infos.leaf : infos.inner;
            }
            // Holding too much for one tile (some of what lies over it left out): split, its
            // children drawn once in, up to SPLIT_LEVELS deeper than its size on screen asks.
            if (
              tile.overflow &&
              !deepest &&
              texelShown(key) * 2 ** SPLIT_LEVELS > texelPixels
            )
              return infos.overflow;
            return tile.leaf || tile.empty || deepest
              ? infos.leaf
              : infos.inner;
          },
          split: streaming.split,
          layout: view.tiles,
          scratch: view.chosen.quadtree,
        });
        streaming.split = selection.split;
        // Chosen: every tile the view wants, in or not. Brought in to draw: what is in with
        // something on it, and fine enough — standing in for finer tiles still loading, not
        // when it would only blur them; a leaf is the same at any detail. What is drawn
        // already stays until replaced (TileTransitions).
        view.chosen.targets = selection.draw;
        const drawable = view.chosen.drawable;
        drawable.clear();
        for (const key of selection.draw)
          if (
            !tileStore ||
            (slotIn(key) >= 0 && (tileStore.get(key)!.leaf || !tooCoarse(key)))
          )
            drawable.add(key);
        // Its own list again, not the following branch's targets.
        const used = view.chosen.ownUsed;
        used.length = 0;
        for (const key of selection.draw) used.push(key);
        for (const key of selection.split) used.push(key);
        view.chosen.used = used;
        view.chosen.want = selection.want;
      }
    }

    // Each tile blends from what it replaces (TileTransitions): its source kept in while it
    // does, and what it replaces kept drawn until all of it is covered. On the relief's own
    // squares (`perSquare`), each drawn at once, as chosen.
    view.drawn = perSquare
      ? drawnAtOnce(
          view.chosen.targets,
          view.atOnce,
          view.atOnceDrawn,
          squareContents,
          slotIn,
        )
      : transitions.update(view.chosen.targets, now, view.transitionTiles);
    published?.update(view.drawn);
    // What it keeps in and wants, told its store: in a World, flushed after its units in this
    // frame with every other user's; its own, now. The kept list the store reads at the flush.
    if (tileStore) {
      let held = view.chosen.used;
      if (transitions.keep.length) {
        held = view.held;
        held.length = 0;
        for (const key of view.chosen.used) held.push(key);
        for (const key of transitions.keep) held.push(key);
      }
      tileStore.use(view, held, view.chosen.want);
      if (streaming.own) tileStore.flush();
    }
    compose(slotIn);
    const slotted = view.slotted;
    slotted.length = 0;
    for (const { key, from, tile } of view.drawn) {
      slotted.push(tile ?? key);
      if (from !== null) slotted.push(from);
    }
    if (squareContents) squareContents.touch(slotted);
  };
  // Its unit: `layer/<id>`, or a name of its own; reading what it follows, and the relief's
  // drawing it is draped on (its batch, laid out in the relief's unit).
  const ownName = useId();
  const reads: string[] = [];
  if (follow) reads.push(follow);
  if (onData && follow !== RELIEF_TILES_MAIN) reads.push(RELIEF_TILES_MAIN);
  useTilesUnit(
    layerTilesName(id ?? ownName),
    reads,
    registry ? frameLayer : null,
  );
  useFrame(state => {
    if (!registry) frameLayer(state);
  });

  // Answering the pointer: each mesh picked with its material's twin, its ids the shader's,
  // registered with what it draws outside the scene (in the relief's overlay).
  const root = useRef<Group>(null);
  const pickMaterials = useMemo(
    () =>
      pickable
        ? [material, dataMaterial, overlayMaterial].map(m =>
            m ? new GeoTilePickingMaterial(m) : null,
          )
        : null,
    [pickable, material, dataMaterial, overlayMaterial],
  );
  useEffect(
    () => () => pickMaterials?.forEach(m => m?.dispose()),
    [pickMaterials],
  );
  useEffect(() => {
    const meshes = [mesh.current, mirror?.mesh, overlayFlat?.mesh];
    meshes.forEach((m, i) => {
      if (!m) return;
      const picking = pickMaterials?.[i];
      if (picking) {
        m.userData.emitterMaterial = picking;
        m.userData.emitterIds = pickIds;
      } else {
        delete m.userData.emitterMaterial;
        delete m.userData.emitterIds;
      }
    });
  }, [pickMaterials, pickIds, mirror, overlayFlat, material]);
  useEffect(() => {
    if (!pickable || !eventHandler || !root.current) return;
    const handlers: Record<string, EventEmitterCallback> = {};
    if (onPointerClick) handlers.click = onPointerClick;
    if (onPointerEnter) handlers.enter = onPointerEnter;
    if (onPointerLeave) handlers.leave = onPointerLeave;
    if (onPointerMove) handlers.move = onPointerMove;
    const objects: Object3D[] = [];
    if (mirror && overlaid) objects.push(mirror.mesh);
    if (overlayFlat) objects.push(overlayFlat.mesh);
    return eventHandler.register({
      object: root.current,
      objects,
      handlers,
      ref: pickRef,
    });
  }, [
    pickable,
    eventHandler,
    onPointerClick,
    onPointerEnter,
    onPointerLeave,
    onPointerMove,
    mirror,
    overlayFlat,
    overlaid,
    pickRef,
    material,
  ]);

  if (!material) return null;
  return (
    <group ref={root}>
      <mesh
        ref={mesh}
        geometry={geometry}
        material={material}
        frustumCulled={false}
        renderOrder={renderOrder ?? (scenery ? 0.5 : OVER_SEA_ORDER)}
        layers={layersOf(scenery, pickable)}
        visible={false}
        onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
      />
      {mirror && !overlaid && <primitive object={mirror.mesh} />}
    </group>
  );
};
