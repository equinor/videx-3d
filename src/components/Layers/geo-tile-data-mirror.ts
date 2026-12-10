import {
  BatchedMesh,
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
  type BufferGeometry,
  type Material,
} from 'three';
import { tileDepth } from '../../sdk/tiles/tile-keys';
import { tileOffsetIn } from '../../sdk/tiles/tile-transitions';
import type { DataTileBatch } from '../Scenery/data-tile-batch';

/** Texels a draw's row holds in a {@link GeoTileDataMirror}'s draws texture (geo-tile-data-vertex.glsl). */
export const GEO_TILE_DATA_TEXELS = 4;

// What of three's BatchedMesh a mirror sets itself: its draw lists, and which row each reads.
type BatchedMeshDraws = {
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
  _indirectTexture: DataTexture;
  _visibilityChanged: boolean;
};

/**
 * Where a point across tile `tile`'s grid (0 to 1, east and south) lies across tile `key`, one
 * of them inside the other or the same: `[u, v, scale]`, the point `p` at `[u, v] + p * scale`.
 * How a layer's tile is read on a relief tile's draw (geo-tile-data-vertex.glsl).
 */
export function geoTileAcross(
  tile: number,
  key: number,
): [u: number, v: number, scale: number] {
  if (tileDepth(key) <= tileDepth(tile)) return tileOffsetIn(tile, key);
  const [u, v, scale] = tileOffsetIn(key, tile);
  return [-u / scale, -v / scale, 1 / scale];
}

// Rows the draws texture holds at first; doubled as needed, up to the most draws.
const FIRST_ROWS = 256;

/**
 * A layer draped on the relief's data tiles (`GeoTileLayer` with `drape`): the relief's draws
 * drawn again, with the layer's material (geo-tile-data-vertex.glsl). A `BatchedMesh` over the
 * relief batch's own geometry, nothing uploaded twice, whose draws are set here, not by three
 * from instances: each a relief draw's triangles, its row (`GEO_TILE_DATA_TEXELS` texels in
 * {@link draws}) saying which relief row it reads, the layer tile drawn on it and the part of
 * it kept. Draw `i` reads row `i`. Its `onBeforeRender` is three's no more: set it to the sky's,
 * or none.
 */
export class GeoTileDataMirror {
  readonly mesh: BatchedMesh;
  readonly maxDraws: number;
  private texture: DataTexture;
  private readonly own: BufferGeometry;
  private readonly lists: BatchedMeshDraws;
  private count = 0;
  private bytes = 4;
  private changed = false;

  constructor(material: Material, maxDraws: number) {
    this.maxDraws = maxDraws;
    const mesh = new BatchedMesh(maxDraws, 1, 1, material);
    mesh.frustumCulled = false;
    mesh.perObjectFrustumCulled = false;
    mesh.sortObjects = false;
    mesh.visible = false;
    mesh.onBeforeRender = () => {};
    this.own = mesh.geometry;
    this.lists = mesh as unknown as BatchedMeshDraws;
    this.lists._visibilityChanged = false;
    const indirect = this.lists._indirectTexture.image.data as Uint32Array;
    for (let i = 0; i < indirect.length; i++) indirect[i] = i;
    this.lists._indirectTexture.needsUpdate = true;
    this.mesh = mesh;
    this.texture = createDraws(Math.min(FIRST_ROWS, maxDraws));
  }

  /** its draws' rows: anew as they grow, so read it each frame */
  get draws(): DataTexture {
    return this.texture;
  }

  /** A frame's draws begin: over `batch`'s geometry, or none. */
  begin(batch: DataTileBatch | null) {
    this.count = 0;
    if (!batch) return;
    const geometry = batch.mesh.geometry;
    if (this.mesh.geometry !== geometry) this.mesh.geometry = geometry;
    this.bytes = geometry.getIndex()?.array.BYTES_PER_ELEMENT ?? 4;
  }

  /**
   * One more draw: the relief's triangles from index `start` (elements), `count` of them, and its
   * row, `GEO_TILE_DATA_TEXELS` × 4 values. False once there is no room: drawn some other way.
   */
  add(triangles: { start: number; count: number }, row: ArrayLike<number>) {
    if (this.count >= this.maxDraws) return false;
    const i = this.count++;
    this.lists._multiDrawStarts[i] = triangles.start * this.bytes;
    this.lists._multiDrawCounts[i] = triangles.count;
    if (i >= this.texture.image.height) this.grow(i + 1);
    const values = this.texture.image.data as Float32Array;
    const base = i * GEO_TILE_DATA_TEXELS * 4;
    for (let k = 0; k < GEO_TILE_DATA_TEXELS * 4; k++) {
      if (values[base + k] === row[k]) continue;
      values[base + k] = row[k];
      this.changed = true;
    }
    return true;
  }

  /** The frame's draws are all in: drawn from now on, none hides it. */
  end() {
    this.lists._multiDrawCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.changed) this.texture.needsUpdate = true;
    this.changed = false;
  }

  dispose() {
    // Its own geometry back, so the relief's is not disposed with it.
    this.mesh.geometry = this.own;
    this.mesh.dispose();
    this.texture.dispose();
  }

  private grow(rows: number) {
    let height = this.texture.image.height;
    while (height < rows) height *= 2;
    const grown = createDraws(Math.min(height, this.maxDraws));
    (grown.image.data as Float32Array).set(
      this.texture.image.data as Float32Array,
    );
    this.texture.dispose();
    this.texture = grown;
    this.changed = true;
  }
}

function createDraws(rows: number): DataTexture {
  const texture = new DataTexture(
    new Float32Array(rows * GEO_TILE_DATA_TEXELS * 4),
    GEO_TILE_DATA_TEXELS,
    rows,
    RGBAFormat,
    FloatType,
  );
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}
