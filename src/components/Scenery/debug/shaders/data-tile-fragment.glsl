// A data tile's mesh shaded per pixel from its grid (DataTilesRelief), whatever mesh is drawn:
// the grid's heights (`uGrid`, half floats) give the colour, under 0 under the sea, the coast
// where they cross 0, a line a pixel wide; its normals
// (`uNormals`, the data's slopes, smooth across its cells) the light. Both have a border of one
// node about the tile's own. A fill (a square
// drawn from an ancestor's mesh) is clipped to its square (`uClip`, in the mesh's grid).
// Debug views (`uDebug`): 1 a tint per tile (`uTint`) and its outline; 2 the same, and the
// mesh's triangles' morph and swaps in red.

#include <common>
#include <logdepthbuf_pars_fragment>

uniform highp sampler2D uGrid;
uniform sampler2D uNormals;
uniform float uCells;
uniform vec4 uClip;
uniform float uDebug;
uniform vec3 uTint;

varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vEast;
varying vec2 vCoord;
varying float vMorph;

// The grid's nodes and their border: node c at texel c + 1.
vec2 gridUv(vec2 c) {
  return (c + 1.5) / (uCells + 3.0);
}

float gridHeight(vec2 c) {
  return texture(uGrid, gridUv(c)).r;
}

vec3 landColor(float h) {
  vec3 low = vec3(0.32, 0.45, 0.24);
  vec3 mid = vec3(0.55, 0.5, 0.36);
  vec3 high = vec3(0.6, 0.6, 0.6);
  vec3 snow = vec3(0.95);
  if(h < 300.0)
    return mix(low, mid, h / 300.0);
  if(h < 900.0)
    return mix(mid, high, (h - 300.0) / 600.0);
  return mix(high, snow, clamp((h - 900.0) / 600.0, 0.0, 1.0));
}

vec3 bedColor(float h) {
  return mix(vec3(0.45, 0.62, 0.72), vec3(0.06, 0.16, 0.32), clamp(-h / 400.0, 0.0, 1.0));
}

void main() {
  #include <logdepthbuf_fragment>
  if(vCoord.x < uClip.x || vCoord.y < uClip.y || vCoord.x > uClip.z || vCoord.y > uClip.w)
    discard;
  float h = gridHeight(vCoord);
  vec3 up = normalize(vUp);
  vec3 east = normalize(vEast - up * dot(vEast, up));
  vec3 south = cross(east, up);
  vec2 n = texture(uNormals, gridUv(vCoord)).rg * 2.0 - 1.0;
  vec3 normal = normalize(n.x * east + sqrt(max(1.0 - dot(n, n), 0.0)) * up + n.y * south);
  // The sun from the north-west, 45° up, wherever the tile lies.
  vec3 sun = normalize(-east + up * 1.4 - south);
  float light = 0.35 + 0.65 * max(dot(normal, sun), 0.0);

  vec3 color = (h < 0.0 ? bedColor(h) : landColor(h)) * light;
  // The coast: where the grid crosses 0, a pixel wide.
  float coast = abs(h) / max(fwidth(h), 1e-6);
  color = mix(vec3(0.05, 0.05, 0.08), color, smoothstep(0.5, 1.5, coast));
  if(uDebug > 0.5) {
    color = mix(color, uTint, 0.35);
    vec2 edge = min(vCoord, uCells - vCoord) / max(fwidth(vCoord), vec2(1e-6));
    color = mix(uTint * 0.5, color, smoothstep(0.5, 1.5, min(edge.x, edge.y)));
  }
  if(uDebug > 1.5)
    color = mix(color, vec3(1.0, 0.1, 0.1), 0.8 * vMorph);
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}