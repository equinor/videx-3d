// Points on what a data tile selection draws (DataTileDrawnPoints, documents/working/tiles-redesign.md,
// "Tiles as a service"): a point's height on the triangle drawn over it, its vertices placed as
// the relief's vertex shader places them (data-tile-mesh-vertex.glsl) — blended toward the
// coarser mesh by their distance, and from where a swap starts them — and met by the point's
// vertical, so it lies on the flat triangle drawn, curve and all. Needs globe.glsl, included
// before.

// Four texels a point, 1024 to a row (DATA_TILE_POINTS_WIDTH, 4096 texels): its triangle's
// vertices a, b and c, each its place on the globe from the disc's centre (x, y), its own height
// (z) and the coarser mesh's under it (w; its own where it does not blend); and their start
// heights (3: x, y, z) and its draw (3: w, -1 for none). Read by mask and shift: an integer
// division by a width not known when compiled costs dozens of instructions on a GPU.
uniform highp sampler2D uDataTilePoints;
// A texel a draw, 256 to a row: the distances its vertices blend toward the coarser mesh over
// (x, y; alike where none do), and how far its swap has come (z, 1 its own).
uniform highp sampler2D uDataTilePointDraws;

vec4 dataTilePointTexel(int point, int k) {
  return texelFetch(uDataTilePoints, ivec2(((point & 1023) << 2) + k, point >> 10), 0);
}

// A vertex's height drawn at rest, from where it lies at its own height (`at`): its own, toward
// the coarser mesh's by its distance.
float dataTileVertexTo(vec4 vertex, vec3 at, vec2 morph) {
  if(morph.y <= morph.x)
    return vertex.z;
  return mix(vertex.z, vertex.w, smoothstep(morph.x, morph.y, distance(at, cameraPosition)));
}

// The height over the ground at `at` (Δχ, ΔΛ: Globe.sphereOffset) of the flat triangle between
// the vertices placed at `A`, `B` and `C`: where the vertical there meets it.
float dataTileDrawnPlane(vec3 A, vec3 B, vec3 C, vec2 at) {
  vec3 normal = cross(B - A, C - A);
  vec3 ground = globeGeodetic(at, 0.0);
  return dot(normal, A - ground) / dot(normal, globeUpAt(ground));
}

// The drawn ground's height at `point`, lying at `at`, metres over the sea: as drawn now
// (`which` 0), where its swap ends (1), or where it starts (2); `fallback` where nothing is drawn
// over it.
float dataTileDrawnHeight(int point, vec2 at, int which, float fallback) {
  vec4 starts = dataTilePointTexel(point, 3);
  if(starts.w < -0.5)
    return fallback;
  int slot = int(starts.w + 0.5);
  vec4 draw = texelFetch(uDataTilePointDraws, ivec2(slot & 255, slot >> 8), 0);
  vec4 a = dataTilePointTexel(point, 0);
  vec4 b = dataTilePointTexel(point, 1);
  vec4 c = dataTilePointTexel(point, 2);
  // Each placed once, at its own height; then moved along up there (globeGeodetic rises along it).
  vec3 A = globeGeodetic(a.xy, a.z);
  vec3 B = globeGeodetic(b.xy, b.z);
  vec3 C = globeGeodetic(c.xy, c.z);
  vec3 to = vec3(dataTileVertexTo(a, A, draw.xy), dataTileVertexTo(b, B, draw.xy), dataTileVertexTo(c, C, draw.xy));
  // Without a swap, it starts where it ends.
  vec3 from = draw.z < 1.0 ? starts.xyz : to;
  vec3 h = (which == 1 ? to : which == 2 ? from : mix(from, to, draw.z)) - vec3(a.z, b.z, c.z);
  return dataTileDrawnPlane(A + globeUpAt(A) * h.x, B + globeUpAt(B) * h.y, C + globeUpAt(C) * h.z, at);
}
