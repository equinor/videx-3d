// A relief tile's surface as drawn (ReliefTile.detail, its patch RELIEF_PATCH_COARSER): the
// height of a vertex, and of any point on its triangles. What draws the tiles and what must
// meet them as drawn (GeoTileLayer's drape, GeoTubes) read the same. Needs tile-edges.glsl and
// relief-tile-triangles.glsl included before it.
//
// Its edge mask (`edges.x`, tile-edges.ts's TILE_EDGE and TILE_EDGE_PATCH): the sides and
// corners a tile drawn coarser by depth touches (its parent's slot in `edges.y`), its own patch,
// the tile it blends from's, and the patch of the tile across each edge, as codes: 0 the full
// patch, 1 a half, 2 a quarter of its cells along a side.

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

// The height the relief draws the vertex at `at` (the full patch's node coordinates) of the
// tile in `slot`: its own node; while it blends (`blend` under 1, `from`: where it lies in the
// tile it replaces and that one's slot), from that tile's surface as it was drawn; and on an
// edge where the tile across is drawn coarser — a level up (its parent's surface, which meets
// it) or with a coarser patch — on that tile's edge, so the two meet with no crack. Last, so a
// blend never opens one.
float reliefTileVertexHeight(highp sampler2DArray heights, int slot, vec2 at, vec2 edges, vec4 from, float blend, float cells, float detail) {
  float patchCells = cells / detail;
  int mask = int(edges.x + 0.5);
  ivec2 node = ivec2(at * detail + 0.5) + 1;
  float height = texelFetch(heights, ivec3(node, slot), 0).r;
  vec2 t = at / patchCells;
  if(blend < 1.0 && from.w >= 0.0) {
    float step = reliefPatchStep(mask, 12);
    float source = reliefTileTriangleAtStep(heights, int(from.w + 0.5), (from.xy + t * from.z) * patchCells, cells, detail, step);
    height = mix(source, height, blend);
  }
  bool parent = edges.y >= 0.0;
  int parentSlot = int(edges.y + 0.5);
  vec2 parentAt = tileEdgeParentAt(edges.x, t) * patchCells;
  bool west = at.x < 0.5;
  bool east = at.x > patchCells - 0.5;
  bool north = at.y < 0.5;
  bool south = at.y > patchCells - 0.5;
  // Across a side: the tile there a level up (its parent's edge) or at its depth.
  if(west || east || north || south) {
    bool deeper = (west && (mask & 1) != 0) || (east && (mask & 2) != 0) || (north && (mask & 4) != 0) || (south && (mask & 8) != 0);
    // Its step: the larger of the two sides' at a corner.
    float step = 1.0;
    if(west)
      step = max(step, reliefPatchStep(mask, 14));
    if(east)
      step = max(step, reliefPatchStep(mask, 16));
    if(north)
      step = max(step, reliefPatchStep(mask, 18));
    if(south)
      step = max(step, reliefPatchStep(mask, 20));
    if(deeper && parent)
      height = reliefTileTriangleAtStep(heights, parentSlot, parentAt, cells, detail, step);
    else if(step > 1.0)
      height = reliefTileTriangleAtStep(heights, slot, at, cells, detail, step);
  }
  // A corner a tile a level up touches across it alone: its parent's height there.
  bool corner = (west || east) && (north || south);
  if(corner && parent) {
    int bit = west ? (north ? 16 : 64) : (north ? 32 : 128);
    if((mask & bit) != 0)
      height = reliefTileTriangleAt(heights, parentSlot, parentAt, cells, detail);
  }
  return height;
}

// The height at `at` (the full patch's node coordinates) on the triangles the relief draws the
// tile with (its own patch): between the three vertices about it, each as drawn
// (reliefTileVertexHeight). Their diagonals run from node (i + 1, j) to node (i, j + 1).
float reliefTileDrawnAt(highp sampler2DArray heights, int slot, vec2 at, vec2 edges, vec4 from, float blend, float cells, float detail) {
  int mask = int(edges.x + 0.5);
  float step = reliefPatchStep(mask, 10);
  float patchCells = cells / detail;
  vec2 p = at / step;
  vec2 cell = clamp(floor(p), vec2(0.0), vec2(patchCells / step - 1.0));
  vec2 f = p - cell;
  vec2 a = cell * step;
  float h10 = reliefTileVertexHeight(heights, slot, a + vec2(step, 0.0), edges, from, blend, cells, detail);
  float h01 = reliefTileVertexHeight(heights, slot, a + vec2(0.0, step), edges, from, blend, cells, detail);
  bool lower = f.x + f.y <= 1.0;
  float corner = reliefTileVertexHeight(heights, slot, lower ? a : a + vec2(step), edges, from, blend, cells, detail);
  vec2 g = lower ? f : 1.0 - f;
  return corner + g.x * ((lower ? h10 : h01) - corner) + g.y * ((lower ? h01 : h10) - corner);
}
