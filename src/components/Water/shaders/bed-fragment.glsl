// Water sea-bed fragment shader.
//
// Shades the displaced sea bed with simple sun-direction diffuse lighting so the
// procedural slope reads as relief. The water over it is the surface's and the walls' to draw,
// and from in the water the scene's fog's; with WATER_TINT_DEPTH its top fades by itself, by the
// water between it and the camera (water-body.glsl). The underside
// (seen from outside / below the box) keeps its light, sandy/yellowish base colour.
//
// OIT-compatible: includes the shared oit.glsl chunk and routes its final colour
// through oitProcess(). With opacity 1 the OITRenderPass routes it through the
// opaque pass (writing depth), so it occludes geometry below it.

uniform vec3 uColor; // sandy/yellowish base
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uAmbient;
uniform float uOpacity;
uniform float uMasterOpacity;
uniform float uDuneStrength; // 0 = off; sand-dune normal-perturbation strength
uniform float uDuneWavelength; // base dune crest spacing in meters
uniform vec2 uDuneDirection; // dune ridge propagation direction (world XZ)
uniform float uDuneSharpness; // 0 = off; extra crest/trough albedo banding

varying vec3 vWorldNormal;
varying vec3 vWorldPosition;
varying vec3 vViewPosition;

#include <common>
#include <logdepthbuf_pars_fragment>
#include ../../../sdk/materials/shaderLib/procedural-normal.glsl
#include ../../../sdk/materials/shaderLib/scene-fog.glsl
#ifdef WATER_TINT_DEPTH
#include ../../../sdk/materials/shaderLib/depth-map.glsl
#include ../../../sdk/materials/shaderLib/water-body.glsl
#else
// Its water's place (WaterBody): xyz the world's up, w the surface's height along it; and x how far
// down it reaches, z whether the camera is over the water, above its bed.
uniform vec4 uWaterBody;
uniform vec4 uWaterBodyFloor;
#endif

#ifdef USE_OIT
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif

// --- Procedural sand-dune relief ------------------------------------------
// A cheap, GEOMETRY-FREE bump: the sea bed stays a coarse mesh, but the shading
// normal is perturbed per pixel by the analytic slope of a small directional
// "dune" height field (a few rotated, meandering sine ridges) - `pnDunes` from the
// shared procedural-normal lib, which the zone material draws its sea-bed detail
// from too. This adds a subtle sense of depth/scale to the otherwise flat-shaded
// bed without extra vertices.
//
// Crucially it is FOOTPRINT ANTI-ALIASED exactly like the water surface: each
// octave fades out as its wavelength approaches the on-screen pixel size, so at
// oilfield scale (the bed zoomed far out) the dunes vanish smoothly into the flat
// base instead of shimmering - and only resolve when the camera is close enough
// for them to read.

void main() {
  #include <logdepthbuf_fragment>

  // The bed is a height-field rendered double-sided so it is visible from above
  // (water-facing top) and from below (underside). In the OIT (transparent)
  // path depth writes are off, so where the relief folds, the near top face and
  // a far underside can land on the same pixel and blend blue-top with
  // sandy-underside into uneven self-transparency mottling. To avoid that, keep
  // only the face that locally faces the camera and discard the opposite one.
  //
  // This uses the LOCAL surface orientation (normal vs. direction to the
  // camera), not a global "camera above the bed" Y plane: when the camera sits
  // within the bed's depth range (e.g. a low, near-horizontal pitch) a global
  // plane flips across the relief and discards parts of the visible side,
  // letting the water/walls behind bleed through.
  //
  // Only applied in the OIT path: at full opacity the bed is opaque-routed and
  // depth testing already resolves overlaps, so discarding there would just
  // punch holes (the very bleed-through this guards against).
  #ifdef USE_OIT
  vec3 toCamera = cameraPosition - vWorldPosition;
  bool topFacesCamera = dot(vWorldNormal, toCamera) > 0.0;
  if(topFacesCamera != gl_FrontFacing)
    discard;
  #endif

  // Orient the normal toward the viewer for stable lighting.
  vec3 N = normalize(vWorldNormal);
  if(!gl_FrontFacing)
    N = -N;

  // Subtle procedural sand-dune relief: perturb the shading normal by the
  // analytic slope of the dune height field. Footprint-anti-aliased, so it
  // fades to flat far out (no shimmer) and only resolves up close.
  float duneHeight = 0.0;
  if(uDuneStrength > 0.0) {
    float texel = max(length(fwidth(vWorldPosition.xz)), 1e-3);
    vec2 g = pnDunes(vWorldPosition.xz, uDuneWavelength, uDuneDirection, texel, duneHeight);
    // y = h(x,z) => normal tilts by (-dh/dx, -dh/dz) in the horizontal plane.
    N = normalize(N + vec3(-g.x, 0.0, -g.y) * uDuneStrength);
  }

  float ndl = max(dot(N, normalize(uSunDirection)), 0.0);
  vec3 lit = uColor * (uAmbient + (1.0 - uAmbient) * ndl) * uSunColor;

  // Faint crest/trough albedo modulation so the dunes read even on flat-lit
  // areas (kept very subtle to avoid banding).
  lit *= 1.0 + duneHeight * uDuneStrength * 0.15;

  // Optional extra albedo banding: lighten the wind-scoured crests and darken
  // the troughs for a stronger sense of relief/distance. Off by default
  // (uDuneSharpness = 0); the crest term is smoothstepped so it adds contrast
  // without hard bands, and it follows the SAME footprint-faded duneHeight so it
  // also vanishes far out (no aliasing).
  if(uDuneSharpness > 0.0) {
    float band = smoothstep(-1.0, 1.0, duneHeight) - 0.5; // [-0.5, 0.5]
    lit *= 1.0 + band * uDuneSharpness * 0.5;
  }

  // Its underside, seen from beneath it, has no water in front of it and keeps its sandy base.
  // The bed is a height field: a face is seen from beneath exactly when its own upward normal
  // (the triangle's, from the derivatives, whichever way it is wound) points away from the eye.
  vec3 toEye = cameraPosition - vWorldPosition;
  vec3 up = uWaterBody.xyz;
  vec3 face = cross(dFdx(vWorldPosition), dFdy(vWorldPosition));
  face *= sign(dot(face, up));
  bool underside = dot(face, toEye) < 0.0;
  // From in the water, or from over its level, the bed is seen from above everywhere: what
  // faces away is a slope behind a crest, which only the depth buffer's precision lets through
  // at a grazing look. Left to the crest in front of it.
  float cameraDepth = uWaterBody.w - dot(cameraPosition, up);
  if(underside && (cameraDepth < 0.0 || (uWaterBodyFloor.z > 0.5 && cameraDepth < uWaterBodyFloor.x)))
    discard;
  vec3 color = lit;
  #ifdef WATER_TINT_DEPTH
  // Beside the water too: one that faces away from an eye above it is such a slope, not the underside.
  if(!underside || dot(toEye, up) > 0.0)
    color = waterBodyTint(lit, vWorldPosition);
  #endif

  float alpha = uOpacity * uMasterOpacity;

  gl_FragColor = vec4(color, alpha);

  #include <colorspace_fragment>
  gl_FragColor.rgb = sceneFogged(gl_FragColor.rgb, vViewPosition.z);

  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
