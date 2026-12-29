// GeoWind: a trail along the wind, an instance each, a ribbon as wide on screen everywhere. Where
// each starts, and when, is WindTrails' (sdk/layers/wind-trails.ts); its way is followed here.
// position.x across it (-1 to 1), position.y along it (0 its tail, 1 its head).

#include <common>
#include <logdepthbuf_pars_vertex>
#include ../../../sdk/materials/shaderLib/globe.glsl
#include ../../../sdk/materials/shaderLib/depth.glsl
#include ../../../sdk/materials/shaderLib/color-ramp.glsl
#include ../../../sdk/materials/shaderLib/wind-trail.glsl

// x the clock, y the seconds a step takes, z how many seconds of its way show.
uniform vec3 uTrailTime;
// x the ring's oldest, y how many there are.
uniform vec2 uTrailRing;
uniform mat3 uTrailToWorld;
uniform vec2 resolution;
// Pixels across.
uniform float uTrailWidth;
uniform sampler2D uWindRamps;
uniform vec4 uWindRamp;

// Where it starts (xyz, fixed on the Earth) and when (w).
attribute vec4 trailStart;
// How far it travels, how high it lies, a number of its own.
attribute vec3 trailLook;

varying vec3 vTrailColor;
// Its opacity, across it in pixels, and half its width in pixels.
varying vec3 vTrailLook;
// How far it lies on the camera's side of the globe's horizon, metres.
varying float vTrailSeen;

// The point `height` over the sea in the world's direction `d` from the Earth's centre: the flat disc
// about the field left out (some metres).
vec3 trailPlace(vec3 d, float height) {
  if(globeOn())
    return uGlobeDisc.xyz - uGlobeUp * uGlobe.y + d * (uGlobe.x + height);
  float up = dot(d, uGlobeUp);
  return uGlobeDisc.xyz + (d - uGlobeUp * up) * (2.0 * uGlobe.x / max(1.0 + up, 1e-3)) + uGlobeUp * height;
}

void main() {
  vTrailColor = vec3(0.0);
  vTrailLook = vec3(0.0);
  vTrailSeen = -1.0;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);

  // How far through its life by its place in the ring (0 to 1): gone by the time it starts anew,
  // however soon the ring comes round.
  float old = 1.0 - mod(float(gl_InstanceID) - uTrailRing.x + uTrailRing.y, uTrailRing.y) / uTrailRing.y;
  float end = mix(0.75, 1.0, trailLook.z);
  float shown = smoothstep(0.0, 0.12, old) * (1.0 - smoothstep(end - 0.25, end, old));
  if(trailLook.x > 0.0 && shown > 0.0) {
    float age = mod(uTrailTime.x - trailStart.w, 4096.0);
    vec3 wind;
    vec3 d = windFollow(trailStart.xyz, max(age - (1.0 - position.y) * uTrailTime.z, 0.0), trailLook.x, uTrailTime.y, wind);
    vec3 world = trailPlace(uTrailToWorld * d, trailLook.y);
    vec4 clip = projectionMatrix * (viewMatrix * vec4(world, 1.0));
    // Its way on screen, in pixels, from the wind's: two places on it lie too near each other for
    // 32-bit floats.
    vec4 along = projectionMatrix * (viewMatrix * vec4(uTrailToWorld * wind, 0.0));
    vec2 way = (along.xy * clip.w - clip.xy * along.w) * resolution;
    float size = length(way);
    way = size > 0.0 ? way / size : vec2(1.0, 0.0);
    float halfWide = 0.5 * uTrailWidth * mix(0.4, 1.0, position.y);
    // Half a pixel more, for its soft edge.
    float across = position.x * (halfWide + 0.5);
    clip.xy += vec2(way.y, -way.x) * (across * 2.0 * clip.w) / resolution;

    vTrailColor = colorRampAt(uWindRamps, uWindRamp, length(wind));
    vTrailLook = vec3(shown * position.y, across, halfWide);
    vTrailSeen = globeHorizonSide(cameraPosition, world, trailLook.y);
    // ⚠️ Far off, clip z rounds past w in fp32 and clips vertices at random.
    gl_Position = depthInsideFarClip(clip, 1e-7);
  }
  #include <logdepthbuf_vertex>
}
