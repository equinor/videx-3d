// A relief tile's surface as drawn (ReliefTile.detail, its patch RELIEF_PATCH_COARSER): the
// height of a vertex, and of any point on its triangles. What draws the tiles and what must
// meet them as drawn (GeoTileLayer's drape, GeoTubes) read the same. Needs tile-edges.glsl and
// relief-tile-triangles.glsl included before it.
//
// Its edge mask (`edges.x`, tile-edges.ts's TILE_EDGE, TILE_EDGE_PATCH and TILE_EDGE_PLACE):
// the sides and corners a tile drawn coarser by depth touches (its parent's slot in `edges.y`,
// for its shading), its own patch and the tile it blends from's, as codes — 0 the full patch,
// 1 a half, 2 a quarter of its cells along a side — and its column and row modulo 16. What its
// edges and corners meet is its stitch (`stitch`, TILE_STITCH).

// The full patch's nodes a patch of `code` lies apart.
float reliefPatchStep(int mask, int shift) {
  return float(1 << ((mask >> shift) & 3));
}

// The height at `at` (the full patch's node coordinates, 0…cells / detail) of the tile in
// `slot`, on the triangles of a patch `step` of its nodes apart: a straight line along its
// edges between them.
float reliefTileTriangleAtStep(highp sampler2DArray heights, int slot, vec2 at, float cells, float detail, float step) {
  return reliefTileTriangleAt(heights, slot, at / step, cells, detail * step);
}

// The `k`th of a tile's four edges' or corners' stitch codes (TILE_STITCH, tile-edges.ts):
// `up` + 1 (0: none) in its low three bits, its step's code in the next two, its pin in the
// sixth.
int reliefStitchCode(float bits, int k) {
  return (int(bits + 0.5) >> (6 * k)) & 63;
}

// The surface of the tile in `slot` at `at` (its own patch's node coordinates), as its
// ancestor `up` levels up draws it (0: its own) on the triangles of a patch `step` of that
// ancestor's nodes apart: where the tile lies in it from its column and row (TILE_EDGE_PLACE,
// in `mask`), the ancestor's slot from `stitch`'s z and w. Not in: its own surface.
float reliefTileAncestorAt(highp sampler2DArray heights, int slot, vec2 at, float mask, vec4 stitch, int up, float step, float cells, float detail) {
  int target = slot;
  vec2 there = at;
  if(up > 0) {
    int slots = int((up <= 2 ? stitch.z : stitch.w) + 0.5);
    int ancestor = ((up & 1) == 1 ? slots % 2048 : slots / 2048) - 1;
    if(ancestor >= 0) {
      float patchCells = cells / detail;
      int m = int(mask + 0.5);
      float n = float(1 << up);
      vec2 place = mod(vec2(float((m >> 14) & 15), float((m >> 18) & 15)), n);
      target = ancestor;
      there = (place + at / patchCells) / n * patchCells;
    }
  }
  return reliefTileTriangleAtStep(heights, target, there, cells, detail, step);
}

// The height the relief draws the vertex at `at` (the full patch's node coordinates) of the
// tile in `slot`: its own node; while it blends (`blend` under 1, `from`: where it lies in the
// tile it replaces and that one's slot), from that tile's surface as it was drawn. On an edge
// or a corner, what its stitch (`stitch`, TILE_STITCH) says it meets: the surface of the tile
// drawn coarser across it — by depth or by patch — as its ancestor that deep draws it, so the
// two meet with no crack however many levels apart (up to TILE_STITCH_DEPTHS); else, held,
// its own as it settles while the tile across does not blend with it. Last, so a blend never
// opens one.
float reliefTileVertexHeight(highp sampler2DArray heights, int slot, vec2 at, vec2 edges, vec4 stitch, vec4 from, float blend, float cells, float detail) {
  float patchCells = cells / detail;
  int mask = int(edges.x + 0.5);
  ivec2 node = ivec2(at * detail + 0.5) + 1;
  float own = texelFetch(heights, ivec3(node, slot), 0).r;
  float height = own;
  vec2 t = at / patchCells;
  bool blending = blend < 1.0 && from.w >= 0.0;
  if(blending) {
    float step = reliefPatchStep(mask, 12);
    float source = reliefTileTriangleAtStep(heights, int(from.w + 0.5), (from.xy + t * from.z) * patchCells, cells, detail, step);
    height = mix(source, own, blend);
  }
  bool west = at.x < 0.5;
  bool east = at.x > patchCells - 0.5;
  bool north = at.y < 0.5;
  bool south = at.y > patchCells - 0.5;
  int code = 0;
  if((west || east) && (north || south))
    code = reliefStitchCode(stitch.y, (west ? 0 : 1) + (north ? 0 : 2));
  else if(west || east)
    code = reliefStitchCode(stitch.x, west ? 0 : 1);
  else if(north || south)
    code = reliefStitchCode(stitch.x, north ? 2 : 3);
  if(code != 0) {
    int up = (code & 7) - 1;
    bool pinned = (code & 32) != 0;
    if(up >= 0)
      height = reliefTileAncestorAt(heights, slot, at, edges.x, stitch, up, float(1 << ((code >> 3) & 3)), cells, detail);
    else if(pinned && blending)
      height = own;
  }
  return height;
}
// The height at `at` (the full patch's node coordinates) on the triangles the relief draws the
// tile with (its own patch): between the three vertices about it, each as drawn
// (reliefTileVertexHeight). Their diagonals run from node (i + 1, j) to node (i, j + 1).
float reliefTileDrawnAt(highp sampler2DArray heights, int slot, vec2 at, vec2 edges, vec4 stitch, vec4 from, float blend, float cells, float detail) {
  int mask = int(edges.x + 0.5);
  float step = reliefPatchStep(mask, 10);
  float patchCells = cells / detail;
  vec2 p = at / step;
  vec2 cell = clamp(floor(p), vec2(0.0), vec2(patchCells / step - 1.0));
  vec2 f = p - cell;
  vec2 a = cell * step;
  float h10 = reliefTileVertexHeight(heights, slot, a + vec2(step, 0.0), edges, stitch, from, blend, cells, detail);
  float h01 = reliefTileVertexHeight(heights, slot, a + vec2(0.0, step), edges, stitch, from, blend, cells, detail);
  bool lower = f.x + f.y <= 1.0;
  float corner = reliefTileVertexHeight(heights, slot, lower ? a : a + vec2(step), edges, stitch, from, blend, cells, detail);
  vec2 g = lower ? f : 1.0 - f;
  return corner + g.x * ((lower ? h10 : h01) - corner) + g.y * ((lower ? h01 : h10) - corner);
}
