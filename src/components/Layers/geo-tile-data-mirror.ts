import {
  DataTexture,
  FloatType,
  NearestFilter,
  RGBAFormat,
  type BatchedMesh,
  type Material,
} from 'three';
import { tileDepth } from '../../sdk/tiles/tile-keys';
import { tileOffsetInto } from '../../sdk/tiles/tile-transitions';
import {
  DataTileDrawList,
  type DataTileBatch,
} from '../Scenery/data-tile-batch';

/** Texels a draw's row holds in a {@link GeoTileDataMirror}'s draws texture (geo-tile-data-vertex.glsl). */
export const GEO_TILE_DATA_TEXELS = 4;

/**
 * Where a point across tile `tile`'s grid (0 to 1, east and south) lies across tile `key`, one
 * of them inside the other or the same: `[u, v, scale]`, the point `p` at `[u, v] + p * scale`.
 * How a layer's tile is read on a relief tile's draw (geo-tile-data-vertex.glsl).
 */
export function geoTileAcross(
  tile: number,
  key: number,
): [u: number, v: number, scale: number] {
  return geoTileAcrossInto(tile, key, [0, 0, 0]);
}

const within = [0, 0, 0];

/** {@link geoTileAcross} into `out` from `at`, nothing made (for what runs every frame). Returns `out`. */
export function geoTileAcrossInto<T extends { [index: number]: number }>(
  tile: number,
  key: number,
  out: T,
  at = 0,
): T {
  if (tileDepth(key) <= tileDepth(tile))
    return tileOffsetInto(tile, key, out, at);
  tileOffsetInto(key, tile, within);
  const scale = within[2];
  out[at] = -within[0] / scale;
  out[at + 1] = -within[1] / scale;
  out[at + 2] = 1 / scale;
  return out;
}

// Rows the draws texture holds at first; doubled as needed, up to the most draws.
const FIRST_ROWS = 256;

/**
 * A layer draped on the relief's data tiles (`GeoTileLayer` with `drape`): the relief's draws
 * drawn again, with the layer's material (geo-tile-data-vertex.glsl), as a `DataTileDrawList`
 * over the relief batch's own geometry: each a relief draw's triangles, its row
 * (`GEO_TILE_DATA_TEXELS` texels in {@link draws}) saying which relief row it reads, the layer
 * tile drawn on it and the part of it kept. Draw `i` reads row `i`. Its `onBeforeRender` is
 * three's no more: set it to the sky's, or none.
 */
export class GeoTileDataMirror {
  readonly maxDraws: number;
  private texture: DataTexture;
  private readonly list: DataTileDrawList;
  private changed = false;

  constructor(material: Material, maxDraws: number) {
    this.maxDraws = maxDraws;
    this.list = new DataTileDrawList(material, maxDraws);
    this.texture = createDraws(Math.min(FIRST_ROWS, maxDraws));
  }

  get mesh(): BatchedMesh {
    return this.list.mesh;
  }

  /** its draws' rows: anew as they grow, so read it each frame */
  get draws(): DataTexture {
    return this.texture;
  }

  /** A frame's draws begin: over `batch`'s geometry, or none. */
  begin(batch: DataTileBatch | null) {
    this.list.begin(batch);
  }

  /**
   * One more draw: the relief's triangles from index `start` (elements), `count` of them, and its
   * row, `GEO_TILE_DATA_TEXELS` × 4 values. False once there is no room: drawn some other way.
   */
  add(triangles: { start: number; count: number }, row: ArrayLike<number>) {
    const i = this.list.count;
    if (!this.list.add(triangles)) return false;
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
    this.mesh.visible = this.list.end() > 0;
    if (this.changed) this.texture.needsUpdate = true;
    this.changed = false;
  }

  dispose() {
    this.list.dispose();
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
