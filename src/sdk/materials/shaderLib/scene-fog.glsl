// The scene's fog (scene.fog) for a shader that works out its own depths, or draws on geometry
// whose interpolated ones are off: three's fog_pars_fragment and fog_fragment without their
// varying. The material takes fog (`fog: true`, UniformsLib.fog in its uniforms).
#ifdef USE_FOG
uniform vec3 fogColor;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear;
uniform float fogFar;
#endif

// How much of what lies `depth` ahead of the camera, along its look, the fog hides.
float sceneFogFactor(float depth) {
  #ifdef FOG_EXP2
  return 1.0 - exp(-fogDensity * fogDensity * depth * depth);
  #else
  return smoothstep(fogNear, fogFar, depth);
  #endif
}
#endif

// How far ahead of the camera, along its look, the world point `world` lies.
float sceneFogDepth(vec3 world) {
  return -(viewMatrix * vec4(world, 1.0)).z;
}

// `color`, as written to the target (tone mapped and converted), `depth` ahead of the camera in the
// scene's fog, as three's own materials take it: after <colorspace_fragment>.
vec3 sceneFogged(vec3 color, float depth) {
  #ifdef USE_FOG
  color = mix(color, fogColor, sceneFogFactor(depth));
  #endif
  return color;
}
