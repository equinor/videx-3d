// Vector shapes drawn per pixel (GeoPolygons, GeoLines, GeoPoints, GeoJsonLayer; see
// geo-tile-fragment.glsl), from a square's vector cells (buildVectorCells, vector-cells.ts):
// the pixel's cell lists every feature over it, its kind, and its items near the cell.
//
// - A polygon's inside-ness is the cell's reference point's, flipped by each of its edges crossed
//   between it and the pixel; the distance to its nearest edge, in pixels, softens its fill's edge
//   and draws its outline about it: astride the edge, inside it or outside it (a cell lists the
//   edges within its margin, either side, as for a line). Its fill may carry a pattern (hatches,
//   crosshatches, dots), laid in metres from the layer's anchor (geoTilePlaceFine): it runs on
//   across squares and stays put as the view moves, its spacing kept in pixels by powers of two,
//   faded between.
// - A line is drawn about its nearest edge, its width in pixels, with a casing, dashes (along
//   the line in metres, their period kept in pixels by powers of two as the patterns are) and
//   caps at its own ends.
// - A point is a shape of a size in pixels, upright on the screen, turned as it says.
//
// Overlapping polygons' fills are blended in the features' order, the later over the earlier
// (uGeoPolygonBlend 1), or the later's alone (0); every outline shows over the fills. Lines and
// points are drawn over all polygons, in the features' order.
//
// Picked (GEO_TILE_PICK: GeoVectorLayer's `geoTilePick`, for the EventEmitter), the same loops
// give the id of what is drawn on top at the pixel instead of a colour (geoVectorDraw), a line
// or a point hit a few pixels past what it draws. A feature highlighted (uGeoVectorHighlight) is
// drawn in the highlight's colour.
//
// Pixels from the derivatives of `uv` alone (smooth over the relief's triangles), taken at the
// top before anything branches, never of a distance: a distance is mapped through their inverse,
// so it is exact at a grazing angle too, each way. ⚠️ So drawn with `transition` 0: the tile it
// blends from would be sampled in a branch.
//
// Each feature's style is 4 texels (GeoTileStyles(4), at 4 × its id):
// - polygon: fill RGBA; outline RGBA; pattern RGBA; (align × 16 + kind × 4 + angle (align: halves
//   of the outline's width it lies past the edge, 0 inside, 1 astride, 2 outside; kind 0 none,
//   1 hatches, 2 crosshatches, 3 dots; angle 0, 45, 90, 135 degrees from east, anticlockwise),
//   the pattern's spacing and its lines' width (dots' diameter) in pixels, the outline's width
//   in pixels)
// - line: RGBA; casing RGBA; (width, casing width each side, dash, gap: pixels; no gap, solid);
//   (cap: 0 butt, 1 round, 2 square; 0; 0; 0)
// - point: fill RGBA; outline RGBA; (shape: 0 circle, 1 square, 2 diamond, 3 triangle, 4 cross;
//   radius, outline width: pixels; rotation, radians clockwise); unused

#include ./geo-tile-styles.glsl

// 1 to blend overlapping fills, 0 for the later's alone.
uniform float uGeoPolygonBlend;
// The cells' margin across the square (VectorCellsOptions.margin): a line or a point reaching
// past it from its own cell would be cut off at the cell's edge, so it is drawn smaller where the
// square is squeezed that much (seen at a grazing angle).
uniform float uGeoVectorMargin;
// The feature drawn highlighted (GeoVectorLayer's `highlight`), by its id: negative, none. Its
// outline, line or point drawn in the colour (RGBA), its fill tinted halfway with it.
uniform float uGeoVectorHighlight;
uniform vec4 uGeoVectorHighlightColor;
#ifdef GEO_TILE_PICK
// Picked: how many pixels past what it draws a line or a point is hit, within the margin's reach.
uniform float uGeoVectorPickSlack;
#endif

// The builder's caps (VECTOR_CELLS_MAX_ENTRIES, VECTOR_CELLS_MAX_EDGES): kept alike.
const int GEO_VECTOR_MAX_ENTRIES = 32;
const int GEO_VECTOR_MAX_EDGES = 256;
// Where a pattern's place is told to the metre past this (geoTilePlaceCoarse), and a line's
// distance along it (buildVectorCells): below, to a fraction of a millimetre.
const float GEO_VECTOR_PLACE_FINE = 1024.0;
const float GEO_VECTOR_ALONG_FINE = 4096.0;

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

// `colour` covering `cover` of the pixel, premultiplied.
vec4 geoVectorPaint(vec4 colour, float cover) {
  float a = colour.a * cover;
  return vec4(colour.rgb * a, a);
}

// Premultiplied `top` over `under`.
vec4 geoVectorOver(vec4 top, vec4 under) {
  return top + under * (1.0 - top.a);
}

// Of the lines where `u` is a whole multiple of `period`, how much the nearest covers, `width`
// pixels wide, `u` changing by `perPixel` a pixel.
float geoVectorStripe(float u, float period, float perPixel, float width) {
  float r = mod(u, period);
  float d = min(r, period - r) / perPixel;
  return clamp(0.5 * width - d + 0.5, 0.0, 1.0);
}

// Hatches along `n` (whole multiples of east and north: their normal), `spacing` pixels apart and
// `width` wide, at the pattern place `qx`, `qy` change by a pixel each way of the screen.
float geoVectorHatches(vec2 n, vec2 uv, vec2 qx, vec2 qy, float spacing, float width) {
  float perPixel = max(length(vec2(dot(n, qx), dot(n, qy))), 1e-12);
  // The spacing in metres (along n's multiples) a power of two, the next one up faded in: its
  // lines are every other of the finer's.
  float level = log2(spacing * perPixel);
  float period = exp2(floor(level));
  float fade = level - floor(level);
  vec2 q = 2.0 * period <= GEO_VECTOR_PLACE_FINE ? geoTilePlaceFine(uv) : geoTilePlaceCoarse(uv);
  float u = dot(n, q);
  return mix(geoVectorStripe(u, period, perPixel, width), geoVectorStripe(u, 2.0 * period, perPixel, width), fade);
}

// Of the dots on a square lattice in `w` (of the pattern place: itself, or turned 45 degrees),
// `period` apart, how much the nearest covers, `radius` pixels, `toPixels` taking `w` to pixels.
float geoVectorDot(vec2 w, float period, mat2 toPixels, float radius) {
  vec2 r = mod(w, period);
  vec2 o = r - period * step(0.5 * period, r);
  return clamp(radius - length(toPixels * o) + 0.5, 0.0, 1.0);
}

// Dots `spacing` pixels apart, `width` across, on a lattice square to east and north, or turned.
float geoVectorDots(bool turned, vec2 uv, vec2 qx, vec2 qy, float spacing, float width) {
  // The lattice's coordinates: the place, or turned (x + y, x - y), and back again (halved).
  mat2 turn = turned ? mat2(1.0, 1.0, 1.0, -1.0) : mat2(1.0);
  vec2 wx = turn * qx;
  vec2 wy = turn * qy;
  float perPixel = max(max(length(vec2(wx.x, wy.x)), length(vec2(wx.y, wy.y))), 1e-12);
  float level = log2(spacing * perPixel);
  float period = exp2(floor(level));
  float fade = level - floor(level);
  vec2 q = 2.0 * period <= GEO_VECTOR_PLACE_FINE ? geoTilePlaceFine(uv) : geoTilePlaceCoarse(uv);
  vec2 w = turn * q;
  // From the lattice's coordinates to pixels: the inverse of (wx, wy).
  float det = wx.x * wy.y - wy.x * wx.y;
  det = det < 0.0 ? min(det, -1e-30) : max(det, 1e-30);
  mat2 toPixels = mat2(wy.y, -wx.y, -wy.x, wx.x) / det;
  float radius = 0.5 * width;
  return mix(geoVectorDot(w, period, toPixels, radius), geoVectorDot(w, 2.0 * period, toPixels, radius), fade);
}

// How much of the pixel a polygon's pattern covers (its style's last texel's x, y, z; x's
// outline's alignment aside).
float geoVectorPattern(vec3 pattern, vec2 uv, vec2 dx, vec2 dy) {
  int code = int(pattern.x + 0.5) % 16;
  int kind = code / 4;
  int angle = code - 4 * kind;
  if(kind == 0 || pattern.y <= 0.0 || pattern.z <= 0.0)
    return 0.0;
  // How the pattern's place changes by a pixel, each way of the screen.
  vec2 span = geoTileSpanMetres();
  vec2 qx = dx * span;
  vec2 qy = dy * span;
  if(kind == 3)
    return geoVectorDots(angle % 2 == 1, uv, qx, qy, pattern.y, pattern.z);
  // A hatch's normal: north for lines along east, and so on round.
  vec2 normals[4] = vec2[4](vec2(0.0, 1.0), vec2(1.0, -1.0), vec2(1.0, 0.0), vec2(1.0, 1.0));
  float cover = geoVectorHatches(normals[angle], uv, qx, qy, pattern.y, pattern.z);
  if(kind == 2)
    cover = max(cover, geoVectorHatches(normals[(angle + 2) % 4], uv, qx, qy, pattern.y, pattern.z));
  return cover;
}

// Of a dash `dash` long in a period of `period` metres, how much covers the pixel `along` the
// line (from where its edge starts, and past it: kept apart for their precision), `perPixel`
// metres a pixel.
float geoVectorDashAt(float start, float past, float period, float dash, float perPixel) {
  float r = mod(mod(start, period) + mod(past, period), period);
  float s = r < dash ? min(r, dash - r) : -min(r - dash, period - r);
  return clamp(s / perPixel + 0.5, 0.0, 1.0);
}

// A dashed line's cover along it: dashes `dash` pixels long, `gap` apart, their period in metres
// a power of two, the next one up faded in. `fine` and `coarse` say where the nearest edge starts
// along the line (modulo 4096 m and 2^24 m), `past` how far past it.
float geoVectorDash(float fine, float coarse, float past, float perPixel, float dash, float gap) {
  if(gap <= 0.0 || dash <= 0.0)
    return 1.0;
  perPixel = max(perPixel, 1e-9);
  float level = log2((dash + gap) * perPixel);
  float period = exp2(floor(level));
  float fade = level - floor(level);
  float start = 2.0 * period <= GEO_VECTOR_ALONG_FINE ? fine : coarse;
  float share = dash / (dash + gap);
  return mix(geoVectorDashAt(start, past, period, share * period, perPixel), geoVectorDashAt(start, past, 2.0 * period, share * 2.0 * period, perPixel), fade);
}

// The distance from `p` (pixels) to a box `size` either way of its middle, signed.
float geoVectorBox(vec2 p, vec2 size) {
  vec2 d = abs(p) - size;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// The distance from `p` (pixels, from the point; up the screen) to a point's `shape` of `radius`
// pixels, signed: negative inside.
float geoVectorShape(int shape, vec2 p, float radius) {
  if(shape == 1)
    return geoVectorBox(p, vec2(0.85 * radius));
  if(shape == 2)
    return (abs(p.x) + abs(p.y) - radius) * 0.70710678;
  if(shape == 3) {
    // Equilateral, pointing up, `radius` from its middle to its corners (Quilez's distance).
    const float k = 1.7320508;
    float r = 0.8660254 * radius;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if(p.x + k * p.y > 0.0)
      p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }
  if(shape == 4) {
    float arm = 0.3 * radius;
    return min(geoVectorBox(p, vec2(radius, arm)), geoVectorBox(p, vec2(arm, radius)));
  }
  return length(p) - radius;
}

// The square's shapes at `uv`: their colour, premultiplied; picked (GEO_TILE_PICK), none, and
// `top` the id of what is drawn on top there — a line or a point over any outline, an outline
// over any fill, each the later of its kind; -1 for nothing. A line or a point is hit
// `uGeoVectorPickSlack` pixels past what it draws, a polygon where it is drawn: on its outline,
// or inside it, however faint its fill.
vec4 geoVectorDraw(float slot, vec2 uv, out float top) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  // From across the square to pixels: the inverse of (dx, dy).
  float det = dx.x * dy.y - dy.x * dx.y;
  det = det < 0.0 ? min(det, -1e-30) : max(det, 1e-30);
  mat2 toPixels = mat2(dy.y, -dx.y, -dy.x, dx.x) / det;
  // How far a line, a point or a polygon's outline may reach, in pixels, before the cells' margin
  // cuts it off: the fewest pixels the margin spans any way, by the most of the square a pixel
  // spans (the largest of (dx, dy)'s singular values). That halves across an edge to a square a
  // level deeper, so the width would step there: it is held to what holds on any square drawn at
  // least 256 pixels across, the margin's 256th parts over how squeezed the view is (the singular
  // values' ratio), the same on both sides of any edge.
  float spread = dot(dx, dx) + dot(dy, dy);
  float most2 = max(0.5 * (spread + sqrt(max(spread * spread - 4.0 * det * det, 0.0))), 1e-60);
  float reach = min(uGeoVectorMargin * inversesqrt(most2), uGeoVectorMargin * 256.0 * abs(det) / most2);

  int s = int(slot + 0.5);
  vec4 header = geoVectorTexel(s, 0);
  int grid = int(header.x + 0.5);
  ivec2 at = clamp(ivec2(uv * float(grid)), ivec2(0), ivec2(grid - 1));
  // The cell's reference point, off its middle (VECTOR_CELLS_REFERENCE).
  vec2 middle = (vec2(at) + header.yz) / float(grid);
  vec4 cell = geoVectorTexel(s, 1 + at.y * grid + at.x);
  int first = int(cell.x + 0.5);
  int entries = int(cell.y + 0.5);

  // The polygons' fills, their outlines over them, and lines and points over all, each
  // composited in the features' order.
  vec4 fills = vec4(0.0);
  vec4 strokes = vec4(0.0);
  vec4 marks = vec4(0.0);
  top = -1.0;
  #ifdef GEO_TILE_PICK
  // Picked: the later line or point hit, outline, and polygon the pixel lies in.
  float marked = -1.0;
  float outlined = -1.0;
  float polygon = -1.0;
  #endif
  for(int e = 0; e < GEO_VECTOR_MAX_ENTRIES; e++) {
    if(e >= entries)
      break;
    vec4 entry = geoVectorTexel(s, first + e);
    int kind = int(entry.y + 0.5);
    int start = int(entry.z + 0.5);
    int count = int(entry.w + 0.5);
    int id = int(entry.x + 0.5);

    if(kind == 2) {
      vec4 colour = geoTileStyle(4 * id);
      vec4 casing = geoTileStyle(4 * id + 1);
      vec4 size = geoTileStyle(4 * id + 2);
      int cap = int(geoTileStyle(4 * id + 3).x + 0.5);
      // Narrower where the margin spans fewer pixels than it is wide.
      float shrink = min(1.0, reach / (0.5 * size.x + size.y + 1.0));
      float halfWidth = 0.5 * size.x * shrink;
      float outer = halfWidth + size.y * shrink;
      float nearest = 1e9;
      vec3 along = vec3(0.0);
      float perPixel = 0.0;
      for(int k = 0; k < GEO_VECTOR_MAX_EDGES; k++) {
        if(k >= count)
          break;
        vec4 edge = geoVectorTexel(s, start + 2 * k);
        vec4 more = geoVectorTexel(s, start + 2 * k + 1);
        vec2 a = toPixels * (edge.xy - uv);
        vec2 ab = toPixels * (edge.zw - uv) - a;
        float length2 = max(dot(ab, ab), 1e-20);
        float t = -dot(a, ab) / length2;
        float on = clamp(t, 0.0, 1.0);
        float d = length(a + on * ab);
        // Past one of the line's own ends: cut square across it there (butt), or past it by the
        // line's half width (square); else round.
        int ends = int(more.w + 0.5);
        bool pastFirst = t < 0.0 && (ends == 1 || ends == 3);
        bool pastLast = t > 1.0 && ends >= 2;
        if(cap != 1 && (pastFirst || pastLast)) {
          float len = sqrt(length2);
          float across = abs(a.x * ab.y - a.y * ab.x) / len;
          float beyond = (t < 0.0 ? -t : t - 1.0) * len;
          d = max(across, cap == 2 ? beyond : beyond + outer);
        }
        if(d < nearest) {
          nearest = d;
          along = vec3(more.xy, on * more.z);
          perPixel = more.z / sqrt(length2);
        }
      }
      #ifdef GEO_TILE_PICK
      if(nearest <= max(outer + 0.5, min(outer + uGeoVectorPickSlack, reach)))
        marked = float(id);
      continue;
      #else
      float covered = clamp(outer - nearest + 0.5, 0.0, 1.0);
      if(covered <= 0.0)
        continue;
      if(float(id) == uGeoVectorHighlight)
        colour = uGeoVectorHighlightColor;
      float core = clamp(halfWidth - nearest + 0.5, 0.0, 1.0) * geoVectorDash(along.x, along.y, along.z, perPixel, size.z * shrink, size.w * shrink);
      vec4 line = geoVectorOver(geoVectorPaint(colour, core), geoVectorPaint(casing, covered));
      marks = geoVectorOver(line, marks);
      continue;
      #endif
    }

    if(kind == 3) {
      vec4 fill = geoTileStyle(4 * id);
      vec4 outline = geoTileStyle(4 * id + 1);
      vec4 shape = geoTileStyle(4 * id + 2);
      float shrink = min(1.0, reach / (shape.y + shape.z + 1.0));
      float radius = (shape.y + shape.z) * shrink;
      float inner = shape.z * shrink;
      // Turned clockwise: the pixel's offset turned the other way.
      float c = cos(shape.w);
      float sn = sin(shape.w);
      mat2 turn = mat2(c, sn, -sn, c);
      int form = int(shape.x + 0.5);
      float nearest = 1e9;
      for(int k = 0; k < GEO_VECTOR_MAX_EDGES; k++) {
        if(k >= count)
          break;
        vec2 p = geoVectorTexel(s, start + k).xy;
        nearest = min(nearest, geoVectorShape(form, turn * (toPixels * (uv - p)), radius));
      }
      #ifdef GEO_TILE_PICK
      if(nearest <= max(0.5, min(uGeoVectorPickSlack, reach - radius)))
        marked = float(id);
      continue;
      #else
      float covered = clamp(0.5 - nearest, 0.0, 1.0);
      if(covered <= 0.0)
        continue;
      if(float(id) == uGeoVectorHighlight)
        fill = uGeoVectorHighlightColor;
      float within = clamp(0.5 - nearest - inner, 0.0, 1.0);
      vec4 point = geoVectorPaint(fill, within) + geoVectorPaint(outline, covered - within);
      marks = geoVectorOver(point, marks);
      continue;
      #endif
    }

    bool inside = kind == 1;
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
    vec4 stroke = geoTileStyle(4 * id + 1);
    vec4 pattern = geoTileStyle(4 * id + 3);
    #ifndef GEO_TILE_PICK
    bool lit = float(id) == uGeoVectorHighlight;
    if(lit)
      stroke = uGeoVectorHighlightColor;
    #endif
    // The outline: its width in pixels, narrower where the margin spans fewer pixels than it
    // reaches past the edge (as a line is), lying `offset` pixels past the edge; `band` from its
    // outer side inwards.
    float align = float(int(pattern.x + 0.5) / 16);
    float extent = align == 1.0 ? 0.5 * pattern.w : pattern.w;
    float width = pattern.w * min(1.0, reach / (extent + 1.0));
    float offset = 0.5 * align * width;
    float band = pixels + offset;
    #ifdef GEO_TILE_PICK
    // On its outline (its soft edges counted), or inside it.
    if(stroke.a > 0.0 && width > 0.0 && band >= -0.5 && band <= width + 0.5)
      outlined = float(id);
    if(pixels >= 0.0)
      polygon = float(id);
    #else
    float st = (clamp(band + 0.5, 0.0, 1.0) - clamp(band - width + 0.5, 0.0, 1.0)) * stroke.a;
    // The fill, softened at the edge; outside, reaching under the outline (a pixel, less for a
    // thin one), so their soft edges leave no seam between them and the fill's stays under it.
    float under = align == 2.0 ? clamp(width - 0.5, 0.0, 1.0) : 0.0;
    float covered = clamp(pixels + under + 0.5, 0.0, 1.0);
    if(covered <= 0.0 && st <= 0.0)
      continue;
    if(covered > 0.0) {
      vec4 fill = geoTileStyle(4 * id);
      if(lit)
        fill.rgb = mix(fill.rgb, uGeoVectorHighlightColor.rgb, 0.5);
      vec4 hatch = geoTileStyle(4 * id + 2);
      // The fill with its pattern over it.
      vec4 filled = geoVectorOver(geoVectorPaint(hatch, geoVectorPattern(pattern.xyz, uv, dx, dy)), geoVectorPaint(fill, 1.0));
      float fa = filled.a * covered;
      // Over the fills before it, or in their place where it covers (the later's alone).
      fills = filled * covered + fills * (1.0 - mix(covered, fa, uGeoPolygonBlend));
    }
    strokes = vec4(stroke.rgb * st, st) + strokes * (1.0 - st);
    #endif
  }
  #ifdef GEO_TILE_PICK
  top = marked >= 0.0 ? marked : outlined >= 0.0 ? outlined : polygon;
  return vec4(0.0);
  #else
  return geoVectorOver(marks, geoVectorOver(strokes, fills));
  #endif
}

vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
  float top;
  return geoVectorDraw(slot, uv, top);
}
