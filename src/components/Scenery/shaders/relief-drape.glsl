// Draped layers composited over what they are draped on (DrapeOverlay, drape-overlay.ts): the
// layers draped on the relief (GeoTileLayer with `drape`) drawn this frame on its own geometry
// into an overlay of the view's size: their colour, premultiplied and linear, and the depth of
// the nearest surface any of them drew. Nothing of a layer meets the relief's depth, nor loses to
// it where the relief pulls its land in front of the sea.
// - The relief's tiles (RELIEF_DRAPE) take the colour where that depth is the one they are drawn at
//   themselves, before any of their depth rules moves it (reliefDrapeAt).
// - The overview past the tiles' reach (RELIEF_FAR with RELIEF_DRAPE) takes it where the overlay holds a
//   surface past that reach, or past the far plane (reliefDrapePast): the layers' mirror on the tiles
//   across it, which the tiles leave to the overview there.
// - The sky's sea, where the relief leaves the seabed to it, takes it where the overlay's surface
//   lies under the sea's level (reliefDrapeUnderSea): into the seabed ('fog'), or after the water
//   and the air, the sea's surfaces drawn under it ('clear', reliefDrapeOverSurface).
// Once, from scenery.glsl or relief-plain-fragment.glsl. RELIEF_DRAPE needs
// <logdepthbuf_pars_fragment>.

#ifndef RELIEF_DRAPE_GLSL
#define RELIEF_DRAPE_GLSL

uniform sampler2D uReliefDrapeColor;
uniform highp sampler2D uReliefDrapeDepth;
// The viewport the overlay was drawn for, in pixels (x, y, width, height).
uniform vec4 uReliefDrapeViewport;
// x 1 with an overlay drawn this frame; y 1 composited before the water and the air ('fog');
// z its size as a share of the view's; w a debug view: 1 the overlay at every pixel, 2 magenta
// where it holds a layer the relief leaves out.
uniform vec4 uReliefDrape;
// The camera it was drawn for, to place what its depth holds: its projection's z terms (column 2
// and column 3 of row 2), log2(far + 1) with a logarithmic depth buffer and a perspective camera
// (else 0), and 1 for a perspective camera.
uniform vec4 uReliefDrapeCamera;
// Shading the layers as the ground under them (relief-wide, `GeoRelief`'s `drape.shade`): x, y, z the
// hillshade's light along true east, up and true south; w how much (0 none, 1 all).
uniform vec4 uReliefDrapeShade;
// x 1 lit by the scene's lights rather than the hillshade; y 1 the relief's contours and
// waterline drawn again over the layers (`drape.contours`).
uniform vec4 uReliefDrapeLook;

// The least two depths may differ by and still be one surface: the overlay's layers and the
// relief place their vertices by the same functions, but in programs of their own.
#define RELIEF_DRAPE_TOLERANCE 4e-7

// The overlay's texel under this pixel, and where its middle lies from the pixel's, in pixels.
ivec2 reliefDrapeTexel(out vec2 offset) {
  ivec2 size = textureSize(uReliefDrapeColor, 0);
  vec2 perPixel = vec2(size) / uReliefDrapeViewport.zw;
  vec2 at = gl_FragCoord.xy - uReliefDrapeViewport.xy;
  ivec2 texel = clamp(ivec2(at * perPixel), ivec2(0), size - 1);
  offset = (vec2(texel) + 0.5) / perPixel - at;
  return texel;
}

// Nothing drawn there: the depth the overlay was cleared to.
bool reliefDrapeCleared(float depth) {
  #ifdef USE_REVERSED_DEPTH_BUFFER
  return depth <= 0.0;
  #else
  return depth >= 1.0;
  #endif
}

// How far in front of the camera (view space, along its look) the overlay's depth `depth` lies.
float reliefDrapeViewDepth(float depth) {
  vec4 camera = uReliefDrapeCamera;
  if(camera.z > 0.0)
    return exp2(depth * camera.z) - 1.0;
  #ifdef USE_REVERSED_DEPTH_BUFFER
  float ndc = depth;
  #else
  float ndc = 2.0 * depth - 1.0;
  #endif
  return camera.w > 0.5 ? camera.y / (ndc + camera.x) : (camera.y - ndc) / camera.x;
}

#if defined(RELIEF_DRAPE) && !defined(RELIEF_FAR)
// The depth the pixel is drawn at, as three writes it (logarithmic or not). Take it, and its
// change across the screen (dFdx, dFdy), before any pixel leaves.
float reliefDrapeOwnDepth() {
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  return vIsPerspective == 0.0 ? gl_FragCoord.z : log2(vFragDepth) * logDepthBufFC * 0.5;
  #else
  return gl_FragCoord.z;
  #endif
}
#endif

// What the layers drew at this pixel, premultiplied, where the overlay's nearest surface is the one
// drawn here at `depth`, changing by `gradient` a pixel across the screen; none elsewhere. Its
// depth is matched where the overlay's texel lies, so a coarser overlay matches as well. Where the
// texel under the pixel holds another surface — along a silhouette, where multisampling shades
// the samples of the surface in front at the pixel's middle, which lies on the one behind (and
// the overlay, drawn once a pixel, holds that one) — the texels about it are searched for this
// surface, and the nearest match given.
vec4 reliefDrapeAt(float depth, vec2 gradient) {
  if(uReliefDrape.x < 0.5)
    return vec4(0.0);
  vec2 offset;
  ivec2 texel = reliefDrapeTexel(offset);
  if(uReliefDrape.w == 1.0)
    return texelFetch(uReliefDrapeColor, texel, 0);
  float drawn = texelFetch(uReliefDrapeDepth, texel, 0).r;
  // Nothing drawn there: nothing to search for either (the layers' edges fade out).
  if(reliefDrapeCleared(drawn))
    return vec4(0.0);
  float tolerance = 1.5 * (abs(gradient.x) + abs(gradient.y)) + RELIEF_DRAPE_TOLERANCE;
  if(abs(drawn - depth - dot(gradient, offset)) <= tolerance)
    return texelFetch(uReliefDrapeColor, texel, 0);
  ivec2 size = textureSize(uReliefDrapeColor, 0);
  vec2 perPixel = vec2(size) / uReliefDrapeViewport.zw;
  float best = tolerance;
  ivec2 found = ivec2(-1);
  for(int k = 0; k < 9; k++) {
    ivec2 near = texel + ivec2(k % 3 - 1, k / 3 - 1);
    if(k == 4 || any(lessThan(near, ivec2(0))) || any(greaterThanEqual(near, size)))
      continue;
    float miss = abs(texelFetch(uReliefDrapeDepth, near, 0).r - depth - dot(gradient, offset + vec2(near - texel) / perPixel));
    if(miss <= best) {
      best = miss;
      found = near;
    }
  }
  if(found.x >= 0)
    return texelFetch(uReliefDrapeColor, found, 0);
  return uReliefDrape.w == 2.0 ? vec4(1.0, 0.0, 1.0, 1.0) : vec4(0.0);
}

// What the layers drew at this pixel, premultiplied, where the overlay holds a surface at least `reach`
// from the camera along `dir`, or one past the far plane (its depth held at the far plane, as the
// overlay is cleared to, with colour): what the overview draws. Nothing nearer is drawn where the
// overview is, and the overview is the farthest surface, so no closer match is needed.
vec4 reliefDrapePast(vec3 dir, float reach) {
  if(uReliefDrape.x < 0.5)
    return vec4(0.0);
  vec2 offset;
  ivec2 texel = reliefDrapeTexel(offset);
  vec4 drape = texelFetch(uReliefDrapeColor, texel, 0);
  if(drape.a <= 0.0 || uReliefDrape.w == 1.0)
    return drape;
  float depth = texelFetch(uReliefDrapeDepth, texel, 0).r;
  if(reliefDrapeCleared(depth))
    return drape;
  vec3 look = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float along = reliefDrapeViewDepth(depth) / max(dot(dir, look), 1e-6);
  return along >= 0.999 * reach ? drape : vec4(0.0);
}

// How much the layers are lit at a pixel of the ground with `normal` (along true east, up and true
// south): the hillshade's light over the light on level ground, so level ground keeps the layers'
// own colours; or `sceneLight`, the scene's lights' on a white surface there, which the caller
// works out where it has them (reliefDrapeSceneLit). Mixed in by the strength.
vec3 reliefDrapeShadeFactor(vec3 normal, vec3 sceneLight) {
  vec4 shade = uReliefDrapeShade;
  if(shade.w <= 0.0)
    return vec3(1.0);
  vec3 factor = uReliefDrapeLook.x > 0.5 ? sceneLight : vec3(max(dot(normal, shade.xyz), 0.0) / max(shade.y, 1e-3));
  return mix(vec3(1.0), factor, shade.w);
}

// Whether the layers are lit by the scene's lights: the caller works out their light then.
bool reliefDrapeSceneLit() {
  return uReliefDrape.x > 0.5 && uReliefDrapeShade.w > 0.0 && uReliefDrapeLook.x > 0.5;
}

// Whether the relief's contours and waterline are drawn again over the layers.
bool reliefDrapeLinesOver() {
  return uReliefDrapeLook.y > 0.5;
}

// `drape` (premultiplied) lit by `factor`.
vec4 reliefDrapeLit(vec4 drape, vec3 factor) {
  return vec4(drape.rgb * factor, drape.a);
}

// `color` under `drape` (premultiplied), its colour scaled by `scale` to the colour's own.
vec3 reliefDrapeOver(vec3 color, vec4 drape, float scale) {
  return drape.rgb * scale + color * (1.0 - drape.a);
}

// What the layers drew at this pixel, premultiplied, seen along `dir` from the camera, on what the
// relief leaves to the sea: its seabed (its triangles there may stand a hair over the sea's level,
// along a coast), not its land past the horizon, which only the sea hides — reached only with the
// view passing under the sea's bulge, deeper than a thousandth of the way there (the relief's own
// test, relief-fragment.glsl's `clears`).
vec4 reliefDrapeUnderSea(vec3 dir) {
  if(uReliefDrape.x < 0.5)
    return vec4(0.0);
  vec2 offset;
  ivec2 texel = reliefDrapeTexel(offset);
  vec4 drape = texelFetch(uReliefDrapeColor, texel, 0);
  if(drape.a <= 0.0 || uReliefDrape.w == 1.0)
    return drape;
  float ahead = reliefDrapeViewDepth(texelFetch(uReliefDrapeDepth, texel, 0).r);
  vec3 look = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float along = ahead / max(dot(dir, look), 1e-6);
  if(globeAltitude(cameraPosition + dir * along) < 0.0)
    return drape;
  float nearest = dot(cameraPosition - uGlobeDisc.xyz, dir) + uGlobe.y * dot(dir, uGlobeUp);
  float deepest = globeAltitude(cameraPosition + dir * clamp(-nearest, 0.0, along));
  return deepest >= -1e-3 * along ? drape : vec4(0.0);
}

// How much of a sea's surface over the seabed tints what lies under it along `dir`, 0 to 1: with
// 'clear' draped layers lie over the water, untinted (approximately: the tint multiplies what is
// drawn, the layer with its seabed); with 'fog' all of it.
float reliefDrapeThrough(vec3 dir) {
  return uReliefDrape.y > 0.5 ? 1.0 : 1.0 - reliefDrapeUnderSea(dir).a;
}

// A sea's `surface` (straight colour, in the scale `scale` takes the layers' colour to), blended
// over what lies under it, that holding the 'clear' layers composited over the seabed: the colour
// that puts them over the surface, exactly as if drawn after it, its alpha kept: over the layers'
// `drape` (premultiplied) the surface shows only by 1 - the layers' alpha, and what the blend takes
// of them (the surface's alpha) is made up in its colour. Shaded (`drape.shade`), the layers under
// it are, the share made up is not: no normals here (relief-wide hillshade on level ground is exact).
vec4 reliefDrapeOverSurface(vec4 surface, vec3 dir, float scale) {
  if(uReliefDrape.y > 0.5 || surface.a <= 0.0)
    return surface;
  vec4 drape = reliefDrapeUnderSea(dir);
  return vec4(surface.rgb * (1.0 - drape.a) + drape.rgb * scale, surface.a);
}

#endif
