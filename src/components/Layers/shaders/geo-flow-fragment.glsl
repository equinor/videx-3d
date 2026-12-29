// GeoFlow, GeoWind (geo-flow-vertex.glsl): a trail's colour by the flow's speed, unlit, fading to its tail.

#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTrailOpacity;

varying vec3 vTrailColor;
varying vec3 vTrailLook;
varying float vTrailSeen;

void main() {
  // Behind the Earth.
  if(vTrailSeen < 0.0)
    discard;
  #include <logdepthbuf_fragment>
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  // Past the far plane just in front of it, where the sky's background and a relief's overview lie.
  gl_FragDepth = min(gl_FragDepth, 1.0 - 1.0 / 2097152.0);
  #endif
  float alpha = uTrailOpacity * vTrailLook.x * clamp(vTrailLook.z + 0.5 - abs(vTrailLook.y), 0.0, 1.0);
  if(alpha <= 0.0)
    discard;
  gl_FragColor = vec4(vTrailColor, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
