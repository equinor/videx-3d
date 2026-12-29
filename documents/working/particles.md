# Particles

How the particles are built and why, what other libraries were weighed, and what is left. The
first use is the subsurface: faint dust that tells which way is up.

> **Status (2026-12-29):** built, `<SubsurfaceParticles>` and `<Particles>`, the `ParticleField`
> behind them, and the `OITRenderPass`'s blend-only materials. No public guide yet: it waits until
> the API has settled.

- [What is wanted](#what-is-wanted)
- [Decided](#decided)
- [Libraries weighed](#libraries-weighed)
- [How it works](#how-it-works)
- [See-through objects](#see-through-objects)
- [Materials of one's own](#materials-of-ones-own)
- [WebGPU](#webgpu)
- [Measured](#measured)
- [Not built](#not-built)

---

## What is wanted

- **Subsurface first:** below the seabed there is nothing to tell up from down by. Soft particles
  rising slowly from the centre of the Earth toward the surface, not in straight lines, as if
  slightly disturbed. Very subtle.
- **A sign of being off track:** denser toward the centre, sparser near the surface. Where they
  thicken one has gone too deep, and the way they drift is the way back.
- **Ash-like:** round, almost see-through, fading with distance.
- **Easy to use, flexible, fast:** shapes, shaders and controls of one's own; good on a mid-level
  laptop.
- **Works with** the `OITRenderPass`, the `Scenery` and the globe, and can move to WebGPU.
- **Later:** perforations, wind as a geographic layer, rain and snow.

## Decided

| | |
|--|--|
| Library or our own | **Our own** ([why](#libraries-weighed)). |
| From the Earth's centre | **Not literally.** It is 6371 km down, where a 32-bit float steps by 0.5 m, and nearly all of the particles would be out of sight. They fill boxes about the camera instead, and rise away from the centre there. |
| Denser with depth | **On purpose, by depth.** What spreads from the centre thins by 0.3% over the first 10 km: not to be seen. 15% of them show from the seabed to 5 km under it, all of them from 25 km (`density`). |
| How strong | **Barely to be seen near the field.** 24 000 of them, 2.5 pixels, opacity 0.12, set by the user in the story (2026-12-29). Tried before: 36 000, 8 pixels, 0.25, with 20% near the field, too strong; 24 000, 6 pixels, 0.2, still so. |
| Size | **By how far the camera looks,** larger near and smaller far off, between 1.5 and 16 pixels. All one size on screen, depth is lost and they look like dust on the lens; all of one real size, they are out of sight at one scale and in the way at another. In metres with an `extent`, for rain. |
| Look | Soft round spots of a neutral grey, each its own size and brightness, their opacity coming and going as if they tumbled. Drawn a few pixels across, the outline of a flake would not be seen; mottled from some 7 pixels on, its middle the least, or it looks like a ring. |
| Distance | They fade out close to the camera and far off: to nothing, not to the fog's colour. Far off only from 0.22 of a box on: most of a box's particles are in its outer part, and a fade from 0.12 left some ten of them to see. |
| Blending | Ordinary, not additive: ash is matter, not a glow. |
| Mantle | From 25 km down, where the density no longer tells how deep one is, they take on an ember orange and grow more solid (0.12 to 0.6), whole at 2900 km, where the core begins (`mantle`). As much for each doubling of the depth: along the depth itself, 100 km would show 3%. By each one's own depth, so those below glow more. To be tuned with an opt-in floor or core. |
| When they show | With a `Scenery`, while the camera is under the seabed (`everywhere` for always). Without one, always. |

## Libraries weighed

2026-12-29. All are MIT. Read, not run: their manifests, documentation and some of their source.

| Library | WebGPU | Why not |
|--|--|--|
| [three.quarks](https://github.com/Alchemist0823/three.quarks) 0.18.0 | an entry of its own, on TSL | The best of them, and maintained. Simulated on the CPU, and uploaded every frame. Its soft particles read a linear depth buffer (the logarithmic branch is commented out). Its sprites place themselves from an attribute of their own and hand out no view position, so [`makeOitCompatible`](../oit-guide.md) would take a wrong depth for them. Needs three 0.182; the library allows 0.179. |
| [Three-VFX](https://github.com/mustache-dev/Three-VFX) (`r3f-vfx` 0.6.0) | WebGPU only | Imports `three/webgpu`: not for a `WebGLRenderer`. React 19 only. Last pushed in February 2026. |
| [@newkrok/three-particles](https://github.com/NewKrok/three-particles) 3.0.0 | compute shaders | Its peer range, `^0.182.0`, leaves out three 0.183. Without WebGPU it is simulated on the CPU. |
| [three-nebula](https://github.com/creativelifeform/three-nebula) 13.3.0 | an entry of its own | Simulated on the CPU. |

None knows of a scene the size of the Earth: what is about the camera, exact far from the origin,
at any scale, is ours to do either way. What they do better is authored effects (bursts, trails,
sub-emitters, an editor): three.quarks is worth another look if those are wanted.

## How it works

`ParticleField` (`sdk/particles/particle-field.ts`) sets a few uniforms a frame;
`shaderLib/particles.glsl` works out each particle in the vertex shader from its instance, a seed
of four numbers and those uniforms. **Nothing is simulated or kept:** where a particle is follows
from the time alone. So the CPU's work does not grow with their number, nothing is uploaded, and
there is nothing to warm up.

- **Boxes about the camera.** A box stands still in the world as the camera moves through it, and
  wraps: what leaves at one side comes in at the other. A particle has faded out by the time it
  is half a box away, so the wrap does not show. The field keeps where the camera is in its boxes
  in 64-bit floats and hands the shader only the rest, so positions are about the camera and
  exact anywhere on the Earth.
- **Any scale.** Three boxes, one inside the other, each twice the next, their edges powers of
  two: the middle one two to four times as large as the camera looks far (the distance to its
  controls' target). Zooming out, the smallest fades out as a new largest fades in, in its slot;
  the two between them keep their particles. A jump in distance is followed over 0.2 s.
- **Up** is away from the globe's centre at the camera. As the camera moves over the Earth, the
  boxes' axes turn by the least rotation from one up to the next; the camera's step is taken
  along the ground halfway between the two, and in height by how far it is from the centre.
  Paths meet at the centre (`1 + height / radius`), and what is level curves down
  (`d² / 2R`). The boxes stay within a tenth of the way to the centre.
- **A `World`'s new frame** gives the camera other coordinates, not another place: the field then
  keeps its axes as the camera sees them, and takes no step.
- **Speeds of their own.** The rise is kept in boxes, and starts over at 8: each particle's speed
  is 5 to 11 eighths of it, so each is back where it began by then. Kept that small, it stays exact
  however long it runs.
- **The disturbance** is three waves, each moving the particles across the way it runs: they never
  bunch up. A whole number of waves fits the box, so nothing shows where it wraps. Neighbours move
  together, as in a current. `disturbance` is how far they stray sideways per metre they rise.
- **Density.** Each particle has a place in an order, and shows where the density is over it: as it
  rises into where it is sparser, it fades out. The field works out how dense the deepest of its
  boxes gets, and draws no more instances than that.
- **The mantle** is the dust's own look, not the field's: `particlePlace` hands out how deep each
  particle is, and the dust's shaders mix in the colour and the opacity by it. A `ShaderMaterial` of
  one's own can do the same.
- **Small ones:** under 1.5 pixels across they are drawn at that and as much fainter as their area
  is smaller, or they would flicker as they cross the pixels.

⚠️ One camera at a time, and a perspective one: the field is about the camera it was last set for.

## See-through objects

An `OITRenderPass` draws a pixel's nearest see-through layer exactly and blends the rest together.
A speck of dust in front of a surface would be that nearest layer, and the surface behind it would
drop into the rest: it would change look around every speck.

So the particles are **blend-only** (`OitMaterialOptions.blendOnly`): left out of the min-depth
pass. `oit.glsl` takes everything up to the nearest depth for the front, so a speck in front of the
nearest surface is blended with it, by how solid each is, and one behind it with the rest. Pixels
with nothing but specks are blended among themselves. No change to the shader was needed, and they
are drawn once a frame, not twice.

`LAYERS.EMISSIVE`, which `Perforations` use, was the other way: drawn before all see-through
objects, so that a surface *behind* a particle dims it too.

The pass takes a material at full opacity for solid: `applyParticles` sets one at 1 to 0.999.

**The same opacity in both.** The canvas blends its own (sRGB) colours, a pipeline's buffer linear
light, where something faint over the dark counts for some three times as much. The dust's own
shader brings its opacity down there (to the power 1.7), so `opacity` looks alike with and without
a pipeline. A material of one's own is left as it is, as all others are.

## Materials of one's own

`applyParticles(material, field)`, as [`applyGlobe`](./world.md) does, patches what three projects:
any mesh material of three.js draws the particles, with a texture, lit, in any shape. A solid one
cannot fade, so its particles shrink away instead.
`<Particles material={…} geometry={…}>` does it, and makes it blend-only.

A `ShaderMaterial` that calls `particlePlace()` itself is given the functions and left to it; it
gets each particle's size on screen and four random numbers to vary its look by.

## WebGPU

- **Instanced squares, not `Points`:** WebGPU draws points a pixel across only.
- **No GPU simulation tied to WebGL:** no ping-pong textures, no transform feedback.
- **The shader's functions** take what they need as arguments; `particlePlace` alone reads
  uniforms, attributes and `gl_InstanceID` (TSL's `instanceIndex`).
- What is bound to WebGL is what all of the library is: GLSL chunks and `onBeforeCompile`.

TSL now, for both renderers, is not an option. three 0.183, which we have, has no way to draw node
materials with a `WebGLRenderer`. 0.188 has one (`WebGLNodesHandler`, in its examples), without
multiple render targets, which the `OITRenderPass` draws its merged front layer into.

## Measured

2026-12-29, RTX A1000 laptop GPU, 1631 × 1264 at 1, the `SubsurfaceParticles` story, 90 frames a
number (`videx3d.profile`, the particles' draw by itself). Taken with the defaults before the last ones:
36 000 particles, 8 pixels, 20% near the field. Today's are fewer and smaller.

| View | Drawn | GPU |
|--|--|--|
| Among the wells, 10 km off | 36 000 | 0.04 ms |
| 200 m from a well | 7 200 | 0.01 ms |
| The field from 88 km, 20 km down | 36 000 | 0.07 ms |
| 30 km down, all of them showing | 36 000 | 0.12 ms |
| the same | 12 000 / 60 000 | 0.04 / 0.19 ms |
| 30 km down, `OITRenderPass` | 36 000, one draw | 0.14 ms |

On the CPU, 0.1 ms with the draw call and the timer's own work. ⚠️ Not measured on an integrated
GPU yet. In a scene with nothing else see-through, they turn on the `OITRenderPass`'s see-through
passes (a clear, their draw and the fullscreen composite).

- **Where they are:** 223 of 223 particles checked were on the pixel the maths of the tests puts
  them at: 30 km under the field, after moving and turning, and thousands of kilometres into the
  Earth.
- **Blend-only:** over three see-through boxes inside each other, specks as the nearest layer
  shifted the boxes' colours (+13 red, −11 blue on average) over 8711 pixels; blend-only they
  changed 847 pixels by an even grey (+5 to +7).
- **Smoothing of edges:** with every mode of `antialias` they keep their brightness. With `'taa'` and
  `'temporal'` they are a little softer, and drawn out some pixels along their way.
- **With and without a pipeline:** their brightness adds up to the same within 3% (3.3 times
  before the opacity was brought down).

## Not built

- **Emitters that stay in a place** (perforations): the same formula, about an origin in place of
  the camera, each particle with a life of its own. `Perforations` draw cones today.
- **Rain and snow:** `<Particles extent={200} speed={-9}>` gives drops in a box about the camera
  (the `Rain` story). Missing: streaks along their way (stretched in the vertex shader), driven by
  the wind, the weather's amount, and nothing under a roof or in the sea.
- **Wind as a geographic layer:** traced through a field of values. With short lives it needs no
  state either: each particle followed from where it starts, along the field as it is now, in the
  vertex shader, and its trail as a ribbon the same way. The `Weather`'s wind has one direction
  everywhere, so it will not do; the clouds' over the whole Earth will (`cloud-map-flow.glsl`: a cube
  map some 80 km a texel, about the weather systems). It would need a map of its own, speeds in
  m/s, and a turn toward the lows as at the surface.
- **The seabed's shape:** they fade out under the sea's `depth`, flat. The scene's `GroundMap` has
  the relief's height in a shader (`ground-map.glsl`), for where it is far from that.
- **Fading where they meet solid objects:** not to be seen at a few pixels across. Needed for
  large, soft ones (smoke), from the opaque depth.
