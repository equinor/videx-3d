// A flow over the Earth — a wind, a current — at a place, and a trail followed along it: nothing is
// simulated, a place along a trail is worked out from where it starts. Directions are unit, fixed
// on the Earth (z to the north pole, x to longitude 0). For a vertex shader: some texture reads a
// step. Read (FlowField, sdk/layers/flow-field.ts) from:
// - FLOW_GRID: a grid of longitude and latitude (FlowGrid). Include globe.glsl first;
// - else the weather's wind near the surface: two cube maps (WindMapSeries,
//   sdk/weather/wind-map-series.ts), or one the same everywhere.
#ifndef FLOW_TRAIL_GLSL
#define FLOW_TRAIL_GLSL

// The steps a whole life is followed in (FLOW_TRAIL_STEPS, flow-trails.ts).
#define FLOW_TRAIL_STEPS 10

// Due east at `d`; along any way at a pole.
vec3 flowEast(vec3 d) {
  float across = length(d.xy);
  return across > 1e-6 ? vec3(-d.y, d.x, 0.0) / across : vec3(0.0, 1.0, 0.0);
}

#ifdef FLOW_GRID
// The flow toward the east and north, times its weight (xy), and the weight (z): rows from the north.
uniform sampler2D uFlowGrid;
// The first node's longitude and latitude, and the degrees between nodes both ways.
uniform vec4 uFlowGridPlace;
// 1 where it goes all round the Earth.
uniform float uFlowGridRound;

// The flow at `d`, along the ground; `there` how much of it there is (0 to 1).
vec3 flowAt(vec3 d, out float there) {
  // Its latitude and longitude, by its place on the conformal sphere about the disc's centre's.
  vec2 offset = vec2(atanPrecise(d.z, length(d.xy)) - atanPrecise(uGlobeSphere.x, uGlobeSphere.y), atanPrecise(d.y, d.x) - uGlobeLocation.x);
  vec2 place = degrees(globeGeographicAt(offset));
  vec2 size = vec2(textureSize(uFlowGrid, 0));
  // In nodes from the first, its longitude from the grid's middle: the seam across the Earth from it.
  float middle = 0.5 * (size.x - 1.0);
  float away = place.y - (uFlowGridPlace.x + middle * uFlowGridPlace.z);
  vec2 node = vec2((away - 360.0 * floor(away / 360.0 + 0.5)) / uFlowGridPlace.z + middle, (uFlowGridPlace.y - place.x) / uFlowGridPlace.w);
  // Gone half a cell past its edges.
  vec2 inside = 2.0 * min(node, size - 1.0 - node) + 1.0;
  vec3 texel = textureLod(uFlowGrid, (node + 0.5) / size, 0.0).xyz;
  there = texel.z * clamp(uFlowGridRound > 0.5 ? inside.y : min(inside.x, inside.y), 0.0, 1.0);
  if(there < 1e-3) {
    there = 0.0;
    return vec3(0.0);
  }
  vec2 flow = texel.xy / texel.z;
  vec3 east = flowEast(d);
  return flow.x * east + flow.y * cross(d, east);
}
#else
uniform samplerCube uWindMap;
uniform samplerCube uWindMapNext;
// x how far from the first map to the next (0 to 1); y 1: the maps, 0: uWindStatic.
uniform vec2 uWindMix;
// The wind that is the same everywhere: where it blows to, east and north, m/s.
uniform vec2 uWindStatic;

vec3 flowAt(vec3 d, out float there) {
  there = 1.0;
  if(uWindMix.y < 0.5) {
    vec3 east = flowEast(d);
    return uWindStatic.x * east + uWindStatic.y * cross(d, east);
  }
  return mix(textureLod(uWindMap, d, 0.0).xyz, textureLod(uWindMapNext, d, 0.0).xyz, uWindMix.x);
}
#endif

// How far from its start, `from`, what starts there is after `time` seconds: `reach` radians a second
// for each unit of speed, in steps of `stride` seconds, the same steps from the start whatever the
// time, so a trail lies still as it grows. `flow` the flow there, `there` the least of it there was
// on the way.
// ⚠️ How far from its start, not where: near the ground a trail is metres long, and a place on the
// unit sphere in 32 bits is good to half a metre of the Earth's.
vec3 flowFollow(vec3 from, float time, float reach, float stride, out vec3 flow, out float there) {
  vec3 gone = vec3(0.0);
  float here;
  there = 1.0;
  for(int i = 0; i < FLOW_TRAIL_STEPS; i++) {
    float dt = min(time - float(i) * stride, stride);
    if(dt <= 0.0)
      break;
    vec3 d = from + gone;
    vec3 middle = normalize(d + flowAt(d, here) * (0.5 * dt * reach));
    there = min(there, here);
    vec3 way = flowAt(middle, here) * (dt * reach);
    // normalize(d + way) − d, with nothing near-equal subtracted.
    float longer = 2.0 * dot(d, way) + dot(way, way);
    float root = sqrt(1.0 + longer);
    gone += way - (d + way) * (longer / (root * (1.0 + root)));
  }
  flow = flowAt(normalize(from + gone), here);
  there = min(there, here);
  return gone;
}

#endif
