// A data tile's mesh shaded per pixel from its grid (DataTilesRelief): the grid's heights
// (`uGrid`, half floats) give the normal and the colour, so the shading is the data's whatever
// mesh is drawn; under 0 it is under the sea, the coast where the grid crosses 0. A fill (a square
// drawn from an ancestor's mesh) is clipped to its square (`uClip`, in the mesh's grid).
// Debug views (`uDebug`): 1 a tint per tile (`uTint`) and its outline; 2 the same, and the
// mesh's triangles' morph and swaps in red.

#include <common>
#include <logdepthbuf_pars_fragment>

uniform highp sampler2D uGrid;
uniform float uCells;
// Metres between the grid's nodes: along a meridian (x), and along a parallel (y).
uniform vec2 uCellMetres;
uniform vec4 uClip;
uniform float uDebug;
uniform vec3 uTint;

varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vEast;
varying vec2 vCoord;
varying float vMorph;

float gridHeight(vec2 c) {
  return texture(uGrid, (c + 0.5) / (uCells + 1.0)).r;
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
  float dx = (gridHeight(vCoord + vec2(1.0, 0.0)) - gridHeight(vCoord - vec2(1.0, 0.0))) / (2.0 * uCellMetres.y);
  float dz = (gridHeight(vCoord + vec2(0.0, 1.0)) - gridHeight(vCoord - vec2(0.0, 1.0))) / (2.0 * uCellMetres.x);
  vec3 up = normalize(vUp);
  vec3 east = normalize(vEast - up * dot(vEast, up));
  vec3 south = cross(east, up);
  vec3 normal = normalize(-dx * east + up - dz * south);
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