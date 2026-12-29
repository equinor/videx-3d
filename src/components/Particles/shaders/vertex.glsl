// A speck of dust or ash (particles.glsl), a square turned to the camera.

#include <common>
#include <logdepthbuf_pars_vertex>
#include ../../../sdk/materials/shaderLib/particles.glsl

// The depths the mantle's look comes in from and is whole at (xy, metres), how solid it is there (z),
// and 1 where it is on (w).
uniform vec4 uMantle;

varying vec3 vViewPosition;
// Across the square, -1 to 1.
varying vec2 vSpeck;
// How far it has taken the mantle's look, 0 to 1.
varying float vMantle;
// Its opacity, its size on screen in pixels, how bright it is, and a number of its own.
varying vec4 vSpeckLook;

void main() {
  Particle particle = particlePlace();
  vSpeck = position.xy * 2.0;
  vSpeckLook = vec4(particle.opacity, particle.pixels, mix(0.6, 1.25, particle.random.z), particle.random.w);
  // As much for each doubling of the depth: along the depth itself, the first 100 km would show none.
  vMantle = uMantle.w > 0.5 ? clamp(log(max(particle.depth, 1.0) / uMantle.x) / log(uMantle.y / uMantle.x), 0.0, 1.0) : 0.0;
  vec4 mvPosition = vec4(particle.view + vec3(position.xy * particle.size, 0.0), 1.0);
  vViewPosition = -mvPosition.xyz;
  gl_Position = particleClip(particle, projectionMatrix * mvPosition);
  #include <logdepthbuf_vertex>
}
