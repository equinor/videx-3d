// The relief drawn from tiles without a sky (a GeoRelief with no Scenery in its World): land
// and seabed coloured as its looks say (relief-look.glsl), lit by the scene's lights, and
// nothing of the sea, the air or the subsurface — no water over the seabed, no haze, no lid from
// below. The seabed's own colour and shine are uniforms of its own (the relief's `seabed`).
// The tiles are relief-fragment.glsl's (data-tile-mesh-vertex.glsl, relief-tiles.glsl); with a
// see-through area, RELIEF_STAGE_AROUND leaves it out and RELIEF_SEE_THROUGH draws it alone;
// RELIEF_SEE_THROUGH_ALL draws every tile see-through (uReliefOpacity). RELIEF_DRAPE composites the
// layers draped on it (relief-drape.glsl).

#include <common>
#include <logdepthbuf_pars_fragment>
#include <dithering_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include ../../../sdk/materials/shaderLib/scene-light.glsl
#include ../../../sdk/materials/shaderLib/globe.glsl
#include ./relief-tiles.glsl
#include ./relief-drape.glsl
#ifdef USE_OIT
// View-space position, which the OIT pipeline sorts by.
varying vec3 vViewPosition;
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif
#include ./relief-look.glsl

// The seabed where the looks give it no ramp, and its shine; the ambient light facing up
// (x) and down (y), on the land too (see sceneBlinnPhong).
uniform vec3 uReliefBedColor;
uniform vec3 uReliefBedSpecular;
uniform float uReliefBedShininess;
uniform vec2 uReliefBedAmbient;
// Metres below the sea the seabed's colour starts darkening from (the relief's base).
uniform float uReliefBedDepth;
// How much of what lies beneath it a see-through draw hides: everywhere (x), and over the
// stage's area (y), where the lower of the two holds.
uniform vec2 uReliefOpacity;
// How far from the camera the tiles draw it: its far plane, onto which the vertex shader
// clamps what lies past it.
uniform float uReliefReach;

varying vec3 vReliefWorld;
varying vec2 vReliefPlane;
varying vec3 vReliefUp;

void main() {
  #include <logdepthbuf_fragment>
  #ifdef RELIEF_DRAPE
  // The depth it is drawn at and its change across the screen, for its draped layers: before any
  // pixel leaves.
  float drapeDepth = reliefDrapeOwnDepth();
  vec2 drapeGradient = vec2(dFdx(drapeDepth), dFdy(drapeDepth));
  #endif
  vec3 world = vReliefWorld;
  // The tile's normal, along true east, up and true south where it lies on the globe.
  vec3 tileNormal = reliefTileNormal();
  vec3 up = normalize(vReliefUp);
  vec3 east = normalize(vReliefEast - up * dot(vReliefEast, up));
  vec3 normal = normalize(east * tileNormal.x + up * tileNormal.y + cross(east, up) * tileNormal.z);
  float height = reliefTileHeight();
  bool under = height < 0.0;
  // The look of the layer that gave the nearest node, and the height's footprint for the
  // contours, before anything branches.
  int look = reliefTileLayer();
  look = look < textureSize(uReliefLook, 0).x ? look : 0;
  float gHeight = contourGradient(height);
  float waterline = reliefWaterline(height);

  vec3 position = (viewMatrix * vec4(world, 1.0)).xyz;
  vec3 albedo = reliefLookAlbedo(height, look, uReliefBedColor, uReliefBedDepth, 0.5 * gHeight);
  vec3 viewNormal = normalize(mat3(viewMatrix) * normal);
  // The light on a white surface, taken once for the ground and its draped layers alike.
  vec3 shine;
  vec3 light = sceneBlinnPhongLight(under ? uReliefBedSpecular : RELIEF_LAND_SPECULAR, under ? uReliefBedShininess : RELIEF_LAND_SHININESS, uReliefBedAmbient, position, viewNormal, 1.0, shine);
  vec3 color = light * albedo + shine;
  // The lines, taken once as what they do to a colour (reliefContourLines), the waterline over them.
  vec4 lines = reliefContourLines(height, gHeight, look);
  #ifdef RELIEF_WATERLINE
  lines = vec4(mix(lines.rgb, uReliefWaterline.rgb, waterline), lines.w * (1.0 - waterline));
  #endif
  color = reliefLinesOver(color, lines);
  #ifdef RELIEF_DRAPE
  // Shaded as the ground (`drape.shade`): by the hillshade, or the light on it above; and the
  // lines over them (`drape.contours`).
  vec4 drape = reliefDrapeAt(drapeDepth, drapeGradient);
  color = reliefDrapeOver(color, reliefDrapeLit(drape, reliefDrapeShadeFactor(tileNormal, light)), 1.0);
  if(reliefDrapeLinesOver())
    color = mix(color, reliefLinesOver(color, lines), drape.a);
  #endif
  #if defined(RELIEF_DEBUG_TILES) || defined(RELIEF_DEBUG_LAYERS)
  color = reliefTileDebug(color);
  #endif
  color = reliefDataSkirt(color);
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <dithering_fragment>

  // Once the derivatives above are taken: past the far plane, the other draw's, or cut away.
  bool left = length(world - cameraPosition) > uReliefReach || reliefTileLeftToOther(world) || reliefCutAway();
  if(left)
    discard;
  #if defined(RELIEF_SEE_THROUGH_ALL)
  gl_FragColor.a = reliefTileInRegion(world) ? min(uReliefOpacity.x, uReliefOpacity.y) : uReliefOpacity.x;
  #elif defined(RELIEF_SEE_THROUGH)
  gl_FragColor.a = min(uReliefOpacity.x, uReliefOpacity.y);
  #endif
  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
