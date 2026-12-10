import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DataArrayTexture,
  Frustum,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';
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
import { selectQuadtreeTiles } from '../../sdk/tiles/quadtree';
import {
  composeTileOffsets,
  tileAncestors,
  tilesUnder,
  type TileCover,
} from '../../sdk/tiles/tile-cover';
import type { DataTileDraw } from '../../sdk/tiles/data-tile-draws';
import type { DataTileSelection } from '../../sdk/tiles/data-tile-selection';
import { tileAddress } from '../../sdk/tiles/tile-keys';
import { TileStreamer } from '../../sdk/tiles/tile-streamer';
import {
  tileOffsetIn,
  TileTransitions,
} from '../../sdk/tiles/tile-transitions';
import { setFrustumFromMatrix } from '../../sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../../sdk/utils/lod';
import { useScenerySea } from '../Scenery/scenery-context';
import { useCameraSite } from '../../hooks/useCameraSite';
import { dataTilesViewOf } from '../Scenery/data-tiles-view';
import { useWorldRelief } from '../World/world-relief';
import { RELIEF_TILES_MAIN, useTileSelection } from '../World/world-tiles';
import {
  GEO_TILE_DATA_TEXELS,
  GeoTileDataMirror,
  geoTileAcross,
} from './geo-tile-data-mirror';
import {
  createGeoTileMaterial,
  createGeoTilePatch,
  GEO_TILE_ATTRIBUTES,
  GEO_TILE_FLAT_CELLS,
  GEO_TILE_IDENTITY,
  GEO_TILE_MAX_INSTANCES,
  GeoTileBounds,
  GeoTileTextures,
  type GeoTileContent,
  type GeoTileFormat,
} from './geo-tile-layer';
import {
  drawOverSea,
  layerShownAt,
  OVER_SEA_ORDER,
  useLayerGlobe,
} from './layer-globe';

export type { GeoTileContent, GeoTileFormat } from './geo-tile-layer';

/**
 * Where a {@link GeoTileLayer}'s tiles come from.
 *
 * @group Layers
 */
export type GeoTileLayerSource = {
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
 * @group Layers
 */
export type GeoTileLayerShader = {
  sample: string;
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
   * (`GeoTileDataMirror`). Where no relief is drawn, flat at `height`. Default false
   */
  drape?: boolean;
  /**
   * never lower than this many metres over the sea's level: draped, 0 lies on the land where
   * it is above the sea and on the sea's level over the sea. Default none
   */
  floor?: number;
  /**
   * inside a `Scenery` with a sea: `'fog'` is seen through the water as the seabed is,
   * dimmed with the depth and the water in front, and drawn under the sea's surface;
   * `'clear'` is drawn over everything see-through, as a map is. Outside a `Scenery`,
   * always `'clear'`. Default 'fog'
   */
  water?: 'fog' | 'clear';
  /**
   * with `water` 'fog' inside a `Scenery` with a sea, revealed as a map: lifted to the sea's
   * level where it lies below it, and drawn over the sea, through its surface and seabed.
   * `true` always, or by the camera's height (see `LayerReveal`)
   */
  reveal?: LayerReveal;
  /** the whole layer's. Default 1 */
  opacity?: number;
  /** drawn this far toward the camera, in world units, so the surface it lies on does not cut through. Default 0.5 */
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
   * the view (a depth-`d` tile spans `180 / 2^d` degrees). Default 0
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
   * and `GeoSymbols` are), over the background. Default 'far'
   */
  reach?: 'far' | 'horizon';
  /** where the scene lies on the Earth, without a `World` or `Scenery` to say */
  frame?: GeoFrame;
  /** the order among see-through objects drawn without an `OITRenderPass`. Default 0.5 with `water` 'fog' (after the relief, before the sea's surface), else 999 */
  renderOrder?: number;
};

/**
 * GeoTileLayer props
 * @expand
 */
export type GeoTileLayerProps = GeoTileLayerOptions & {
  /** the tiles: a new one loads them all again. Null draws nothing */
  source: GeoTileLayerSource | null;
  /** how they are drawn: a new one makes a new material. Keep it stable (`useMemo`) */
  shader: GeoTileLayerShader;
};

const LAYERS_OVERLAY = createLayers(LAYERS.OVERLAY, LAYERS.NOT_EMITTER);
const LAYERS_FOG = createLayers(LAYERS.NOT_EMITTER);
// The most tiles in at once with something drawn on them: a layer of the tiles' texture
// each. Empty tiles hold none.
const MAX_SLOTS = 512;
// A tile blending from nothing; a square flat, over no relief.
const NO_SOURCE = [0, 0, 1, -1];
// Cells along a draped patch: the relief's own, so its nodes include the relief's.
const DRAPED_CELLS = 32;
// No floor under a draped layer.
const NO_FLOOR = -1e9;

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
  reliefs: Float32Array;
  reliefFroms: Float32Array;
  reliefBlends: Float32Array;
  reliefEdges: Float32Array;
  reliefStitch: Float32Array;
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
    reliefs: attribute('layerTileRelief'),
    reliefFroms: attribute('layerTileReliefFrom'),
    reliefBlends: attribute('layerTileReliefBlend'),
    reliefEdges: attribute('layerTileReliefEdges'),
    reliefStitch: attribute('layerTileReliefStitch'),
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
 * and coloured per pixel by `shader`. `GeoPolygons` is this layer with its own tiles and
 * sampling; it takes any other area data: a raster, a heat map. ⚠️ Not for lines or points:
 * a tile's texels are squeezed one way at a grazing angle, so anything thinner than a few
 * of them breaks up there (draw lines as `GeoTubes`, points as `GeoSymbols`).
 *
 * Tiles are chosen only where `source.covers` says there is something, and split until a
 * texel spans no more than `texelPixels` pixels; loaded as wanted, nearest first, and kept
 * in while there is room; swapped softly between levels of detail. A view held still costs
 * nothing; nothing is drawn or loaded while the layer is out of its heights (`minHeight`,
 * `maxHeight`). A source with no `load` is drawn from the shader alone, every tile at once
 * (`GeoGraticule`'s lines, say).
 *
 * Placed on the globe by latitude and longitude: inside a `Scenery`, on its globe; inside a
 * `World` alone, flat on its frame; outside both, on `frame`. Flat at `height` over the
 * sea, or, with `drape` inside a `Scenery`, on the relief its stage draws. With `water`
 * 'fog' inside a `Scenery` it is seen through the sea as the seabed is. Not picked.
 *
 * See `documents/layers.md`.
 *
 * @group Components
 */
// A mirror draw's row (geo-tile-data-vertex.glsl), filled anew for each.
const mirrorRow = new Float32Array(GEO_TILE_DATA_TEXELS * 4);

export const GeoTileLayer = ({
  source,
  shader,
  height = 0,
  drape = false,
  floor,
  water = 'fog',
  reveal,
  opacity = 1,
  lift = 0.5,
  liftPerDistance = 0.001,
  texelPixels = 2,
  fallbackPixels,
  minDepth = 0,
  transition = 300,
  maxDepth = 18,
  reach = 'far',
  frame,
  renderOrder,
  visible = true,
  minHeight,
  maxHeight,
  fade,
}: GeoTileLayerProps) => {
  const gl = useThree(state => state.gl);
  const placed = useLayerGlobe(frame);
  const globe = placed?.globe ?? null;
  const scenerySea = useScenerySea();
  const cameraSite = useCameraSite();
  const scenery = water === 'fog' && scenerySea ? scenerySea.material : null;
  const worldRelief = useWorldRelief();
  // Draped on the World's data tiles, where it has them: their draws drawn again (a mirror).
  const dataTiles = useTileSelection<DataTileSelection>(RELIEF_TILES_MAIN);
  const onData = drape && !!dataTiles;
  // Else on the relief's tiles drawn: the World's, else the sky's.
  const reliefTiles = worldRelief?.tiles ?? scenerySea?.reliefTiles ?? null;
  const hub = drape && !onData ? reliefTiles : null;
  // On the data tiles, the relief's heights where its tiles are in: how high each tile lies.
  const reliefHeights = onData
    ? (worldRelief?.heights ?? scenerySea?.reliefHeights ?? null)
    : null;
  const heightsRange = useMemo(
    () => (reliefHeights ? (key: number) => reliefHeights.rangeAt(key) : null),
    [reliefHeights],
  );
  const size = source?.size ?? 1;
  // Drawn from its shader alone: no texels, one placeholder slot for the sampler.
  const shaded = !!source && !source.load;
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
  const textures = useMemo(
    () =>
      new GeoTileTextures(
        shaded ? 1 : slots,
        shaded ? 1 : size,
        JSON.parse(formatKey) as GeoTileFormat,
      ),
    [slots, size, formatKey, shaded],
  );
  useEffect(() => () => textures.dispose(), [textures]);
  const cells = hub ? DRAPED_CELLS : GEO_TILE_FLAT_CELLS;
  const geometry = useMemo(() => createGeoTilePatch(cells), [cells]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  // Draped with a floor, the tiles wholly at or below it (open sea under a layer on the
  // sea's level) are drawn apart, as flat patches: a quarter of the triangles, and no
  // relief read per vertex.
  const floored = !!hub && floor !== undefined;
  const floorGeometry = useMemo(
    () => (floored ? createGeoTilePatch(GEO_TILE_FLAT_CELLS) : null),
    [floored],
  );
  useEffect(() => () => floorGeometry?.dispose(), [floorGeometry]);

  // The relief's heights, once one is drawn: the material is made with them. Kept when the
  // relief goes, so it is not made again for nothing: flat squares never read them.
  const [reliefTextures, setReliefTextures] = useState<{
    heights: DataArrayTexture;
    cells: number;
    detail: number;
  } | null>(null);
  useEffect(() => {
    if (!hub) return;
    const take = () => {
      const current = hub.current;
      if (!current) return;
      setReliefTextures(known =>
        known?.heights === current.heights &&
        known.cells === current.cells &&
        known.detail === current.detail
          ? known
          : {
              heights: current.heights,
              cells: current.cells,
              detail: current.detail,
            },
      );
    };
    take();
    return hub.subscribe(take);
  }, [hub]);
  const definesKey = scenery ? scenerySea?.definesKey : '';
  const material = useMemo(
    () =>
      globe
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            uniforms: shader.uniforms,
            cells,
            relief: hub ? reliefTextures : null,
            scenery,
          })
        : null,
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, textures, shader, cells, hub, reliefTextures, scenery, definesKey],
  );
  useEffect(() => () => material?.dispose(), [material]);
  const floorMaterial = useMemo(
    () =>
      globe && floored
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            uniforms: shader.uniforms,
            cells: GEO_TILE_FLAT_CELLS,
            relief: null,
            scenery,
          })
        : null,
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, textures, shader, floored, scenery, definesKey],
  );
  useEffect(() => () => floorMaterial?.dispose(), [floorMaterial]);
  // Draped on the data tiles: the relief's draws drawn again with this, its squares where no
  // relief is drawn flat (`material`).
  const dataMaterial = useMemo(
    () =>
      globe && onData
        ? createGeoTileMaterial({
            globe,
            textures,
            sample: shader.sample,
            uniforms: shader.uniforms,
            cells: GEO_TILE_FLAT_CELLS,
            relief: null,
            data: true,
            scenery,
          })
        : null,
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, textures, shader, onData, scenery, definesKey],
  );
  useEffect(() => () => dataMaterial?.dispose(), [dataMaterial]);
  const mirror = useMemo(
    () =>
      dataMaterial
        ? new GeoTileDataMirror(dataMaterial, GEO_TILE_MAX_INSTANCES)
        : null,
    [dataMaterial],
  );
  useEffect(() => () => mirror?.dispose(), [mirror]);
  useEffect(() => {
    if (!mirror) return;
    const { mesh } = mirror;
    mesh.layers.mask = (scenery ? LAYERS_FOG : LAYERS_OVERLAY).mask;
    mesh.renderOrder = renderOrder ?? (scenery ? 0.5 : OVER_SEA_ORDER);
    // Its draws are set by the layer, never three's: the sky's camera uniforms, or nothing.
    mesh.onBeforeRender = scenery ? scenery.onBeforeDraw : () => {};
  }, [mirror, scenery, renderOrder]);
  useEffect(() => {
    for (const m of [material, floorMaterial, dataMaterial]) {
      if (!m) continue;
      const u = m.uniforms;
      u.uGeoTileHeight.value = height;
      u.uGeoTileFloor.value = floor ?? NO_FLOOR;
      (u.uGeoTileLift.value as Vector2).set(lift, liftPerDistance);
    }
  }, [
    material,
    floorMaterial,
    dataMaterial,
    height,
    floor,
    lift,
    liftPerDistance,
  ]);

  const streaming = useMemo(() => {
    if (!source) return null;
    const slotOf = new Map<number, number>();
    // Tiles come in or go: what was chosen last is stale.
    const resident = { changes: 0 };
    const load = source.load;
    // Drawn from its shader alone: every tile in, in the placeholder slot.
    if (!load) {
      return {
        streamer: null,
        slotIn: () => 0,
        slotOf,
        resident,
        split: new Set<number>(),
      };
    }
    const streamer = new TileStreamer<GeoTileContent>(
      {
        load: key => load(key),
        bytes: tile => Math.max(tile.data.byteLength, 64),
      },
      {
        budget: Math.floor(slots * 0.9) * textures.tileBytes,
        onLoad: (key, tile) => {
          slotOf.set(key, tile.empty ? -1 : textures.put(tile));
          resident.changes++;
        },
        onEvict: key => {
          textures.release(slotOf.get(key) ?? -1);
          slotOf.delete(key);
          resident.changes++;
        },
      },
    );
    return {
      streamer,
      slotIn: (key: number) => slotOf.get(key) ?? -1,
      slotOf,
      resident,
      split: new Set<number>(),
    };
  }, [source, textures, slots]);
  useEffect(() => () => streaming?.streamer?.dispose(), [streaming]);

  const mesh = useRef<Mesh>(null);
  const floorMesh = useRef<Mesh>(null);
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
      // What the tiles were last chosen for: chosen again only when it changes. What was
      // chosen to draw, and what to keep in or load.
      chosen: {
        key: '',
        targets: [] as number[],
        drawable: new Set<number>(),
        used: [] as number[],
        want: [] as { key: number; priority: number }[],
      },
      transitions: new TileTransitions(),
      // What was drawn last, to lay on the relief again as it changes.
      drawn: [] as { key: number; from: number | null; blend: number }[],
      // The data tiles' drawing it was last laid on (their selection's version).
      dataVersion: -1,
    };
  }, [globe, source]);
  const visibility = useRef<LayerVisibility>({});
  visibility.current = { visible, minHeight, maxHeight, fade };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;

  // The squares drawn: each tile drawn, or, draped, its parts over the relief's tiles drawn
  // under it, each lying on its own. Again whenever either changes.
  const covers: TileCover[] = useMemo(() => [], []);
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
  // The squares the data tiles draw, by key, and their ancestors: found again as they change.
  const dataSquares = useRef({
    version: -1,
    map: new Map<number, DataTileDraw>(),
    ancestors: new Set<number>() as ReadonlySet<number>,
  });
  const squaresOf = (selection: DataTileSelection) => {
    const known = dataSquares.current;
    if (known.version !== selection.keysVersion) {
      const map = new Map<number, DataTileDraw>();
      for (const draw of selection.draws) map.set(draw.key, draw);
      dataSquares.current = {
        version: selection.keysVersion,
        map,
        ancestors: tileAncestors(map.keys()),
      };
    }
    return dataSquares.current;
  };
  const compose = () => {
    if (!mesh.current || !globe || !streaming) return;
    const { slotIn } = streaming;
    const relief = hub?.current ?? null;
    const draped = squaresInto(geometry);
    // Without a draw of its own for the floor, flat squares go with the rest.
    const flat = floorGeometry ? squaresInto(floorGeometry) : draped;
    // On the data tiles: the batch their draws are in, drawn again by the mirror.
    const batch =
      mirror && dataTiles ? (dataTilesViewOf(dataTiles)?.batch ?? null) : null;
    const squares = batch && dataTiles ? squaresOf(dataTiles) : null;
    mirror?.begin(batch);
    for (const { key, from, blend } of view.drawn) {
      const slot = slotIn(key);
      if (slot < 0) continue;
      const fromSlot = from === null ? -1 : slotIn(from);
      const fromOffset = fromSlot >= 0 ? tileOffsetIn(key, from!) : null;
      covers.length = 0;
      // Wholly at or below the floor (open sea under a layer on the sea's level): one flat
      // square on it, rather than one per relief tile under it. Otherwise one square per
      // relief tile drawn under it, and flat squares over what no relief tile is drawn
      // under (past the far plane, say): none of the tile left out.
      const range = relief
        ? relief.rangeAt(key)
        : squares && heightsRange
          ? heightsRange(key)
          : null;
      const onFloor = !!range && floor !== undefined && range[1] <= floor;
      if (relief && !onFloor)
        tilesUnder(key, relief.index, relief.ancestors, covers, true);
      else if (squares && !onFloor)
        tilesUnder(key, squares.map, squares.ancestors, covers, true);
      if (covers.length === 0) covers.push({ square: key, under: -1 });
      for (const { square, under } of covers) {
        // On the data tiles: the part of the relief's draw under it, drawn again, where the
        // batch has it; else flat.
        const draw = squares && under >= 0 ? squares.map.get(under) : undefined;
        const triangles = draw && batch ? batch.square(under) : null;
        if (draw && triangles) {
          const tile = draw.data;
          const [u, v, scale] = geoTileAcross(tile, key);
          const [fu, fv, fromScale] =
            fromSlot >= 0 ? geoTileAcross(tile, from!) : [0, 0, 1];
          const [cu, cv, clip] = tileOffsetIn(square, tile);
          mirrorRow.set([
            triangles.row,
            slot,
            blend,
            fromSlot,
            u,
            v,
            scale,
            fromScale,
            fu,
            fv,
            0,
            0,
            cu,
            cv,
            cu + clip,
            cv + clip,
          ]);
          if (mirror!.add(triangles, mirrorRow)) continue;
        }
        // Lying on no relief tile: flat, in the floor's own draw where there is one.
        const into = under >= 0 && relief ? draped : flat;
        if (into.count >= GEO_TILE_MAX_INSTANCES) continue;
        const i = into.count++;
        const {
          tiles,
          chis,
          uvs,
          froms,
          reliefs,
          reliefFroms,
          reliefBlends,
          reliefEdges,
          reliefStitch,
        } = into;
        const own =
          square === key ? GEO_TILE_IDENTITY : tileOffsetIn(square, key);
        geoTileOffsets(globe, square, tiles, 4 * i, chis, 3 * i);
        tiles[4 * i + 2] = blend;
        tiles[4 * i + 3] = slot;
        uvs.set(own, 3 * i);
        if (fromOffset) {
          froms.set(composeTileOffsets(own, fromOffset), 4 * i);
          froms[4 * i + 3] = fromSlot;
        } else {
          froms.set(NO_SOURCE, 4 * i);
        }
        const at = under >= 0 && relief ? relief.index.get(under) : undefined;
        if (relief && at !== undefined) {
          const onRelief =
            square === under ? GEO_TILE_IDENTITY : tileOffsetIn(square, under);
          reliefs.set(onRelief, 4 * i);
          reliefs[4 * i + 3] = relief.tiles[4 * at + 3];
          const sourceSlot = relief.froms[4 * at + 3];
          if (sourceSlot >= 0) {
            // The relief's tile's own: its vertices are drawn from it (geoTileReliefGround).
            for (let k = 0; k < 4; k++)
              reliefFroms[4 * i + k] = relief.froms[4 * at + k];
          } else {
            reliefFroms.set(NO_SOURCE, 4 * i);
          }
          reliefBlends[i] = relief.blends[at];
          reliefEdges[2 * i] = relief.edges[2 * at];
          reliefEdges[2 * i + 1] = relief.edges[2 * at + 1];
          for (let k = 0; k < 4; k++)
            reliefStitch[4 * i + k] = relief.stitch[4 * at + k];
        } else {
          reliefs.set(NO_SOURCE, 4 * i);
          reliefFroms.set(NO_SOURCE, 4 * i);
          reliefBlends[i] = 1;
          reliefEdges[2 * i] = 0;
          reliefEdges[2 * i + 1] = -1;
          reliefStitch.fill(0, 4 * i, 4 * i + 4);
        }
      }
    }
    squaresDrawn(draped, mesh.current);
    if (floorGeometry) squaresDrawn(flat, floorMesh.current);
    if (mirror && dataMaterial && batch) {
      dataMaterial.uniforms.uDataDraws.value = batch.draws;
      dataMaterial.uniforms.uGeoTileDraws.value = mirror.draws;
    }
    mirror?.end();
  };
  const composeRef = useRef(compose);
  composeRef.current = compose;
  // The relief chose again (after this layer did, or before): lie on what it draws now.
  useEffect(() => hub?.subscribe(() => composeRef.current()), [hub]);

  useFrame(({ camera, size: canvas, viewport }) => {
    if (!mesh.current || !material) return;
    const transitions = view.transitions;
    const hide = () => {
      geometry.instanceCount = 0;
      mesh.current!.visible = false;
      if (floorGeometry) floorGeometry.instanceCount = 0;
      if (floorMesh.current) floorMesh.current.visible = false;
      if (mirror) {
        mirror.begin(null);
        mirror.end();
      }
      view.chosen.key = '';
      view.drawn = [];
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
        hub || onData ? 'ground' : laid,
      ) * opacity;
    if (shown <= 0) return hide();
    // Only a 'fog' layer is revealed; a 'clear' one stays on LAYERS.OVERLAY as made, or an
    // OITRenderPass draws it with the opaque, under a stage's sea surface.
    if (scenery) {
      const order = renderOrder ?? 0.5;
      drawOverSea(mesh.current, revealed > 0, order);
      if (floorMesh.current)
        drawOverSea(floorMesh.current, revealed > 0, order);
      if (mirror) drawOverSea(mirror.mesh, revealed > 0, order);
    }
    for (const m of [material, floorMaterial, dataMaterial]) {
      if (!m) continue;
      (m.uniforms.uGeoReveal.value as Vector2).set(
        revealed > 0 ? 1 : 0,
        revealed > 0 ? revealed : 1,
      );
      m.uniforms.uGeoTileOpacity.value = shown * (revealed > 0 ? revealed : 1);
    }
    transitions.duration = transition;

    const level = placed!.level;
    const y = level + laid;
    // Draped, each tile lies on the ground under it (GeoTileBounds, by the relief's range
    // there, never below the floor); the highest ground reaches farthest past the horizon.
    const relief = hub?.current ?? null;
    const high = relief
      ? Math.max(laid, relief.highest)
      : reliefHeights
        ? Math.max(laid, reliefHeights.highest)
        : laid;
    const ranges = relief?.rangeAt ?? heightsRange;
    const rangeAt = ranges ? flooredRangeAt(ranges, floorAt) : null;
    const heightsVersion = relief
      ? relief.resident
      : (reliefHeights?.version ?? undefined);
    // Controls move the camera before this runs but leave its matrices to the render: last
    // frame's frustum culls the tiles a quick turn brings in at the edges.
    camera.updateMatrixWorld();
    view.matrix.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    // Nothing moved, nothing came in or went: the tiles chosen last time stand. A view held
    // still costs nothing, once the swaps' blends are done.
    const { streamer, slotIn, resident } = streaming;
    const e = view.matrix.elements;
    const chosenKey = `${e.join(',')}|${canvas.width}x${canvas.height}x${viewport.dpr}|${resident.changes}|${laid}|${relief ? `${relief.resident},${relief.floor}` : (heightsVersion ?? '-')}|${texelPixels}|${fallbackPixels}|${minDepth}|${maxDepth}|${reach}|${globe.version}`;
    const choose = chosenKey !== view.chosen.key;
    // On the data tiles, laid on their draws again as these change.
    const relaid =
      !!dataTiles && onData && dataTiles.version !== view.dataVersion;
    if (!choose && !transitions.active && !relaid) return;
    if (dataTiles) view.dataVersion = dataTiles.version;
    view.chosen.key = chosenKey;

    if (choose) {
      setFrustumFromMatrix(view.frustum, view.matrix, camera);
      // Reaching for the horizon: past the far plane too (its plane, 4, always passed).
      const pastFar = reach === 'horizon' && globe.enabled;
      if (pastFar) view.frustum.planes[4].setComponents(0, 0, 0, 1);
      const layout = view.layout;
      layout.globe = globe;
      layout.eye = camera.position;
      layout.altitude = altitude;
      layout.level = level;
      // No farther than the camera sees (unless reaching for the horizon), nor past the
      // horizon of what hides the ground beyond it: draped, as the relief chose its tiles by
      // (the sea where it is water, the deepest ground over a dry one), else the sea.
      const far = pastFar
        ? Infinity
        : ((camera as { far?: number }).far ?? Infinity);
      const hiding = relief?.floor ?? 0;
      const over = altitude - hiding;
      layout.floor = hiding;
      layout.seen = globe.enabled
        ? Math.min(
            far,
            globe.discRadius +
              Math.sqrt(2 * globe.radius * Math.max(over, 0) + over * over) +
              Math.sqrt(2 * globe.radius * Math.max(high - hiding, 0)),
          )
        : far;

      view.bounds.prepare(globe, laid, laid, rangeAt, heightsVersion);
      const perUnit = pixelsPerUnit(camera, canvas.height * viewport.dpr);
      const coarsest = fallbackPixels ?? 4 * texelPixels;
      // Too coarse to draw: shallower than `minDepth`, or its texels wider on screen than
      // `fallbackPixels`. Such a tile is never waited for: it is passed through as if in,
      // so the choice goes straight to the detail the view needs.
      const tooCoarse = (key: number) =>
        tileAddress(key)[0] < minDepth ||
        (geoTileWidth(globe, key) / size) *
          perUnit(view.bounds.distance(key, camera.position)) >
          coarsest;
      const selection = selectQuadtreeTiles({
        eye: [0, y, 0],
        reach: layout.seen,
        pixelsPerUnit: perUnit,
        pixelError: 1,
        cellPixels: { cells: size, pixels: texelPixels },
        maxDepth,
        info: key => {
          const deepest = tileAddress(key)[0] >= maxDepth;
          // Drawn from its shader alone: always in, split by its size on screen alone.
          if (!streamer) return { error: 0, minY: y, maxY: y, leaf: deepest };
          const tile = streamer.get(key);
          if (!tile) {
            return tooCoarse(key)
              ? { error: 0, minY: y, maxY: y, leaf: deepest }
              : undefined;
          }
          return {
            error: 0,
            minY: y,
            maxY: y,
            leaf: tile.leaf || tile.empty || deepest,
          };
        },
        split: streaming.split,
        layout: view.tiles,
      });
      streaming.split = selection.split;
      // Chosen: every tile the view wants, in or not. Brought in to draw: what is in with
      // something on it, and fine enough — standing in for finer tiles still loading, not
      // when it would only blur them; a leaf is the same at any detail. What is drawn
      // already stays until replaced (TileTransitions).
      view.chosen.targets = selection.draw;
      view.chosen.drawable = new Set(
        selection.draw.filter(key => {
          if (!streamer) return true;
          if (slotIn(key) < 0) return false;
          return streamer.get(key)!.leaf || !tooCoarse(key);
        }),
      );
      view.chosen.used = [...selection.draw, ...selection.split];
      view.chosen.want = selection.want;
    }

    // Each tile blends from what it replaces (TileTransitions): its source kept in while it
    // does, and what it replaces kept drawn until all of it is covered.
    const isIn = (key: number) => slotIn(key) >= 0;
    view.drawn = transitions.update(view.chosen.targets, performance.now(), {
      isIn,
      drawable: key => isIn(key) && view.chosen.drawable.has(key),
      isBlank: key => !source.covers(key) || !!streamer?.get(key)?.empty,
    });
    streamer?.update(
      transitions.keep.length
        ? [...view.chosen.used, ...transitions.keep]
        : view.chosen.used,
      view.chosen.want,
    );
    compose();
  });

  if (!material) return null;
  return (
    <>
      <mesh
        ref={mesh}
        geometry={geometry}
        material={material}
        frustumCulled={false}
        renderOrder={renderOrder ?? (scenery ? 0.5 : OVER_SEA_ORDER)}
        layers={scenery ? LAYERS_FOG : LAYERS_OVERLAY}
        visible={false}
        onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
      />
      {floorGeometry && floorMaterial && (
        <mesh
          ref={floorMesh}
          geometry={floorGeometry}
          material={floorMaterial}
          frustumCulled={false}
          renderOrder={renderOrder ?? (scenery ? 0.5 : OVER_SEA_ORDER)}
          layers={scenery ? LAYERS_FOG : LAYERS_OVERLAY}
          visible={false}
          onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
        />
      )}
      {mirror && <primitive object={mirror.mesh} />}
    </>
  );
};
