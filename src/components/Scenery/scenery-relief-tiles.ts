import {
  BackSide,
  BufferAttribute,
  Color,
  DataArrayTexture,
  DataTexture,
  DynamicDrawUsage,
  FloatType,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  IUniform,
  LinearFilter,
  Matrix4,
  NearestFilter,
  Object3D,
  RedFormat,
  RGBAFormat,
  RGFormat,
  ShaderMaterial,
  Texture,
  Uniform,
  UniformsLib,
  UniformsUtils,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import { colorRampTexture } from '../../common/color-ramps';
import { drawsSharedTextures } from '../../common/shared-textures';
import {
  buildHeightFieldIndex,
  HeightFieldIndex,
  heightFieldIndexAt,
  heightFieldPatchAt,
  HeightFieldTile,
} from '../../sdk/geometries/height-field-clip';
import type { PolygonDistanceField } from '../../sdk/geometries/polygon-distance-field';
import { polygonDistanceField } from '../../sdk/geometries/polygon-distance-field';
import {
  Boundary,
  boundaryBox,
  boundaryOutline,
  boundaryShape,
} from '../../sdk/geometries/boundary';
import type { Vec2 } from '../../sdk/types/common';
import type { ReliefTile } from '../../sdk/geometries/relief-tiles';
import { applyFenceField, CutUniforms } from '../../sdk/materials/fence-field';
import type {
  HeightFieldClip,
  HeightFieldClipUniforms,
} from '../../sdk/materials/height-field-clip';
import {
  HEIGHT_FIELD_NO_WARP,
  heightFieldWarp,
} from '../../sdk/materials/height-field-clip';
import { attachOitVariants } from '../../rendering/oit-material';
import type { Globe } from '../../sdk/projection/globe';
import fragmentShader from './shaders/relief-fragment.glsl';
import plainFragmentShader from './shaders/relief-plain-fragment.glsl';
import vertexShader from './shaders/relief-tiles-vertex.glsl';
import wireframeFragmentShader from './shaders/relief-wireframe-fragment.glsl';
import type { SceneryMaterial } from './scenery-material';
import { sceneryDefaults } from './scenery-model';
import type { ReliefSeabed } from './scenery-relief-look';
import { scenerySeaDefines } from './scenery-stage';

/** The most relief tiles drawn at once. */
export const SCENERY_RELIEF_MAX_TILES = 2048;

/**
 * The most see-through regions a relief tells apart at once, the anchored stage and loaded
 * fields: `RELIEF_MAX_REGIONS` in `relief-tiles.glsl`, the same.
 */
export const SCENERY_RELIEF_MAX_REGIONS = 8;

// SceneryReliefTileGround.heightAt's warped point.
const warped: [number, number] = [0, 0];

/**
 * The patch every relief tile is drawn with: `cells` x `cells` cells over node
 * coordinates 0…`cells` in X/Z, facing up, and a skirt down from each side (its lower
 * edge marked by `reliefSkirt`), facing out. Instanced per geographic tile by a
 * `reliefTile` (its west and east edges' longitude on the conformal sphere from the
 * globe's disc's centre, its depth and its slot), a `reliefTileChi` (its north edge's,
 * middle's and south edge's latitude there: `Globe.sphereOffset`), a `reliefTileSkirt`
 * (how far its skirt drops), a `reliefTileFrom` (where it lies in the tile it blends from,
 * `tileOffsetIn`, and that tile's slot, -1 for none), a `reliefTileBlend` (0 that
 * tile's look, 1 its own: see `TileTransitions`) and a `reliefTileEdges` (its edge mask,
 * `tileCoarserEdges`, and its parent's slot, -1 for none: toward the edges and corners a
 * coarser tile touches, its parent's surface). Its triangles' diagonals run from node (i + 1, j) to
 * (i, j + 1), as `buildReliefTile` measures a tile's error; each triangle's last vertex
 * is a skirt's lower edge on a skirt and a grid node on the grid, which the shader's flat
 * `vReliefSkirt` relies on. With `step`, its nodes lie `step` apart (0…`cells * step`): a coarser
 * patch over the same node coordinates (`RELIEF_PATCH_COARSER`).
 */
export function createSceneryReliefTilePatch(
  cells: number,
  maxTiles = SCENERY_RELIEF_MAX_TILES,
  step = 1,
): InstancedBufferGeometry {
  const n = cells + 1;
  // The grid, then each side's nodes again as its skirt's lower edge.
  const ring: [number, number][] = [];
  for (let i = 0; i < cells; i++) ring.push([i, 0]);
  for (let j = 0; j < cells; j++) ring.push([cells, j]);
  for (let i = cells; i > 0; i--) ring.push([i, cells]);
  for (let j = cells; j > 0; j--) ring.push([0, j]);
  const count = n * n + ring.length;
  const positions = new Float32Array(count * 3);
  const skirt = new Float32Array(count);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      positions[3 * (j * n + i)] = i * step;
      positions[3 * (j * n + i) + 2] = j * step;
    }
  }
  ring.forEach(([i, j], k) => {
    const at = n * n + k;
    positions[3 * at] = i * step;
    positions[3 * at + 2] = j * step;
    skirt[at] = 1;
  });
  const indices: number[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * n + i;
      indices.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
    }
  }
  for (let k = 0; k < ring.length; k++) {
    const [i0, j0] = ring[k];
    const [i1, j1] = ring[(k + 1) % ring.length];
    const top0 = j0 * n + i0;
    const top1 = j1 * n + i1;
    const low0 = n * n + k;
    const low1 = n * n + ((k + 1) % ring.length);
    // Facing out: a crack shows the farther tile's skirt from outside. Each ends on its
    // lower edge, as the grid's end on the grid: the shader tells a skirt by its
    // triangle's last vertex (`vReliefSkirt`, flat).
    indices.push(top0, top1, low0, top1, low1, low0);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('reliefSkirt', new BufferAttribute(skirt, 1));
  geometry.setIndex(indices);
  addTileAttributes(geometry, maxTiles);
  return geometry;
}

/**
 * The relief tiles in: their heights (32-bit floats, read by `texelFetch`), normals
 * (X and Z as half floats, filtered) and which layer gave each node (8 bits, for the debug
 * view), one layer of each per slot: `cells` along a side, drawn with a patch of
 * `cells / detail` (`ReliefTile.detail`).
 */
export class SceneryReliefTileTextures {
  readonly nodes: number;
  readonly cells: number;
  readonly detail: number;
  readonly slots: number;
  readonly heights: DataArrayTexture;
  readonly normals: DataArrayTexture;
  /** per node, 1 + the layer that gave most of it, or 0 for the base: for the debug view */
  readonly layers: DataArrayTexture;
  private free: number[] = [];

  constructor(cells: number, slots: number, detail = 1) {
    this.nodes = cells + 3;
    this.cells = cells;
    this.detail = detail;
    this.slots = slots;
    const area = this.nodes * this.nodes;
    this.heights = new DataArrayTexture(
      new Float32Array(area * slots),
      this.nodes,
      this.nodes,
      slots,
    );
    this.heights.format = RedFormat;
    this.heights.type = FloatType;
    this.heights.minFilter = NearestFilter;
    this.heights.magFilter = NearestFilter;
    this.heights.generateMipmaps = false;
    this.heights.needsUpdate = true;
    this.normals = new DataArrayTexture(
      new Uint16Array(area * 2 * slots),
      this.nodes,
      this.nodes,
      slots,
    );
    this.normals.format = RGFormat;
    this.normals.type = HalfFloatType;
    this.normals.minFilter = LinearFilter;
    this.normals.magFilter = LinearFilter;
    this.normals.generateMipmaps = false;
    this.normals.needsUpdate = true;
    this.layers = new DataArrayTexture(
      new Uint8Array(area * slots),
      this.nodes,
      this.nodes,
      slots,
    );
    this.layers.format = RedFormat;
    this.layers.type = UnsignedByteType;
    this.layers.minFilter = NearestFilter;
    this.layers.magFilter = NearestFilter;
    this.layers.generateMipmaps = false;
    this.layers.unpackAlignment = 1;
    this.layers.needsUpdate = true;
    for (let slot = slots - 1; slot >= 0; slot--) this.free.push(slot);
  }

  /** A slot holding `tile`, or -1 when every slot is taken. */
  put(tile: ReliefTile): number {
    const slot = this.free.pop();
    if (slot === undefined) return -1;
    const area = this.nodes * this.nodes;
    (this.heights.image.data as Float32Array).set(tile.heights, slot * area);
    (this.normals.image.data as Uint16Array).set(tile.normals, slot * area * 2);
    (this.layers.image.data as Uint8Array).set(tile.layers, slot * area);
    for (const texture of [this.heights, this.normals, this.layers]) {
      texture.addLayerUpdate(slot);
      texture.needsUpdate = true;
    }
    return slot;
  }

  release(slot: number) {
    if (slot >= 0) this.free.push(slot);
  }

  get used() {
    return this.slots - this.free.length;
  }

  dispose() {
    this.heights.dispose();
    this.normals.dispose();
    this.layers.dispose();
  }
}

/** A relief tile drawn over a region, with its square and slot. */
export type SceneryReliefTileGroundTile = {
  square: HeightFieldTile;
  tile: ReliefTile;
};

/**
 * The ground the relief's tiles draw over a region, handed out as a
 * `HeightFieldClip`: an index of the tiles there over the tiles' own heights texture, the
 * tiles' squares in the coordinates the `warp` (`heightFieldWarp`) takes the consumer's
 * X/Z into. `set` it when the tiles there change; it is live while `live` is set and it has
 * tiles.
 */
export class SceneryReliefTileGround implements HeightFieldClip {
  readonly uniforms: HeightFieldClipUniforms;
  margin = 0;
  private readonly textures: SceneryReliefTileTextures;
  // The patch's cells: the ground as drawn, a node every `detail` of the heights'.
  private readonly cells: number;
  private index: HeightFieldIndex | null = null;
  private live = false;

  constructor(textures: SceneryReliefTileTextures) {
    this.textures = textures;
    this.cells = textures.cells / textures.detail;
    this.uniforms = {
      heightClipTiles: { value: textures.heights },
      heightClipIndex: { value: null },
      heightClipRegion: { value: new Vector4(0, 0, 0, textures.detail) },
      heightClipParams: { value: new Vector4(0, 0, 0, this.cells) },
      heightClipWarp: { value: HEIGHT_FIELD_NO_WARP.clone() },
    };
  }

  /**
   * Index `tiles` over `region` (min, max of the warp's coordinates), the drawn ones
   * first; where none is, `fill`'s at a point of them. Heights are measured from `level`;
   * `warp` takes X/Z to the tiles' coordinates.
   */
  set(
    tiles: SceneryReliefTileGroundTile[],
    region: [number, number, number, number],
    level: number,
    warp: Matrix4,
    fill?: (x: number, z: number) => SceneryReliefTileGroundTile | undefined,
  ) {
    this.uniforms.heightClipWarp.value.copy(warp);
    let margin = 0;
    let lowest = Infinity;
    const take = ({ square, tile }: SceneryReliefTileGroundTile) => {
      margin = Math.max(margin, tile.error);
      lowest = Math.min(lowest, tile.min);
      return square;
    };
    const index = buildHeightFieldIndex(
      tiles.map(take),
      region,
      fill &&
        ((x, z) => {
          const found = fill(x, z);
          return found ? take(found) : undefined;
        }),
    );
    this.index = index;
    this.margin = margin;
    const params = this.uniforms.heightClipParams.value;
    if (!index) {
      params.x = 0;
      return;
    }
    const [nx, nz] = index.size;
    let texture = this.uniforms.heightClipIndex.value as DataTexture | null;
    if (!texture || texture.image.width !== nx || texture.image.height !== nz) {
      texture?.dispose();
      texture = new DataTexture(index.data, nx, nz, RGBAFormat, FloatType);
      texture.minFilter = NearestFilter;
      texture.magFilter = NearestFilter;
      texture.generateMipmaps = false;
      this.uniforms.heightClipIndex.value = texture;
    } else {
      (texture.image.data as Float32Array).set(index.data);
    }
    texture.needsUpdate = true;
    this.uniforms.heightClipRegion.value.set(
      index.origin[0],
      index.origin[1],
      index.entry,
      this.textures.detail,
    );
    params.set(this.live ? 1 : 0, level, level + lowest, this.cells);
  }

  /** Clip while `live` and there are tiles: while the ground is drawn. */
  setLive(live: boolean) {
    this.live = live;
    this.uniforms.heightClipParams.value.x = live && this.index ? 1 : 0;
  }

  heightAt(x: number, z: number): number | null {
    const index = this.index;
    if (!index) return null;
    const [qx, qz] = heightFieldWarp(
      this.uniforms.heightClipWarp.value,
      x,
      z,
      warped,
    );
    const at = heightFieldIndexAt(index, qx, qz);
    if (at < 0) return null;
    const { data } = index;
    const cells = this.cells;
    const nodes = this.textures.nodes;
    const step = this.textures.detail;
    const heights = this.textures.heights.image.data as Float32Array;
    const offset = Math.round(data[at + 3]) * nodes * nodes;
    const width = data[at + 2];
    return (
      this.uniforms.heightClipParams.value.y +
      heightFieldPatchAt(
        (i, j) => heights[offset + (1 + j * step) * nodes + 1 + i * step],
        cells,
        ((qx - data[at]) / width) * cells,
        ((qz - data[at + 1]) / width) * cells,
      )
    );
  }

  dispose() {
    (this.uniforms.heightClipIndex.value as DataTexture | null)?.dispose();
    this.uniforms.heightClipIndex.value = null;
    this.index = null;
    this.uniforms.heightClipParams.value.x = 0;
  }
}

/**
 * A debug view of a relief drawn from tiles: `'tiles'` tints each tile by its depth and
 * outlines it; `'layers'` colours each node by the layer that gave it (grey where none
 * did, the base).
 */
export type SceneryReliefTileDebug = 'tiles' | 'layers';

/** The most occupants a relief drawn from tiles knows the outlines of. */
export const SCENERY_RELIEF_MAX_OCCUPANTS = 4;

/**
 * A stage's occupants' outlines for a relief drawn from tiles: their
 * `polygonDistanceField`s, all of one size, side by side in one texture.
 */
export class SceneryReliefOccupantFields {
  readonly texture: DataTexture;
  /** per occupant: X/Z of its square's min corner, and a texel's width */
  readonly frames: Vector3[];

  constructor(fields: PolygonDistanceField[]) {
    const size = fields[0].size;
    const data = new Float32Array(size * size * fields.length);
    const width = size * fields.length;
    fields.forEach((field, k) => {
      for (let j = 0; j < size; j++) {
        data.set(
          field.values.subarray(j * size, (j + 1) * size),
          j * width + k * size,
        );
      }
    });
    this.texture = new DataTexture(data, width, size, RedFormat, FloatType);
    this.texture.minFilter = NearestFilter;
    this.texture.magFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    this.frames = fields.map(
      field => new Vector3(field.origin[0], field.origin[1], field.cell),
    );
  }

  get count() {
    return this.frames.length;
  }

  dispose() {
    this.texture.dispose();
  }
}

/**
 * What a relief drawn from tiles does over a stage's occupants: over their outlines the
 * cutaway takes the water, not the ground; and one of them may cut it with its own cut,
 * inside its outline.
 */
export type SceneryReliefTileOccupants = {
  fields: SceneryReliefOccupantFields;
  /** the occupant (its index in `fields`) whose cut also cuts the relief, and the cut */
  cut?: { index: number; with: CutUniforms };
};

/**
 * A material for the relief drawn from tiles: as the overview's
 * (`createSceneryReliefFarMaterial`), land above the sea and seabed below it, opaque,
 * inheriting the sky material's uniform objects; but its heights and normals are its
 * tiles'. A change to the sky's defines needs a new one.
 *
 * @param looks the relief's looks (`SceneryReliefLooks.texture`), the relief's own and its
 *   layers', by the layer each node came from
 * @param stage with a see-through seabed: `'around'` leaves the see-through regions
 *   (`setReliefRegions`) to {@link createSceneryReliefTileSeeThroughMaterial}; omitted, the
 *   tiles are drawn everywhere
 * @param occupants the stage's occupants' outlines, and the cut of one of them
 */
export function createSceneryReliefTileMaterial(
  scenery: SceneryMaterial,
  textures: SceneryReliefTileTextures,
  looks: Texture,
  stage?: 'around',
  debug?: SceneryReliefTileDebug,
  occupants?: SceneryReliefTileOccupants,
) {
  const defines = scenerySeaDefines(scenery);
  reliefTileDefines(defines, stage, debug);
  const uniforms = Object.assign(
    Object.create(scenery.uniforms) as Record<string, IUniform>,
    reliefTileUniforms(textures, looks),
  );
  if (occupants && occupants.fields.count > 0) {
    defines.RELIEF_OCCUPANTS = occupants.fields.count;
    uniforms.uReliefOccupantFields = new Uniform(occupants.fields.texture);
    uniforms.uReliefOccupantFrames = new Uniform(occupants.fields.frames);
    const cut = occupants.cut;
    if (cut && (cut.with.plane || cut.with.fence)) {
      defines.RELIEF_CUT_OCCUPANT = cut.index;
      if (cut.with.plane) {
        defines.RELIEF_OCCUPANT_SECTION = '';
        uniforms.sectionPlane = cut.with.plane;
      }
      if (cut.with.fence) {
        defines.RELIEF_OCCUPANT_FENCE = '';
        applyFenceField(uniforms, cut.with.fence);
      }
    }
  }
  return drawsSharedTextures(
    new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms,
      defines,
      lights: true,
      dithering: true,
    }),
  );
}

/**
 * A material for the relief drawn from tiles without a sky (a `GeoRelief` with no `Scenery`):
 * its looks lit by the scene's lights, on `globe` (its uniform objects bound), and nothing of
 * the sea, the air or the void (`relief-plain-fragment.glsl`). Its seabed's look is its own
 * (`uReliefBed*`; `sceneryDefaults.relief.seabed` until set, see {@link setReliefPlainSeabed}),
 * darkening from `uReliefBedDepth` metres down; its see-through copies
 * ({@link createSceneryReliefTileSeeThroughMaterial}) are drawn at `uReliefOpacity`. Nothing
 * is drawn from below without a sky.
 *
 * @param options.stage `'around'` leaves the see-through regions (`setReliefRegions`) to its
 *   see-through copy; omitted, the tiles are drawn everywhere
 */
export function createReliefTilePlainMaterial(
  globe: Globe,
  textures: SceneryReliefTileTextures,
  looks: Texture,
  {
    stage,
    debug,
  }: {
    stage?: 'around';
    debug?: SceneryReliefTileDebug;
  } = {},
) {
  const defines: Record<string, unknown> = {};
  reliefTileDefines(defines, stage, debug);
  const bed = sceneryDefaults.relief.seabed;
  const uniforms: Record<string, IUniform> = {
    ...UniformsUtils.clone(UniformsLib.lights),
    ...globe.uniforms,
    ...reliefTileUniforms(textures, looks),
    uReliefBedColor: new Uniform(new Color(bed.color)),
    uReliefBedSpecular: new Uniform(new Color(bed.specular)),
    uReliefBedShininess: new Uniform(bed.shininess),
    uReliefBedAmbient: new Uniform(new Vector2(...bed.ambient)),
    uReliefBedDepth: new Uniform(sceneryDefaults.sea.depth),
    // Everywhere, and over the see-through area.
    uReliefOpacity: new Uniform(new Vector2(1, 1)),
  };
  return drawsSharedTextures(
    new ShaderMaterial({
      vertexShader,
      fragmentShader: plainFragmentShader,
      uniforms,
      defines,
      lights: true,
      dithering: true,
    }),
  );
}

/**
 * Give a relief's plain material ({@link createReliefTilePlainMaterial}) its seabed's look:
 * what `seabed` leaves out from `sceneryDefaults.relief.seabed`. A no-op for a sky's.
 */
export function setReliefPlainSeabed(
  material: ShaderMaterial,
  seabed: ReliefSeabed = {},
) {
  const u = material.uniforms;
  if (!u.uReliefBedColor) return;
  const bed = sceneryDefaults.relief.seabed;
  (u.uReliefBedColor.value as Color).set(seabed.color ?? bed.color);
  (u.uReliefBedSpecular.value as Color).set(seabed.specular ?? bed.specular);
  u.uReliefBedShininess.value = seabed.shininess ?? bed.shininess;
  const ambient = seabed.ambient ?? bed.ambient;
  const [up, down] = ambient || [1, 1];
  (u.uReliefBedAmbient.value as Vector2).set(up, down);
}

// What every relief tile material compiles with: its tiles, the area it leaves to a
// see-through draw, and a debug view.
function reliefTileDefines(
  defines: Record<string, unknown>,
  stage?: 'around',
  debug?: SceneryReliefTileDebug,
) {
  defines.RELIEF_TILES = '';
  if (stage === 'around') defines.RELIEF_STAGE_AROUND = '';
  if (debug === 'tiles') defines.RELIEF_DEBUG_TILES = '';
  if (debug === 'layers') defines.RELIEF_DEBUG_LAYERS = '';
}

// What every relief tile material reads: its tiles' textures, its reach, the see-through
// regions, and its looks.
function reliefTileUniforms(
  textures: SceneryReliefTileTextures,
  looks: Texture,
): Record<string, IUniform> {
  return {
    uReliefTileHeights: new Uniform(textures.heights),
    uReliefTileNormals: new Uniform(textures.normals),
    uReliefTileLayers: new Uniform(textures.layers),
    uReliefTileNodes: new Uniform(textures.nodes),
    uReliefTileCells: new Uniform(textures.cells),
    uReliefTileDetail: new Uniform(textures.detail),
    uReliefReach: new Uniform(1e30),
    uReliefRegionCount: new Uniform(0),
    uReliefRegions: new Uniform(
      Array.from({ length: SCENERY_RELIEF_MAX_REGIONS }, () => new Matrix4()),
    ),
    uReliefRegionKinds: new Uniform(
      Array.from({ length: SCENERY_RELIEF_MAX_REGIONS }, () => REGION_BOX),
    ),
    uReliefRegionShapes: new Uniform(
      Array.from({ length: SCENERY_RELIEF_MAX_REGIONS }, () => new Vector4()),
    ),
    uReliefRegionFields: new Uniform<DataArrayTexture | null>(null),
    uReliefLook: new Uniform(looks),
    uColorRamps: new Uniform(colorRampTexture),
  };
}

/**
 * An area the relief is see-through over: `boundary`, in `object`'s own X/Z — a loaded
 * field's group (`WorldField`), placed on the Earth — or, without one, in world X/Z (the
 * anchored stage's).
 */
export type SceneryReliefRegion = {
  object?: Object3D;
  boundary: Boundary;
};

// What relief-tiles.glsl's reliefTileInRegion tells a region's shape by (uReliefRegionKinds).
const REGION_BOX = 0;
const REGION_CIRCLE = 1;
const REGION_POLYGON = 2;

// A region as the shader tests it: its kind, its shape in its own X/Z (uReliefRegionShapes),
// a turned box's turn undone about its middle, and the corners of what it covers, for its
// box in world X/Z.
type PreparedRegion = {
  object?: Object3D;
  kind: number;
  shape: Vector4;
  turn: Matrix4 | null;
  corners: Vec2[];
};

/**
 * A relief's see-through regions, ready for its materials ({@link setReliefRegions}): each
 * one's shape as the shader tests it, a box (turned or not), a circle or a polygon, and the
 * polygons' outlines as distance fields (`polygonDistanceField`), a layer each of one
 * texture. Made again when the regions change, not each frame; dispose of it once replaced.
 */
export class SceneryReliefRegions {
  /** the polygons' outlines, a layer each; null without any */
  readonly fields: DataArrayTexture | null;
  /** @internal */
  readonly prepared: readonly PreparedRegion[];

  constructor(regions: readonly SceneryReliefRegion[]) {
    const fields: PolygonDistanceField[] = [];
    const prepared: PreparedRegion[] = [];
    for (const { object, boundary } of regions) {
      const shape = boundaryShape(boundary);
      if (shape.kind === 'box') {
        const [minX, minZ, maxX, maxZ] = shape.box;
        if (!(minX < maxX && minZ < maxZ)) continue;
        let turn: Matrix4 | null = null;
        if (shape.rotation !== 0) {
          const cx = (minX + maxX) / 2;
          const cz = (minZ + maxZ) / 2;
          turn = new Matrix4()
            .makeTranslation(cx, 0, cz)
            .multiply(new Matrix4().makeRotationY(-shape.rotation))
            .multiply(new Matrix4().makeTranslation(-cx, 0, -cz));
        }
        prepared.push({
          object,
          kind: REGION_BOX,
          shape: new Vector4(minX, minZ, maxX, maxZ),
          turn,
          corners: boundaryOutline(boundary)[0],
        });
        continue;
      }
      if (shape.kind === 'circle') {
        if (!(shape.radius > 0)) continue;
        prepared.push({
          object,
          kind: REGION_CIRCLE,
          shape: new Vector4(shape.centre[0], shape.centre[1], shape.radius, 0),
          turn: null,
          corners: boxCorners(boundaryBox(boundary)),
        });
        continue;
      }
      const field =
        ringsArea(shape.rings) > 0 ? polygonDistanceField([shape.rings]) : null;
      if (!field) continue;
      prepared.push({
        object,
        kind: REGION_POLYGON,
        shape: new Vector4(
          field.origin[0],
          field.origin[1],
          field.cell,
          fields.length,
        ),
        turn: null,
        corners: boxCorners(boundaryBox(boundary)),
      });
      fields.push(field);
    }
    this.prepared = prepared;
    this.fields = fields.length > 0 ? regionFieldsTexture(fields) : null;
  }

  dispose() {
    this.fields?.dispose();
  }
}

// The rings' areas, each taken as positive: none for a polygon of no area (its points in a line).
function ringsArea(rings: Vec2[][]) {
  let area = 0;
  for (const ring of rings) {
    let twice = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      twice += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
    area += Math.abs(twice) / 2;
  }
  return area;
}

function boxCorners([minX, minZ, maxX, maxZ]: [
  number,
  number,
  number,
  number,
]): Vec2[] {
  return [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];
}

// The polygons' distance fields, all of one size, a layer each.
function regionFieldsTexture(fields: PolygonDistanceField[]) {
  const size = fields[0].size;
  const data = new Float32Array(size * size * fields.length);
  fields.forEach((field, k) => data.set(field.values, k * size * size));
  const texture = new DataArrayTexture(data, size, size, fields.length);
  texture.format = RedFormat;
  texture.type = FloatType;
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

const regionCorner = new Vector3();

/**
 * Set a relief material's see-through regions (`uReliefRegionCount`, `uReliefRegions`: world
 * to the area's own frame, through its object's whole placement, tilted on the globe as it
 * is, and a turned box's turn undone; `uReliefRegionKinds`, `uReliefRegionShapes`,
 * `uReliefRegionFields`), at most {@link SCENERY_RELIEF_MAX_REGIONS}, the nearest `eye` (world
 * X/Z) kept past that. Writes the box in world X/Z that holds each one into `boxes`, for the
 * tiles over them, and returns how many.
 */
export function setReliefRegions(
  uniforms: Record<string, IUniform>,
  regions: SceneryReliefRegions,
  eye: [number, number],
  boxes: [number, number, number, number][],
): number {
  const placed = regions.prepared.map(region => {
    const box: [number, number, number, number] = [
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
    ];
    region.object?.updateWorldMatrix(true, false);
    for (const [x, z] of region.corners) {
      regionCorner.set(x, 0, z);
      if (region.object) regionCorner.applyMatrix4(region.object.matrixWorld);
      box[0] = Math.min(box[0], regionCorner.x);
      box[1] = Math.min(box[1], regionCorner.z);
      box[2] = Math.max(box[2], regionCorner.x);
      box[3] = Math.max(box[3], regionCorner.z);
    }
    return { region, box };
  });
  const distance = ([a0, b0, a1, b1]: [number, number, number, number]) =>
    Math.hypot(
      Math.max(a0 - eye[0], 0, eye[0] - a1),
      Math.max(b0 - eye[1], 0, eye[1] - b1),
    );
  const kept =
    placed.length > SCENERY_RELIEF_MAX_REGIONS
      ? [...placed]
          .sort((a, b) => distance(a.box) - distance(b.box))
          .slice(0, SCENERY_RELIEF_MAX_REGIONS)
      : placed;
  const matrices = uniforms.uReliefRegions.value as Matrix4[];
  const kinds = uniforms.uReliefRegionKinds.value as number[];
  const shapes = uniforms.uReliefRegionShapes.value as Vector4[];
  kept.forEach(({ region, box }, i) => {
    if (region.object) matrices[i].copy(region.object.matrixWorld).invert();
    else matrices[i].identity();
    if (region.turn) matrices[i].premultiply(region.turn);
    kinds[i] = region.kind;
    shapes[i].copy(region.shape);
    boxes[i] = box;
  });
  uniforms.uReliefRegionCount.value = kept.length;
  uniforms.uReliefRegionFields.value = regions.fields;
  boxes.length = kept.length;
  return kept.length;
}

/**
 * The relief's underside, for a camera under the ground (`opaque` from
 * {@link createSceneryReliefTileMaterial}, whose uniform objects and defines it shares): the
 * void's lid, its tiles' back faces alone, shaded as the void shades its own lid. Nothing
 * above the lid is drawn from there.
 * Its see-through copy is {@link createSceneryReliefTileSeeThroughMaterial} of it.
 */
export function createSceneryReliefTileFromBelowMaterial(
  opaque: ShaderMaterial,
) {
  const defines: Record<string, unknown> = {
    ...opaque.defines,
    RELIEF_FROM_BELOW: '',
  };
  return new ShaderMaterial({
    vertexShader: opaque.vertexShader,
    fragmentShader: opaque.fragmentShader,
    uniforms: opaque.uniforms,
    defines,
    side: BackSide,
    lights: true,
    dithering: true,
  });
}

/**
 * The triangles of a relief's tiles as lines over them, a debug view: `opaque`'s vertex
 * shader, defines and uniform objects (from {@link createSceneryReliefTileMaterial} or
 * {@link createReliefTilePlainMaterial}), drawn in `color`, a hair nearer than the faces, the
 * skirts left out. Drawn from above the ground only.
 */
export function createReliefTileWireframeMaterial(
  opaque: ShaderMaterial,
  color = '#ffd23f',
) {
  const uniforms = Object.assign(
    Object.create(opaque.uniforms) as Record<string, IUniform>,
    { uReliefWireColor: new Uniform(new Color(color)) },
  );
  return new ShaderMaterial({
    vertexShader: opaque.vertexShader,
    fragmentShader: wireframeFragmentShader,
    uniforms,
    defines: { ...opaque.defines },
    wireframe: true,
  });
}

/**
 * The see-through area of a relief drawn from tiles: with a sky at the sea's seabed opacity
 * (`SceneryMaterial.seabedOpacity`), as the stage's own see-through seabed is; without
 * one (a plain `opaque`, {@link createReliefTilePlainMaterial}) at its `uReliefOpacity`. With
 * `'all'` (plain only), every tile, see-through everywhere, drawn instead of `opaque`. A
 * transparent part wired for the `OITRenderPass`, its skirts left out. It shares `opaque`'s
 * shaders and uniform objects (see {@link createSceneryReliefTileMaterial} with `'around'`),
 * and the side it draws (from below, see {@link createSceneryReliefTileFromBelowMaterial}).
 */
export function createSceneryReliefTileSeeThroughMaterial(
  opaque: ShaderMaterial,
  area: 'stage' | 'all' = 'stage',
) {
  const defines: Record<string, unknown> = { ...opaque.defines };
  delete defines.RELIEF_STAGE_AROUND;
  defines.RELIEF_SEE_THROUGH = '';
  if (area === 'all') defines.RELIEF_SEE_THROUGH_ALL = '';
  const material = new ShaderMaterial({
    vertexShader: opaque.vertexShader,
    fragmentShader: opaque.fragmentShader,
    uniforms: opaque.uniforms,
    defines,
    side: opaque.side,
    transparent: true,
    depthWrite: false,
    lights: true,
    dithering: true,
  });
  // Alpha is per fragment: below 1, so OITRenderPass routes it as transparent.
  material.opacity = 0.999;
  return attachOitVariants(material);
}

/**
 * A second patch geometry for a relief's tiles, sharing `patch`'s vertices and its
 * triangles, with tiles of its own: to draw some of the tiles again with another material.
 */
export function createSceneryReliefTileSubset(
  patch: InstancedBufferGeometry,
  maxTiles = SCENERY_RELIEF_MAX_TILES,
): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', patch.getAttribute('position'));
  geometry.setAttribute('reliefSkirt', patch.getAttribute('reliefSkirt'));
  geometry.setIndex(patch.getIndex());
  addTileAttributes(geometry, maxTiles);
  return geometry;
}

// Per tile (see createSceneryReliefTilePatch): `reliefTile`, `reliefTileChi`,
// `reliefTileSkirt`, `reliefTileFrom`, `reliefTileBlend` and `reliefTileEdges`, for
// `maxTiles` tiles, none drawn yet.
function addTileAttributes(
  geometry: InstancedBufferGeometry,
  maxTiles: number,
) {
  for (const [name, size] of [
    ['reliefTile', 4],
    ['reliefTileChi', 3],
    ['reliefTileSkirt', 1],
    ['reliefTileFrom', 4],
    ['reliefTileBlend', 1],
    ['reliefTileEdges', 2],
  ] as const) {
    const attribute = new InstancedBufferAttribute(
      new Float32Array(size * maxTiles),
      size,
    );
    attribute.setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
  }
  geometry.instanceCount = 0;
}

/** A relief tile's attributes for one draw (see `createSceneryReliefTilePatch`). */
export const SCENERY_RELIEF_TILE_ATTRIBUTES = [
  'reliefTile',
  'reliefTileChi',
  'reliefTileSkirt',
  'reliefTileFrom',
  'reliefTileBlend',
  'reliefTileEdges',
] as const;
