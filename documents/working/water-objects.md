# How objects look in the water

An open problem, handed over on 2026-12-28 for a fresh start. It holds what is wanted, how the code
works today and what was measured of it. It proposes no solution. The code is as it was: nothing of
this has been changed yet.

## The problem

Objects standing in the sea do not look plausible when seen from above the surface. At a `clarity` of
40 m, a pole reaching from just under the surface down to the seabed can be followed all the way down,
as a gradient toward a darker blue, as if the water were a thin film over it. Its bottom should be
gone. Seen from in the water, objects that fade look plausible; those that do not fade do not.

## What is wanted

From the owner:

- **Two options, and the host app chooses.** Both have their limits, and both should look plausible.
  Not absolute realism: good enough.
  - **Surface:** the water's surface makes the look from above. Nothing else has to be done to an
    object, but the surface cannot know how deep each one lies.
  - **Objects:** each object is tinted by its own depth. Its material has to support it.
- **In surface mode nothing is tinted from any other source.** From above there is only the tint and
  the transparency of the water's surface; from in the water, only the fog. No material does anything
  about the water in its own shader, the library's own included: not the relief and its seabed, not
  the zones, nor any other.
- **In object mode, objects are not visible beyond the distance `clarity` is set to.**
- **The Fresnel effect of the surface affects how visible the objects below it are,** whatever their
  depth.
- **In the water, the two modes fade objects differently:**
  - **Surface:** the scene's fog (`scene.fog`), a single tint, on everything whose material supports it.
  - **Objects:** no scene fog. The water shading patched into the object's material does it.
- **Objects take on a more greenish tint than they do now,** from how the water's optics work.
- **Within a mode, all objects are treated the same:** no object tinted beside one that is not.
- **The views from above and from in the water agree.**
- **It holds for any `clarity`.** It is a slider: the presets are only two values on it, and nothing
  should be tuned to one of them.
- **Performance goes before realism,** on a mid-range laptop.
- **It is a library.** Host apps add objects of their own to the scene. Having to patch every material
  is not very user friendly, so there should be helpers where they are needed.

## How it works today

### From above

- **The surface carries the water in front of everything under it** (`scenerySeaWaterUnder` in
  `scenery-sea.glsl`; `waterBodySurfaceWater` in `water-body.glsl` for a `Water` and a `ZoneStack`). It
  takes the water down to the *seabed* there, whatever lies in between.
- **The view is bent as it enters** (`waterFacing`, `waterPathDown` in `water-fog.glsl`), which makes the
  way through the water shorter than the straight line to what is drawn. Nothing is drawn bent.
- **A pass of its own shifts the colour** (`STAGE_SURFACE_TINT` in `stage-fragment.glsl`,
  `scenerySeaTintUnder`). The surface has one alpha, which cannot fade red, green and blue apart. It
  multiplies what is drawn, before the surface is blended over it.
- **An object with `applyWaterFog` is only dimmed** by the daylight left at its depth. `waterBodyFog`
  stops there when the camera is not in the water.
- **Without a `SceneryStage` there is no surface in front of the objects.** The sea is then part of the
  background, drawn behind everything.

### From in the water

- **There is no surface in the way.** What fades does so in its own material, by its distance through
  the water (`waterBodyFog`, `scenerySeaFog`).
- **These fade by themselves:** the seabed, the zones, a `Water`'s bed and the geographic layers.
- **These do not:** `Trajectory`, `Casings`, the completion tools, `SurfaceMaterial` and three.js's own
  materials, unless given `applyWaterFog`.
- **`Scenery` sets no `scene.fog` for its water.** It uses the scene's shared fog (`SceneFog`) for the
  subsurface only. A `ZoneStack` can fog its own water with it (`interiorFog`, `useMediumFog`), which
  reaches every material that takes three.js's fog.
- **The shared fog is already installed whenever there is a sea,** unless the subsurface's `fog` is
  `false` or the host has set a fog of its own. In the water `Scenery` clears its claim, which puts the
  fog's distances out of reach. The materials are compiled with it by then: giving it a colour and
  distances there only sets uniforms.

### Around the surface

- **The scene is relit as the camera crosses it.** In the water, `Scenery` swaps the environment map and
  the light probe for ones filmed in the water, and dims them by the camera's depth
  (`sceneryWaterDimming`). From above, everything is lit by the light in the air, submerged or not. In
  the demo's daylight, a surface facing any way gets about 39 % of the red, 52 % of the green and 54 %
  of the blue in the water that it gets in the air (worked out from the probes and the sun).
- **The water's own colour is brighter looking level or up than looking down** (`waterGlow`: 1 straight
  down, 3 level, 9 straight up).

## What `clarity` does

`waterExtinctionOf` (`water-optics.ts`) sets the *mean* extinction of red, green and blue to
ln 20 / `clarity`, and shares it out by pure water's absorption (`PURE_WATER_ABSORPTION`: 0.35, 0.06 and
0.015 per metre). Red takes most of it. The share of each colour left:

| `clarity` | After `clarity` metres: red / green / blue | After 75 m: red / green / blue |
| --- | --- | --- |
| 15 m | 0 / 18 / 40 % | 0 / 0 / 1 % |
| 40 m | 0 / 28 / 73 % | 0 / 9 / 55 % |
| 100 m | 0 / 28 / 73 % | 0 / 39 / 79 % |

From about 21 m and up, the three keep the same proportions, so the middle column no longer changes.

## What the code is tuned for

Decided earlier, for reasons that still hold. See [Water](./water.md) and [Scenery](./scenery.md):

- **Shallow coasts:** the seabed takes the water's colour shift, so sand in a few metres of water turns
  green-teal. This is why red goes so much faster than blue.
- **No bare seabed at the waterline:** the water's own colour covers at least half of what lies under
  it, however shallow (`SCENERY_SEA_VEIL`, 0.5).
- **A wet seabed is darker** (`SCENERY_SEA_WET`, 0.7).
- **The stage, the relief and the background meet without a seam.** All three draw the same sea, so a
  change to one has to be made to all of them.
- **Far off, the sea is too deep to see through** from any height (`waterFlatness`).
- **Three seas share the model:** the `Scenery`'s, `Water` and `ZoneStack`.
- **It works in the plain R3F render loop,** without reading the scene's depth, and with
  `OITRenderPass`. In the plain loop each layer is tone mapped and blended in the canvas's own colours,
  not in linear light.

## Related

- **Short dashed lines on the sea far off** still show in places, only where the colour shift's pass
  draws. See [Scenery](./scenery.md), "Mostly fixed (2026-12-28), some left".

## Frame times today

GPU medians, two rounds, at 1629 × 1264 on the development laptop, with a `SceneryStage`, a `clarity` of
40 m and everything loaded:

| View | Surface | Colour shift's pass | Seabed |
| --- | --- | --- | --- |
| Close over a flat seabed | 3.3 ms | 0.4 ms | 1.0 ms |
| Along a coast | 2.0 ms | 0.4 ms | 0.8 ms |
| From 400 km up | 2.7 ms | 0.6 ms | 1.6 ms |

## Seeing it

- **Story:** `SDK/Own meshes in a Scenery`, "In The Water": two rows of poles in 60 m of water, with
  `applyWaterFog` on or off and a `clarity` slider. It has no `SceneryStage`: add one to see the surface
  in front of the poles.
- **From above:** camera at `[60, 60, 120]`, looking at `[60, -20, 0]`.
- **Just over and just under the surface:** camera at `[37, 3, -47]` and `[37, -3, -47]`, looking at
  `[37, -20, -7]`. A low wind keeps the waves and the glitter from hiding the difference.
- **Tests:** `tests/water-optics.test.ts` and `tests/apply-water-fog.test.ts`.
