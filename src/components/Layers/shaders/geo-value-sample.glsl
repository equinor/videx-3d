// A value layer (GeoGridLayer, GeoPointHeatMap; see geo-tile-fragment.glsl): its tiles hold a
// value times its weight and the weight (geo-value-tiles.ts), filtered alike, so their ratio is
// the data interpolated — never its colours — and the weight how much data there is. The value
// back in its units, through a colour ramp whose ends are uniforms: they move with nothing made
// again. Faded where the weight falls under uGeoValueMinWeight (a grid's edge and holes, points
// far apart). With a density (uGeoValueDensity 1), the first part is the value and the weight.
// Contour lines over the values, as the relief draws its own (contours.glsl).

#include ../../../sdk/materials/shaderLib/color-ramp.glsl
#include ../../../sdk/materials/shaderLib/contours.glsl

uniform sampler2D uGeoValueRamps;
// The ramp: its row, the values at its ends, and 1 to run it backwards (colorRampVector).
uniform vec4 uGeoValueRamp;
// The value at 0 in the tiles, and how much 1 adds: the data's range, as the tiles were made.
uniform vec2 uGeoValueDecode;
uniform float uGeoValueDensity;
uniform float uGeoValueMinWeight;
// A debug view (GeoValueDebug): 0 none; 1 each tile tinted by its depth, its edges outlined;
// 2 the weight, grey (1 white); 3 the data with no fade, opaque wherever there is any.
uniform int uGeoValueDebug;
// Contour lines over the values (GeoValueRampProps' `contours`, as the relief's): every x of the
// value, y pixels each side, a heavier one every z-th, shading by w (0: none); and their colour
// (rgb) and how they shade (w, ContourColorMode).
uniform vec4 uGeoValueContours;
uniform vec4 uGeoValueContourLook;
// 1 with linearly filtered tiles: with contours, filtered here rather than by the hardware, whose
// weights between texels have some 8 bits on many GPUs: the value stepped within a texel, and
// its lines broke into dashes where they ran along the steps.
uniform float uGeoValueBilinear;

// The tile in `slot`'s two parts at `uv`, bilinear between its texels' middles in full precision.
vec2 geoValueBilinear(float slot, vec2 uv) {
  vec2 at = geoTileTexel(uv) - 0.5;
  ivec2 base = ivec2(floor(at));
  vec2 f = at - vec2(base);
  int layer = int(slot + 0.5);
  ivec2 last = ivec2(int(uGeoTileSize) + 1);
  vec2 a = texelFetch(uGeoTiles, ivec3(clamp(base, ivec2(0), last), layer), 0).rg;
  vec2 b = texelFetch(uGeoTiles, ivec3(clamp(base + ivec2(1, 0), ivec2(0), last), layer), 0).rg;
  vec2 c = texelFetch(uGeoTiles, ivec3(clamp(base + ivec2(0, 1), ivec2(0), last), layer), 0).rg;
  vec2 d = texelFetch(uGeoTiles, ivec3(clamp(base + ivec2(1, 1), ivec2(0), last), layer), 0).rg;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
  bool lined = uGeoValueContours.x > 0.0 && uGeoValueContours.w > 0.0;
  vec2 texel = lined && uGeoValueBilinear > 0.5 ? geoValueBilinear(slot, uv) : geoTileRead(slot, uv).rg;
  if(uGeoValueDebug == 1) {
    // Depth from the texel's width: 180° over 2^depth, `uGeoTileSize` texels a tile.
    float depth = floor(log2(180.0 * 111195.0 / uGeoTileSize / max(texelMetres, 1e-3)) + 0.5);
    vec3 hue = 0.5 + 0.5 * cos(6.2831 * (depth / 6.0 + vec3(0.0, 0.33, 0.67)));
    vec2 apart = min(uv, 1.0 - uv) / max(fwidth(uv), 1e-6);
    float edge = 1.0 - clamp(min(apart.x, apart.y) - 0.5, 0.0, 1.0);
    return vec4(mix(hue, vec3(1.0), edge), 1.0);
  }
  if(uGeoValueDebug == 2) {
    float shown = clamp(mix(texel.y, texel.x, uGeoValueDensity), 0.0, 1.0);
    return vec4(vec3(shown), 1.0);
  }
  float weight = mix(texel.y, texel.x, uGeoValueDensity);
  float alpha = uGeoValueDebug == 3 ? step(1e-6, weight) : clamp(weight / uGeoValueMinWeight, 0.0, 1.0);
  float ratio = texel.x / max(mix(texel.y, 1.0, uGeoValueDensity), 1e-6);
  float value = uGeoValueDecode.x + uGeoValueDecode.y * ratio;
  // The value's change over a pixel for its contours, before any pixel leaves (the branches
  // above are the same over a draw).
  float gValue = contourGradient(value);
  if(alpha <= 0.0)
    return vec4(0.0);
  vec3 color = colorRampAt(uGeoValueRamps, uGeoValueRamp, value);
  if(lined) {
    float line = contourCover(value, gValue, uGeoValueContours.x, uGeoValueContours.y, uGeoValueContours.z);
    color = contourShade(color, line, int(uGeoValueContourLook.w + 0.5), uGeoValueContours.w, uGeoValueContourLook.rgb);
  }
  return vec4(color * alpha, alpha);
}
