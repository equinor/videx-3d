// GeoPolygons drawn per pixel (see geo-tile-fragment.glsl), from a square's vector cells
// (buildVectorCells, vector-cells.ts): the pixel's cell lists every feature over it, whether
// the cell's reference point is inside it, and its edges near the cell. Each feature's
// inside-ness is the reference point's, flipped by each of its edges crossed between it and the
// pixel; the distance to its nearest edge, in pixels, softens its fill's edge and draws its
// outline inside it. Overlapping features' fills are blended in the features' order, the later
// over the earlier (uGeoPolygonBlend 1), or the later's alone (0); every outline shows, over
// the fills.
//
// Pixels from the derivatives of `uv` alone (smooth over the relief's triangles), taken at the
// top before anything branches, never of a distance: an edge's distance is mapped through
// their inverse, so it is exact at a grazing angle too, each way. ⚠️ So drawn with
// `transition` 0: the tile it blends from would be sampled in a branch.

#include ./geo-tile-styles.glsl

// The outline's width, in pixels; 1 to blend overlapping fills, 0 for the later's alone.
uniform float uGeoPolygonStrokeWidth;
uniform float uGeoPolygonBlend;

// The builder's caps (VECTOR_CELLS_MAX_ENTRIES, VECTOR_CELLS_MAX_EDGES): kept alike.
const int GEO_VECTOR_MAX_ENTRIES = 32;
const int GEO_VECTOR_MAX_EDGES = 256;

// Texel `i` of the tile in `slot`, read by index.
vec4 geoVectorTexel(int slot, int i) {
  int width = int(uGeoTileSize) + 2;
  return texelFetch(uGeoTiles, ivec3(i % width, i / width, slot), 0);
}

// Whether the segment from `c` to `p` crosses the edge from `a` to `b`: half-open at the
// edge's ends, so a vertex two edges share is crossed once.
bool geoVectorCrosses(vec2 c, vec2 p, vec2 a, vec2 b) {
  vec2 cp = p - c;
  float sa = cp.x * (a.y - c.y) - cp.y * (a.x - c.x);
  float sb = cp.x * (b.y - c.y) - cp.y * (b.x - c.x);
  if((sa > 0.0) == (sb > 0.0))
    return false;
  vec2 ab = b - a;
  float sc = ab.x * (c.y - a.y) - ab.y * (c.x - a.x);
  float sp = ab.x * (p.y - a.y) - ab.y * (p.x - a.x);
  return (sc > 0.0) != (sp > 0.0);
}

vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  // From across the square to pixels: the inverse of (dx, dy).
  float det = dx.x * dy.y - dy.x * dx.y;
  det = det < 0.0 ? min(det, -1e-30) : max(det, 1e-30);
  mat2 toPixels = mat2(dy.y, -dx.y, -dy.x, dx.x) / det;

  int s = int(slot + 0.5);
  vec4 header = geoVectorTexel(s, 0);
  int grid = int(header.x + 0.5);
  ivec2 at = clamp(ivec2(uv * float(grid)), ivec2(0), ivec2(grid - 1));
  // The cell's reference point, off its middle (VECTOR_CELLS_REFERENCE).
  vec2 middle = (vec2(at) + header.yz) / float(grid);
  vec4 cell = geoVectorTexel(s, 1 + at.y * grid + at.x);
  int first = int(cell.x + 0.5);
  int entries = int(cell.y + 0.5);

  // The fills, and the outlines over them, each composited in the features' order.
  vec4 fills = vec4(0.0);
  vec4 strokes = vec4(0.0);
  for(int e = 0; e < GEO_VECTOR_MAX_ENTRIES; e++) {
    if(e >= entries)
      break;
    vec4 entry = geoVectorTexel(s, first + e);
    bool inside = entry.y > 0.5;
    int start = int(entry.z + 0.5);
    int count = int(entry.w + 0.5);
    float nearest = 1e9;
    for(int k = 0; k < GEO_VECTOR_MAX_EDGES; k++) {
      if(k >= count)
        break;
      vec4 edge = geoVectorTexel(s, start + k);
      if(geoVectorCrosses(middle, uv, edge.xy, edge.zw))
        inside = !inside;
      // The distance to the edge, in pixels: from the pixel, both ends mapped to pixels.
      vec2 a = toPixels * (edge.xy - uv);
      vec2 ab = toPixels * (edge.zw - uv) - a;
      float t = clamp(-dot(a, ab) / max(dot(ab, ab), 1e-20), 0.0, 1.0);
      nearest = min(nearest, length(a + t * ab));
    }
    float pixels = inside ? nearest : -nearest;
    float covered = clamp(pixels + 0.5, 0.0, 1.0);
    if(covered <= 0.0)
      continue;
    int id = int(entry.x + 0.5);
    vec4 fill = geoTileStyle(2 * id);
    vec4 stroke = geoTileStyle(2 * id + 1);
    // The outline: inside the edge, `uGeoPolygonStrokeWidth` pixels wide.
    float st = clamp(uGeoPolygonStrokeWidth - pixels + 0.5, 0.0, 1.0) * stroke.a * covered;
    float fa = fill.a * covered;
    // Over the fills before it, or in their place where it covers (the later's alone).
    fills = vec4(fill.rgb * fa, fa) + fills * (1.0 - mix(covered, fa, uGeoPolygonBlend));
    strokes = vec4(stroke.rgb * st, st) + strokes * (1.0 - st);
  }
  return strokes + fills * (1.0 - strokes.a);
}
