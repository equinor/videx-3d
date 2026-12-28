// Water water-body (volume) fragment shader.
//
// Shades the box side walls, both faces, as the water's own colour (WaterBody: its optics), lit at
// the wall's depth. Seen from outside, a near wall covers what lies behind it as the surface does
// what lies under it, by the water down to the seabed (water-fog.glsl's waterOverBed), so the body
// looks one whichever way it is looked into; a far wall is the water beyond it. From in the water,
// the walls show the scene's fog, which stands for the water there, as far off as they are; or
// with WATER_TINT_DEPTH the water from the camera to them by its optics: the line to the wall the
// camera sees runs all in the water, so it holds for any outline. Animated caustic light play near
// the surface breaks up the flat tint.
//
// OIT-compatible: includes the shared oit.glsl chunk and routes its final colour
// through oitProcess() so it composites with the surface and subsurface geometry.

uniform float uTime;
uniform float uFogDensity;   // per-meter tint build-up
uniform float uMaxOpacity;   // the most a wall hides, seen from outside
uniform float uShimmer;      // animated brightness variation (0 = off)
uniform float uMasterOpacity;

varying vec3 vWorldPosition;
varying vec3 vViewPosition;
varying float vWallV; // 1 at the top (surface) edge, 0 at the sea bed

#ifdef WATER_SECTION
varying float vSectionDist;
#endif

#ifdef WATER_FENCE
// x: 1 while the cut is live, 0 to pass everything; y: +1 normally, -1 to keep only
// what the fence removed.
uniform vec2 fenceParams;
uniform sampler2D fenceMap;
uniform mat3 fenceToUv;   // object XZ -> uv
uniform vec2 fenceSize;   // grid size in texels
varying vec2 vObjectXZ;
#include ../../../sdk/materials/shaderLib/fence-field.glsl
#endif

#include <common>
#include <logdepthbuf_pars_fragment>
#include ./water-volume.glsl
#include ../../../sdk/materials/shaderLib/depth-map.glsl
#include ../../../sdk/materials/shaderLib/water-body.glsl
#include ../../../sdk/materials/shaderLib/scene-fog.glsl

#ifdef USE_OIT
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif

void main() {
  #ifdef WATER_SECTION
  if(vSectionDist > 0.0)
    discard;
  #endif

  #ifdef WATER_FENCE
  if(fenceParams.x > 0.5 && fenceParams.y * fenceSide(fenceMap, fenceToUv, fenceSize, vObjectXZ) < 0.0)
    discard;
  #endif

  #include <logdepthbuf_fragment>

  float dist = length(vViewPosition);

  // Exponential fog build-up with view distance through the water.
  float fog = 1.0 - exp(-dist * uFogDensity);

  // The water's own colour, lit at the wall's depth, as seen looking along the view.
  vec3 up = uWaterBody.xyz;
  float depth = clamp(uWaterBody.w - dot(vWorldPosition, up), 0.0, uWaterBodyFloor.x);
  float facing = dot(normalize(vWorldPosition - cameraPosition), up);
  vec3 color = uWaterBodyColor * waterBodyLightAt(depth) * waterGlow(facing);
  float alpha = fog;

  bool inWater = waterBodyCameraIn();
  // The water a sight line crosses, where it is drawn as such: premultiplied; none, a nil alpha.
  vec4 layer = vec4(0.0);
  #ifndef WATER_TINT_DEPTH
  if(!inWater && gl_FrontFacing) {
    // Through an upright wall, the line's climb is what Snell's law keeps of it. One running level
    // or up meets no seabed: water all the way.
    float climb = facing * 0.7502;
    float floorDepth = max(waterBodyFloorAt(vWorldPosition), depth);
    float path = climb < 0.0 ? (floorDepth - depth) / max(-climb, 1e-4) : 1e6;
    layer = waterOverBed(path, climb, uWaterBodyExtinction, uWaterBodyColor, waterBodyLightAt(waterLitAlong(depth, floorDepth, path, uWaterBodyExtinction)));
  }
  #else
  // From in the water, the water between the camera and the wall, as what lies in it fades
  // (waterBodyFog): its part of the line, under the surface and over the seabed. ⚠️ A wall
  // seen past a notch of a concave outline counts the notch's air too.
  if(inWater) {
    float floorDepth = waterBodyFloorAt(vWorldPosition);
    float wallDepth = clamp(uWaterBody.w - dot(vWorldPosition, up), 0.0, floorDepth);
    float path = waterBodyPath(vWorldPosition, floorDepth);
    layer = waterFogOver(vec4(0.0), path, uWaterBodyExtinction, uWaterBodyColor, waterBodyLight(vWorldPosition, wallDepth, floorDepth, path), waterBodyFacing(vWorldPosition));
  }
  #endif
  // As colour and opacity, its colour no brighter than 1 (as the surface's, waterStraight).
  if(layer.a > 0.0) {
    alpha = clamp(max(layer.a, max(layer.r, max(layer.g, layer.b))), 1e-3, 1.0);
    color = layer.rgb / alpha;
  }
  if(!inWater)
    alpha *= uMaxOpacity;

  // Animated underwater light play (see water-volume.glsl).
  // ⚠️ Outward-facing side only. Caustics are light LANDING on a surface, and the
  // inner face of a wall is not one — it stands in for the body of water, so light
  // play painted on it reads as a texture on a pane of glass. Doing this properly
  // means marching the volume, which is a long way past what this material is.
  if(uShimmer > 0.0 && !inWater && gl_FrontFacing)
    color = waterVolumeLight(color, vWorldPosition, vWallV, uTime, uShimmer, uWaterBodyColor * WATER_GLOW * WATER_GLOW);

  gl_FragColor = vec4(color, alpha * uMasterOpacity);

  #include <colorspace_fragment>
  #if !defined(WATER_TINT_DEPTH) && defined(USE_FOG)
  if(inWater)
    gl_FragColor = vec4(fogColor, sceneFogFactor(vViewPosition.z) * uMasterOpacity);
  #endif

  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
