import {
  type DataArrayTexture,
  DataTexture,
  FloatType,
  HalfFloatType,
  type IUniform,
  LinearFilter,
  LinearMipmapLinearFilter,
  type Material,
  Matrix3,
  Mesh,
  NearestFilter,
  NoBlending,
  RedFormat,
  RGBAFormat,
  RGFormat,
  Scene,
  ShaderMaterial,
  type Texture,
  Uniform,
  Vector2,
  Vector3,
  Vector4,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { createClipSpaceCamera } from '../../sdk/utils/depth-buffer';
import { renderAside } from '../../sdk/utils/render-aside';
import { GroundMap } from '../../sdk/materials/ground-map';
import {
  geoReliefTileGrid,
  type GeoReliefGrid,
  type GeoReliefGridRequest,
} from '../../sdk/geometries/relief-tiles';
import {
  conformalOffset,
  geodeticLatitude,
  type ConformalOrigin,
} from '../../sdk/projection/conformal-sphere';
import type { Globe } from '../../sdk/projection/globe';
import { geoTileRegion } from '../../sdk/tiles/geo-tile-keys';
import {
  geoTileCoverIndex,
  type GeoTileCoverIndex,
} from '../../sdk/tiles/tile-cover';
import type { ReliefTileLoader } from '../Layers/relief-tile-loader';
import type { CloudMapTerrain } from './scenery-cloud-map';
import { createSceneryGeometry } from './scenery-material';
import fragmentShader from './shaders/ground-terrain.glsl';

// The Earth's heights: the geographic quadtree's 8 tiles of 90° (depth 1), 512 cells each, so
// some 20 km apart; drawn into a cube map of as many texels a face's side.
const EARTH_DEPTH = 1;
const EARTH_CELLS = 512;
const EARTH_FACE = 512;
// From a store's tiles, the base level at this depth at most: 128 tiles of 22.5° and 128 cells,
// as fine as a face's texels; a deeper base level's 512 tiles and more would take all the slots
// at once, and the map would never be drawn.
const EARTH_TILE_DEPTH = 3;
// Conformal latitudes the geodetic ones are tabled at (ground-terrain.glsl): the table's
// interpolation is good to some 25 m.
const LATITUDES = 128;
const DEG = Math.PI / 180;

/**
 * A map of the ground about the camera: tiles of the quadtree's `depth` with `cells` along a
 * side, drawn into a square of `size` texels a side reaching `reach` (world units) from its
 * middle to its sides. Made again once the camera's foot is `move` of its reach from its
 * middle, below `highest` (from higher up, the coarser maps do); of at most `mostTiles`
 * tiles (toward a pole their longitudes narrow). From a store's tiles (`SceneryGroundTiles`),
 * read to `tileDepth`, whose tiles' cells are as fine as those.
 */
type GroundLevelSpec = {
  depth: number;
  cells: number;
  tileDepth: number;
  size: number;
  reach: number;
  move: number;
  highest: number;
  mostTiles: number;
};

// About the camera, for the clouds and the sea far off: tiles of 1.4° (depth 7), 256 cells
// each (some 600 m), some 400 m a texel; from a store's tiles, of depth 8 (128 cells of 611 m).
const NEAR: GroundLevelSpec = {
  depth: 7,
  cells: 256,
  tileDepth: 8,
  size: 512,
  reach: 100000,
  move: 0.3,
  highest: 300000,
  mostTiles: 48,
};
// Close to it, for the sea's shallows: tiles of 0.18° (depth 10), 256 cells each (some 75 m),
// some 60 m a texel; from a store's tiles, of depth 11 (128 cells of 76 m).
const FINE: GroundLevelSpec = {
  depth: 10,
  cells: 256,
  tileDepth: 11,
  size: 512,
  reach: 15000,
  move: 0.3,
  highest: 30000,
  mostTiles: 48,
};
// The most squares a map's index (geoTileCoverIndex) takes along a parallel.
const INDEX_COLUMNS = 64;

/**
 * The tiles a {@link SceneryGround} draws its maps from, in place of a relief's loader
 * (documents/tiles-redesign.md, "Tiles as a service"): a store's tiles in, their heights in
 * texture slots of the renderer it draws with. The Earth's map is drawn from the base level (no
 * deeper than depth 3), the maps about the camera from the finest tile in over each square of
 * their depth.
 */
export type SceneryGroundTiles = {
  /** what its tiles are made from: another, and the maps are drawn anew */
  key: string;
  /** counts the tiles come in and let go */
  readonly version: number;
  /** its base level is in: the Earth's map is drawn from it, nothing before */
  readonly ready: boolean;
  baseDepth: number;
  /** cells along a tile's side: its heights `cells + 3` texels a side, a border of one round them and one more node */
  cells: number;
  /** its tiles' heights, metres (32-bit floats), a layer a slot */
  heights: DataArrayTexture;
  /** whether the tile is in */
  has(key: number): boolean;
  /** the tile's slot, put in now; -1 for none */
  slotOf(key: number): number;
  /** the highest ground in the tile, metres */
  highest(key: number): number;
};

const vertexShader = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** A map's place: its middle (unit, fixed on the Earth), east and north there. */
export type GroundLevelFrame = {
  centre: Vector3;
  east: Vector3;
  north: Vector3;
};

// A map about the camera as it is drawn and asked for.
class GroundLevel {
  readonly targets: [WebGLRenderTarget, WebGLRenderTarget];
  index = 0;
  // Its grid, where it lies (degrees), and what it was drawn for.
  grid: {
    grid: GeoReliefGrid;
    latitude: number;
    longitude: number;
  } | null = null;
  // From tiles: where it lies (degrees), the tiles it was drawn from (each square's, its
  // index's keys), the tiles' version it was last looked at for, and their highest ground.
  at: { latitude: number; longitude: number } | null = null;
  cover = '';
  coverFor = -1;
  highest = 0;
  origin: ConformalOrigin | null = null;
  frame: GroundLevelFrame | null = null;
  drawn = false;
  loading = false;

  constructor(readonly spec: GroundLevelSpec) {
    const target = () =>
      new WebGLRenderTarget(spec.size, spec.size, {
        format: RGFormat,
        type: HalfFloatType,
        depthBuffer: false,
        generateMipmaps: false,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
      });
    this.targets = [target(), target()];
  }

  get texture(): Texture {
    return this.targets[this.index].texture;
  }

  reset() {
    this.grid = null;
    this.at = null;
    this.cover = '';
    this.coverFor = -1;
    this.highest = 0;
    this.frame = null;
    this.drawn = false;
    this.loading = false;
  }

  dispose() {
    for (const target of this.targets) target.dispose();
  }
}

/**
 * What the 3D clouds read of the ground, in the frame fixed on the Earth (cloud-march.glsl):
 * the Earth's map, and the one about the camera with its place.
 */
export type GroundCloudView = {
  earth: Texture | null;
  near: Texture | null;
  centre: Vector3;
  east: Vector3;
  north: Vector3;
  /** how far the map about the camera reaches from its middle to its sides, as a tangent */
  reach: number;
  /** the highest ground in, metres */
  highest: number;
};

/**
 * The ground under a `Scenery`, from a relief's tiles (its `World`'s relief loader, or the
 * tiles of its `World`'s relief store, {@link setTiles}), in the frame fixed on the Earth: over
 * the whole Earth, a cube map of its height (a), and of its height and its slope east and north
 * (r, g, b) never under the sea's level, which the 3D clouds rise over, some 20 km to a texel;
 * about the camera a finer map, some 400 m to a texel, and close to it a finer one still, some
 * 60 m, their height in g (r never under the sea's level). Drawn on the GPU from grids of
 * longitude and latitude, or from the tiles in their texture slots, through the globe's
 * conformal sphere (ground-terrain.glsl). Shared as the scene's {@link GroundMap} ({@link map}):
 * what reads how deep the sea is (its surface), and the clouds ({@link cloudView}).
 */
export class SceneryGround {
  /** the maps, where they lie in the world: what the sea and what lies in it read */
  readonly map: GroundMap;
  /** draws the maps: compile it before they are drawn */
  readonly generator: Mesh;
  /** counts the Earth's heights drawn: what was made of the last (the cloud map) is stale */
  version = 0;
  private readonly material: ShaderMaterial;
  private readonly earth: WebGLCubeRenderTarget;
  private readonly near = new GroundLevel(NEAR);
  private readonly fine = new GroundLevel(FINE);
  private source: ReliefTileLoader | null = null;
  // A store's tiles: taken over the loader where both are given.
  private tiles: SceneryGroundTiles | null = null;
  // Bumped with each new source: what loads for an old one is let go.
  private generation = 0;
  private earthGrid: GeoReliefGrid | null = null;
  private earthOrigin: ConformalOrigin | null = null;
  private earthDrawn = false;
  private earthHighest = 0;
  // The world's directions into the frame fixed on the Earth.
  private readonly toEarth = new Matrix3();
  private readonly toWorld = new Matrix3();
  private readonly scene = new Scene();
  private readonly camera = createClipSpaceCamera();
  private readonly cloud: GroundCloudView = {
    earth: null,
    near: null,
    centre: new Vector3(0, 0, 1),
    east: new Vector3(1, 0, 0),
    north: new Vector3(0, 1, 0),
    reach: 1,
    highest: 0,
  };

  /** @param map where to draw the maps (default one of its own): a sky's (`SceneryMaterial.groundMap`) */
  constructor(map = new GroundMap()) {
    this.map = map;
    this.material = new ShaderMaterial({
      name: 'scenery-ground',
      vertexShader,
      fragmentShader,
      defines: { TERRAIN_LATITUDES: LATITUDES },
      uniforms: {
        uMapFace: new Uniform(0),
        uMapSize: new Uniform(EARTH_FACE),
        uMapSeed: new Uniform(0),
        uTerrainGrid: new Uniform<Texture | null>(null),
        uTerrainGridSize: new Uniform(new Vector2(1, 1)),
        uTerrainGridPlace: new Uniform(new Vector3(0, 0, 1)),
        uTerrainLatitudes: new Uniform(
          new Array<number>(LATITUDES + 1).fill(0),
        ),
        uTerrainLongitude: new Uniform(new Vector2()),
        uTerrainMode: new Uniform(0),
        uTerrainNearCentre: new Uniform(new Vector3(0, 0, 1)),
        uTerrainNearEast: new Uniform(new Vector3(1, 0, 0)),
        uTerrainNearNorth: new Uniform(new Vector3(0, 1, 0)),
        uTerrainNearReach: new Uniform(1),
        uTerrainRadius: new Uniform(6371000),
        uTerrainSource: new Uniform(0),
        uTerrainTileHeights: new Uniform<Texture | null>(null),
        uTerrainTileCells: new Uniform(1),
        uTerrainIndex: new Uniform<Texture | null>(null),
        uTerrainIndexPlace: new Uniform(new Vector3(0, 0, 1)),
        uTerrainIndexSize: new Uniform(new Vector2(1, 1)),
      },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
    this.generator = new Mesh(createSceneryGeometry(), this.material);
    this.generator.frustumCulled = false;
    this.earth = new WebGLCubeRenderTarget(EARTH_FACE, {
      format: RGBAFormat,
      type: HalfFloatType,
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      magFilter: LinearFilter,
    });
  }

  // Whether it has a ground to draw: a loader, or a store's tiles.
  private get fed(): boolean {
    return this.source !== null || this.tiles !== null;
  }

  /** Whether what rises over it should wait for it: with a source, until the Earth's heights are drawn. */
  get waiting(): boolean {
    return this.fed && !this.earthDrawn;
  }

  /** What the cloud map is drawn over: the Earth's map, once drawn; null without one. */
  get mapTerrain(): CloudMapTerrain | null {
    return this.fed && this.earthDrawn
      ? { texture: this.earth.texture, version: this.version }
      : null;
  }

  /** What the 3D clouds read of it, as drawn so far (see {@link GroundCloudView}). */
  get cloudView(): GroundCloudView {
    const view = this.cloud;
    view.earth = this.fed && this.earthDrawn ? this.earth.texture : null;
    const near = this.near;
    view.near = this.fed && near.drawn ? near.texture : null;
    if (near.frame) {
      view.centre.copy(near.frame.centre);
      view.east.copy(near.frame.east);
      view.north.copy(near.frame.north);
    }
    view.highest = Math.max(
      this.earthHighest,
      near.drawn ? near.highest : 0,
      0,
    );
    return view;
  }

  /** The relief to take the ground from; null for none (the sea's level everywhere). */
  setSource(source: ReliefTileLoader | null) {
    if (source?.key === this.source?.key) {
      this.source = source;
      return;
    }
    this.source = source;
    if (!this.tiles) this.restart();
  }

  /**
   * A store's tiles to draw the ground from, in place of the loader (`setSource`) while given:
   * the World's relief store, its heights in this renderer's slots (`reliefGroundTiles`); null
   * for none.
   */
  setTiles(tiles: SceneryGroundTiles | null) {
    if (tiles?.key === this.tiles?.key) {
      this.tiles = tiles;
      return;
    }
    this.tiles = tiles;
    this.restart();
  }

  // Every map drawn anew, from the tiles or the loader; the Earth's grid asked of the loader.
  private restart() {
    const generation = ++this.generation;
    this.earthGrid = null;
    this.earthDrawn = false;
    this.earthHighest = 0;
    this.near.reset();
    this.fine.reset();
    this.map.uniforms.uGround.value.set(0, 0, 0, 0);
    this.version++;
    const source = this.source;
    if (!source || this.tiles) return;
    const columns = 2 ** (EARTH_DEPTH + 1);
    const rows = 2 ** EARTH_DEPTH;
    loadGrid(
      source,
      {
        depth: EARTH_DEPTH,
        firstColumn: 0,
        tileColumns: columns,
        firstRow: 0,
        tileRows: rows,
      },
      EARTH_CELLS,
    ).then(grid => {
      if (generation !== this.generation) return;
      this.earthGrid = grid;
    });
  }

  /**
   * Draw what has come in, for `globe` as it lies now, and ask for the ground about the
   * camera at `position` (world) as it moves; where the maps lie in the world. In the frame
   * loop.
   */
  update(renderer: WebGLRenderer, globe: Globe, position: Vector3) {
    const origin = globe.conformalOrigin;
    const on = this.map.uniforms.uGround.value;
    if (!origin || !this.fed) {
      on.set(0, 0, 0, 0);
      return;
    }
    if (this.tiles) {
      this.updateTiles(renderer, globe, position, origin, this.tiles);
      return;
    }
    if (this.earthGrid && (!this.earthDrawn || this.earthOrigin !== origin)) {
      this.draw(renderer, this.earthGrid, origin, null);
      this.earthOrigin = origin;
      this.earthDrawn = true;
      this.earthHighest = this.earthGrid.max;
      this.version++;
    }
    const low = globe.altitude(position);
    const at = low < NEAR.highest ? globe.geographic(position) : null;
    for (const level of [this.near, this.fine]) {
      // Asked for once the camera's foot has moved far enough from the last one's middle;
      // drawn once in, and again for another frame.
      const { spec } = level;
      if (at && low < spec.highest && !level.loading) {
        const last = level.grid;
        if (
          !last ||
          greatCircle(
            at.latitude,
            at.longitude,
            last.latitude,
            last.longitude,
          ) *
            globe.radius >
            spec.move * spec.reach
        )
          this.loadLevel(level, at.latitude, at.longitude, globe.radius);
      }
      if (level.grid && (!level.drawn || level.origin !== origin)) {
        const { grid, latitude, longitude } = level.grid;
        const frame = groundLevelFrame(origin, latitude, longitude);
        level.index = 1 - level.index;
        this.draw(renderer, grid, origin, level, frame, globe.radius);
        level.origin = origin;
        level.frame = frame;
        level.drawn = true;
        level.highest = grid.max;
      }
    }
    this.cloud.reach = NEAR.reach / globe.radius;
    this.place(globe);
  }

  // From a store's tiles: the Earth's map from its base level once that is in, and each map
  // about the camera from the finest tile in over each square of its depth, drawn again as the
  // camera's foot moves as far as from a grid, or the tiles under it change.
  private updateTiles(
    renderer: WebGLRenderer,
    globe: Globe,
    position: Vector3,
    origin: ConformalOrigin,
    tiles: SceneryGroundTiles,
  ) {
    if (tiles.ready && (!this.earthDrawn || this.earthOrigin !== origin)) {
      const index = geoTileCoverIndex(
        [-180, -90, 180, 90],
        Math.min(tiles.baseDepth, EARTH_TILE_DEPTH),
        key => tiles.has(key),
        Infinity,
      );
      const highest = this.drawTiles(renderer, tiles, index, origin, null);
      // Short of slots, drawn again next frame; nothing reads it before.
      if (highest !== null) {
        this.earthOrigin = origin;
        this.earthDrawn = true;
        this.earthHighest = highest;
        this.version++;
      }
    }
    const low = globe.altitude(position);
    const at = low < NEAR.highest ? globe.geographic(position) : null;
    for (const level of [this.near, this.fine]) {
      const { spec } = level;
      if (at && low < spec.highest) {
        const last = level.at;
        if (
          !last ||
          greatCircle(
            at.latitude,
            at.longitude,
            last.latitude,
            last.longitude,
          ) *
            globe.radius >
            spec.move * spec.reach
        ) {
          level.at = { latitude: at.latitude, longitude: at.longitude };
          level.coverFor = -1;
        }
      }
      // Looked at again once the tiles changed; drawn again where those under it did.
      if (
        !level.at ||
        !tiles.ready ||
        (level.coverFor === tiles.version &&
          level.drawn &&
          level.origin === origin)
      )
        continue;
      level.coverFor = tiles.version;
      const { latitude, longitude } = level.at;
      const { south, north, across } = levelBox(
        latitude,
        spec.reach,
        globe.radius,
      );
      const index = geoTileCoverIndex(
        [longitude - across, south, longitude + across, north],
        spec.tileDepth,
        key => tiles.has(key),
        INDEX_COLUMNS,
      );
      const cover = index.keys.join(',');
      if (cover === level.cover && level.drawn && level.origin === origin)
        continue;
      const frame = groundLevelFrame(origin, latitude, longitude);
      level.index = 1 - level.index;
      const highest = this.drawTiles(
        renderer,
        tiles,
        index,
        origin,
        level,
        frame,
        globe.radius,
      );
      level.origin = origin;
      level.frame = frame;
      level.drawn = true;
      // Short of slots, some of its squares lie at the sea's level: drawn again next frame.
      if (highest === null) {
        level.cover = '';
        level.coverFor = -1;
      } else {
        level.cover = cover;
        level.highest = highest;
      }
    }
    this.cloud.reach = NEAR.reach / globe.radius;
    this.place(globe);
  }

  // Where the maps lie in the world (GroundMap): the Earth's centre, the world's directions
  // into the frame fixed on the Earth, and into each map's square.
  private place(globe: Globe) {
    const u = this.map.uniforms;
    earthFrame(globe, this.toEarth);
    this.toWorld.copy(this.toEarth).transpose();
    const up = globe.up;
    u.uGroundUp.value.copy(up);
    const c = globe.discCentre;
    // Off, the flat disc is taken as the plane touching a sphere of the Earth's radius.
    u.uGroundCentre.value.set(
      c.x,
      c.y,
      c.z,
      globe.enabled ? globe.centreDepth : globe.radius,
    );
    u.uGroundEarth.value = this.earthDrawn ? this.earth.texture : null;
    u.uGroundEarthFromWorld.value.copy(this.toEarth);
    const levels: [GroundLevel, IUniform<Texture | null>, IUniform<Matrix3>][] =
      [
        [this.near, u.uGroundNear, u.uGroundNearFromWorld],
        [this.fine, u.uGroundFine, u.uGroundFineFromWorld],
      ];
    for (const [level, texture, fromWorld] of levels) {
      texture.value = level.drawn ? level.texture : null;
      if (level.frame)
        groundLevelFromWorld(
          level.frame,
          level.spec.reach / globe.radius,
          this.toWorld,
          fromWorld.value,
        );
    }
    u.uGround.value.set(
      this.earthDrawn ? 1 : 0,
      this.near.drawn ? 1 : 0,
      this.fine.drawn ? 1 : 0,
      0,
    );
  }

  // The tiles about `latitude`, `longitude` (degrees) that `level`'s square takes in.
  private loadLevel(
    level: GroundLevel,
    latitude: number,
    longitude: number,
    radius: number,
  ) {
    const source = this.source;
    if (!source) return;
    const { depth, cells, reach: levelReach, mostTiles } = level.spec;
    const generation = this.generation;
    const span = 180 / 2 ** depth;
    const { south, north, across } = levelBox(latitude, levelReach, radius);
    const rows = 2 ** depth;
    const firstRow = Math.min(Math.floor((90 - north) / span), rows - 1);
    const lastRow = Math.min(Math.floor((90 - south) / span), rows - 1);
    const firstColumn = Math.floor((longitude - across + 180) / span);
    let lastColumn = Math.floor((longitude + across + 180) / span);
    const tileRows = lastRow - firstRow + 1;
    lastColumn = Math.min(
      lastColumn,
      firstColumn + Math.floor(mostTiles / tileRows) - 1,
    );
    const tileColumns = lastColumn - firstColumn + 1;
    level.loading = true;
    loadGrid(
      source,
      { depth, firstColumn, tileColumns, firstRow, tileRows },
      cells,
    ).then(grid => {
      if (generation !== this.generation) return;
      level.loading = false;
      level.grid = { grid, latitude, longitude };
      level.drawn = false;
    });
  }

  // Draw `grid` for `origin`: into the Earth's cube map (`level` null), or into `level`'s next
  // target with its frame. Leaves `renderer`'s target and settings as they were.
  private draw(
    renderer: WebGLRenderer,
    grid: GeoReliefGrid,
    origin: ConformalOrigin,
    level: GroundLevel | null,
    frame?: GroundLevelFrame,
    radius = origin.sphere.radius,
  ) {
    const texture = new DataTexture(
      grid.heights,
      grid.columns,
      grid.rows,
      RedFormat,
      FloatType,
    );
    texture.minFilter = texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;

    const u = this.material.uniforms;
    u.uTerrainGrid.value = texture;
    (u.uTerrainGridSize.value as Vector2).set(grid.columns, grid.rows);
    (u.uTerrainGridPlace.value as Vector3).set(
      grid.west,
      grid.north,
      grid.step,
    );
    this.render(renderer, origin, level, frame, radius);
    u.uTerrainGrid.value = null;
    texture.dispose();
  }

  // Draw the squares of `index` (`geoTileCoverIndex`) for `origin`, as `draw` does a grid, each
  // from its tile in its slot. Returns the highest ground of the tiles drawn; null where a tile
  // had no slot (its squares at the sea's level).
  private drawTiles(
    renderer: WebGLRenderer,
    tiles: SceneryGroundTiles,
    index: GeoTileCoverIndex,
    origin: ConformalOrigin,
    level: GroundLevel | null,
    frame?: GroundLevelFrame,
    radius = origin.sphere.radius,
  ): number | null {
    const { columns, rows, keys } = index;
    // Per square, its tile's slot (-1: none), west longitude, north latitude and span.
    const texels = new Float32Array(columns * rows * 4);
    const slots = new Map<number, number>();
    let complete = true;
    let highest = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      let slot = -1;
      if (key >= 0) {
        let known = slots.get(key);
        if (known === undefined) {
          known = tiles.slotOf(key);
          slots.set(key, known);
          if (known < 0) complete = false;
          else highest = Math.max(highest, tiles.highest(key));
        }
        slot = known;
      }
      const [west, north, span] = slot >= 0 ? geoTileRegion(key) : [0, 0, 1];
      texels[4 * i] = slot;
      texels[4 * i + 1] = west;
      texels[4 * i + 2] = north;
      texels[4 * i + 3] = span;
    }
    const texture = new DataTexture(
      texels,
      columns,
      rows,
      RGBAFormat,
      FloatType,
    );
    texture.minFilter = texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;

    const u = this.material.uniforms;
    u.uTerrainSource.value = 1;
    u.uTerrainTileHeights.value = tiles.heights;
    u.uTerrainTileCells.value = tiles.cells;
    u.uTerrainIndex.value = texture;
    (u.uTerrainIndexPlace.value as Vector3).set(
      index.west,
      index.north,
      index.span,
    );
    (u.uTerrainIndexSize.value as Vector2).set(columns, rows);
    // The Earth's map's slopes over its tiles' cells.
    (u.uTerrainGridPlace.value as Vector3).set(0, 0, index.span / tiles.cells);
    this.render(renderer, origin, level, frame, radius);
    u.uTerrainSource.value = 0;
    u.uTerrainTileHeights.value = null;
    u.uTerrainIndex.value = null;
    texture.dispose();
    return complete ? highest : null;
  }

  // Draw the map, its source's uniforms set, for `origin`: into the Earth's cube map (`level`
  // null), or into `level`'s next target with its frame. Leaves `renderer`'s target and
  // settings as they were.
  private render(
    renderer: WebGLRenderer,
    origin: ConformalOrigin,
    level: GroundLevel | null,
    frame: GroundLevelFrame | undefined,
    radius: number,
  ) {
    const u = this.material.uniforms;
    const latitudes = u.uTerrainLatitudes.value as number[];
    for (let i = 0; i <= LATITUDES; i++)
      latitudes[i] = geodeticLatitude(
        origin.sphere,
        -Math.PI / 2 + (Math.PI * i) / LATITUDES,
      );
    (u.uTerrainLongitude.value as Vector2).set(
      origin.longitude0,
      origin.sphere.n - 1,
    );
    u.uTerrainRadius.value = radius;

    renderAside(renderer, () => {
      this.scene.add(this.generator);
      if (!level) {
        u.uTerrainMode.value = 0;
        u.uMapSize.value = EARTH_FACE;
        for (let face = 0; face < 6; face++) {
          u.uMapFace.value = face;
          // Its mipmaps once, after the last face.
          this.earth.texture.generateMipmaps = face === 5;
          renderer.setRenderTarget(this.earth, face);
          renderer.render(this.scene, this.camera);
        }
        this.earth.texture.generateMipmaps = false;
      } else if (frame) {
        u.uTerrainMode.value = 1;
        u.uMapSize.value = level.spec.size;
        u.uTerrainNearReach.value = level.spec.reach / radius;
        (u.uTerrainNearCentre.value as Vector3).copy(frame.centre);
        (u.uTerrainNearEast.value as Vector3).copy(frame.east);
        (u.uTerrainNearNorth.value as Vector3).copy(frame.north);
        renderer.setRenderTarget(level.targets[level.index]);
        renderer.render(this.scene, this.camera);
      }
      this.scene.remove(this.generator);
    });
  }

  /** Dispose of what it holds; its material through `release` (default `dispose`). */
  dispose(release: (material: Material) => void = m => m.dispose()) {
    this.generation++;
    this.earth.dispose();
    this.near.dispose();
    this.fine.dispose();
    this.generator.geometry.dispose();
    release(this.material);
  }
}

/**
 * The 3D clouds' view of a {@link SceneryGround}: what their march reads of the ground
 * (cloud-march.glsl), in the frame fixed on the Earth, which they rise over; none without one.
 * Its {@link version} changes with what they read.
 */
export class CloudGround {
  /** what the march reads (cloud-march.glsl) */
  readonly uniforms = {
    uCloudTerrainMap: new Uniform<Texture | null>(null),
    uCloudTerrainNear: new Uniform<Texture | null>(null),
    uCloudTerrainNearCentre: new Uniform(new Vector3(0, 0, 1)),
    uCloudTerrainNearEast: new Uniform(new Vector3(1, 0, 0)),
    uCloudTerrainNearNorth: new Uniform(new Vector3(0, 1, 0)),
    uCloudTerrainNearReach: new Uniform(1),
    // x: 1 with the Earth's heights, y: the highest ground (metres), z: 1 with the near map
    uCloudTerrain: new Uniform(new Vector4()),
  };
  private ground: SceneryGround | null = null;
  // Bumped as the ground changes.
  private serial = 0;

  /** The ground to rise over, or none. */
  set(ground: SceneryGround | null) {
    if (ground === this.ground) return;
    this.ground = ground;
    this.serial++;
    if (!ground) this.clear();
  }

  /** counts what was drawn of it: what was made of the last (the cloud map, the light) is stale */
  get version(): number {
    return this.serial + (this.ground?.version ?? 0);
  }

  /** Whether the clouds should wait for it: until the Earth's heights are drawn. */
  get waiting(): boolean {
    return this.ground?.waiting ?? false;
  }

  /** What the cloud map is drawn over (see `SceneryGround.mapTerrain`). */
  get mapTerrain(): CloudMapTerrain | null {
    return this.ground?.mapTerrain ?? null;
  }

  /** Take what has been drawn of the ground. In the frame loop. */
  update() {
    const ground = this.ground;
    if (!ground) return;
    const view = ground.cloudView;
    const u = this.uniforms;
    u.uCloudTerrainMap.value = view.earth;
    if (view.near) {
      u.uCloudTerrainNear.value = view.near;
      u.uCloudTerrainNearCentre.value.copy(view.centre);
      u.uCloudTerrainNearEast.value.copy(view.east);
      u.uCloudTerrainNearNorth.value.copy(view.north);
      u.uCloudTerrainNearReach.value = view.reach;
    }
    u.uCloudTerrain.value.set(
      view.earth ? 1 : 0,
      view.highest,
      view.near ? 1 : 0,
      0,
    );
  }

  private clear() {
    this.uniforms.uCloudTerrain.value.set(0, 0, 0, 0);
  }
}

const scratchE = new Vector3();
const scratchN = new Vector3();
const scratchM = new Vector3();

/**
 * Into `target`: a point from the Earth's centre (world) into the square of a map about
 * `frame` reaching `reach` (as a tangent) from its middle to its sides: x and y across it as
 * shares of its reach, times z (ground-map.glsl's `groundMapAbout` divides). `toWorld` takes
 * the frame fixed on the Earth into the world ({@link earthFrame}'s transpose).
 */
export function groundLevelFromWorld(
  frame: GroundLevelFrame,
  reach: number,
  toWorld: Matrix3,
  target: Matrix3,
): Matrix3 {
  const e = scratchE.copy(frame.east).applyMatrix3(toWorld);
  const n = scratchN.copy(frame.north).applyMatrix3(toWorld);
  const m = scratchM.copy(frame.centre).applyMatrix3(toWorld);
  const scale = 1 / reach;
  return target.set(
    e.x * scale,
    e.y * scale,
    e.z * scale,
    n.x * scale,
    n.y * scale,
    n.z * scale,
    m.x,
    m.y,
    m.z,
  );
}

const east = new Vector3();

/**
 * The world's directions into the frame fixed on the Earth (z toward the conformal sphere's
 * north pole, x toward its longitude 0), from `globe`'s up, true north and place on the Earth;
 * without one, the Earth's frame about the scene's own. Into `target`.
 */
export function earthFrame(globe: Globe, target: Matrix3): Matrix3 {
  const up = globe.up;
  const north = globe.north;
  east.crossVectors(north, up).normalize();
  const sphere = globe.uniforms.uGlobeSphere.value;
  const located = sphere.w > 0.5;
  const sinChi = located ? sphere.x : 0;
  const cosChi = located ? sphere.y : 1;
  const lambda = located ? globe.uniforms.uGlobeLocation.value.x : 0;
  const sinL = Math.sin(lambda);
  const cosL = Math.cos(lambda);
  // The Earth's directions of the local east, north and up there.
  const e = [-sinL, cosL, 0];
  const n = [-sinChi * cosL, -sinChi * sinL, cosChi];
  const u = [cosChi * cosL, cosChi * sinL, sinChi];
  const m = target.elements;
  // Column-major: m[col * 3 + row] = e[row] east[col] + n[row] north[col] + u[row] up[col].
  for (let col = 0; col < 3; col++)
    for (let row = 0; row < 3; row++)
      m[col * 3 + row] =
        e[row] * east.getComponent(col) +
        n[row] * north.getComponent(col) +
        u[row] * up.getComponent(col);
  return target;
}

// `request`'s tiles' heights as one grid, stitched where they are built
// (`ReliefTileLoader.loadGrid`); where the generator gives none or fails, the fill alone, as a
// grid whose tiles all failed.
async function loadGrid(
  source: ReliefTileLoader,
  request: GeoReliefGridRequest,
  cells: number,
): Promise<GeoReliefGrid> {
  const grid = await source.loadGrid(request, cells).catch(() => null);
  return (
    grid ??
    geoReliefTileGrid(
      () => null,
      request.depth,
      request.firstColumn,
      request.tileColumns,
      request.firstRow,
      request.tileRows,
      cells,
    )
  );
}

// The angle between two places (degrees in, radians out).
function greatCircle(lat1: number, lon1: number, lat2: number, lon2: number) {
  const s1 = Math.sin(((lat2 - lat1) * DEG) / 2);
  const s2 = Math.sin(((lon2 - lon1) * DEG) / 2);
  const h = s1 * s1 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * s2 * s2;
  return 2 * Math.asin(Math.min(Math.sqrt(h), 1));
}

// What a map's square about `latitude` (degrees), `levelReach` from its middle to its sides,
// takes in: its south and north latitudes, and degrees either way along a parallel. Its corners
// lie √2 its reach off: some margin over that.
function levelBox(latitude: number, levelReach: number, radius: number) {
  const reach = (1.5 * levelReach) / radius / DEG;
  const south = Math.max(latitude - reach, -90);
  const north = Math.min(latitude + reach, 90);
  const widest = Math.min(Math.max(Math.abs(south), Math.abs(north)), 85);
  return { south, north, across: reach / Math.cos(widest * DEG) };
}

/**
 * Where `latitude`, `longitude` (degrees) lie in the frame fixed on the Earth, and east and
 * north there: on the conformal sphere of `origin`, at its longitude from the disc's centre's.
 */
export function groundLevelFrame(
  origin: ConformalOrigin,
  latitude: number,
  longitude: number,
): GroundLevelFrame {
  const [offset, delta] = conformalOffset(origin, latitude, longitude);
  const chi = origin.sphere.chi0 + offset;
  const lambda = origin.longitude0 + delta;
  const cosChi = Math.cos(chi);
  const sinChi = Math.sin(chi);
  const cosL = Math.cos(lambda);
  const sinL = Math.sin(lambda);
  return {
    centre: new Vector3(cosChi * cosL, cosChi * sinL, sinChi),
    east: new Vector3(-sinL, cosL, 0),
    north: new Vector3(-sinChi * cosL, -sinChi * sinL, cosChi),
  };
}
