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
  type DataTile,
} from '../../../sdk/geometries/data-tile';

/** Texels a draw's row holds in a batch's draws texture (data-tile-mesh-vertex.glsl). */
export const DATA_DRAW_TEXELS = 6;

/** One draw of a {@link DataTileBatch}: a tile's mesh, where and how it is drawn. */
export type DataTileBatchDraw = {
  /** the square drawn: the draw's own, kept from frame to frame */
  key: number;
  /** the tile whose mesh is drawn, and which of them */
  tile: DataTile;
  level: number;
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
  /** per skirt vertex, the border vertex it hangs below, and how far */
  twins: Uint32Array;
  depths: Float32Array;
  /** the start heights last written, or null: its own */
  started: Float32Array | null;
};

/**
 * A tile's mesh at `level` with its skirt: the mesh's vertices (x and y on the tile's grid as
 * `position`, `height`, `coarser`, `start`) and, per side, its border vertices again, hung the
 * side's skirt depth (`DataTile.skirt`) below, joined to them by triangles turned as the mesh's
 * so they face out of the tile (`skirt`, per vertex, how far it hangs: 0 for the mesh's own).
 * Returned with each skirt vertex's twin and depth.
 */
export function dataTileLevelGeometry(tile: DataTile, level: number) {
  const { coords, heights, coarser, border, skirt } = tile;
  const { count, triangles } = tile.meshes[level];
  const cells = DATA_TILE_CELLS;
  // Each side's border vertices, along it.
  const sides: number[][] = [[], [], [], []];
  for (let i = 0; i < count; i++)
    if (border[i] > 0) sides[border[i] - 1].push(i);
  // Corners lie on two sides: listed on both.
  for (let i = 0; i < count; i++) {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    if ((x === 0 || x === cells) && (y === 0 || y === cells)) {
      const ns = y === 0 ? 2 : 3;
      const we = x === 0 ? 0 : 1;
      for (const side of [ns, we])
        if (!sides[side].includes(i)) sides[side].push(i);
    }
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
  const position = new Uint16Array(total * 2);
  position.set(coords.subarray(0, count * 2));
  const height = new Float32Array(total);
  height.set(heights.subarray(0, count));
  const blendTo = new Float32Array(total);
  const hang = new Float32Array(total);
  blendTo.set(coarser.subarray(0, count));
  const twins = new Uint32Array(extra);
  const depths = new Float32Array(extra);
  // The way the mesh's triangles turn, on the grid.
  const [a0, b0, c0] = [triangles[0], triangles[1], triangles[2]];
  const turn = Math.sign(
    (coords[2 * b0] - coords[2 * a0]) *
      (coords[2 * c0 + 1] - coords[2 * a0 + 1]) -
      (coords[2 * b0 + 1] - coords[2 * a0 + 1]) *
        (coords[2 * c0] - coords[2 * a0]),
  );
  const index: number[] = Array.from(triangles);
  let at = count;
  sides.forEach((list, side) => {
    const first = at;
    for (const i of list) {
      position[2 * at] = coords[2 * i];
      position[2 * at + 1] = coords[2 * i + 1];
      height[at] = heights[i] - skirt[side];
      blendTo[at] = height[at];
      hang[at] = skirt[side];
      twins[at - count] = i;
      depths[at - count] = skirt[side];
      at++;
    }
    for (let k = 0; k + 1 < list.length; k++) {
      let u = list[k];
      let v = list[k + 1];
      let us = first + k;
      let vs = first + k + 1;
      // u → v as the mesh's triangle along it runs (the tile's middle on its turning side).
      const side2 =
        (coords[2 * v] - coords[2 * u]) * (cells / 2 - coords[2 * u + 1]) -
        (coords[2 * v + 1] - coords[2 * u + 1]) * (cells / 2 - coords[2 * u]);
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
  geometry.setAttribute('skirt', new BufferAttribute(hang, 1));
  geometry.setIndex(new BufferAttribute(Uint32Array.from(index), 1));
  return { geometry, twins, depths };
}

/**
 * The data tiles drawn as one batched draw (three's BatchedMesh): a geometry per tile and mesh
 * drawn (`dataTileLevelGeometry`), kept while there is room, the least recently drawn let go
 * when there is none, grown when that is not enough; an instance per draw, and its row in the
 * draws texture (`uDataDraws`), read by its instance's index.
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
      const entry = this.geometry(draw.tile, draw.level, draws);
      if (!entry) continue;
      entry.used = frame;
      const name = `${draw.tile.key}:${draw.level}`;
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
      // The first vertex the mesh adds, where the mesh lies in the batch.
      const added =
        draw.level > 0 ? draw.tile.meshes[draw.level - 1].count : 1e9;
      rows[base + 10] = vertexStart + added;
      this.start(entry, vertexStart, draw.start);
    }
    for (const [key, instance] of this.instances)
      if (!seen.has(key)) {
        mesh.deleteInstance(instance.id);
        this.instances.delete(key);
      }
    this.draws.needsUpdate = true;
  }

  // The geometry of a tile's mesh, added if new: room made by letting go of those not drawn
  // now, the least recently drawn first, and the batch grown if that is not enough.
  private geometry(
    tile: DataTile,
    level: number,
    drawing: readonly DataTileBatchDraw[],
  ): Entry | null {
    const name = `${tile.key}:${level}`;
    const known = this.geometries.get(name);
    if (known && known.tile === tile) return known;
    if (known) this.drop(name);
    const { geometry, twins, depths } = dataTileLevelGeometry(tile, level);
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
      depths,
      started: null,
    };
    this.geometries.set(name, entry);
    return entry;
  }

  private makeRoom(drawing: readonly DataTileBatchDraw[]) {
    const needed = new Set(drawing.map(d => `${d.tile.key}:${d.level}`));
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

  // A swap's start heights into the batch's `start`, its skirt's from their twins; its own back
  // once it is done (start ignored then, but kept honest).
  private start(entry: Entry, vertexStart: number, start: Float32Array | null) {
    if (entry.started === start) return;
    const attribute = this.mesh.geometry.getAttribute(
      'start',
    ) as BufferAttribute;
    const array = attribute.array as Float32Array;
    const { tile, level, twins, depths } = entry;
    const count = tile.meshes[level].count;
    const from = start ?? tile.heights;
    for (let i = 0; i < count; i++) array[vertexStart + i] = from[i];
    for (let k = 0; k < twins.length; k++)
      array[vertexStart + count + k] = from[twins[k]] - depths[k];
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
