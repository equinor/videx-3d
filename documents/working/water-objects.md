# How objects look in the water

Two ways to tint what lies in a sea, and the host chooses with one prop, `tintBy`, on every sea: `ScenerySea`,
`Water` and a `ZoneStack`'s `sea`. Built 2026-12-28. For how to use it, see
[Water](../water.md#objects-in-the-water); this page is about how it works.

- **`'surface'`** (default): the sea's surface tints what is under it, and from in the water the scene's fog does. No
  object's shader holds anything about water, the library's own included.
- **`'depth'`**: what lies in the water tints itself, by its own depth, through one shared patch. No fog, and the
  surface only reflects.

## What was wanted

From the owner:

- Both plausible, not realistic: nothing glued on top of the water, nothing out of place beside the rest.
- Surface mode as fast as it can be: no extra pass, no water in any object's shader.
- A change of mode compiles the shaders again. Neither mode's code is in the other's programs.
- In depth mode the water is still lighter near the surface and darker toward the seabed.
- Nothing seen past the `clarity`, and all of it holds for any `clarity`: it is a slider. The two named values
  (*realistic* 15 m, *clear* 750 m) are the stories' only. `WATER_OPTICS_PRESETS` is gone.
- Every place that draws a sea keeps to the same rules.

## What both share

- **The optics** (`water-optics.ts`): the extinction of green leaves 5 % of the light at the `clarity`, red goes 3 times
  and blue 1.35 times as fast (`WATER_EXTINCTION_SHARES`), and the last 5 % is eased away, so nothing is left at the
  `clarity`. One formula at every clarity. Until 2026-12-28 pure water's absorption shared it out: 73 % of the
  blue was left at the clarity, so an object could be followed however deep it went.
- **The light down in the water** (`waterLightFallOf`): lightest under the surface, evenly darker down to the seabed,
  whatever the clarity.
- **The scene's water** (`sceneWaterBody`): one `WaterBody` per scene, written by the sea drawn in it. A `Scenery`'s sea
  holds it (`held`) where there are several.
- **The rules** are in `water-fog.glsl`; `water-body.glsl` (a `Water`, a `ZoneStack`, the patch) and
  `scenery-sea.glsl` (a `Scenery`'s own draws) read them.

## Surface mode

- **From above**, one opacity for the surface and for a block's walls (`waterOverBed`): by the water down to the
  *seabed* there, whatever lies in between, and never under `WATER_SURFACE_VEIL` (0.5), so no bare seabed shows at the
  waterline.
- **From in the water**, the scene's shared fog (`SceneFog`) in the water's colour, ending at the `clarity`. The
  `Scenery`, a `Water` (`WaterFog`) and a `ZoneStack` each claim it while the camera is in their water. A claim takes a
  `share` and fades into the one beneath it, so the seabed's threshold is crossed smoothly.
- **With a cutaway open** the fog is off, as it would hide what the cut shows, and the sea's own parts are fogged
  one by one (`sceneryWallFogged`).

## Depth mode

- **The patch** is `applyWaterTint(material, body)`. It adds `waterBodyTint` to the program only while the body's
  `tintBy` is `'depth'`; otherwise the program and its cache key are the material's own. The body knows its materials
  (weakly) and has them compiled again as the mode changes. The define `WATER_TINT_DEPTH` on the material makes the OIT
  variants follow.
- **What it does** (`waterBodyTintOver`): dims the colour by the daylight left at its depth, then fades it toward the
  water's colour along the part of the view that runs in the water. The same from above, through a wall and from in
  the water, so the views on either side of the surface agree.
- **Who has it:** the library's materials through `useWaterTint` (all but the perforations, which glow and lie deep in
  the rock). The seabeds, the relief and the geographic layers do the same in their own shaders. A host's objects by
  `SceneryInWater` / `addInWater`.
- **The part of the view in the water** is the length between the surface and the seabed, over the water's extent, less
  what a cutaway or a section takes (`waterBodyPath`). What lies below the seabed is tinted by the water over
  the seabed only.
- **A water that does not fill its box** (a polygon's, a turned box's) hands its outline over as a map of the distance
  to its edge (`footprintDistances`, 256², made once a geometry and only in this mode). Eight even steps along the view,
  the distance taken as changing evenly between them, give a smooth share of the line. Before, by the
  box alone, a `ZoneStack`'s walls had a triangle of water on them.
- **The surface only reflects,** so something has to be behind what lies in the water: the seabed, the far walls of a
  block (its near walls are not drawn), or for a sea with neither, `WaterBackdrop`.
- **A zone** says itself where water stands over it (`WATER_BODY_STANDS`): not over a cap's underside, nor past a
  fence that takes the water.

## Objects outside the stage

A `Scenery`'s sea without a `SceneryStage`, or past it, is a background: nothing can be behind it. An object
under it would show on top of the water in either mode, so a `Scenery` hides what is in a `SceneryInWater` while it
lies wholly under the sea, or past the horizon, where no stage draws the sea in front of it (`inWaterShows`).

## Limits

- Surface mode: with a cutaway open and the camera at water level, a host's objects in the water beyond the cut have
  no fog.
- Depth mode: a **fence** that takes a `ZoneStack`'s sea is followed by the zones only. A host's object past the fence
  is tinted as if the water were there. A section plane is followed by all.
- Depth mode: an outline is followed to about a fifth of a percent of its size. A narrow strip of water, or of land
  between two waters, can be stepped over by a long view.
- Objects are slightly brighter in the OIT pipeline than in the default one, in both modes: it blends in linear light.
- Nothing is refracted: things are seen where they lie.

## Measured

**The fade, in depth mode** (2026-12-28, the camera and a test ball both 25 m down): the ball's colour against the water's
beside it, the largest difference of a channel out of 255. The same at a `clarity` of 40 and of 100 m:

| Distance, share of the `clarity` | 0.1 | 0.25 | 0.5 | 0.75 | 1 |
| --- | --- | --- | --- | --- | --- |
| Difference | 73 | 17–20 | 6 | 2 | 0 |

From just over and just under the surface, at a `clarity` of 40 m, a ball 20 m down is (18, 66, 62) and (17, 66, 61). Nearer the
surface they differ by what the surface reflects.

**Frame times** (2026-12-28, development laptop, 1629 × 1264, "Objects in water", `clarity` 40 m, three rounds taken in turn,
median GPU ms):

| View | `'surface'` | `'depth'` |
| --- | --- | --- |
| From above | 5.1 | 5.4 |
| Just over the surface | 4.7 | 5.1 |
| Just under the surface | 4.6 | 4.9 |
| Deep in the water | 3.7 | 4.9 |

The rounds differ by up to 1.9 ms in one view, as the GPU's clock moves: only the deep view's difference is clear of it.
The main thread's time is the same within that noise.

## Seeing it

- **Both modes:** `Components/Scenery/Objects in water`, with `tintBy`, a `clarity` slider, the container on or off, and
  views from above, just over, just under and deep.
- **A material of a host's own:** `SDK/Own meshes in a Scenery`, "In The Water", by each helper or by none.
- **Water with an outline:** `Components/Water/Water` "Polygon" and `Components/Zones/ZoneStack` "Sea", with `tintBy`.
- **Tests:** `tests/water-optics.test.ts`, `tests/apply-water-tint.test.ts`, `tests/scenery-in-water.test.ts` and, for the
  outline, `tests/water-polygon-coverage.test.ts`.
