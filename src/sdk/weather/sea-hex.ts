/**
 * Hex-tile sampling of a sea layer's tile (Heitz and Neyret 2018; Mikkelsen 2022), so the tile
 * never repeats: the plane is cut into hexagonal cells, each showing the tile shifted by its
 * own random offset, and a point blends the three cells about it by their barycentric
 * weights. Shifted only, never turned: the waves still run downwind. Variance-preserving: a
 * blend of n copies is Σ wᵢ·xᵢ / √Σ wᵢ², so the sea is as rough where cells meet.
 *
 * The GPU's twin is `shaders/sea-hex.glsl` (the Water component's); both hash in 32-bit
 * integers, so a point blends the same copies on either.
 */

/** Hex cells a tile's side holds about: cells smaller than a tile hold no whole repeat. */
const SEA_HEX_SCALE = 3.4641016;

/** The three copies blended at a point: their offsets in tile units, and their weights. */
export type SeaHexTiles = {
  offsets: [number, number][];
  weights: [number, number, number];
};

// A cell's offset in tile units, for layer `layer`: one hash, its halves the two 16-bit
// offsets, as the shader's.
function cellOffset(i: number, j: number, layer: number): [number, number] {
  let h =
    (Math.imul(i, 0x8da6b343) ^
      Math.imul(j, 0xd8163841) ^
      Math.imul(layer, 0xcb1ab31f)) >>>
    0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return [(h & 0xffff) / 65536, (h >>> 16) / 65536];
}

/** The copies of layer `layer`'s tile blended at (u, v), in tile units. */
export function seaHexTiles(u: number, v: number, layer: number): SeaHexTiles {
  const su = u * SEA_HEX_SCALE;
  const sv = v * SEA_HEX_SCALE;
  // Onto the skewed grid of triangles whose corners are the hexagons' middles.
  const x = su;
  const y = -0.57735027 * su + 1.15470054 * sv;
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const fx = x - bx;
  const fy = y - by;
  const fz = 1 - fx - fy;
  const s = fz < 0 ? 1 : 0;
  const s2 = 2 * s - 1;
  const w1 = -fz * s2;
  const w2 = s - fy * s2;
  const w3 = s - fx * s2;
  return {
    offsets: [
      cellOffset(bx + s, by + s, layer),
      cellOffset(bx + s, by + 1 - s, layer),
      cellOffset(bx + 1 - s, by + s, layer),
    ],
    weights: [w1, w2, w3],
  };
}

/**
 * Where the point (`x`, `z`) of the wave plane lies in a layer's tiling, for `sea-hex.glsl` to be given
 * its points from there: into `within`, its place in the tile (x, y) and in its cell of the skewed grid
 * (z, w), each 0 to 1; and into `cell`, which cell. `layer` as the shaders have it (`uSeaLayers`):
 * 1 / its size, and its turn's cosine and sine.
 */
export function seaAnchorIn(
  layer: { x: number; y: number; z: number },
  x: number,
  z: number,
  within: { set(x: number, y: number, z: number, w: number): unknown },
  cell: { set(x: number, y: number): unknown },
): void {
  const u = (layer.y * x + layer.z * z) * layer.x;
  const v = (-layer.z * x + layer.y * z) * layer.x;
  const a = u * SEA_HEX_SCALE;
  const b = -0.57735027 * a + 1.15470054 * v * SEA_HEX_SCALE;
  const i = Math.floor(a);
  const j = Math.floor(b);
  within.set(u - Math.floor(u), v - Math.floor(v), a - i, b - j);
  cell.set(i, j);
}
