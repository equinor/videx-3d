import {
  BackSide,
  type ColorRepresentation,
  Color,
  DataArrayTexture,
  DataTexture,
  FloatType,
  HalfFloatType,
  IUniform,
  LinearFilter,
  Matrix4,
  NearestFilter,
  Object3D,
  RedFormat,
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
import { attachOitVariants } from '../../rendering/oit-material';
import type { Globe } from '../../sdk/projection/globe';
import { drapeOverlayBlankUniforms } from './drape-overlay';
import fragmentShader from './shaders/relief-fragment.glsl';
import plainFragmentShader from './shaders/relief-plain-fragment.glsl';
import vertexShader from './shaders/data-tile-mesh-vertex.glsl';
import wireframeFragmentShader from './shaders/relief-wireframe-fragment.glsl';
import type { SceneryMaterial } from './scenery-material';
import { sceneryDefaults } from './scenery-model';
import type { ReliefSeabed } from './scenery-relief-look';
import { scenerySeaDefines } from './scenery-stage';

/**
 * The most see-through regions a relief tells apart at once, the anchored stage and loaded
 * fields: `RELIEF_MAX_REGIONS` in `relief-tiles.glsl`, the same.
 */
export const SCENERY_RELIEF_MAX_REGIONS = 8;

/**
 * The relief tiles in: their heights (32-bit floats, read by `texelFetch`), normals
 * (X and Z as half floats, filtered) and which layer gave each node (8 bits, for the debug
 * view), one layer of each per slot: `cells` along a side, built at `detail` nodes a cell
 * (`ReliefTile.detail`).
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
    // Allocated whole on the GPU at the first upload, but only a layer of it sent: every slot is
    // written as a tile is put in it (a whole array of zeros was some 79 MB, 30 ms, 2026-12-14).
    for (const texture of [this.heights, this.normals, this.layers]) {
      texture.addLayerUpdate(0);
      texture.needsUpdate = true;
    }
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
  waterline?: ReliefWaterline | boolean,
) {
  const defines = scenerySeaDefines(scenery);
  reliefTileDefines(defines, stage, debug);
  const uniforms = Object.assign(
    Object.create(scenery.uniforms) as Record<string, IUniform>,
    reliefTileUniforms(textures, looks),
  );
  reliefWaterline(defines, uniforms, waterline);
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
      // The scene's fog: the water's from in it (tintBy 'surface').
      fog: true,
    }),
  );
}

/**
 * A material for the relief drawn from tiles without a sky (a `GeoRelief` with no `Scenery`):
 * its looks lit by the scene's lights, on `globe` (its uniform objects bound), and nothing of
 * the sea, the air or the subsurface (`relief-plain-fragment.glsl`). Its seabed's look is its own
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
    waterline,
  }: {
    stage?: 'around';
    debug?: SceneryReliefTileDebug;
    waterline?: ReliefWaterline | boolean;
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
  reliefWaterline(defines, uniforms, waterline);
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

/**
 * The line a relief tile material draws where the ground crosses the sea's level (its
 * `waterline`): its colour, and its width in pixels, antialiased. `true`, the defaults.
 */
export type ReliefWaterline = {
  /** Default `'#14161c'` */
  color?: ColorRepresentation;
  /** Default 1.5 */
  width?: number;
};

// The waterline compiled in (RELIEF_WATERLINE) and its look, where one is asked for.
function reliefWaterline(
  defines: Record<string, unknown>,
  uniforms: Record<string, IUniform>,
  waterline?: ReliefWaterline | boolean,
) {
  if (!waterline) return;
  const { color = '#14161c', width = 1.5 } =
    waterline === true ? {} : waterline;
  const c = new Color(color);
  defines.RELIEF_WATERLINE = '';
  uniforms.uReliefWaterline = new Uniform(new Vector4(c.r, c.g, c.b, width));
}

// What every relief tile material compiles with: its tiles, the area it leaves to a
// see-through draw, and a debug view.
function reliefTileDefines(
  defines: Record<string, unknown>,
  stage?: 'around',
  debug?: SceneryReliefTileDebug,
) {
  defines.RELIEF_TILES = '';
  // Its draped layers composited (relief-drape.glsl), from an overlay or none: never recompiled.
  defines.RELIEF_DRAPE = '';
  if (stage === 'around') defines.RELIEF_STAGE_AROUND = '';
  if (debug === 'tiles') defines.RELIEF_DEBUG_TILES = '';
  if (debug === 'layers') defines.RELIEF_DEBUG_LAYERS = '';
}

// What every relief tile material reads: its tiles' textures and draws, its reach, the
// see-through regions, and its looks.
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
    uReliefReach: new Uniform(1e30),
    // The data tiles' draws (DataTileBatch's rows), set as they are drawn; their skirts hung
    // (1) or collapsed (0), and painted magenta (1).
    uDataDraws: new Uniform<Texture | null>(null),
    uDataSkirts: new Uniform(1),
    uDataSkirtHighlight: new Uniform(0),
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
    // Nothing draped until its view gives it its overlay's (DataTilesView.setMaterials).
    ...drapeOverlayBlankUniforms(),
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
// setReliefRegions' records, kept between frames: each region where it lies, nearest first.
type PlacedRegion = {
  region: SceneryReliefRegions['prepared'][number];
  box: [number, number, number, number];
  distance: number;
};
const placedPool: PlacedRegion[] = [];
const placedRegions: PlacedRegion[] = [];
const byDistance = (a: PlacedRegion, b: PlacedRegion) =>
  a.distance - b.distance;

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
  // Each region's box where it lies now, in records kept between frames.
  const prepared = regions.prepared;
  const placed = placedRegions;
  placed.length = 0;
  for (let r = 0; r < prepared.length; r++) {
    const region = prepared[r];
    const record = (placedPool[r] ??= {
      region,
      box: [0, 0, 0, 0],
      distance: 0,
    });
    record.region = region;
    const box = record.box;
    box[0] = Infinity;
    box[1] = Infinity;
    box[2] = -Infinity;
    box[3] = -Infinity;
    region.object?.updateWorldMatrix(true, false);
    for (const [x, z] of region.corners) {
      regionCorner.set(x, 0, z);
      if (region.object) regionCorner.applyMatrix4(region.object.matrixWorld);
      box[0] = Math.min(box[0], regionCorner.x);
      box[1] = Math.min(box[1], regionCorner.z);
      box[2] = Math.max(box[2], regionCorner.x);
      box[3] = Math.max(box[3], regionCorner.z);
    }
    record.distance = Math.hypot(
      Math.max(box[0] - eye[0], 0, eye[0] - box[2]),
      Math.max(box[1] - eye[1], 0, eye[1] - box[3]),
    );
    placed.push(record);
  }
  // Past the most there is room for, the nearest kept.
  if (placed.length > SCENERY_RELIEF_MAX_REGIONS) {
    placed.sort(byDistance);
    placed.length = SCENERY_RELIEF_MAX_REGIONS;
  }
  const kept = placed;
  const matrices = uniforms.uReliefRegions.value as Matrix4[];
  const kinds = uniforms.uReliefRegionKinds.value as number[];
  const shapes = uniforms.uReliefRegionShapes.value as Vector4[];
  for (let i = 0; i < kept.length; i++) {
    const { region, box } = kept[i];
    if (region.object) matrices[i].copy(region.object.matrixWorld).invert();
    else matrices[i].identity();
    if (region.turn) matrices[i].premultiply(region.turn);
    kinds[i] = region.kind;
    shapes[i].copy(region.shape);
    const out = (boxes[i] ??= [0, 0, 0, 0]);
    out[0] = box[0];
    out[1] = box[1];
    out[2] = box[2];
    out[3] = box[3];
  }
  uniforms.uReliefRegionCount.value = kept.length;
  uniforms.uReliefRegionFields.value = regions.fields;
  boxes.length = kept.length;
  return kept.length;
}

/**
 * The relief's underside, for a camera under the ground (`opaque` from
 * {@link createSceneryReliefTileMaterial}, whose uniform objects and defines it shares): the
 * subsurface's lid, its tiles' back faces alone, shaded as the subsurface shades its own lid. Nothing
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
 * {@link createReliefTilePlainMaterial}), drawn in `color`, a hair nearer than the faces. Drawn
 * from above the ground only.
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
 * transparent part wired for the `OITRenderPass`. It shares `opaque`'s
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
    fog: opaque.fog,
  });
  // Alpha is per fragment: below 1, so OITRenderPass routes it as transparent.
  material.opacity = 0.999;
  return attachOitVariants(material);
}
