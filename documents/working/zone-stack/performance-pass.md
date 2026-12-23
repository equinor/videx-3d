# Zone stack performance pass (working document)

Open. It started on 2026-12-18 from stutter while turning in fly mode low over the field. Two fixes
are done; the rest is left for a full performance pass over the zone stack and what draws with it.

## How it was measured

- **Story:** Examples / Field model, with scenery (`examples-field-model--with-scenery`), args
  `section:!true;sectionMode:target;stats:!true`, everything else at its default. The demo column:
  one zone, 20,878 triangles, 12 filled intervals, 357 section index cells.
- **Viewport:** the shared debug Chrome, canvas 1860 × 1265 at DPR 1.
- **Pose:** camera at scene (8995, 72.7, 8994), 75 m over the sea above the field, looking level
  (polar 89.7°) toward (8110, 67.9, 8529).
- **Turns:** 360° in place over that pose's map point, 480 frames driven from
  `requestAnimationFrame` with `camera.lookAt({ …, transition: false })`, at 5 m, −40 m (in the
  water; the seabed is at −91 m), −300 m (under the seabed) and 60 km (the control). Each turn
  starts after 2 s at its height and is profiled with CDP (`Profiler`, 200 µs sampling).

## Done

### 1. The ground handed to the column (`3809d08d`)

`DataTileGround` (`components/Scenery/data-tile-ground.ts`) rebuilt on the main thread whenever
the drawn ground over the column changed. Turning low changes it constantly: squares leaving the
view were baked again at their finest mesh, squares coming into view at their drawn mesh, and
every square the latest build did not use was dropped. The bake now fills nodes per triangle
instead of looking up a triangle per node (3–9× faster), baked squares keep their layer until it
is needed (least recently used first), and out of view a tile reuses the mesh it was drawn with.

| per 360° turn                    | longest ground update | worst frame | frames > 50 ms |
| -------------------------------- | --------------------- | ----------- | -------------- |
| before                           | 248–379 ms            | 335–505 ms  | 8–76           |
| after, first turn on a new page  | 4–36 ms               | 132–189 ms  | 36–295         |
| after, turning again             | ≤ 3 ms (none baked)   | 36–160 ms   | 0–4            |

### 2. The section cut (`89c4e091`)

In `target` (and `camera`) mode the plane follows the camera, so every frame it turns or moves
cuts all the faces again on the main thread (`useZoneSection` → `sectionStackInterval`). Each
prism is now tested before it is set up, and a vertical plane cuts a crossed prism in a quad from
the two footprint edges it crosses, with the same output to the bit. Timed in the page on the
live column, old and new alternating: **4.3 → 2.6 ms per rebuild** (12 faces, 3,432 triangles).
See [cutting-and-water.md](./cutting-and-water.md), "Making it affordable", item 4.

## Open, by measured cost

From the turn in the water on a freshly loaded page (25.4 s of main thread sampled over 480
frames, a mean frame of 53 ms):

1. **Relief tile selection while tiles stream in** — not the zone stack, but the largest steady
   cost: `GeoRelief`'s frame took 7.6 s (`data-tiles-view` read/select/draw 3.3–3.5 s, the
   selection's `choose` 3.0 s, skirts 0.6 s). Tile uploads (`texSubImage3D`, `put` in
   `scenery-relief-tiles.ts`) are behind the remaining 100–190 ms frames, at the same headings
   (about 90°) turn after turn.
2. **Wave bakes** — the column's own sea (`useStackSea` → `renderWaves`) and the Scenery's
   (`bakeWaves`): about 2.6 s per turn in the water, mostly the main thread waiting inside WebGL
   calls (GPU-bound). To check: whether both need baking every frame while the Scenery's sea draws
   the water over the column (`onStage.water`).
3. **The section cut** — 2.6 ms per rebuild, every other frame or so while turning:
   - about half of it is building crossed prisms' polygons (`emitCut`: centroid, four `atan2`,
     insertion sort, six vertices of ten floats);
   - the per-triangle footprint test is repeated for each of the 12 faces, though for a vertical
     plane it is the same for all: one pass per plane, then per face only the crossed triangles
     (needs an API change: several intervals in one call, or a crossing list as an option);
   - the two ideas already in [cutting-and-water.md](./cutting-and-water.md): rate-limit a moving
     plane, and cut only what is in view for a camera-locked plane.

## Method notes

- **Wait for the Scenery** before timing anything: a visible mesh whose material is
  `scenery-sky`, `-void`, `-sea`, `-water` or `-surface`, then `videx3d.ready()`. Earlier frames
  include program compiles (one was 1.3 s).
- **Compare old and new alternating in the page, on the live data:** bundle the committed version
  (`git show HEAD:<file>`) with esbuild as an IIFE, evaluate it in the preview frame's context,
  time both on the same objects and take the median of rounds. The first rounds run cold: the
  same cut measured 9 ms cold and 4.3 ms warm.
- **Confirm a profile hotspot before acting on it.** Chrome's profile credited `intervalHeights`
  with about 1 s of self time while its cache was full (checked on the live objects); the time was
  `sectionStackInterval`'s own loop.
- **Live objects:** CDP `Runtime.queryObjects` with `Object.prototype` evaluated in the preview
  iframe's own execution context (from the manager page it finds nothing), then filter by shape
  in a `Runtime.callFunctionOn` on the result.
- **Per-call cost from a `.cpuprofile`:** join the consecutive samples with the function in their
  stack, bridging a few GC or `(program)` samples. A GPU wait shows as `(program)`, not idle, so
  "long runs" between idle samples can span several frames.
- **Controls:** the same turns with `section: false`, and at 60 km.
- **Node:** `tests/relief-demo-harness.ts` builds real demo tiles (bundled, it needs `__dirname`
  defined); a synthetic field-sized stack like `field()` in `tests/surface-section.test.ts`,
  scaled up, times the cut; for an A/B, import a copy of `HEAD`'s file next to the current one in
  the same process.
