// The water under a surface that only reflects (WATER_TINT_DEPTH), where no seabed is drawn under it:
// too deep to see through. Drawn first, with no depth, so what lies in the water is drawn over it,
// tinted by itself.
#include <common>
#include <logdepthbuf_pars_fragment>
#include ../../../sdk/materials/shaderLib/depth-map.glsl
#include ../../../sdk/materials/shaderLib/water-body.glsl

varying vec3 vWorldPosition;

void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(waterBodyDeepUnder(vWorldPosition, normalize(vWorldPosition - cameraPosition)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
