import {
  DataTexture,
  FloatType,
  RGBAFormat,
  Uniform,
  Vector2,
  type WebGLRenderer,
} from 'three';
import type { Globe } from '../projection/globe';
import { uploadTextureSpans } from '../utils/texture-spans';
import type { DataTileDraw } from './data-tile-draws';
import {
  dataTileLocateIn,
  dataTileVertexOffset,
  type DataTileDrawnPoint,
  type DataTilePlace,
  type DataTileSelection,
} from './data-tile-selection';
import { DATA_TILE_CELLS, type DataTile } from '../geometries/data-tile';
import { geoTileKeyAt, geoTileRegion } from './geo-tile-keys';
import { tileAddress, tileParent } from './tile-keys';

type DataTileTriangles = ReturnType<DataTileSelection['triangleAt']>;

/** Texels along a row of {@link DataTileDrawnPoints}' points: four a point, 1024 a row (data-tile-drawn.glsl reads them by mask and shift). */
export const DATA_TILE_POINTS_WIDTH = 4096;
const TEXELS = 4;
const PER_ROW = DATA_TILE_POINTS_WIDTH / TEXELS;
// Floats a point, and where its group is among them (-1: none).
const FLOATS = 4 * TEXELS;
const GROUP = 15;
// Texels along a row of the groups' texture: data-tile-drawn.glsl's mask and shift.
const DRAWS_WIDTH = 256;

// The points on a square drawn: the tile and mesh they were found on, and where their vertices
// start the square's swap from (`DataTileSelection.startHeights`), as written.
type Group = {
  square: number;
  data: number;
  mesh: number;
  members: number[];
  start: Float32Array | null;
};

type Walked = { key: number; drawn: boolean };

const scratchPoint = {} as DataTileDrawnPoint;
const scratchOffset = new Vector2();

/**
 * Points (longitude and latitude) on what a data tile selection draws, for the GPU: each point's
 * triangle drawn over it — its vertices' places, own and coarser heights, and where a swap starts
 * them — in a texture (data-tile-drawn.glsl's `dataTileDrawnHeight`, which places them as the
 * relief does and meets them with the point's vertical), and per square drawn under any of them
 * (a group), how its vertices blend toward the coarser mesh and how far its swap has come, so the
 * ground under every point is the ground drawn, through the swaps and the morph.
 *
 * The points are found again only where what is drawn over them changed (their square gone, or
 * drawn from another tile or mesh): on the tile's grid, a triangle a point. Points over nothing
 * drawn are kept by the tile where looking stopped, and looked for again only once squares are
 * drawn there. Per frame, a texel a group. Call {@link update} each frame after the selection has
 * chosen.
 */
export class DataTileDrawnPoints {
  /** the shader's uniforms (data-tile-drawn.glsl): the points' texture and the groups' */
  readonly uniforms: {
    uDataTilePoints: Uniform<DataTexture>;
    uDataTilePointDraws: Uniform<DataTexture>;
  };
  /** the points placed */
  count = 0;
  /** the selection whose drawn ground the points lie on */
  readonly selection: DataTileSelection;
  private lonLat = new Float64Array(0);
  // Each point's group (-1: none) and its triangle's vertices.
  private groupOf = new Int32Array(0);
  private corners = new Uint32Array(0);
  private points: DataTexture;
  private draws: DataTexture;
  private groups: (Group | null)[] = [];
  private readonly bySquare = new Map<number, number>();
  private free: number[] = [];
  // Points over no square drawn, by the tile where looking stopped (-1: never looked for).
  private homeless = new Map<number, number[]>();
  // Points to find, not yet looked for (an update's deadline came first).
  private queue: number[] = [];
  private seenKeys = -1;
  private seenGlobe = -1;
  // Per row of points, the first and last written since the last upload.
  private readonly dirty = new Map<number, [number, number]>();

  constructor(selection: DataTileSelection) {
    this.selection = selection;
    this.points = pointsTexture(1);
    this.draws = drawsTexture(1);
    this.uniforms = {
      uDataTilePoints: new Uniform(this.points),
      uDataTilePointDraws: new Uniform(this.draws),
    };
  }

  /** Points anew, `count` of them, two numbers each (longitude, latitude; degrees): found on the next {@link update}. */
  place(lonLat: ArrayLike<number>, count: number) {
    if (count > this.lonLat.length / 2) this.grow(count);
    for (let i = 0; i < 2 * count; i++) this.lonLat[i] = lonLat[i];
    this.count = count;
    this.forget();
  }

  /** Whether point `i` lies on a square drawn (its ground the ground drawn). */
  located(i: number): boolean {
    return this.groupOf[i] >= 0;
  }

  /**
   * What the selection draws now: the points found again where it changed, and each group's
   * draw. With `renderer` (the one drawing them), the points written are uploaded at once in
   * spans (`uploadTextureSpans`), with nothing read back from the GPU; without, at the next draw.
   * With a `deadline` (`performance.now()`), the points to find are found until then, the rest
   * at the next calls (not {@link located} until found): for points made ready aside, while
   * others are drawn. Returns whether every point is found (or known to lie over nothing).
   */
  update(globe: Globe, renderer?: WebGLRenderer, deadline = Infinity): boolean {
    const selection = this.selection;
    // The vertices' places are the globe's: all found again on another.
    if (globe.version !== this.seenGlobe) {
      this.seenGlobe = globe.version;
      this.forget();
    }
    if (selection.keysVersion !== this.seenKeys) {
      this.seenKeys = selection.keysVersion;
      const moved = this.queue;
      for (let g = 0; g < this.groups.length; g++) {
        const group = this.groups[g];
        if (!group) continue;
        const draw = selection.square(group.square);
        if (draw && draw.data === group.data && draw.mesh === group.mesh)
          continue;
        for (const i of group.members) moved.push(i);
        this.bySquare.delete(group.square);
        this.groups[g] = null;
        this.free.push(g);
      }
      const misses = this.homeless;
      this.homeless = new Map();
      for (const [miss, list] of misses) {
        const found = miss < 0 ? null : this.walkTo(miss);
        if (!found || found.drawn) for (const i of list) moved.push(i);
        else this.strand(found.key, list);
      }
    }
    if (this.queue.length > 0)
      this.queue = this.relocate(this.queue, globe, deadline);
    this.drawGroups();
    this.upload(renderer);
    return this.queue.length === 0;
  }

  dispose() {
    this.points.dispose();
    this.draws.dispose();
  }

  // Every point over nothing yet, looked for from the root.
  private forget() {
    this.groups = [];
    this.bySquare.clear();
    this.free = [];
    this.homeless.clear();
    this.queue = [];
    this.seenKeys = -1;
    const data = this.points.image.data as Float32Array;
    for (let i = 0; i < this.count; i++) {
      this.groupOf[i] = -1;
      data[FLOATS * i + GROUP] = -1;
    }
    if (this.count > 0) {
      this.homeless.set(
        -1,
        Array.from({ length: this.count }, (_, i) => i),
      );
      for (let first = 0; first < this.count; first += PER_ROW)
        this.dirty.set(first / PER_ROW, [
          first,
          Math.min(first + PER_ROW, this.count) - 1,
        ]);
    }
  }

  // Each point in `list` on the square drawn over it, if any: where the last was found (or
  // looking stopped for it) tried first. What a square drawn looks up — its tile, the mesh's
  // triangles, the tile's region and place, the square's group — once for the points in a row
  // on it (sorted, they mostly are). Until `deadline`: returns those not looked for.
  private relocate(list: number[], globe: Globe, deadline: number): number[] {
    list.sort((a, b) => a - b);
    const selection = this.selection;
    const data = this.points.image.data as Float32Array;
    let hint: Walked = { key: -1, drawn: false };
    let draw: DataTileDraw | null = null;
    let west = 0;
    let north = 0;
    let extent = -1;
    let tile: DataTile | undefined;
    let triangles: DataTileTriangles | null = null;
    let dataWest = 0;
    let dataNorth = 0;
    let dataSpan = 0;
    let place: DataTilePlace | null = null;
    // The square's group, made as a point is first found on it (-2: not yet).
    let group = -2;
    for (let k = 0; k < list.length; k++) {
      if (
        deadline < Infinity &&
        (k & 255) === 255 &&
        performance.now() > deadline
      )
        return list.slice(k);
      const i = list[k];
      const longitude = this.lonLat[2 * i];
      const latitude = this.lonLat[2 * i + 1];
      let east = longitude - west;
      if (east < 0) east += 360;
      const inside =
        extent >= 0 &&
        east <= extent &&
        latitude <= north &&
        latitude >= north - extent;
      if (!inside) {
        hint = this.walkAt(longitude, latitude);
        [west, north, extent] = geoTileRegion(hint.key);
        const next = hint.drawn ? selection.square(hint.key) : null;
        if (next !== draw) {
          draw = next;
          group = -2;
          place = null;
          tile = draw ? selection.store.get(draw.data) : undefined;
          triangles = null;
          if (draw && tile) {
            triangles = selection.triangleAt(tile, draw.mesh);
            [dataWest, dataNorth, dataSpan] = geoTileRegion(draw.data);
          }
        }
      }
      const point = triangles
        ? dataTileLocateIn(
            draw!,
            triangles,
            dataWest,
            dataNorth,
            dataSpan,
            longitude,
            latitude,
            scratchPoint,
          )
        : null;
      if (point && group === -2) group = this.groupFor(draw!);
      const g = point ? group : -1;
      this.groupOf[i] = g;
      this.touch(i);
      if (!point || g < 0) {
        data[FLOATS * i + GROUP] = -1;
        const known = this.homeless.get(hint.key);
        if (known) known.push(i);
        else this.homeless.set(hint.key, [i]);
        continue;
      }
      this.groups[g]!.members.push(i);
      place ??= selection.placeOf(point.data, globe);
      this.write(i, point, tile!, place);
    }
    return [];
  }

  // Point `i`'s triangle, found at `point` on `tile` (placed at `place`), into its texels: its
  // start heights its group's swap's where one is under way (else written as one starts,
  // `drawGroups`). A vertex on the tile's border is drawn at its own height always (no morph, no
  // swap): its coarser and start are it.
  private write(
    i: number,
    point: DataTileDrawnPoint,
    tile: DataTile,
    place: DataTilePlace,
  ) {
    const data = this.points.image.data as Float32Array;
    const { coords, heights, coarser, meshes, border } = tile;
    const added = point.mesh > 0 ? meshes[point.mesh - 1].count : Infinity;
    const start = this.groups[this.groupOf[i]]!.start;
    const at = FLOATS * i;
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? point.a : k === 1 ? point.b : point.c;
      dataTileVertexOffset(
        place,
        coords[2 * v] / DATA_TILE_CELLS,
        coords[2 * v + 1] / DATA_TILE_CELLS,
        scratchOffset,
      );
      const o = at + 4 * k;
      const moves = border[v] === 0;
      data[o] = scratchOffset.x;
      data[o + 1] = scratchOffset.y;
      data[o + 2] = heights[v];
      data[o + 3] = moves && v >= added ? coarser[v] : heights[v];
      this.corners[3 * i + k] = v;
      data[at + 12 + k] = start && moves ? start[v] : heights[v];
    }
    data[at + GROUP] = this.groupOf[i];
  }

  // Each group's texel: its draw's morph and swap; its points' start heights as a swap starts.
  private drawGroups() {
    const selection = this.selection;
    const needed = Math.max(Math.ceil(this.groups.length / DRAWS_WIDTH), 1);
    if (needed > this.draws.image.height) {
      this.draws.dispose();
      this.draws = drawsTexture(needed);
      this.uniforms.uDataTilePointDraws.value = this.draws;
    }
    const texels = this.draws.image.data as Float32Array;
    const data = this.points.image.data as Float32Array;
    let changed = false;
    for (let g = 0; g < this.groups.length; g++) {
      const group = this.groups[g];
      if (!group) continue;
      const draw = selection.square(group.square);
      if (!draw) continue;
      const start =
        draw.from !== null && draw.blend < 1
          ? selection.startHeights(draw)
          : null;
      if (start && start !== group.start) {
        const { heights, border } = selection.store.get(draw.data)!;
        for (const i of group.members) {
          const at = FLOATS * i + 12;
          for (let k = 0; k < 3; k++) {
            const v = this.corners[3 * i + k];
            data[at + k] = border[v] === 0 ? start[v] : heights[v];
          }
          this.touch(i);
        }
      }
      group.start = start;
      const near = Math.min(draw.morph[0], 1e30);
      const far = Math.min(draw.morph[1], 1e30);
      const blend = start ? draw.blend : 1;
      const at = 4 * g;
      if (
        texels[at] !== near ||
        texels[at + 1] !== far ||
        texels[at + 2] !== blend
      ) {
        texels[at] = near;
        texels[at + 1] = far;
        texels[at + 2] = blend;
        changed = true;
      }
    }
    if (changed) this.draws.needsUpdate = true;
  }

  private upload(renderer?: WebGLRenderer) {
    if (this.dirty.size === 0) return;
    const spans: [number, number][] = [];
    for (const [, [first, last]] of this.dirty)
      spans.push([TEXELS * first, TEXELS * last + TEXELS - 1]);
    this.dirty.clear();
    if (renderer && uploadTextureSpans(renderer, this.points, spans)) return;
    // Not on the GPU yet, or no renderer: whole, at the next draw.
    this.points.needsUpdate = true;
  }

  // Point `i` written: its row's range grown over it.
  private touch(i: number) {
    const row = Math.floor(i / PER_ROW);
    const range = this.dirty.get(row);
    if (!range) this.dirty.set(row, [i, i]);
    else {
      if (i < range[0]) range[0] = i;
      if (i > range[1]) range[1] = i;
    }
  }

  // Room for `count` points: the texture's rows doubled until they fit, what is placed kept.
  private grow(count: number) {
    let rows = this.points.image.height;
    while (rows * PER_ROW < count) rows *= 2;
    const lonLat = new Float64Array(2 * rows * PER_ROW);
    lonLat.set(this.lonLat);
    this.lonLat = lonLat;
    this.groupOf = new Int32Array(rows * PER_ROW).fill(-1);
    this.corners = new Uint32Array(3 * rows * PER_ROW);
    if (rows !== this.points.image.height) {
      this.points.dispose();
      this.points = pointsTexture(rows);
      this.uniforms.uDataTilePoints.value = this.points;
    }
  }

  // The group of square `draw`, a new one if it has none.
  private groupFor(draw: DataTileDraw): number {
    const known = this.bySquare.get(draw.key);
    if (known !== undefined) return known;
    let g = this.free.pop();
    if (g === undefined) {
      g = this.groups.length;
      this.groups.push(null);
    }
    this.groups[g] = {
      square: draw.key,
      data: draw.data,
      mesh: draw.mesh,
      members: [],
      start: null,
    };
    this.bySquare.set(draw.key, g);
    return g;
  }

  // Looking from the root for the square drawn over a point: the one drawn, or where looking
  // stopped, a tile neither drawn nor over one drawn.
  private walkAt(longitude: number, latitude: number): Walked {
    const selection = this.selection;
    let key = -1;
    for (let depth = 0; depth <= 30; depth++) {
      key = geoTileKeyAt(depth, longitude, latitude);
      if (selection.square(key)) return { key, drawn: true };
      if (!selection.aboveSquares(key)) return { key, drawn: false };
    }
    return { key, drawn: false };
  }

  // The same for every point in tile `miss`, where looking stopped before, as far down as it:
  // null where it is over squares drawn now, and each point must be looked for below it.
  private walkTo(miss: number): Walked | null {
    const selection = this.selection;
    const chain = [miss];
    for (let at = miss; tileAddress(at)[0] > 0; ) {
      at = tileParent(at);
      chain.push(at);
    }
    for (let k = chain.length - 1; k >= 0; k--) {
      const key = chain[k];
      if (selection.square(key)) return { key, drawn: true };
      if (!selection.aboveSquares(key)) return { key, drawn: false };
    }
    return null;
  }

  private strand(miss: number, list: number[]) {
    const known = this.homeless.get(miss);
    if (known) for (const i of list) known.push(i);
    else this.homeless.set(miss, list.slice());
  }
}

function pointsTexture(rows: number): DataTexture {
  const texture = new DataTexture(
    new Float32Array(DATA_TILE_POINTS_WIDTH * rows * 4),
    DATA_TILE_POINTS_WIDTH,
    rows,
    RGBAFormat,
    FloatType,
  );
  texture.needsUpdate = true;
  return texture;
}

function drawsTexture(rows: number): DataTexture {
  const texture = new DataTexture(
    new Float32Array(DRAWS_WIDTH * rows * 4),
    DRAWS_WIDTH,
    rows,
    RGBAFormat,
    FloatType,
  );
  texture.needsUpdate = true;
  return texture;
}
