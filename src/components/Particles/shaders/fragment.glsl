// A speck of dust or ash: a soft round spot, mottled where it is large enough to see that.
// Not fogged: it fades to nothing with distance instead (particleReach).

#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 diffuse;
uniform float opacity;
uniform vec4 uMantle;
uniform vec3 uMantleColor;

varying vec3 vViewPosition;
varying vec2 vSpeck;
varying vec4 vSpeckLook;
varying float vMantle;

#ifdef USE_OIT
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif

float speckHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Value noise in 0 to 1, smoothed, on the integer lattice.
float speckNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(speckHash(i), speckHash(i + vec2(1.0, 0.0)), u.x), mix(speckHash(i + vec2(0.0, 1.0)), speckHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  float r = length(vSpeck);
  if(r >= 1.0)
    discard;
  #include <logdepthbuf_fragment>

  float body = 1.0 - smoothstep(0.1, 1.0, r);
  // Its middle the least, or it looks like a ring.
  float mottled = smoothstep(7.0, 16.0, vSpeckLook.y) * mix(0.35, 0.8, r);
  if(mottled > 0.0)
    body *= mix(1.0, 0.5 + speckNoise(vSpeck * 2.5 + 97.0 * vSpeckLook.w), mottled);

  float alpha = mix(opacity, uMantle.z, vMantle) * vSpeckLook.x * body;
  // Drawn into a linear buffer, a rendering pipeline's, faint specks over the dark would show some
  // three times as much as blended in the canvas' own colours: brought down to look the same.
  if(linearToOutputTexel(vec4(0.25)).r < 0.3)
    alpha = pow(alpha, 1.7);
  gl_FragColor = vec4(mix(diffuse, uMantleColor, vMantle) * vSpeckLook.z, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>

  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
