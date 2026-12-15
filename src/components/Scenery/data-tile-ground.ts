import {
  DataArrayTexture,
  DataTexture,
  FloatType,
  Matrix4,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  Vector4,
} from 'three';
import {
  DATA_TILE_CELLS,
  DATA_TILE_MESHES,
  dataTileMeshLocator,
  type DataTile,
} from '../../sdk/geometries/data-tile';
import {
  buildHeightFieldIndex,
  heightFieldIndexAt,
  heightFieldPatchAt,
  type HeightFieldIndex,
  type HeightFieldTile,
} from '../../sdk/geometries/height-field-clip';
import {
  HEIGHT_FIELD_NO_WARP,
  heightFieldWarp,
  type HeightFieldClip,
  type HeightFieldClipUniforms,
} from '../../sdk/materials/height-field-clip';
import type { Globe } from '../../sdk/projection/globe';
import type { DataTileDraw } from '../../sdk/tiles/data-tile-draws';
import {
  geoSquareOver,
  geoTileSquare,
  geoTileSquareInto,
} from '../../sdk/tiles/geo-tile-globe';
import { geoTileKeyAt, geoTileRegion } from '../../sdk/tiles/geo-tile-keys';
import { TILE_STORE_MAX_DEPTH } from '../../sdk/tiles/tile-store';
import { geoWarp } from './scenery-relief-geo';

// A square's place (geoTileSquareInto), for update: kept.
const scratchSquare: [number, number, number] = [0, 0, 0];

// A square's baked heights: its own nodes and a border of one, as the clip's shader reads them.
const NODES = DATA_TILE_CELLS + 3;
const AREA = NODES * NODES;
// Layers the heights texture starts with; it doubles as more are needed.
const FIRST_LAYERS = 8;

// Per data tile, an id for what is baked from it, and its meshes located: let go with the tile.
const tileIds = new WeakMap<DataTile, number>();
let nextTileId = 0;
const locators = new WeakMap<
  DataTile,
  Map<number, (x: number, y: number) => number>
>();

function idOf(tile: DataTile): number {
  let id = tileIds.get(tile);
  if (id === undefined) {
    id = nextTileId++;
    tileIds.set(tile, id);
  }
  return id;
}

function locatorOf(tile: DataTile, mesh: number) {
  let meshes = locators.get(tile);
  if (!meshes) {
    meshes = new Map();
    locators.set(tile, meshes);
  }
  let at = meshes.get(mesh);
  if (!at) {
    at = dataTileMeshLocator(tile, tile.meshes[mesh].triangles);
    meshes.set(mesh, at);
  }
  return at;
}

/**
 * The surface `tile`'s mesh `mesh` draws over `key`'s square — the tile's own, or a square inside
 * it (a fill, drawn from it cut to the square) — at that square's `DATA_TILE_CELLS + 1` nodes a
 * side and a border of one (the nearest of its own), row by row from its north-west, into `out`
 * from `offset`: metres over the sea, exact at each node, as the clip's shader reads them
 * (`height-field-clip.glsl`).
 */
export function bakeDataTileGround(
  tile: DataTile,
  mesh: number,
  key: number,
  out: Float32Array,
  offset = 0,
) {
  const at = locatorOf(tile, mesh);
  const cells = DATA_TILE_CELLS;
  const [west, north, span] = geoTileRegion(tile.key);
  const [kWest, kNorth, kSpan] = geoTileRegion(key);
  const step = (kSpan / span) * cells;
  const x0 = ((kWest - west) / span) * cells;
  const y0 = ((north - kNorth) / span) * cells;
  const clamp = (value: number) => Math.min(Math.max(value, 0), cells);
  for (let j = 0; j < NODES; j++) {
    const y = clamp(y0 + (Math.min(Math.max(j - 1, 0), cells) / cells) * step);
    for (let i = 0; i < NODES; i++) {
      const x = clamp(
        x0 + (Math.min(Math.max(i - 1, 0), cells) / cells) * step,
      );
      out[offset + j * NODES + i] = at(x, y);
    }
  }
}

/** A square of the ground handed out: the tile and mesh drawn over `key`'s square. */
type GroundSquare = { key: number; tile: DataTile; mesh: number };

/**
 * The ground the data tiles draw over a region of world X/Z (`bounds`: a stage's occupant's),
 * handed out as a `HeightFieldClip`: each square drawn there baked as drawn — its tile's mesh
 * at the square's grid's nodes (`bakeDataTileGround`), one layer of a texture of its own — and
 * an index of them (`buildHeightFieldIndex`), the squares in `geoTileSquare`'s coordinates scaled
 * to metres about the region's middle, which its `warp` (`geoWarp`) takes the world's X/Z to.
 * Where none is drawn (out of view), the finest tile in, at its finest mesh. Exact at the grid's
 * nodes; between them off only where an edge of the mesh crosses a cell, by a share of its bend.
 * What is drawn there must be still (`DataTileSelection.setGrounds`): no blend, no swap. Kept
 * current by {@link update}; live while {@link setLive} says so and it has squares.
 */
export class DataTileGround implements HeightFieldClip {
  readonly uniforms: HeightFieldClipUniforms;
  margin = 0;
  readonly bounds: [number, number, number, number];
  private data = new Float32Array(AREA * FIRST_LAYERS);
  private texture = this.createTexture(FIRST_LAYERS);
  // Per square baked (`tile id|mesh|key`), its layer; and the layers free.
  private readonly slots = new Map<string, number>();
  private free: number[] = [];
  private index: HeightFieldIndex | null = null;
  private live = false;
  // What it was indexed from last, and the globe its region was found on.
  // What it is indexed for (update): the tiles' version, the level, and per square its key, its
  // tile's id and its mesh; and whether that holds (not after the region moved).
  private readonly indexedFor: number[] = [];
  private indexedValid = false;
  private globeVersion = -1;
  private square: [number, number, number, number] = [0, 0, 0, 0];
  private origin: [number, number] = [0, 0];
  private scale = 1;

  constructor(bounds: [number, number, number, number]) {
    this.bounds = bounds;
    for (let slot = FIRST_LAYERS - 1; slot >= 0; slot--) this.free.push(slot);
    this.uniforms = {
      heightClipTiles: { value: this.texture },
      heightClipIndex: { value: null },
      heightClipRegion: { value: new Vector4(0, 0, 0, 1) },
      heightClipParams: { value: new Vector4(0, 0, 0, DATA_TILE_CELLS) },
      heightClipWarp: { value: HEIGHT_FIELD_NO_WARP.clone() },
    };
  }

  /**
   * Its region in `geoTileSquare`'s coordinates (west, minus north, east, minus south) on
   * `globe`, which needs a frame: found again, with its warp, as the globe changes.
   */
  squareOn(globe: Globe): [number, number, number, number] {
    if (globe.version === this.globeVersion) return this.square;
    this.globeVersion = globe.version;
    this.square = geoSquareOver(globe, this.bounds);
    const [a0, b0, a1, b1] = this.square;
    this.origin = [(a0 + a1) / 2, (b0 + b1) / 2];
    this.scale = (Math.PI / 180) * globe.radius;
    geoWarp(
      globe,
      this.bounds,
      this.origin[0],
      -this.origin[1],
      this.scale,
      this.uniforms.heightClipWarp.value as Matrix4,
    );
    this.indexedValid = false;
    return this.square;
  }

  /**
   * Keep it to what is drawn: the squares of `draws` over its region (each from its tile by
   * `tileOf`, a fill from the tile it is drawn from), and past them the finest tile in with its
   * meshes, at its finest; heights from `level`. Baked and indexed again only when those change:
   * what is drawn there, or the tiles in (their store's `version`). Needs a globe with a frame.
   */
  update(
    globe: Globe,
    draws: readonly DataTileDraw[],
    tileOf: (key: number) => DataTile | undefined,
    level: number,
    version: number,
    maxDepth = TILE_STORE_MAX_DEPTH,
  ) {
    const [a0, b0, a1, b1] = this.squareOn(globe);
    // What is drawn over its region, compared number by number with what it is indexed for (the
    // tiles' version, the level, and each square's key, tile and mesh): nothing made a frame.
    const was = this.indexedFor;
    let same = this.indexedValid && was[0] === version && was[1] === level;
    was[0] = version;
    was[1] = level;
    let at = 2;
    const square = scratchSquare;
    for (let d = 0; d < draws.length; d++) {
      const draw = draws[d];
      geoTileSquareInto(draw.key, square);
      const a = square[0];
      const b = square[1];
      const width = square[2];
      if (!(a < a1 && b < b1 && a + width > a0 && b + width > b0)) continue;
      const tile = tileOf(draw.data);
      if (!tile || !(tile.parts & DATA_TILE_MESHES)) continue;
      const id = idOf(tile);
      if (
        was[at] !== draw.key ||
        was[at + 1] !== id ||
        was[at + 2] !== draw.mesh
      ) {
        same = false;
        was[at] = draw.key;
        was[at + 1] = id;
        was[at + 2] = draw.mesh;
      }
      at += 3;
    }
    if (was.length !== at) {
      same = false;
      was.length = at;
    }
    if (same) return;
    this.indexedValid = true;
    // Changed: the squares themselves, made now.
    const there: GroundSquare[] = [];
    for (const draw of draws) {
      geoTileSquareInto(draw.key, square);
      const a = square[0];
      const b = square[1];
      const width = square[2];
      if (!(a < a1 && b < b1 && a + width > a0 && b + width > b0)) continue;
      const tile = tileOf(draw.data);
      if (!tile || !(tile.parts & DATA_TILE_MESHES)) continue;
      there.push({ key: draw.key, tile, mesh: draw.mesh });
    }
    // Past what is drawn (out of view), the finest tile in.
    const finestAt = (longitude: number, latitude: number) => {
      for (let depth = maxDepth; depth >= 0; depth--) {
        const tile = tileOf(geoTileKeyAt(depth, longitude, latitude));
        if (tile && tile.parts & DATA_TILE_MESHES) return tile;
      }
      return undefined;
    };
    this.build(there, finestAt, level);
  }

  /** Clip while `live` and it has squares: while the ground is drawn. */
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
    const offset = Math.round(data[at + 3]) * AREA;
    const width = data[at + 2];
    const heights = this.data;
    const cells = DATA_TILE_CELLS;
    return (
      this.uniforms.heightClipParams.value.y +
      heightFieldPatchAt(
        (i, j) => heights[offset + (1 + j) * NODES + 1 + i],
        cells,
        ((qx - data[at]) / width) * cells,
        ((qz - data[at + 1]) / width) * cells,
      )
    );
  }

  dispose() {
    this.texture.dispose();
    (this.uniforms.heightClipIndex.value as DataTexture | null)?.dispose();
    this.uniforms.heightClipIndex.value = null;
    this.index = null;
    this.uniforms.heightClipParams.value.x = 0;
  }

  // The squares baked (those not yet) and indexed over its region, those no longer there freed.
  private build(
    there: GroundSquare[],
    finestAt: (longitude: number, latitude: number) => DataTile | undefined,
    level: number,
  ) {
    const [a0, b0, a1, b1] = this.square;
    const [oa, ob] = this.origin;
    const k = this.scale;
    const kept = new Set<string>();
    let margin = 0;
    let lowest = Infinity;
    const take = ({ key, tile, mesh }: GroundSquare): HeightFieldTile => {
      const name = `${idOf(tile)}|${mesh}|${key}`;
      kept.add(name);
      let slot = this.slots.get(name);
      if (slot === undefined) {
        if (this.free.length === 0) this.grow();
        slot = this.free.pop()!;
        this.slots.set(name, slot);
        bakeDataTileGround(tile, mesh, key, this.data, slot * AREA);
        this.texture.addLayerUpdate(slot);
        this.texture.needsUpdate = true;
      }
      margin = Math.max(margin, tile.meshes[mesh].error);
      lowest = Math.min(lowest, tile.min);
      const [a, b, width] = geoTileSquare(key);
      return { minX: (a - oa) * k, minZ: (b - ob) * k, width: width * k, slot };
    };
    const index = buildHeightFieldIndex(
      there.map(take),
      [(a0 - oa) * k, (b0 - ob) * k, (a1 - oa) * k, (b1 - ob) * k],
      (qx, qz) => {
        const tile = finestAt(oa + qx / k, -(ob + qz / k));
        return tile
          ? take({ key: tile.key, tile, mesh: tile.meshes.length - 1 })
          : undefined;
      },
    );
    // What is no longer there makes room.
    for (const [name, slot] of this.slots)
      if (!kept.has(name)) {
        this.slots.delete(name);
        this.free.push(slot);
      }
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
      1,
    );
    params.set(this.live ? 1 : 0, level, level + lowest, DATA_TILE_CELLS);
  }

  // Twice the layers, those baked kept: a new texture, with only the layers baked sent up (the
  // new half is written as squares are baked into it).
  private grow() {
    const layers = this.data.length / AREA;
    const data = new Float32Array(AREA * layers * 2);
    data.set(this.data);
    this.data = data;
    this.texture.dispose();
    this.texture = this.createTexture(layers * 2);
    for (let slot = 0; slot < layers; slot++) this.texture.addLayerUpdate(slot);
    this.uniforms.heightClipTiles.value = this.texture;
    for (let slot = layers * 2 - 1; slot >= layers; slot--)
      this.free.push(slot);
  }

  private createTexture(layers: number) {
    const texture = new DataArrayTexture(this.data, NODES, NODES, layers);
    texture.format = RedFormat;
    texture.type = FloatType;
    texture.minFilter = NearestFilter;
    texture.magFilter = NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  }
}

const warped: [number, number] = [0, 0];
