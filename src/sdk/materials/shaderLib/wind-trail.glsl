// The wind near the surface at a place on the Earth, and a trail followed along it: nothing is
// simulated, a place along a trail is worked out from where it starts. Directions are unit, fixed
// on the Earth (z to the north pole, x to longitude 0). For a vertex shader: some texture reads a
// step. WindMapSeries (sdk/weather/wind-map-series.ts) keeps the maps.
#ifndef WIND_TRAIL_GLSL
#define WIND_TRAIL_GLSL

uniform samplerCube uWindMap;
uniform samplerCube uWindMapNext;
// x how far from the first map to the next (0 to 1); y 1: the maps, 0: uWindStatic.
uniform vec2 uWindMix;
// The wind that is the same everywhere: where it blows to, east and north, m/s.
uniform vec2 uWindStatic;

// The steps a whole life is followed in.
#define WIND_TRAIL_STEPS 10

// The wind at `d`, m/s, along the ground.
vec3 windAt(vec3 d) {
  if(uWindMix.y < 0.5) {
    float across = length(d.xy);
    vec3 east = across > 1e-6 ? vec3(-d.y, d.x, 0.0) / across : vec3(0.0, 1.0, 0.0);
    return uWindStatic.x * east + uWindStatic.y * cross(d, east);
  }
  return mix(textureLod(uWindMap, d, 0.0).xyz, textureLod(uWindMapNext, d, 0.0).xyz, uWindMix.x);
}

// Where what starts at `d` is after `time` seconds, `reach` radians for each metre the wind blows, in
// steps of `stride` seconds: the same steps from the start whatever the time, so a trail lies still
// as it grows. `wind` the wind there.
vec3 windFollow(vec3 d, float time, float reach, float stride, out vec3 wind) {
  for(int i = 0; i < WIND_TRAIL_STEPS; i++) {
    float dt = min(time - float(i) * stride, stride);
    if(dt <= 0.0)
      break;
    vec3 middle = normalize(d + windAt(d) * (0.5 * dt * reach));
    d = normalize(d + windAt(middle) * (dt * reach));
  }
  wind = windAt(d);
  return d;
}

#endif
