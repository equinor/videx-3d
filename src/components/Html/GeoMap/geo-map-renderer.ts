import {
  BufferAttribute,
  BufferGeometry,
  Color,
  type ColorRepresentation,
  CustomBlending,
  DataTexture,
  FloatType,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  type Texture,
  Uniform,
  Vector4,
  WebGLRenderer,
} from 'three';
import { colorRampTexture } from '../../../common/color-ramps';
import {
  DATA_TILE_CELLS,
  DATA_TILE_DETAIL,
  DATA_TILE_RELIEF,
  type DataTile,
} from '../../../sdk/geometries/data-tile';
import {
  buildHeightFieldIndex,
  type HeightFieldTile,
} from '../../../sdk/geometries/height-field-clip';
import { mapProjectionScale } from '../../../sdk/projection/map-projections';
import {
  mapViewGrid,
  mapViewPlaneAt,
  type MapView,
} from '../../../sdk/projection/map-view';
import {
  geoTileRegion,
  geoTileSquareFrom,
} from '../../../sdk/tiles/geo-tile-keys';
import {
  geoTileCountOver,
  geoTileDepthFor,
} from '../../../sdk/tiles/geo-tile-select';
import { TILE_MAP_LANE, type TileStore } from '../../../sdk/tiles/tile-store';
import {
  TopDownTileSelection,
  type TopDownTileChoice,
} from '../../../sdk/tiles/top-down-tile-selection';
import type { Vec2 } from '../../../sdk/types/common';
import {
  geoTileSlots,
  type GeoTileContent,
  type GeoTileFormat,
  type GeoTileSlots,
} from '../../Layers/geo-tile-layer';
import { SceneryReliefAtlas } from '../../Scenery/scenery-relief-atlas';
import {
  reliefStoreSlots,
  type ReliefStoreSlots,
} from '../../Scenery/scenery-relief-store';
import { SceneryReliefTileTextures } from '../../Scenery/scenery-relief-tiles';
import fragmentShader from './shaders/geo-map-fragment.glsl';
import valueFragmentShader from './shaders/geo-map-value-fragment.glsl';
import vertexShader from './shaders/geo-map-vertex.glsl';

/** Cells along each side of a map's grid in the scene's map: the longitude and latitude are exact at its corners and interpolated between. */
const GEO_MAP_GRID = 8;
// The same in a projection, whose longitudes and latitudes bend across a whole hemisphere,
// and in the scene's map past SCENE_WIDE_FROM, where it bends too and may stop holding.
const PROJECTED_GRID = 32;
// Metres across past which the scene's map is drawn on the finer grid.
const SCENE_WIDE_FROM = 500000;
// How far a grid point may come back from its longitude and latitude through the scene's
// map, as a share of a grid cell, before the map is taken not to hold there.
const ROUND_TRIP = 0.05;
// The most a grid cell's corners may lie apart on the Earth, degrees: past it the scene's
// map tears there, and the cell is left out. Across a pole or the antimeridian it does not:
// the wide grid carries directions, not longitudes and latitudes.
const TEAR = 60;
const TEAR_DOT = Math.cos((TEAR * Math.PI) / 180);

// The fewest tiles a map holds, their relief alone (`DATA_TILE_CELLS`, some 154 KB a slot): a
// minimap's some 10 MB, with the ancestors that stand in while finer ones load.
const MIN_SLOTS = 64;
// The most, whatever the GPU allows: some 79 MB.
const MAX_SLOTS = 512;
// What a tile's relief holds, in bytes: its heights, normals and layers per node. A map's own
// store keeps as many tiles as most of its slots hold.
const RELIEF_BYTES = (DATA_TILE_CELLS + 3) ** 2 * (4 + 4 + 1);
// The deepest tile, as the stage's.
const MAX_DEPTH = 19;
// Device-pixel metres past which a projected view works out each pixel's longitude and
// latitude from the plane (see geo-map-fragment.glsl `uGeoMapExact`).
const EXACT_FROM = 100;
// What geo-map-fragment.glsl's uGeoMapProjection numbers each projection.
const PROJECTION_CODE = {
  scene: 0,
  'web-mercator': 1,
  'equal-earth': 2,
  'lambert-conformal-conic': 3,
};

/**
 * How many tiles a map of `width` x `height` CSS pixels at `pixelRatio` holds, at `cellPixels`
 * device pixels a cell (`DATA_TILE_CELLS` to a tile): about two and a half times the tiles a
 * view across it shows at the detail asked (the rest stand in while finer ones load, and come
 * in with a move), from 64, to no more than the GPU's texture arrays allow (`maxLayers`), and
 * 512 at most.
 */
export function geoMapTileSlots(
  width: number,
  height: number,
  pixelRatio: number,
  cellPixels: number,
  maxLayers = MAX_SLOTS,
): number {
  const tile = DATA_TILE_CELLS * Math.max(cellPixels, 0.25);
  const across =
    (Math.ceil((width * pixelRatio) / tile) + 1) *
    (Math.ceil((height * pixelRatio) / tile) + 1);
  return Math.min(
    Math.max(Math.ceil(across * 2.5), MIN_SLOTS),
    MAX_SLOTS,
    maxLayers,
  );
}

/** How a map draws the relief: see `GeoMapProps.mode`. */
export type GeoMapMode = 'shaded' | 'outline';

/** What a map's relief looks like beyond its colours (`SceneryReliefLooks`). */
export type GeoMapAppearance = {
  mode: GeoMapMode;
  /** the slope's vertical exaggeration in the shading */
  exaggeration: number;
  /** how strongly the slope shades, 0 to 1 */
  strength: number;
  /** the sea's colour where the look's seabed takes it */
  seaColor: ColorRepresentation;
  /** outline mode: the coast's and the contours' colour */
  outlineColor: ColorRepresentation;
  /** outline mode: the land's fill */
  outlineFill: ColorRepresentation;
  outlineFillOpacity: number;
};

/**
 * Where a map's relief tiles come from: a store of the relief's data tiles, their relief alone
 * loaded for it — the `World`'s, beside the main view's, where its `GeoRelief` holds the same
 * relief; else the map's own (`own`), which no `World` runs: the map sets its room and flushes
 * it as it chooses.
 */
export type GeoMapTileSource = {
  store: TileStore<DataTile>;
  /** the map's own store: its room set, and flushed, by the map */
  own: boolean;
  /** the height where no layer has data, metres over the sea (the tiles' base) */
  base: number;
};

/** A view to draw, and how much of it: two cross-fade while a projection gives way to another. */
export type GeoMapDrawnView = {
  view: MapView;
  /** 0 to 1 */
  opacity: number;
};

/**
 * A value layer a map draws over its relief (`GeoMapGridLayer`, `GeoMapPointHeatMap`): its
 * tiles' store — the `World`'s, shared with the scene's layer of the same source, or the
 * layer's own (`own`), which the map flushes — their size and format (`GeoTileLayerSource`'s),
 * and its look (geo-value-sample.glsl's uniforms, `useGeoValueLook`; its ramps the map's own).
 */
export type GeoMapValueLayer = {
  store: TileStore<GeoTileContent>;
  own: boolean;
  size: number;
  format: GeoTileFormat;
  uniforms: Record<string, Uniform>;
};

/**
 * Slots a map holds for a value layer's tiles (each some 17 KB, two half floats a texel), as
 * many as the GPU's texture arrays allow; it draws from no more than half of them, the rest for
 * the ancestors that stand in and the tiles a move brings in.
 */
export const GEO_MAP_VALUE_SLOTS = 256;
// Device pixels a value tile's texel spans, at most: the tiles finer only where the slots allow.
const VALUE_TEXEL_PIXELS = 2;
// Where no value tile is: one entry, no slot.
const NO_TILE = new Float32Array([0, 0, 1, -1]);

// A value layer's index of the tiles drawn (as `SceneryReliefAtlas`'s, its tiles' textures
// aside): which is drawn where, in degrees east and south of the view's middle.
class GeoMapValueIndex {
  readonly index = new Uniform(indexTexture(NO_TILE, 1, 1));
  readonly region = new Uniform(new Vector4(0, 0, 1, 0));

  set(tiles: HeightFieldTile[], region: [number, number, number, number]) {
    const index = buildHeightFieldIndex(tiles, region);
    if (!index) {
      this.write(NO_TILE, 1, 1);
      this.region.value.set(0, 0, 1, 0);
      return;
    }
    const [nx, nz] = index.size;
    this.write(index.data, nx, nz);
    this.region.value.set(index.origin[0], index.origin[1], index.entry, 0);
  }

  dispose() {
    this.index.value.dispose();
  }

  private write(data: Float32Array, width: number, height: number) {
    const texture = this.index.value;
    if (texture.image.width === width && texture.image.height === height) {
      (texture.image.data as Float32Array).set(data);
      texture.needsUpdate = true;
      return;
    }
    texture.dispose();
    this.index.value = indexTexture(data, width, height);
  }
}

function indexTexture(data: Float32Array, width: number, height: number) {
  const texture = new DataTexture(
    data.slice(),
    width,
    height,
    RGBAFormat,
    FloatType,
  );
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

// A value layer as a renderer draws it: its tiles in its slots, what it chooses of them, its
// index, its opacity (its band's fade with it), and a mesh over each of the relief's grids.
type ValueDrawn = {
  layer: GeoMapValueLayer;
  slots: GeoTileSlots;
  selection: TopDownTileSelection<GeoTileContent>;
  index: GeoMapValueIndex;
  opacity: Uniform<number>;
  meshes: Map<GeoMapMesh, Mesh>;
};

// A texture of this renderer's own over `shared`'s image: three ties a texture to every
// renderer that uploads it with a listener on its `dispose`, which a renderer's own disposal
// leaves behind, so a texture shared with the scene's renderer would keep every disposed
// map renderer alive. The clone shares the data; `syncShared` follows its changes.
function ownTexture<T extends Texture>(shared: T): T {
  const own = shared.clone() as T;
  own.version = shared.version;
  return own;
}

// Upload the shared texture's changes to this context: by the texture's own version, not the
// shared source's, which the scene's renderer would then upload again.
function syncShared(own: Texture, shared: Texture) {
  if (own.version !== shared.version) own.version = shared.version;
}

// One view's mesh: a grid over the canvas whose vertices carry their longitude and latitude
// from the middle (`aGeo`); in a projection, their point of its plane (`aPlane`); and in the
// scene's map seen wide, their direction from the Earth's centre (`aDir`).
class GeoMapMesh {
  readonly mesh: Mesh;
  readonly cells: number;
  readonly geometry = new BufferGeometry();
  // Every cell's two triangles at most: the cells kept are written to the front, and drawn.
  private readonly index: BufferAttribute;
  // Whether every cell is drawn now.
  private full = false;
  readonly geo: BufferAttribute;
  readonly plane: BufferAttribute;
  readonly dir: BufferAttribute;
  readonly material: ShaderMaterial;

  constructor(cells: number, uniforms: Record<string, Uniform>) {
    this.cells = cells;
    const count = (cells + 1) ** 2;
    const position = new Float32Array(count * 3);
    for (let j = 0; j <= cells; j++) {
      for (let i = 0; i <= cells; i++) {
        const at = (j * (cells + 1) + i) * 3;
        position[at] = (i / cells) * 2 - 1;
        position[at + 1] = 1 - (j / cells) * 2;
      }
    }
    this.index = new BufferAttribute(new Uint16Array(cells * cells * 6), 1);
    this.geo = new BufferAttribute(new Float32Array(count * 2), 2);
    this.plane = new BufferAttribute(new Float32Array(count * 2), 2);
    this.dir = new BufferAttribute(new Float32Array(count * 3), 3);
    this.geometry.setAttribute('position', new BufferAttribute(position, 3));
    this.geometry.setAttribute('aGeo', this.geo);
    this.geometry.setAttribute('aPlane', this.plane);
    this.geometry.setAttribute('aDir', this.dir);
    this.geometry.setIndex(this.index);
    this.keepCells();
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        ...uniforms,
        uGeoMapOpacity: new Uniform(1),
        uGeoMapProjection: new Uniform(0),
        uGeoMapCone: new Uniform(new Vector4()),
        uGeoMapExact: new Uniform(0),
        uGeoMapSphere: new Uniform(0),
      },
      depthTest: false,
      depthWrite: false,
      transparent: true,
      // Premultiplied, added: two views cross-fading sum to one.
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: OneFactor,
      blendDstAlpha: OneFactor,
    });
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }

  /** Draw only the cells `keep` keeps (column, row from the top left); all of them without one. */
  keepCells(keep?: (i: number, j: number) => boolean) {
    // All of them already: nothing to write.
    if (!keep && this.full) return;
    this.full = !keep;
    const cells = this.cells;
    const index = this.index.array as Uint16Array;
    let n = 0;
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        if (keep && !keep(i, j)) continue;
        const a = j * (cells + 1) + i;
        const b = a + 1;
        const c = a + cells + 1;
        index[n++] = a;
        index[n++] = c;
        index[n++] = b;
        index[n++] = b;
        index[n++] = c;
        index[n++] = c + 1;
      }
    }
    this.geometry.setDrawRange(0, n);
    this.index.clearUpdateRanges();
    if (n > 0) this.index.addUpdateRange(0, n);
    this.index.needsUpdate = true;
  }
}

// Tile `key` in an index's coordinates about the middle (degrees east and south of it), from
// `slot`: and across the far meridian (behind a pole in view), on its other side too, where the
// shaders take a longitude past it the short way round.
function placeTile(
  tiles: HeightFieldTile[],
  key: number,
  slot: number,
  centerLon: number,
  centerLat: number,
) {
  const [minX, minZ, width] = geoTileSquareFrom(key, centerLon, centerLat);
  tiles.push({ minX, minZ, width, slot });
  if (minX < -180) tiles.push({ minX: minX + 360, minZ, width, slot });
  if (minX + width > 180) tiles.push({ minX: minX - 360, minZ, width, slot });
}

/**
 * Draws a relief top-down on a canvas of its own, from a store of the relief's data tiles —
 * geographic, its layers merged over its base — their relief alone, chosen top-down for what
 * the view shows, at the detail it shows them at (`TopDownTileSelection`): a grid whose
 * vertices carry their longitude and latitude, and a fragment shader that reads the ground per
 * pixel through an index of the tiles drawn (`relief-atlas.glsl`). In the scene's own map, or
 * in a projection's plane (`MapView`'s `projected`): two views cross-fade while one gives way
 * to the other. A context of its own, so it holds the store's tiles on the GPU itself, in slots
 * of its own there, but no frame of the host's is spent: it renders only when asked. However
 * many layers, and however large, only the tiles in view are ever read.
 */
export class GeoMapRenderer {
  readonly canvas: HTMLCanvasElement;
  /** a tile came in or went: the map should be drawn again (see {@link setView}) */
  onTiles: () => void = () => {};
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera();
  private readonly uniforms: Record<string, Uniform>;
  private readonly meshes: Record<
    'scene' | 'sceneWide' | 'projected',
    GeoMapMesh[]
  >;
  // Bound while no store's slots are: one empty slot.
  private readonly placeholder: SceneryReliefTileTextures;
  private readonly atlas: SceneryReliefAtlas;
  // The most array layers this context's textures may have.
  private readonly maxLayers: number;
  // The looks and the colour ramps, shared with the scene, and this context's own of each.
  private readonly shared: [Texture, Texture][];
  private readonly base: Uniform<number>;
  private readonly latitude = new Uniform(0);
  private readonly look = new Vector4(0, 2, 0.8, 1);
  private readonly seaColor = new Color();
  private readonly outlineColor = new Color();
  private readonly outlineFill = new Vector4();
  private pixelRatio = 1;
  private cellPixels = 2;
  // The store drawn from, its tiles in this renderer's slots, and the map's selection of it;
  // whether it is the map's own, set and flushed here.
  private store: TileStore<DataTile> | null = null;
  private storeSlots: ReliefStoreSlots | null = null;
  private selection: TopDownTileSelection<DataTile> | null = null;
  private own = false;
  // The size, in CSS pixels, the slots were last sized for.
  private size: Vec2 = [1, 1];
  // The relief's own opacity (`GeoMapProps.opacity`): not the value layers'.
  private reliefOpacity = 1;
  // The value layers drawn over the relief, in their order.
  private values: ValueDrawn[] = [];

  /**
   * @param looks the relief's looks (`SceneryReliefLooks.texture`); not disposed here, and
   *   drawn from a texture of this renderer's own, so changes to it show at the next render
   * @throws if there is no WebGL 2 context to be had
   */
  constructor(looks: Texture) {
    this.renderer = new WebGLRenderer({
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;

    const context = this.renderer.getContext() as WebGL2RenderingContext;
    this.maxLayers = context.getParameter(
      context.MAX_ARRAY_TEXTURE_LAYERS,
    ) as number;
    this.placeholder = new SceneryReliefTileTextures(
      DATA_TILE_CELLS,
      1,
      DATA_TILE_DETAIL,
    );
    this.atlas = new SceneryReliefAtlas(this.placeholder);

    const ownLooks = ownTexture(looks);
    const ownRamps = ownTexture(colorRampTexture);
    this.shared = [
      [looks, ownLooks],
      [colorRampTexture, ownRamps],
    ];
    this.base = new Uniform(0);
    this.uniforms = {
      ...this.atlas.uniforms,
      uReliefBase: this.base,
      uGeoMapLatitude: this.latitude,
      uReliefLook: new Uniform(ownLooks),
      uColorRamps: new Uniform(ownRamps),
      uGeoMap: new Uniform(this.look),
      uSeaColor: new Uniform(this.seaColor),
      uOutlineColor: new Uniform(this.outlineColor),
      uOutlineFill: new Uniform(this.outlineFill),
    };
    // Two of each kind: a projection may cross-fade into another.
    this.meshes = { scene: [], sceneWide: [], projected: [] };
    for (let i = 0; i < 2; i++) {
      for (const kind of ['scene', 'sceneWide', 'projected'] as const) {
        const mesh = new GeoMapMesh(
          kind === 'scene' ? GEO_MAP_GRID : PROJECTED_GRID,
          this.uniforms,
        );
        mesh.mesh.visible = false;
        mesh.mesh.renderOrder = i;
        this.meshes[kind].push(mesh);
        this.scene.add(mesh.mesh);
      }
    }
  }

  /**
   * Where the tiles come from: another store's are let go, and the new one's taken as the view
   * asks for them (see {@link setView}), with their relief alone, beside its other users'
   * (`TopDownTileSelection`): in a lane of their own in the `World`'s, in the first in the map's
   * own.
   */
  setSource(source: GeoMapTileSource | null) {
    this.dropStore();
    this.atlas.set([], [0, 0, 0, 0]);
    if (!source) return;
    this.base.value = source.base;
    const { store, own } = source;
    this.store = store;
    this.own = own;
    const selection = new TopDownTileSelection<DataTile>(store, {
      // A tile holding all the data its nodes shade from ends the way down.
      info: tile => ({ leaf: tile.relief.sharp ?? tile.relief.leaf }),
      parts: DATA_TILE_RELIEF,
      lane: own ? 0 : TILE_MAP_LANE,
    });
    selection.onChange = () => this.onTiles();
    this.selection = selection;
    this.fitSlots();
  }

  /** Set the canvas's size in CSS pixels, and the device pixels to a CSS pixel. */
  setSize(width: number, height: number, pixelRatio: number) {
    this.pixelRatio = pixelRatio;
    this.size = [width, height];
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    this.fitSlots();
  }

  /** How it looks: the mode, the shading, the colours. */
  setAppearance(a: GeoMapAppearance) {
    this.look.x = a.mode === 'outline' ? 1 : 0;
    this.look.y = a.exaggeration;
    this.look.z = a.strength;
    this.seaColor.set(a.seaColor);
    this.outlineColor.set(a.outlineColor);
    const fill = new Color(a.outlineFill);
    this.outlineFill.set(fill.r, fill.g, fill.b, a.outlineFillOpacity);
  }

  /** How detailed the map is: device pixels a tile's cell spans, at most. */
  setCellPixels(cellPixels: number) {
    this.cellPixels = Math.max(cellPixels, 0.25);
    this.fitSlots();
  }

  /** The relief's own opacity, 0 to 1: the value layers over it keep theirs. */
  setReliefOpacity(opacity: number) {
    this.reliefOpacity = opacity;
  }

  /**
   * The value layers to draw over the relief, in their order (the last on top): another's
   * selection, index and meshes let go, and its store's slots in this renderer where no layer
   * left draws from it; a new one's made, and its tiles wanted as the view asks for them (see
   * {@link setView}).
   */
  setValueLayers(layers: readonly GeoMapValueLayer[]) {
    const kept: ValueDrawn[] = [];
    for (const drawn of this.values)
      if (layers.includes(drawn.layer)) kept.push(drawn);
      else this.dropValue(drawn, layers);
    this.values = layers.map(
      layer =>
        kept.find(drawn => drawn.layer === layer) ?? this.addValue(layer),
    );
    this.onTiles();
  }

  /** How much of a value layer shows, 0 to 1 (its opacity, its band's fade): none chosen at 0. */
  setValueOpacity(layer: GeoMapValueLayer, opacity: number) {
    const drawn = this.values.find(value => value.layer === layer);
    if (drawn) drawn.opacity.value = opacity;
  }

  private addValue(layer: GeoMapValueLayer): ValueDrawn {
    const { store } = layer;
    const slots = geoTileSlots(
      store,
      this.renderer,
      Math.min(GEO_MAP_VALUE_SLOTS, this.maxLayers),
      layer.size,
      layer.format,
    );
    const selection = new TopDownTileSelection<GeoTileContent>(store, {
      info: tile => ({ leaf: tile.leaf }),
      lane: layer.own ? 0 : TILE_MAP_LANE,
      covers: key => store.has(key),
    });
    selection.onChange = () => this.onTiles();
    const index = new GeoMapValueIndex();
    const opacity = new Uniform(1);
    const tiles = new Uniform(slots.textures.texture);
    const tileSize = new Uniform(layer.size);
    const meshes = new Map<GeoMapMesh, Mesh>();
    for (const view of this.allMeshes()) {
      const own = view.material.uniforms;
      const material = new ShaderMaterial({
        vertexShader,
        fragmentShader: valueFragmentShader,
        uniforms: {
          ...layer.uniforms,
          // The map's own ramps, in its context.
          uGeoValueRamps: this.uniforms.uColorRamps,
          uGeoTiles: tiles,
          uGeoTileSize: tileSize,
          uGeoValueIndex: index.index,
          uGeoValueRegion: index.region,
          uGeoValueOpacity: opacity,
          // Placed as the grid's relief is: the same uniforms; its view's opacity its own.
          uGeoMapLatitude: this.latitude,
          uGeoMapProjection: own.uGeoMapProjection,
          uGeoMapCone: own.uGeoMapCone,
          uGeoMapExact: own.uGeoMapExact,
          uGeoMapSphere: own.uGeoMapSphere,
          uGeoMapOpacity: new Uniform(1),
        },
        depthTest: false,
        depthWrite: false,
        transparent: true,
        // Premultiplied, over the relief.
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        blendSrcAlpha: OneFactor,
        blendDstAlpha: OneMinusSrcAlphaFactor,
      });
      const mesh = new Mesh(view.geometry, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.scene.add(mesh);
      meshes.set(view, mesh);
    }
    return { layer, slots, selection, index, opacity, meshes };
  }

  // A value layer let go of; its store's slots here too, unless one of `left` draws from it.
  private dropValue(drawn: ValueDrawn, left: readonly GeoMapValueLayer[] = []) {
    drawn.selection.dispose();
    for (const mesh of drawn.meshes.values()) {
      this.scene.remove(mesh);
      (mesh.material as ShaderMaterial).dispose();
    }
    drawn.index.dispose();
    const store = drawn.layer.store;
    if (!left.some(layer => layer !== drawn.layer && layer.store === store))
      store.releaseSlots(this.renderer, 'field');
  }

  // More slots for a map grown larger or finer than they hold: the store's let go in this
  // renderer, and taken again as drawn. Never fewer while it lives. The map's own store keeps as
  // many tiles as most of them hold, the rest left for those loading.
  private fitSlots() {
    const store = this.store;
    if (!store) return;
    const wanted = geoMapTileSlots(
      this.size[0],
      this.size[1],
      this.pixelRatio,
      this.cellPixels,
      this.maxLayers,
    );
    if (this.storeSlots && wanted <= this.storeSlots.textures.slots) return;
    store.releaseSlots(this.renderer, 'relief');
    this.storeSlots = reliefStoreSlots(store, this.renderer, wanted);
    if (this.own) store.setRoom(Math.floor(wanted * 0.9) * RELIEF_BYTES);
    this.drawFrom(this.storeSlots.textures);
    this.onTiles();
  }

  // The atlas drawn from `textures`: the store's slots, or the placeholder.
  private drawFrom(textures: SceneryReliefTileTextures) {
    const u = this.atlas.uniforms;
    u.uReliefAtlasHeights.value = textures.heights;
    u.uReliefAtlasNormals.value = textures.normals;
    u.uReliefAtlasLayers.value = textures.layers;
    u.uReliefAtlasRegion.value.w = textures.nodes - 3;
  }

  // The store let go of: its selection, and its slots in this renderer.
  private dropStore() {
    if (!this.store) return;
    this.selection?.dispose();
    this.selection = null;
    this.store.releaseSlots(this.renderer);
    this.storeSlots = null;
    this.store = null;
    this.own = false;
    this.drawFrom(this.placeholder);
  }

  /**
   * Place the views on the Earth — one, or two cross-fading, about the same middle: each
   * grid vertex takes its longitude and latitude relative to the middle's, in 64-bit floats
   * here so the shader keeps its precision in 32; choose the tiles they show, ask for those
   * not in, and index those that are about the middle. Call before {@link render}, and
   * again once {@link onTiles} says more came in.
   *
   * @param views the ground the canvas shows, in the scene's map or a projection's plane
   * @param toLonLat the scene's X/Z to longitude and latitude (`geoFrameLonLat`)
   * @param toXZ the reverse (`geoFrameXZ`): with it, the scene's map is drawn only where it
   *   holds — a grid point must come back where it was, and a cell must not span its seams
   *   — and left out farther off, where a transverse Mercator such as UTM folds and tears
   */
  setView(
    views: GeoMapDrawnView | GeoMapDrawnView[],
    toLonLat: (x: number, z: number) => Vec2,
    toXZ?: (longitude: number, latitude: number) => Vec2,
  ) {
    const list = (Array.isArray(views) ? views : [views]).slice(0, 2);
    if (!list.length) return;
    const first = list[0].view;
    const [centerLon, centerLat] =
      first.lonLat ?? toLonLat(first.center[0], first.center[1]);
    this.latitude.value = centerLat;
    const devicePixel = first.metresPerPixel / this.pixelRatio;
    this.look.w = devicePixel;

    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    // Per projected view: the scale at the middle, for each tile's depth.
    const scales: { view: MapView; scale: number }[] = [];
    const used = { scene: 0, sceneWide: 0, projected: 0 };
    for (const mesh of this.allMeshes()) mesh.mesh.visible = false;
    for (const value of this.values)
      for (const mesh of value.meshes.values()) mesh.visible = false;
    list.forEach(({ view, opacity }, order) => {
      const projected = view.projected;
      const wide =
        Math.max(view.size[0], view.size[1]) * view.metresPerPixel >
        SCENE_WIDE_FROM;
      const kind = projected ? 'projected' : wide ? 'sceneWide' : 'scene';
      const mesh = this.meshes[kind][used[kind]++];
      const uniforms = mesh.material.uniforms;
      // No relief given: only its value layers drawn.
      mesh.mesh.visible = opacity > 0 && !!this.selection;
      mesh.mesh.renderOrder = order;
      uniforms.uGeoMapOpacity.value = opacity * this.reliefOpacity;
      // The value layers over this view's relief, over both views', in their order.
      this.values.forEach((value, rank) => {
        const over = value.meshes.get(mesh)!;
        over.visible = opacity > 0 && value.opacity.value > 0;
        over.renderOrder = 2 + 2 * rank + order;
        (over.material as ShaderMaterial).uniforms.uGeoMapOpacity.value =
          opacity;
      });
      uniforms.uGeoMapProjection.value = projected
        ? PROJECTION_CODE[projected.plane.projection.name]
        : 0;
      const cone = projected?.plane.projection.cone;
      if (cone)
        (uniforms.uGeoMapCone.value as Vector4).set(
          cone.n,
          cone.rf,
          cone.rho0,
          cone.rhoEnd,
        );
      // Wide: per pixel from the plane, which 32 bits hold to a metre or two, so no grid
      // cell straddling the map's edge smears it; close: interpolated, more precise.
      uniforms.uGeoMapExact.value =
        projected && view.metresPerPixel / this.pixelRatio > EXACT_FROM ? 1 : 0;
      // The scene's map seen wide: directions, interpolated through a pole or across the
      // antimeridian without a jump, and turned into longitude and latitude per pixel.
      uniforms.uGeoMapSphere.value = kind === 'sceneWide' ? 1 : 0;
      const geo = mesh.geo.array as Float32Array;
      const plane = mesh.plane.array as Float32Array;
      const dir = mesh.dir.array as Float32Array;
      const cells = mesh.cells;
      const row = cells + 1;
      const put = (i: number, lon: number, lat: number) => {
        // Across the antimeridian: the short way round.
        let dLon = lon - centerLon;
        dLon -= 360 * Math.floor((dLon + 180) / 360);
        geo[i * 2] = dLon;
        geo[i * 2 + 1] = lat - centerLat;
        // Its direction, longitude from the middle's: x toward it, z north.
        const l = (dLon * Math.PI) / 180;
        const p = (lat * Math.PI) / 180;
        dir[i * 3] = Math.cos(p) * Math.cos(l);
        dir[i * 3 + 1] = Math.cos(p) * Math.sin(l);
        dir[i * 3 + 2] = Math.sin(p);
      };
      // The tiles are chosen over the points drawn.
      const extend = (i: number) => {
        const dLon = geo[i * 2];
        const dLat = geo[i * 2 + 1];
        if (dLon < minLon) minLon = dLon;
        if (dLon > maxLon) maxLon = dLon;
        if (dLat < minLat) minLat = dLat;
        if (dLat > maxLat) maxLat = dLat;
      };
      if (projected) {
        const { plane: map } = projected;
        for (let j = 0; j <= cells; j++) {
          for (let i = 0; i <= cells; i++) {
            const k = j * row + i;
            const [u, v] = mapViewPlaneAt(
              view,
              (i / cells) * view.size[0],
              (j / cells) * view.size[1],
            );
            plane[k * 2] = u;
            plane[k * 2 + 1] = v;
            const [dLon, lat] = map.lonLatAt(u, v);
            put(k, dLon + map.meridian, lat);
            extend(k);
          }
        }
        scales.push({ view, scale: projected.scale });
      } else {
        // Where the scene's map holds: its point comes back through it.
        const holds = new Uint8Array(row * row);
        const tolerance =
          (ROUND_TRIP *
            Math.max(view.size[0], view.size[1]) *
            view.metresPerPixel) /
          cells;
        mapViewGrid(view, cells).forEach(([x, z], k) => {
          const [lon, lat] = toLonLat(x, z);
          let ok = Number.isFinite(lon) && Number.isFinite(lat);
          if (ok && toXZ) {
            const [bx, bz] = toXZ(lon, lat);
            ok = Math.hypot(bx - x, bz - z) <= tolerance;
          }
          holds[k] = ok ? 1 : 0;
          put(k, ok ? lon : centerLon, ok ? lat : centerLat);
        });
        if (toXZ) {
          // A tear: corners farther apart on the Earth than any cell spans.
          const near = (a: number, b: number) =>
            dir[a * 3] * dir[b * 3] +
              dir[a * 3 + 1] * dir[b * 3 + 1] +
              dir[a * 3 + 2] * dir[b * 3 + 2] >=
            TEAR_DOT;
          const keep = (i: number, j: number) => {
            const a = j * row + i;
            const b = a + 1;
            const c = a + row;
            const d = c + 1;
            return (
              !!holds[a] &&
              !!holds[b] &&
              !!holds[c] &&
              !!holds[d] &&
              near(a, b) &&
              near(a, c) &&
              near(a, d) &&
              near(b, c) &&
              near(b, d) &&
              near(c, d)
            );
          };
          mesh.keepCells(keep);
          for (let j = 0; j < cells; j++)
            for (let i = 0; i < cells; i++)
              if (keep(i, j)) {
                const a = j * row + i;
                extend(a);
                extend(a + 1);
                extend(a + row);
                extend(a + row + 1);
              }
        } else {
          mesh.keepCells();
          for (let k = 0; k < holds.length; k++) extend(k);
        }
      }
      mesh.geo.needsUpdate = true;
      mesh.plane.needsUpdate = true;
      mesh.dir.needsUpdate = true;
    });

    const selection = this.selection;
    const storeSlots = this.storeSlots;
    // Nothing of the scene's map holds in view: nothing to load.
    if (!(minLon <= maxLon)) return;
    // A pixel's margin, for the slope's neighbours at the edge.
    const padLon = (maxLon - minLon) / Math.max(first.size[0], 1);
    const padLat = (maxLat - minLat) / Math.max(first.size[1], 1);
    // All the way round in longitude about a pole in view: every longitude, and up to the
    // pole, which lie between the grid's points.
    const round = maxLon - minLon > 270;
    if (round) {
      minLon = -180;
      maxLon = 180;
    }
    const south =
      round && centerLat + minLat < -45
        ? -90
        : Math.max(centerLat + minLat - padLat, -90);
    const north =
      round && centerLat + maxLat > 45
        ? 90
        : Math.min(centerLat + maxLat + padLat, 90);
    const bounds: [number, number, number, number] = [
      centerLon + minLon - padLon,
      south,
      centerLon + maxLon + padLon,
      north,
    ];
    // In the indexes' coordinates: degrees east and south of the middle.
    const region: [number, number, number, number] = [
      minLon - padLon,
      centerLat - north,
      maxLon + padLon,
      centerLat - south,
    ];
    if (selection && storeSlots) {
      // No more tiles than half the slots hold: the rest are for the ancestors that stand in,
      // and for the tiles a move brings in. A leaf's cells may be a third coarser than its
      // data: a level more holds all of it.
      const choice = this.tileChoice(
        bounds,
        scales,
        devicePixel,
        centerLat,
        DATA_TILE_CELLS,
        this.cellPixels,
        Math.floor(storeSlots.textures.slots / 2),
      );
      choice.pastLeaf = 1;
      const store = selection.store;
      // A tile with no slot (all taken) is passed over: its ancestor stands in.
      const draw = selection.choose(
        choice,
        (key, tile) => storeSlots.slotOf(key, tile) >= 0,
      );
      // The map's own store: no `World` flushes it. Its loads go on as they come back.
      if (this.own) store.flush();
      const tiles: HeightFieldTile[] = [];
      for (const key of draw) {
        const tile = store.get(key);
        const slot = tile ? storeSlots.slotOf(key, tile) : -1;
        if (slot >= 0) placeTile(tiles, key, slot, centerLon, centerLat);
      }
      this.atlas.set(tiles, region);
    }
    for (const value of this.values)
      this.chooseValues(
        value,
        bounds,
        region,
        scales,
        devicePixel,
        centerLon,
        centerLat,
      );
  }

  // What a selection chooses over `bounds`: as fine as `cellPixels` device pixels a cell (`cells`
  // to a tile) at the middle, but no more tiles than `most`. In a projection a pixel spans less
  // ground where it scales the map up (Mercator toward the poles): a tile there is chosen as fine
  // as its own scale asks, less the same cut.
  private tileChoice(
    bounds: [number, number, number, number],
    scales: readonly { view: MapView; scale: number }[],
    devicePixel: number,
    centerLat: number,
    cells: number,
    cellPixels: number,
    most: number,
  ): TopDownTileChoice {
    const asked = geoTileDepthFor(
      cellPixels * devicePixel,
      cells,
      MAX_DEPTH,
      centerLat,
    );
    let depth = asked;
    while (depth > 0 && geoTileCountOver(bounds, depth) > most) depth--;
    const depthAt = scales.length
      ? (key: number) => {
          const [west, top, span] = geoTileRegion(key);
          const longitude = west + span / 2;
          const latitude = Math.max(Math.min(top - span / 2, 89), -89);
          let finest = 0;
          for (const { view, scale } of scales) {
            const plane = view.projected!.plane;
            const here = mapProjectionScale(
              plane.projection,
              longitude - plane.meridian,
              latitude,
            );
            const ground =
              ((view.metresPerPixel / this.pixelRatio) * scale) / here;
            finest = Math.max(
              finest,
              geoTileDepthFor(cellPixels * ground, cells, MAX_DEPTH, latitude),
            );
          }
          return Math.max(finest - (asked - depth), 0);
        }
      : undefined;
    return { bounds, depth, depthAt };
  }

  // A value layer's tiles over the view chosen, wanted and indexed: none while it is hidden. A
  // tile with nothing on it is indexed with no slot (nothing is drawn there, nothing stands in).
  private chooseValues(
    value: ValueDrawn,
    bounds: [number, number, number, number],
    region: [number, number, number, number],
    scales: readonly { view: MapView; scale: number }[],
    devicePixel: number,
    centerLon: number,
    centerLat: number,
  ) {
    if (value.opacity.value <= 0) {
      value.index.set([], region);
      return;
    }
    const { layer, selection, slots } = value;
    const store = layer.store;
    const choice = this.tileChoice(
      bounds,
      scales,
      devicePixel,
      centerLat,
      layer.size,
      VALUE_TEXEL_PIXELS,
      Math.floor(slots.textures.slots / 2),
    );
    const draw = selection.choose(
      choice,
      (key, tile) => tile.empty || slots.slotOf(key, tile) >= 0,
    );
    if (layer.own) store.flush();
    const tiles: HeightFieldTile[] = [];
    for (const key of draw) {
      const tile = store.get(key);
      // Not covered: nothing there.
      if (!tile) continue;
      const slot = tile.empty ? -1 : slots.slotOf(key, tile);
      if (slot >= 0 || tile.empty)
        placeTile(tiles, key, slot, centerLon, centerLat);
    }
    value.index.set(tiles, region);
  }

  private allMeshes() {
    return [
      ...this.meshes.scene,
      ...this.meshes.sceneWide,
      ...this.meshes.projected,
    ];
  }

  render() {
    for (const [shared, own] of this.shared) syncShared(own, shared);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.onTiles = () => {};
    // The stores' slots in this renderer given back with it.
    for (const value of this.values) this.dropValue(value);
    this.values = [];
    this.dropStore();
    this.placeholder.dispose();
    this.atlas.dispose();
    for (const [, own] of this.shared) own.dispose();
    for (const mesh of this.allMeshes()) mesh.dispose();
    this.renderer.dispose();
    // Browsers allow only so many contexts: give it back now, not when it is collected.
    this.renderer.forceContextLoss();
  }
}
