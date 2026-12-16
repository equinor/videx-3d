// The sky's sea surface as a layer of its own, blended over the background's seabed (and
// a stage's) the same way a stage's surface is blended, so the two cannot differ. The draped layers
// drawn over the water stay over it (reliefDrapeOverSurface).

#include <common>
#include ./scenery.glsl

varying vec3 vSceneryDirection;

void main() {
  vec3 dir = normalize(vSceneryDirection);
  float blend = max(uSkyHorizonBlend, fwidth(dot(dir, globeCameraLook())));
  vec4 surface = scenerySeaSurfaceLayer(dir, cameraPosition, blend);
  // Draped layers drawn over the water ('clear') stay over it (relief-drape.glsl).
  surface = reliefDrapeOverSurface(surface, dir, 1.0 / max(uSceneryIntensity, 1e-4));
  // Where it adds nothing, nothing is blended.
  if(surface.a <= 0.0)
    discard;
  gl_FragColor = vec4(sceneryDebugTint(surface.rgb, SCENERY_DEBUG_LAYER) * uSceneryIntensity, surface.a);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
