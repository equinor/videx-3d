---
name: videx-3d-storybook-inspection
description: 'Drive the videx-3d Storybook scene from a browser session — set an exact camera pose, change controls without reloading, wait for the scene to be built, and locate wellbores in scene coordinates. Use when visually inspecting or debugging any 3D story (fence/column cuts, surfaces, casings, rendering passes), when a screenshot is needed at a repeatable viewpoint, or when a story fails to render.'
---

# Inspecting videx-3d stories in the browser

Storybook publishes `window.videx3d` (Storybook only — the library has no globals).
Everything below runs inside `page.evaluate`.

⚠️ Do not write TypeScript in `page.evaluate` — the snippet is evaluated as plain
JS and `x as T` is a syntax error.

## Recipe

```js
// 1. wait for the handle, then for the scene to actually be built
for (let i = 0; i < 80 && !window.videx3d; i++)
  await new Promise(r => setTimeout(r, 250));
await window.videx3d.ready();            // ~6 s; NEVER use a fixed sleep

// 2. change controls in place — a reload costs ~25 s, this costs ~0.3 s
await window.videx3d.setArgs({ fenceSide: -1, fenceWidth: 0 });

// 3. ask where things are instead of hard-coding coordinates
const { head, td, deepest } =
  await window.videx3d.locate('wellbore', '<wellbore id>');

// 4. set an exact, repeatable pose
await window.videx3d.camera.orbit({
  azimuth: 90, polar: 2, distance: 700, target: head, transition: false,
});
```

Then `screenshot_page`.

## API

| call | what it gives |
| --- | --- |
| `ready({stableFrames, timeout, minMeshes})` | resolves when the scene graph stops growing |
| `setArgs(args)` / `getArgs()` | story controls, no reload |
| `locate(kind, id)` | scene-frame `{head, td, deepest}`; `kind` is `'wellbore'` |
| `bounds()` | `{min, max, center, size}` of everything in the scene |
| `camera.orbit({azimuth, polar, distance, target, transition})` | spherical pose, **degrees and metres** |
| `camera.lookAt({position, target, transition})` | explicit pose |
| `camera.frame(box, {azimuth, polar, padding})` | fit a box to the view |
| `camera.pose()` | current pose, in the form `orbit` takes — paste it back to return |
| `camera.settled()` | resolves when the controls stop moving |
| `profile({frames, warmup, groups, timeout})` | frame GPU ms (timer query) and main-thread ms as median/p90, bake frames apart; with `groups` (`{ name: object => boolean }`) a second pass times those objects' draws |
| `globe.orbit({at: [x, z], height, azimuth, polar, distance, transition})` | `camera.orbit` about the point `height` over the sea at map X/Z, its angles about the globe's up there (a story with a `Scenery`) |
| `globe.place(x, z, height)` / `globe.foot(p)` / `globe.altitude(p)` / `globe.up(p)` | the sky's globe in plain arrays: a point over the sea, the map point under `p`, its height over the sea, up there; `null` without a `Scenery` |
| `seamAudit.census()` / `frame({hide, at})` / `owners({tolerance})` | seams in the next frame, without looking: see [Seam audit](#seam-audit) |

⚠️ Under a `Scenery` far from the field (beyond its stage), **scene Y is not altitude**: the
sea lies on a globe, 3 km below Y = 0 at 200 km. Pose there with `globe.orbit` or
`globe.place`, never with a hard-coded Y. Scenery stories with a `SceneryDebugPanel` have buttons
for the same.

`profile` needs the tab in front and the user's hands off (ask first), and no other GPU
timer open (`OITRenderPass.profile`). Hide-and-compare a draw with `object.layers.set(30)`
to tell whether it shows at all.

⚠️ On an integrated GPU at 60 fps a lighter frame lowers the GPU clock, so a saving shows
partly as OTHER draws getting slower (background −1.6 ms, column draws +0.7 ms, frame
unchanged). Interleave A/B/A, watch an unchanged group as the clock check, and judge a
change by its own group as well as the frame.

Conventions: **azimuth** is measured from +X toward +Z; **polar** is 0 straight
down, 90 at the horizon, 180 straight up. `transition: false` lands exactly and
in one frame — always use it before a screenshot.

`locate` is registered per story (see `useVidex3dLocate`), so it is only present
on stories that opt in. It resolves through the scene's own `utmToArea`, so its
answer is in the frame the scene is actually in — prefer it over deriving
coordinates yourself.

## Judging geometry — learned the hard way

- ⭐⭐ **For anything defined in plan (a vertical fence, an outline, a footprint),
  look straight down**: `orbit({ polar: 2, ... })`. A perspective view at a
  grazing angle repeatedly reads as a defect that is not there. Three wrong
  diagnoses in one session came from this; the top-down shot settled it in one.
- ⭐ To disambiguate a shape, **orbit around a fixed `target`** and take two or
  three bearings. Keeping the target fixed is what makes the frames comparable.
- ⚠️ Surface colour depends heavily on angle, because you may be seeing an
  interior layer through a cut. Do not identify a surface by its colour alone.
- Turn distracting geometry off while debugging: the sea's water in particular
  (`sea: false` in the field model) hides the seabed entirely.
- Zoom in further than feels necessary. Misalignments of a metre or two are
  invisible at 300 m and obvious at 60 m.

## Gotchas

- ⚠️⚠️ The canvas decorator can load an HDR environment from
  `raw.githubusercontent.com`. If that 429s or the machine is offline, the fetch
  throws inside `<Canvas>` and **every 3D story is replaced by an error
  boundary**. Symptom: no `<canvas>` element and a `Could not load
  studio_small_03_1k.hdr` page error. Disable the `Environment` to proceed.
- Storybook URL args: `?id=<story>&viewMode=story&args=key:value;key2:value2`,
  booleans as `!true` / `!false`, `#` in colours as `%23`. Prefer `setArgs` over
  URL args once the page is up.
- Story ids used here: `examples-field-model--default` (the zone stack on the demo field;
  `--with-scenery` under a sky), `debug-scenery-stage--default` (a stage of any size with every
  option and debug view; dev Storybook only), `debug-scenery-relief-tiles--default` (the relief's
  tiles under a `Scenery`: `tileDebug` tile and layer views, `tileStats`, the debug panel's places;
  `--short-far-plane`, `--earth`; dev Storybook only), `components-scenery-relief--default`,
  `debug-scenery-cloud-bench--default` (the 3D clouds alone, fixed 1280 × 720 at 1; time them
  with `window.videx3d.cloudBench`: `pass`, `frames`, `count`, `ab` — documents/working/clouds.md,
  "Measuring"), `debug-water-sea-bench--default` / `--stand-alone-ocean` (the Scenery's sea or
  the stand-alone `Water`, fixed 1920 × 1080 at 1; time each sea draw with
  `window.videx3d.seaBench`: `frames`, `tour`, `ab` — documents/working/water.md, "Measuring"). ⚠️ The
  sea's wave bake (`WaterMaterial.renderWaves`) draws outside the scene: no draw group times it,
  only `frame` holds it — judge a sea change by the frame too.
- ⚠️ GPU A/B on the Iris Xe: the clock jumps between plateaus (one march 11→52 ms) and a program
  just compiled runs ~2× slow for seconds. Judge only interleaved per-round ratios with a no-op
  control, new programs drawn untimed ~3 s first (`cloudBench.ab` does both).
- ⚠️ `camera.settled()` never resolves with the camera in the water (the stage debug story at −30 m): a
  script awaiting it hangs. After `transition: false` the pose has landed; wait two
  animation frames instead.
- To wait for a `Scenery` to finish compiling (after an arg that recompiles, say), poll
  `videx3d.scene` until a mesh with one of the background's layers' materials is visible
  (`scenery-sky`, `-void`, `-sea`, `-water`, `-surface`): none is drawn while it compiles.

## Measuring instead of looking

Numeric harnesses under `tests/` can load the real demo data
(`public/data/wellbore-headers.json`, `position-logs.json` — objects keyed by id).

⚠️ Vitest 4 swallows `console.log` from **passing** tests. Run
`npx vitest run <file> --disable-console-intercept`, or a working harness looks
like a broken one.

⚠️ Restrict any error metric to the region that is actually **drawn**. A large
value measured outside the footprint means nothing, and reporting one as a cause
has wasted whole sessions here.

### Memory across story switches

Switch stories inside one preview page, as the manager does, rather than reloading:
`__STORYBOOK_ADDONS_CHANNEL__.emit('setCurrentStory', { storyId, viewMode: 'story' })` and
wait for its `storyRendered`. Then count what is still alive after a forced GC (CDP
`HeapProfiler.collectGarbage`, then `Runtime.queryObjects` on a prototype — the renderer's,
taken from any mesh's `onBeforeRender`). With nothing leaking, one `WebGLRenderer` stays;
find what holds the others from a heap snapshot's retainer paths.

- ⚠️ A Playwright `waitForFunction` whose predicate returns an object (`() =>
  window.videx3d && window.videx3d.scene`) hands back a handle that keeps it — and through
  a scene its whole renderer — alive: every story looked leaked. Return a boolean (`!!(…)`).
- Story switches leaked about 25 MB each through React Refresh until `guardReactRefresh`
  (`src/storybook/debug/react-refresh-guard.ts`, called from `.storybook/preview.tsx`).
- A texture kept for the page (the colour ramps) kept every renderer that drew with it alive,
  through three's per-renderer `dispose` listener: such a texture goes through `shareTexture`,
  and what binds it registers its renderer (`watchSharedTextures`, `drawsSharedTextures`,
  `useSharedTextures`), so it is disposed — and uploaded again where still drawn — as a
  renderer loses its context.

### Seam audit

Bleed-through, gaps and seam lines are measured with `window.videx3d.seamAudit`
(`src/storybook/debug/seam-audit.ts`), every draw sorted into a group (`seamGroupOf`: the
sky's layers, the stage, the relief's tiles from above and below, the overview, the
column, wellbores …). It reads the drawing buffer in an R3F after-effect, the default
pipeline only (an OIT pipeline's output pass covers every pixel).

- `census()`: objects per group, and a few of those left in `other`, to refine the grouping.
- `frame({ hide, at })`: one frame, the groups in `hide` left out, the scene's own
  background colour too. `gaps.none` counts pixels nothing drew (alpha 0: the canvas is
  cleared each frame); `lines` 1–2 px lines unlike the pixels two away on both sides, which
  are alike (relative to their brightness, so a dark line on the subsurface's dark lid counts);
  `samples` the RGBA at the `at` pixels (rows from the top).
- `owners()`: the whole frame, then each group present drawn alone, matched by colour.
  Per group: pixels it covers, where it alone is what shows (`seen`) and where others
  drawn alike show the same (`alike`, never counted as bleed); `bleed` counts a background
  group seen where solid ground draws and does not match. Animated draws (waves, clouds)
  give `mixed` pixels.

⚠️ Hiding is by `object.layers.set(30)`: the `Scenery` sets `.visible` itself each frame.
To find what a pixel is, swap a draw's `fragmentShader` for one that writes what it knows
(its height against the camera's, its distance) into the colour, sample it with
`frame({ at })`, then restore it; that told the subsurface lid's dashed line apart from the tiles'
edges in one run (tiles.md, "Below the horizon").

## Frame-time tour (performance)

A zoom from above is not a test: it never takes the camera through the block. Run
all four phases, 300 frames each, driving the camera from `requestAnimationFrame`
with `camera.orbit({ ..., transition: false })`:

| phase | target | pose at `s` = 0 → 1 |
| --- | --- | --- |
| zoom above | `bounds().center` | azimuth `40 + 30s`, polar 50, distance `4000 + 41000·sin(πs)` |
| tilt through level | `locate('wellbore', id).deepest` | azimuth 40, polar `30 + 120s`, distance 2500 |
| orbit below | `bounds().center` | azimuth `360s`, polar 130, distance 12000 |
| zoom below | `bounds().center` | azimuth 200, polar 150, distance `3000 + 27000·sin(πs)` |

Per phase report mean, p95, max, frames over 50 ms, and the bytes uploaded per
frame (wrap the canvas context's `bufferSubData` and `bufferData` and sum their
sizes). For a stutter, profile the same phase with CDP
(`page.context().newCDPSession(page)`, `Profiler.setSamplingInterval` 200) and sum
inclusive time per function.

- ⭐ The tilt phase is the one that exposes per-frame work tied to the camera's
  position: orbiting a point inside the block takes the camera through horizons
  as it passes level.
- ⚠️ `bounds().center` can sit outside the outline at a low polar angle, where
  everything opens; use a wellbore point to be inside the field.
- Compare LOD on and off (`lodPixelError` 2 / 0) and culling on and off
  (`cullHiddenCaps`) with `wellbores: false`, so the scene graph does not swamp
  the numbers. Restore the args afterwards — the user shares the page.
- ⚠️ Pause the story's render loop between measurements (and before any build,
  probe or test run): in the story iframe, keep `requestAnimationFrame` and swap in
  one that only stores the callbacks; restore it and re-queue them to resume.
