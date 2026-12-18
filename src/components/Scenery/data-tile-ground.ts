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

// Per data tile, an id for what is baked from it: let go with the tile.
const tileIds = new WeakMap<DataTile, number>();
let nextTileId = 0;

function idOf(tile: DataTile): number {
  let id = tileIds.get(tile);
  if (id === undefined) {
    id = nextTileId++;
    tileIds.set(tile, id);
  }
  return id;
}

// A bake's nodes on its tile's grid, along x and along y, and which it has written: kept.
const GRID = DATA_TILE_CELLS + 1;
const nodeX = new Float64Array(GRID);
const nodeY = new Float64Array(GRID);
const written = new Uint8Array(GRID * GRID);
// How far past a triangle's bounds a node is still tried: a node on its edge stays one of its.
const BOUNDS_SLACK = 1e-6;

// The first of `nodes` (ascending) at or past `value`, looked for from `guess`: `GRID` if none.
function firstFrom(nodes: Float64Array, value: number, guess: number) {
  let i = Math.min(Math.max(guess, 0), GRID);
  while (i > 0 && nodes[i - 1] >= value) i--;
  while (i < GRID && nodes[i] < value) i++;
  return i;
}

// The last of `nodes` (ascending) at or before `value`, looked for from `guess`: -1 if none.
function lastTo(nodes: Float64Array, value: number, guess: number) {
  let i = Math.min(Math.max(guess, -1), GRID - 1);
  while (i < GRID - 1 && nodes[i + 1] <= value) i++;
  while (i >= 0 && nodes[i] > value) i--;
  return i;
}

/**
 * The surface `tile`'s mesh `mesh` draws over `key`'s square — the tile's own, or a square inside
 * it (a fill, drawn from it cut to the square) — at that square's `DATA_TILE_CELLS + 1` nodes a
 * side and a border of one (the nearest of its own), row by row from its north-west, into `out`
 * from `offset`: metres over the sea, exact at each node, as the clip's shader reads them
 * (`height-field-clip.glsl`); NaN where no triangle is. Each triangle fills the nodes it holds
 * (the first holding a node takes it), as `dataTileMeshLocator` answers at each.
 */
export function bakeDataTileGround(
  tile: DataTile,
  mesh: number,
  key: number,
  out: Float32Array,
  offset = 0,
) {
  const cells = DATA_TILE_CELLS;
  const [west, north, span] = geoTileRegion(tile.key);
  const [kWest, kNorth, kSpan] = geoTileRegion(key);
  const step = (kSpan / span) * cells;
  const x0 = ((kWest - west) / span) * cells;
  const y0 = ((north - kNorth) / span) * cells;
  const clamp = (value: number) => Math.min(Math.max(value, 0), cells);
  for (let u = 0; u < GRID; u++) {
    nodeX[u] = clamp(x0 + (u / cells) * step);
    nodeY[u] = clamp(y0 + (u / cells) * step);
  }
  written.fill(0);
  const { coords, heights } = tile;
  const triangles = tile.meshes[mesh].triangles;
  // Nodes per cell of the tile's grid: where to start looking for a triangle's first.
  const perCell = cells / step;
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    const ax = coords[2 * a];
    const ay = coords[2 * a + 1];
    const bx = coords[2 * b];
    const by = coords[2 * b + 1];
    const cx = coords[2 * c];
    const cy = coords[2 * c + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area === 0) continue;
    const minX = Math.min(ax, bx, cx) - BOUNDS_SLACK;
    const maxX = Math.max(ax, bx, cx) + BOUNDS_SLACK;
    const minY = Math.min(ay, by, cy) - BOUNDS_SLACK;
    const maxY = Math.max(ay, by, cy) + BOUNDS_SLACK;
    const u0 = firstFrom(nodeX, minX, Math.floor((minX - x0) * perCell));
    const u1 = lastTo(nodeX, maxX, Math.ceil((maxX - x0) * perCell));
    const v0 = firstFrom(nodeY, minY, Math.floor((minY - y0) * perCell));
    const v1 = lastTo(nodeY, maxY, Math.ceil((maxY - y0) * perCell));
    for (let v = v0; v <= v1; v++) {
      const y = nodeY[v];
      for (let u = u0; u <= u1; u++) {
        const at = v * GRID + u;
        if (written[at]) continue;
        const x = nodeX[u];
        // As dataTileMeshTriangles weighs them, so a node's height is the same.
        const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
        const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
        const wc = 1 - wa - wb;
        if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
        written[at] = 1;
        out[offset + (v + 1) * NODES + u + 1] =
          wa * heights[a] + wb * heights[b] + wc * heights[c];
      }
    }
  }
  for (let v = 0; v < GRID; v++)
    for (let u = 0; u < GRID; u++)
      if (!written[v * GRID + u]) out[offset + (v + 1) * NODES + u + 1] = NaN;
  // The border: the nearest of its own, the columns first, then the rows with their corners.
  for (let j = 1; j < NODES - 1; j++) {
    const row = offset + j * NODES;
    out[row] = out[row + 1];
    out[row + NODES - 1] = out[row + NODES - 2];
  }
  out.copyWithin(offset, offset + NODES, offset + 2 * NODES);
  out.copyWithin(
    offset + (NODES - 1) * NODES,
    offset + (NODES - 2) * NODES,
    offset + (NODES - 1) * NODES,
  );
}

/** A square of the ground handed out: the tile and mesh drawn over `key`'s square. */
type GroundSquare = { key: number; tile: DataTile; mesh: number };

/**
 * The ground the data tiles draw over a region of world X/Z (`bounds`: a stage's occupant's),
 * handed out as a `HeightFieldClip`: each square drawn there baked as drawn — its tile's mesh
 * at the square's grid's nodes (`bakeDataTileGround`), one layer of a texture of its own — and
 * an index of them (`buildHeightFieldIndex`), the squares in `geoTileSquare`'s coordinates scaled
 * to metres about the region's middle, which its `warp` (`geoWarp`) takes the world's X/Z to.
 * Where none is drawn (out of view), the finest tile in, at the finest of its meshes baked over
 * its own square (the one it was drawn with as it left the view), else at its finest. A square
 * baked keeps its layer once it is no longer used, for when it is again, until a layer is
 * needed and none is free (the one used longest ago goes first). Exact at the grid's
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
  // Per square baked (`tile id|mesh|key`), its layer; per layer, its square's name (null while
  // free) and the build it was last used in; the builds so far; and the layers free.
  private readonly slots = new Map<string, number>();
  private readonly names: (string | null)[] = new Array(FIRST_LAYERS).fill(
    null,
  );
  private readonly used: number[] = new Array(FIRST_LAYERS).fill(0);
  private builds = 0;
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

  // The squares baked (those not yet) and indexed over its region; those no longer there keep
  // their layers, until needed.
  private build(
    there: GroundSquare[],
    finestAt: (longitude: number, latitude: number) => DataTile | undefined,
    level: number,
  ) {
    const [a0, b0, a1, b1] = this.square;
    const [oa, ob] = this.origin;
    const k = this.scale;
    const build = ++this.builds;
    let margin = 0;
    let lowest = Infinity;
    const take = ({ key, tile, mesh }: GroundSquare): HeightFieldTile => {
      const name = `${idOf(tile)}|${mesh}|${key}`;
      let slot = this.slots.get(name);
      if (slot === undefined) {
        slot = this.claim(build);
        this.slots.set(name, slot);
        this.names[slot] = name;
        bakeDataTileGround(tile, mesh, key, this.data, slot * AREA);
        this.texture.addLayerUpdate(slot);
        this.texture.needsUpdate = true;
      }
      this.used[slot] = build;
      margin = Math.max(margin, tile.meshes[mesh].error);
      lowest = Math.min(lowest, tile.min);
      const [a, b, width] = geoTileSquare(key);
      return { minX: (a - oa) * k, minZ: (b - ob) * k, width: width * k, slot };
    };
    // Out of view, the finest tile in over its own square: at the finest of its meshes baked
    // there (the one it was drawn with as it left the view), else at its finest. Once a tile.
    const fills = new Map<DataTile, HeightFieldTile>();
    const fill = (tile: DataTile) => {
      let taken = fills.get(tile);
      if (!taken) {
        const id = idOf(tile);
        let mesh = tile.meshes.length - 1;
        for (let m = mesh; m >= 0; m--)
          if (this.slots.has(`${id}|${m}|${tile.key}`)) {
            mesh = m;
            break;
          }
        taken = take({ key: tile.key, tile, mesh });
        fills.set(tile, taken);
      }
      return taken;
    };
    const index = buildHeightFieldIndex(
      there.map(take),
      [(a0 - oa) * k, (b0 - ob) * k, (a1 - oa) * k, (b1 - ob) * k],
      (qx, qz) => {
        const tile = finestAt(oa + qx / k, -(ob + qz / k));
        return tile ? fill(tile) : undefined;
      },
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
      1,
    );
    params.set(this.live ? 1 : 0, level, level + lowest, DATA_TILE_CELLS);
  }

  // A layer for a square baked in `build`: a free one, else the one used longest ago (not in
  // this build), its square let go; else the texture grows.
  private claim(build: number): number {
    if (this.free.length === 0) {
      let oldest = -1;
      for (let slot = 0; slot < this.used.length; slot++)
        if (
          this.used[slot] < build &&
          (oldest < 0 || this.used[slot] < this.used[oldest])
        )
          oldest = slot;
      if (oldest >= 0) {
        this.slots.delete(this.names[oldest]!);
        this.names[oldest] = null;
        return oldest;
      }
      this.grow();
    }
    return this.free.pop()!;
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
    for (let slot = layers * 2 - 1; slot >= layers; slot--) {
      this.free.push(slot);
      this.names[slot] = null;
      this.used[slot] = 0;
    }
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
