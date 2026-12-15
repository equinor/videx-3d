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

vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
  vec2 texel = geoTileRead(slot, uv).rg;
  float weight = mix(texel.y, texel.x, uGeoValueDensity);
  float alpha = clamp(weight / uGeoValueMinWeight, 0.0, 1.0);
  if(alpha <= 0.0)
    return vec4(0.0);
  float ratio = texel.x / max(mix(texel.y, 1.0, uGeoValueDensity), 1e-6);
  float value = uGeoValueDecode.x + uGeoValueDecode.y * ratio;
  return vec4(colorRampAt(uGeoValueRamps, uGeoValueRamp, value) * alpha, alpha);
}
