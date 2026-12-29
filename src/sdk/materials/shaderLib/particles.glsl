// Particles about the camera, each placed by a formula of its seed and the time: nothing is
// simulated or kept (ParticleField, sdk/particles/particle-field.ts, sets the uniforms). For the
// vertex shader of an instanced draw, an instance a particle; include after <common>.
//
// They fill up to three boxes about the camera, one inside the other, each twice as large as the
// next. A box stands still in the world as the camera moves through it, and wraps: what leaves
// at one side comes in at the other, faded out by then.
//
// The functions take what they need as arguments, uniforms and attributes read in particlePlace
// alone, so they carry over to another shading language as they are.
#ifndef PARTICLES_GLSL
#define PARTICLES_GLSL

// Where the camera was, in the world, as the field was set. Taken from `cameraPosition`, which is
// rounded the same way, it leaves nothing: positions are about the camera, never the world's.
uniform vec3 uParticleOrigin;
// The field's axes in the world: up (y) away from the Earth's centre at the camera.
uniform mat3 uParticleBasis;
// Per box: the camera's place in it, as shares of it (xyz), and its edge in metres (w).
uniform vec4 uParticleBoxes[3];
// How much of each box shows (xyz), and how many there are (w).
uniform vec4 uParticleShares;
// x how far they have risen, in boxes (it starts over at 8), y the disturbance's turn (0 to 1),
// z how far they stray sideways per rise, w how much they flicker.
uniform vec4 uParticleFlow;
// x the flicker's turn (0 to 1), y the particles in a box, z one over the camera's distance to the
// Earth's centre (0: flat).
uniform vec4 uParticleState;
// x their size as a share of the box, y the view's height in pixels, z and w the least and the
// most they are drawn across, in pixels.
uniform vec4 uParticleSize;
// x how far the camera is under the top (the sea's level where depth does not count), y how far
// under it they fade in, z the share of them shown from there on, w 1 where depth counts at all.
uniform vec4 uParticleDepth;
// From which depth on they grow denser, and where all of them show.
uniform vec2 uParticleDenser;

// Its place in the box (xyz) and a number of its own (w), all 0 to 1.
attribute vec4 particleSeed;

#define PARTICLE_TAU 6.283185307179586

struct Particle {
  // Its middle, in view space.
  vec3 view;
  // How large it is, in metres, and in pixels on screen.
  float size;
  float pixels;
  // 0 (not drawn) to 1.
  float opacity;
  // How deep it is, in metres under the top.
  float depth;
  // Numbers of its own, 0 to 1, to vary its look by.
  vec4 random;
};

// How far aside a particle at `at` in the box (0 to 1) is moved, in boxes: three waves, each moving
// it across the way it runs, so they never bunch up. Whole waves fit the box, so nothing
// shows where it wraps, and neighbours move together. Its path then strays sideways by about 1
// (r.m.s.) for each unit it rises. `turn` (0 to 1, over and over) moves the waves on.
vec3 particleDisturbance(vec3 at, float turn) {
  float a = sin(PARTICLE_TAU * (dot(at, vec3(2.0, 3.0, 1.0)) + turn));
  float b = sin(PARTICLE_TAU * (dot(at, vec3(-1.0, 2.0, 2.0)) - turn + 0.37));
  float c = sin(PARTICLE_TAU * (dot(at, vec3(1.0, 4.0, -3.0)) + 2.0 * turn + 0.71));
  vec2 aside = a * vec2(1.0, -2.0) / (2.2360680 * 3.0) + b * vec2(2.0, 1.0) / (2.2360680 * 2.0) + c * vec2(3.0, 1.0) / (3.1622777 * 4.0);
  aside *= 0.8164966 / PARTICLE_TAU;
  return vec3(aside.x, 0.0, aside.y);
}

// The share of the particles shown `depth` metres under the top: `sparse` down to `denser.x`, all
// of them from `denser.y` on. Twin of particleDensityAt.
float particleDensity(float depth, float sparse, vec2 denser) {
  return mix(sparse, 1.0, smoothstep(denser.x, denser.y, depth));
}

// How much a particle shows by its distance from the camera, as a share of its box: from `near`,
// where it would fill the view, to where the box ends (`far`).
float particleReach(float near, float far) {
  return smoothstep(0.02, 0.07, near) * (1.0 - smoothstep(0.22, 0.49, far));
}

// This instance's particle.
Particle particlePlace() {
  Particle particle;
  int boxes = int(uParticleShares.w);
  int box = gl_InstanceID % boxes;
  vec4 around = uParticleBoxes[box];
  particle.random = fract(particleSeed.w * vec4(1.0, 61.7, 317.3, 911.9));

  // It rises at a speed of its own: in eighths, so all are back where they began at 8.
  float rise = uParticleFlow.x * floor(5.0 + 7.0 * particle.random.x) / 8.0;
  vec3 place = fract(vec3(particleSeed.x, particleSeed.y + rise, particleSeed.z));
  vec3 off = fract(place - around.xyz + 0.5) - 0.5;
  // Its distance before it is moved aside: gone where it wraps, however far that takes it.
  float far = length(off);
  off += uParticleFlow.z * particleDisturbance(place, uParticleFlow.y);

  // Its height over the camera, and with it the depth, before the Earth bends it: paths meet at
  // the centre, and what is level curves down.
  float inverseRadius = uParticleState.z;
  vec3 at = off * around.w;
  float depth = uParticleDepth.x - at.y;
  particle.depth = depth;
  at.xz *= max(1.0 + at.y * inverseRadius, 0.0);
  at.y -= 0.5 * dot(at.xz, at.xz) * inverseRadius;
  particle.view = mat3(viewMatrix) * (uParticleBasis * at + (uParticleOrigin - cameraPosition));

  particle.opacity = uParticleShares[box] * particleReach(length(off), far);
  if(uParticleDepth.w > 0.5) {
    float density = particleDensity(depth, uParticleDepth.z, uParticleDenser);
    float order = (float(gl_InstanceID / boxes) + 0.5) / uParticleState.y;
    particle.opacity *= clamp((density - order) / (0.2 * density + 1e-6), 0.0, 1.0) * smoothstep(0.0, uParticleDepth.y, depth);
  }
  float flicker = sin(PARTICLE_TAU * (uParticleState.x * floor(1.0 + 3.0 * particle.random.z) + particle.random.w));
  particle.opacity *= 1.0 - uParticleFlow.w * (0.5 + 0.5 * flicker);

  // Behind the camera: nothing to draw.
  bool perspective = projectionMatrix[2][3] == -1.0;
  if(perspective && particle.view.z > 0.0)
    particle.opacity = 0.0;
  float perMetre = 0.5 * uParticleSize.y * projectionMatrix[1][1] / (perspective ? max(-particle.view.z, 1e-6) : 1.0);
  particle.size = uParticleSize.x * around.w * mix(0.6, 1.5, particle.random.y);
  float across = particle.size * perMetre;
  particle.pixels = clamp(across, uParticleSize.z, uParticleSize.w);
  // Too small to draw: as large as the least, and as much fainter.
  float thin = min(across / particle.pixels, 1.0);
  particle.opacity *= thin * thin;
  particle.size *= particle.pixels / max(across, 1e-12);
  return particle;
}

// `clip`, a corner of `particle`'s, or a place outside the view where it does not show: then no
// pixel is shaded for it.
vec4 particleClip(Particle particle, vec4 clip) {
  return particle.opacity > 0.001 ? clip : vec4(0.0, 0.0, -2.0, 1.0);
}

#endif
