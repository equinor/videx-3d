// A value layer (GeoGridLayer, GeoPointHeatMap; see geo-tile-fragment.glsl): its tiles hold a
// value times its weight and the weight (geo-value-tiles.ts), filtered alike, so their ratio is
// the data interpolated — never its colours — and the weight how much data there is. The value
// back in its units, through a colour ramp whose ends are uniforms: they move with nothing made
// again. Faded where the weight falls under uGeoValueMinWeight (a grid's edge and holes, points
// far apart). With a density (uGeoValueDensity 1), the first part is the value and the weight.

#include ../../../sdk/materials/shaderLib/color-ramp.glsl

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

vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
  vec2 texel = geoTileRead(slot, uv).rg;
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
  if(alpha <= 0.0)
    return vec4(0.0);
  float ratio = texel.x / max(mix(texel.y, 1.0, uGeoValueDensity), 1e-6);
  float value = uGeoValueDecode.x + uGeoValueDecode.y * ratio;
  return vec4(colorRampAt(uGeoValueRamps, uGeoValueRamp, value) * alpha, alpha);
}
