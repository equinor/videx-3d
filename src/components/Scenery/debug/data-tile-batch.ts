// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug view, not exported.

import {
  BatchedMesh,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
  type Material,
} from 'three';
import {
  DATA_TILE_CELLS,
  dataTileMeshClip,
  type DataTile,
} from '../../../sdk/geometries/data-tile';
import { EARTH_RADIUS } from '../../../sdk/projection/globe';
import { geoTileRegion } from '../../../sdk/tiles/geo-tile-keys';

/** Texels a draw's row holds in a batch's draws texture (data-tile-mesh-vertex.glsl). */
export const DATA_DRAW_TEXELS = 6;

/** A fill's square in its tile's grid, in cells: west, north, east, south. */
export type DataTileSquare = readonly [number, number, number, number];

/** One draw of a {@link DataTileBatch}: a tile's mesh, where and how it is drawn. */
export type DataTileBatchDraw = {
  /** the square drawn: the draw's own, kept from frame to frame */
  key: number;
  /** the tile whose mesh is drawn, and which of them */
  tile: DataTile;
  level: number;
  /** a fill's square in the tile's grid: its mesh drawn cut to it (`dataTileFillGeometry`); else null */
  square: DataTileSquare | null;
  /**
   * its row (`DATA_DRAW_TEXELS` × 4 floats, data-tile-mesh-vertex.glsl), but for texel 2's z,
   * the first vertex its mesh adds: the batch's, which knows where the mesh lies
   */
  row: Float32Array;
  /** where its vertices start a swap from (`DataTileSelection.startHeights`), or null */
  start: Float32Array | null;
};

type Entry = {
  id: number;
  used: number;
  tile: DataTile;
  level: number;
  /** per skirt vertex, the vertex on the side it hangs below */
  twins: Uint32Array;
  /** the start heights last written, or null: its own */
  started: Float32Array | null;
};

// The name a geometry is kept by: its tile, its mesh, and a fill's square.
const geometryName = (
  key: number,
  level: number,
  square: DataTileSquare | null,
) => (square ? `${key}:${level}:${square.join(',')}` : `${key}:${level}`);

// Where a tile's grid lies: its north edge and span, degrees; metres between its nodes along a
// meridian.
type GridPlace = { north: number; span: number; cell: number };

const gridPlace = (tile: DataTile): GridPlace => {
  const [, north, span] = geoTileRegion(tile.key);
  return { north, span, cell: tile.cell };
};

const DEG = Math.PI / 180;
// Over the most the feet must reach: the sphere drawn on is not exactly the one measured on.
const SKIRT_REACH_MARGIN = 1.05;

/**
 * How far each skirt foot on a side reaches past it, in grid cells along y (south positive), in
 * side order: on the side facing the equator, the most either of its vertex's segments along the
 * side bows toward the pole, sideways; elsewhere none. Such a side is a parallel, a small circle:
 * the straight edge between two of its points bows toward the pole, down and sideways, and the
 * sideways part opens a crack to a neighbour whose edge bows less there (a finer one) that a
 * skirt hung straight down does not close: 14 km for a side of two points 11.25° apart at 56°N.
 * Its feet moved out by it, the skirt slopes down under the crack. The side facing the pole
 * bows into its neighbour, under it: nothing to close.
 */
function skirtReach(
  coords: ArrayLike<number>,
  list: readonly number[],
  side: number,
  square: DataTileSquare,
  place: GridPlace,
): Float32Array {
  const out = new Float32Array(list.length);
  if (side < 2) return out;
  const y = side === 2 ? square[1] : square[3];
  const latitude = place.north - (y / DATA_TILE_CELLS) * place.span;
  // The north side faces the equator in the south, the south side in the north.
  if (side === 2 ? latitude >= 0 : latitude <= 0) return out;
  const phi = Math.abs(latitude) * DEG;
  // A segment's sideways bow: the parallel's radius times 1 − cos of half its angle, poleward.
  const bow = (dx: number) =>
    EARTH_RADIUS *
    Math.cos(phi) *
    Math.sin(phi) *
    2 *
    Math.sin(((dx / DATA_TILE_CELLS) * place.span * DEG) / 4) ** 2;
  const sign = side === 3 ? 1 : -1;
  for (let k = 0; k < list.length; k++) {
    const x = coords[2 * list[k]];
    const before = k > 0 ? bow(x - coords[2 * list[k - 1]]) : 0;
    const after = k + 1 < list.length ? bow(coords[2 * list[k + 1]] - x) : 0;
    out[k] = (sign * SKIRT_REACH_MARGIN * Math.max(before, after)) / place.cell;
  }
  return out;
}

/**
 * A patch of a tile's mesh with its skirts: its `count` vertices (x and y on the tile's grid as
 * `position`, `height`, `coarser`, `start`), its triangles, and per side of `square` (west,
 * east, north, south) the vertices on it again, joined to them by triangles turned as the
 * mesh's so they face out of the square. `skirt` says what a vertex is: 0 inside, 5 the patch's
 * own on a side, 1 + its side a skirt vertex's. The border does not move (no blend toward the
 * coarser mesh, no swap: `coarser` its own height), so a skirt vertex is its twin on the side,
 * hung its draw's depth for that side below it (`dataTileSkirts`, texel 5), its foot `reach`
 * cells along y past the side ({@link skirtReach}; 0 elsewhere). Returned with each skirt
 * vertex's twin.
 */
function patchGeometry(
  coords: ArrayLike<number>,
  count: number,
  heights: ArrayLike<number>,
  coarser: ArrayLike<number>,
  triangles: ArrayLike<number>,
  square: DataTileSquare,
  place: GridPlace,
) {
  const [x0, y0, x1, y1] = square;
  // Each side's vertices, along it; a corner on two.
  const sides: number[][] = [[], [], [], []];
  for (let i = 0; i < count; i++) {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    if (x === x0) sides[0].push(i);
    if (x === x1) sides[1].push(i);
    if (y === y0) sides[2].push(i);
    if (y === y1) sides[3].push(i);
  }
  sides.forEach((list, side) =>
    list.sort((a, b) =>
      side < 2
        ? coords[2 * a + 1] - coords[2 * b + 1]
        : coords[2 * a] - coords[2 * b],
    ),
  );
  const extra = sides.reduce((sum, list) => sum + list.length, 0);
  const total = count + extra;
  const position = new Float32Array(total * 2);
  const height = new Float32Array(total);
  const blendTo = new Float32Array(total);
  const skirtSide = new Float32Array(total);
  const reach = new Float32Array(total);
  for (let i = 0; i < count; i++) {
    position[2 * i] = coords[2 * i];
    position[2 * i + 1] = coords[2 * i + 1];
    height[i] = heights[i];
    blendTo[i] = coarser[i];
  }
  for (const list of sides)
    for (const i of list) {
      skirtSide[i] = 5;
      blendTo[i] = heights[i];
    }
  const twins = new Uint32Array(extra);
  // The way the mesh's triangles turn, on the grid.
  const [a0, b0, c0] = [triangles[0], triangles[1], triangles[2]];
  const turn = Math.sign(
    (coords[2 * b0] - coords[2 * a0]) *
      (coords[2 * c0 + 1] - coords[2 * a0 + 1]) -
      (coords[2 * b0 + 1] - coords[2 * a0 + 1]) *
        (coords[2 * c0] - coords[2 * a0]),
  );
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const index: number[] = Array.from(triangles);
  let at = count;
  sides.forEach((list, side) => {
    const first = at;
    const feet = skirtReach(coords, list, side, square, place);
    list.forEach((i, k) => {
      position[2 * at] = coords[2 * i];
      position[2 * at + 1] = coords[2 * i + 1];
      height[at] = heights[i];
      blendTo[at] = heights[i];
      skirtSide[at] = 1 + side;
      reach[at] = feet[k];
      twins[at - count] = i;
      at++;
    });
    for (let k = 0; k + 1 < list.length; k++) {
      let u = list[k];
      let v = list[k + 1];
      let us = first + k;
      let vs = first + k + 1;
      // u → v as the mesh's triangle along it runs (the square's middle on its turning side).
      const side2 =
        (coords[2 * v] - coords[2 * u]) * (my - coords[2 * u + 1]) -
        (coords[2 * v + 1] - coords[2 * u + 1]) * (mx - coords[2 * u]);
      if (Math.sign(side2) !== turn) {
        [u, v] = [v, u];
        [us, vs] = [vs, us];
      }
      index.push(v, u, us, v, us, vs);
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 2));
  geometry.setAttribute('height', new BufferAttribute(height, 1));
  geometry.setAttribute('coarser', new BufferAttribute(blendTo, 1));
  geometry.setAttribute('start', new BufferAttribute(height.slice(), 1));
  geometry.setAttribute('skirt', new BufferAttribute(skirtSide, 1));
  geometry.setAttribute('reach', new BufferAttribute(reach, 1));
  geometry.setIndex(new BufferAttribute(Uint32Array.from(index), 1));
  return { geometry, twins };
}

/** A tile's mesh at `level` with its skirts on the tile's sides ({@link patchGeometry}). */
export function dataTileLevelGeometry(tile: DataTile, level: number) {
  const { count, triangles } = tile.meshes[level];
  const cells = DATA_TILE_CELLS;
  return patchGeometry(
    tile.coords,
    count,
    tile.heights,
    tile.coarser,
    triangles,
    [0, 0, cells, cells],
    gridPlace(tile),
  );
}

/**
 * A fill: a tile's mesh at `level` cut to a square of its grid (`dataTileMeshClip`), with its
 * skirts on the square's sides, hung from its edge as cut, so a side inside the tile is closed
 * as the tile's own are. Drawn as it is: no blend toward the coarser mesh, no swap.
 */
export function dataTileFillGeometry(
  tile: DataTile,
  level: number,
  square: DataTileSquare,
) {
  const piece = dataTileMeshClip(tile, tile.meshes[level].triangles, square);
  return patchGeometry(
    piece.coords,
    piece.heights.length,
    piece.heights,
    piece.heights,
    piece.triangles,
    square,
    gridPlace(tile),
  );
}

/**
 * The data tiles drawn as one batched draw (three's BatchedMesh): a geometry per tile and mesh
 * drawn (`dataTileLevelGeometry`; a fill's cut to its square, `dataTileFillGeometry`), kept
 * while there is room, the least recently drawn let go when there is none, grown when that is
 * not enough; an instance per draw, and its row in the draws texture (`uDataDraws`), read by its
 * instance's index.
 */
export class DataTileBatch {
  readonly mesh: BatchedMesh;
  /** per instance, its draw's row: `DATA_DRAW_TEXELS` RGBA texels */
  readonly draws: DataTexture;
  private readonly geometries = new Map<string, Entry>();
  private readonly instances = new Map<number, { id: number; name: string }>();
  private frame = 0;
  private maxVertices: number;
  private maxIndices: number;

  constructor(
    material: Material,
    maxInstances = 2048,
    maxVertices = 1 << 20,
    maxIndices = 3 << 20,
  ) {
    this.maxVertices = maxVertices;
    this.maxIndices = maxIndices;
    this.mesh = new BatchedMesh(
      maxInstances,
      maxVertices,
      maxIndices,
      material,
    );
    this.mesh.frustumCulled = false;
    this.mesh.perObjectFrustumCulled = false;
    this.mesh.sortObjects = false;
    this.draws = new DataTexture(
      new Float32Array(maxInstances * DATA_DRAW_TEXELS * 4),
      DATA_DRAW_TEXELS,
      maxInstances,
      RGBAFormat,
      FloatType,
    );
    this.draws.minFilter = NearestFilter;
    this.draws.magFilter = NearestFilter;
    this.draws.needsUpdate = true;
  }

  /** Draw `draws` from now on: what is new added, what went let go, every row written. */
  sync(draws: readonly DataTileBatchDraw[]) {
    const frame = ++this.frame;
    const { mesh } = this;
    const rows = this.draws.image.data as Float32Array;
    const seen = new Set<number>();
    for (const draw of draws) {
      const entry = this.geometry(draw, draws);
      if (!entry) continue;
      entry.used = frame;
      const name = geometryName(draw.tile.key, draw.level, draw.square);
      let instance = this.instances.get(draw.key);
      if (!instance) {
        instance = { id: mesh.addInstance(entry.id), name };
        this.instances.set(draw.key, instance);
      } else if (instance.name !== name) {
        mesh.setGeometryIdAt(instance.id, entry.id);
        instance.name = name;
      }
      seen.add(draw.key);
      const range = mesh.getGeometryRangeAt(entry.id);
      if (!range) continue;
      const { vertexStart } = range;
      const base = instance.id * DATA_DRAW_TEXELS * 4;
      rows.set(draw.row, base);
      // The first vertex the mesh adds, where the mesh lies in the batch; none for a fill,
      // drawn as it is.
      const added =
        draw.level > 0 && !draw.square
          ? draw.tile.meshes[draw.level - 1].count
          : 1e9;
      rows[base + 10] = vertexStart + added;
      if (!draw.square) this.start(entry, vertexStart, draw.start);
    }
    for (const [key, instance] of this.instances)
      if (!seen.has(key)) {
        mesh.deleteInstance(instance.id);
        this.instances.delete(key);
      }
    this.draws.needsUpdate = true;
  }

  // The geometry of a draw's mesh (a fill's cut to its square), added if new: room made by
  // letting go of those not drawn now, the least recently drawn first, and the batch grown if
  // that is not enough.
  private geometry(
    draw: DataTileBatchDraw,
    drawing: readonly DataTileBatchDraw[],
  ): Entry | null {
    const { tile, level, square } = draw;
    const name = geometryName(tile.key, level, square);
    const known = this.geometries.get(name);
    if (known && known.tile === tile) return known;
    if (known) this.drop(name);
    const { geometry, twins } = square
      ? dataTileFillGeometry(tile, level, square)
      : dataTileLevelGeometry(tile, level);
    const vertices = geometry.getAttribute('position').count;
    const indices = geometry.getIndex()!.count;
    let id = -1;
    for (let attempt = 0; attempt < 3 && id < 0; attempt++) {
      try {
        id = this.mesh.addGeometry(geometry, vertices, indices);
      } catch {
        if (attempt === 0) this.makeRoom(drawing);
        else this.grow(vertices, indices);
      }
    }
    geometry.dispose();
    if (id < 0) return null;
    const entry: Entry = {
      id,
      used: this.frame,
      tile,
      level,
      twins,
      started: null,
    };
    this.geometries.set(name, entry);
    return entry;
  }

  private makeRoom(drawing: readonly DataTileBatchDraw[]) {
    const needed = new Set(
      drawing.map(d => geometryName(d.tile.key, d.level, d.square)),
    );
    const idle = [...this.geometries]
      .filter(([name]) => !needed.has(name))
      .sort((a, b) => a[1].used - b[1].used);
    for (const [name] of idle.slice(0, Math.max(1, Math.ceil(idle.length / 2))))
      this.drop(name);
    this.mesh.optimize();
  }

  private grow(vertices: number, indices: number) {
    this.maxVertices = Math.max(
      this.maxVertices * 2,
      this.maxVertices + vertices,
    );
    this.maxIndices = Math.max(this.maxIndices * 2, this.maxIndices + indices);
    this.mesh.setGeometrySize(this.maxVertices, this.maxIndices);
  }

  private drop(name: string) {
    const entry = this.geometries.get(name);
    if (!entry) return;
    for (const [key, instance] of this.instances)
      if (instance.name === name) {
        this.mesh.deleteInstance(instance.id);
        this.instances.delete(key);
      }
    this.mesh.deleteGeometry(entry.id);
    this.geometries.delete(name);
  }

  /** Let go of a tile's meshes: it went. */
  forget(tileKey: number) {
    for (const [name, entry] of [...this.geometries])
      if (entry.tile.key === tileKey) this.drop(name);
  }

  // A swap's start heights into the batch's `start`, its skirts' their twins' (the border's are
  // not read: it does not move); its own back once it is done (start ignored then, but kept
  // honest).
  private start(entry: Entry, vertexStart: number, start: Float32Array | null) {
    if (entry.started === start) return;
    const attribute = this.mesh.geometry.getAttribute(
      'start',
    ) as BufferAttribute;
    const array = attribute.array as Float32Array;
    const { tile, level, twins } = entry;
    const count = tile.meshes[level].count;
    const from = start ?? tile.heights;
    for (let i = 0; i < count; i++) array[vertexStart + i] = from[i];
    for (let k = 0; k < twins.length; k++)
      array[vertexStart + count + k] = from[twins[k]];
    attribute.addUpdateRange(vertexStart, count + twins.length);
    attribute.needsUpdate = true;
    entry.started = start;
  }

  dispose() {
    this.mesh.dispose();
    this.draws.dispose();
    this.geometries.clear();
    this.instances.clear();
  }
}
