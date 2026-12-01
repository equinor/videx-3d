// A relief tile's height as its patch draws it (ReliefTile.detail): its heights' texels, a
// border of one round them, hold a node every `detail` of them for the patch, whose
// triangles' diagonals run from node (i + 1, j) to node (i, j + 1). What must meet the
// relief as drawn reads this: its own geomorph and edges, a drape, the ground handed out.

// The height at `at` (the patch's node coordinates, 0…cells / detail) of the tile in `slot`
// of `heights`, `cells` its texels' cells along a side.
float reliefTileTriangleAt(highp sampler2DArray heights, int slot, vec2 at, float cells, float detail) {
  vec2 cell = clamp(floor(at), vec2(0.0), vec2(cells / detail - 1.0));
  vec2 f = at - cell;
  int stride = int(detail + 0.5);
  ivec2 base = ivec2(cell) * stride + 1;
  float h10 = texelFetch(heights, ivec3(base + ivec2(stride, 0), slot), 0).r;
  float h01 = texelFetch(heights, ivec3(base + ivec2(0, stride), slot), 0).r;
  // The lower triangle's corner (i, j), or the upper's (i + 1, j + 1), measured from it.
  bool lower = f.x + f.y <= 1.0;
  float corner = texelFetch(heights, ivec3(base + (lower ? ivec2(0) : ivec2(stride)), slot), 0).r;
  vec2 g = lower ? f : 1.0 - f;
  return corner + g.x * ((lower ? h10 : h01) - corner) + g.y * ((lower ? h01 : h10) - corner);
}
