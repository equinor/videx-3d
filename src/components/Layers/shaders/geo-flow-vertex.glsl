// GeoFlow, GeoWind: a trail along a flow, an instance each, a ribbon as wide on screen everywhere.
// Where each starts, and when, is FlowTrails' (sdk/layers/flow-trails.ts); its way is followed here.
// position.x across it (-1 to 1), position.y along it (0 its tail, 1 its head).

#include <common>
#include <logdepthbuf_pars_vertex>
#include ../../../sdk/materials/shaderLib/globe.glsl
#include ../../../sdk/materials/shaderLib/depth.glsl
#include ../../../sdk/materials/shaderLib/color-ramp.glsl
#include ../../../sdk/materials/shaderLib/flow-trail.glsl

// x the clock, y the seconds a step takes, z how many seconds of its way show.
uniform vec3 uTrailTime;
// x the ring's oldest, y how many there are.
uniform vec2 uTrailRing;
uniform mat3 uTrailToWorld;
// The anchor, near the camera, from the camera.
uniform vec3 uTrailAnchor;
uniform vec2 resolution;
// How near the camera they are gone, metres, for how far each travels (trailLook.x); 0: drawn however near.
uniform float uTrailNear;
// Pixels across.
uniform float uTrailWidth;
uniform sampler2D uFlowRamps;
uniform vec4 uFlowRamp;

// Where it starts (xyz, fixed on the Earth) and when (w).
attribute vec4 trailStart;
// That place in the world, from the anchor.
attribute vec3 trailPlace;
// How far it travels, how high it lies, a number of its own.
attribute vec3 trailLook;

varying vec3 vTrailColor;
// Its opacity, across it in pixels, and half its width in pixels.
varying vec3 vTrailLook;
// How far it lies on the camera's side of the globe's horizon, metres.
varying float vTrailSeen;

// `gone` (in the world's directions, on the unit sphere, from the direction `from`) in metres, `height`
// over the sea.
vec3 trailGone(vec3 from, vec3 gone, float height) {
  if(globeOn())
    return gone * (uGlobe.x + height);
  // The sphere laid flat about the disc's centre, stereographically (globeGeodetic).
  float up = dot(from, uGlobeUp);
  float rise = dot(gone, uGlobeUp);
  float before = max(1.0 + up, 1e-3);
  float after = max(before + rise, 1e-3);
  return 2.0 * uGlobe.x * ((gone - uGlobeUp * rise) / after - (from - uGlobeUp * up) * (rise / (before * after)));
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
    vec3 flow;
    float there;
    vec3 gone = flowFollow(trailStart.xyz, max(age - (1.0 - position.y) * uTrailTime.z, 0.0), trailLook.x, uTrailTime.y, flow, there);
    vec3 way = trailGone(uTrailToWorld * trailStart.xyz, uTrailToWorld * gone, trailLook.y);
    // About the camera: far from the world's origin places in it are good to half a metre.
    vec3 fromCamera = trailPlace + uTrailAnchor + way;
    mat3 turn = mat3(viewMatrix);
    vec4 clip = projectionMatrix * vec4(turn * fromCamera, 1.0);
    // Its way on screen, in pixels, from the flow's.
    vec4 along = projectionMatrix * vec4(turn * (uTrailToWorld * flow), 0.0);
    vec2 ahead = (along.xy * clip.w - clip.xy * along.w) * resolution;
    float size = length(ahead);
    ahead = size > 0.0 ? ahead / size : vec2(1.0, 0.0);
    float halfWide = 0.5 * uTrailWidth * mix(0.4, 1.0, position.y);
    // Half a pixel more, for its soft edge.
    float across = position.x * (halfWide + 0.5);
    clip.xy += vec2(ahead.y, -ahead.x) * (across * 2.0 * clip.w) / resolution;

    vTrailColor = colorRampAt(uFlowRamps, uFlowRamp, length(flow));
    // The camera come up to it: gone before it stands across the view.
    if(uTrailNear > 0.0)
      shown *= smoothstep(1.0, 2.0, clip.w / (trailLook.x * uTrailNear));
    vTrailLook = vec3(shown * position.y * smoothstep(0.2, 0.8, there), across, halfWide);
    vTrailSeen = globeHorizonSide(cameraPosition, cameraPosition + fromCamera, trailLook.y);
    // ⚠️ Far off, clip z rounds past w in fp32 and clips vertices at random.
    gl_Position = depthInsideFarClip(clip, 1e-7);
  }
  #include <logdepthbuf_vertex>
}
