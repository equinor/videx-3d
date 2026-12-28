// A layer of the scenery's background over the sky (scenery-layers.ts): the subsurface
// (SCENERY_LAYER_VOID), the sea seen from the air (SCENERY_LAYER_SEA) or the view in the water
// (SCENERY_LAYER_WATER). Each is premultiplied in scenery.glsl and drawn
// unpremultiplied here, so three's tone mapping, colour space and fog apply as to any
// colour, and blended with its alpha over the layers before it.

#include <common>
#if defined(SCENERY_LAYER_WATER) && !defined(WATER_TINT_DEPTH)
#include ../../../sdk/materials/shaderLib/scene-fog.glsl
// Beyond any fog while the fog is a medium's, which takes the whole background with it; else 0
// (SceneryMaterial.backgroundFogged).
uniform float uSceneryFogDepth;
#define SCENERY_LAYER_OWN_FOG
#else
#include <fog_pars_fragment>
#endif
#include <dithering_pars_fragment>
// The relief's looks, for its seabed (SCENERY_SEABED_LOOK, scenery-sea.glsl's scenerySeabed): here,
// once, before the sky, as no other program of the sky's needs them and the relief's own include
// them themselves.
#include ./relief-look.glsl
#include ./scenery.glsl

varying vec3 vSceneryDirection;

void main() {
  vec3 dir = normalize(vSceneryDirection);
  vec3 origin = sceneryViewOrigin();
  #if defined(SCENERY_LAYER_VOID)
  vec4 layer = sceneryVoidLayer(dir, origin);
  #elif defined(SCENERY_LAYER_SEA)
  vec4 layer = scenerySeaLayer(dir, origin, skyBlendAt(dir));
  #elif defined(SCENERY_LAYER_WATER)
  vec4 layer = sceneryWaterLayer(dir, origin, skyBlendAt(dir));
  #else
  vec4 layer = vec4(0.0);
  #endif
  // The scene's fog stands for the water in the view from in it: it hides what the view shows by
  // how far off that lies, and what lies beyond that with it. In a cutaway, the sea's own does.
  float fogged = 0.0;
  float walled = 0.0;
  #ifdef SCENERY_LAYER_OWN_FOG
  if(sceneryLayerFogAhead >= 0.0) {
    walled = sceneryWallFogFactor(sceneryLayerFogAhead);
    #ifdef USE_FOG
    fogged = sceneFogFactor(max(sceneryLayerFogAhead, uSceneryFogDepth));
    #endif
  }
  #endif
  float solid = 1.0 - (1.0 - layer.a) * (1.0 - walled);
  float covers = 1.0 - (1.0 - solid) * (1.0 - fogged);
  // Last, after every derivative is taken: where it adds nothing, nothing is blended.
  if(covers <= 0.0)
    discard;
  gl_FragColor = vec4(layer.rgb / max(layer.a, 1e-4) * uSceneryIntensity, covers);

  #include <tonemapping_fragment>
  #if defined(SCENERY_LAYER_OWN_FOG) && defined(SCENERY_SEA)
  gl_FragColor.rgb = (gl_FragColor.rgb * layer.a * (1.0 - walled) + uScenerySeaWallFogColor * walled) / max(solid, 1e-4);
  #endif
  #include <colorspace_fragment>
  #ifdef SCENERY_LAYER_OWN_FOG
  #ifdef USE_FOG
  gl_FragColor.rgb = (gl_FragColor.rgb * solid * (1.0 - fogged) + fogColor * fogged) / covers;
  #endif
  #else
  #include <fog_fragment>
  #endif
  #include <dithering_fragment>
}