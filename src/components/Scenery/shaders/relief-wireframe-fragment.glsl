// The relief's tiles' triangles as lines, a debug view (`GeoRelief`'s `wireframe`): drawn with
// the tiles' own vertex shader, so the lines lie on the triangles as drawn — a swap's geomorph
// and the edges blended toward a parent included — in a flat colour, a hair nearer than the
// faces they edge so the depth test keeps them. Skirts are left out. Where the relief writes
// the sea's depth over its seabed (relief-fragment), the seabed's lines are behind it.
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uReliefWireColor;

flat varying float vReliefSkirt;

void main() {
  if(vReliefSkirt > 0.5)
    discard;
  #include <logdepthbuf_fragment>
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth -= 2e-6;
  #else
  gl_FragDepth = gl_FragCoord.z - 2e-6;
  #endif
  gl_FragColor = vec4(uReliefWireColor, 1.0);
}
