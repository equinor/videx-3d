# Opting in to Order-Independent Transparency (OIT)

A practical, end-to-end guide for using the OIT pipeline in videx-3d: how to set it
up, how to make your own materials participate, the optional features, and the
gotchas that bite most people.

- For *why* OIT is needed and how the technique works, see
  [oit-report.md](./oit-report.md).
- For the short non-technical pitch, see the
  [executive summary](./oit-report.md#executive-summary-the-what--how--why-in-plain-terms)
  at the top of the technical report.
- For which built-in components are already wired, see
  [oit-component-status.md](./oit-component-status.md).

OIT is **entirely opt-in**. If you do nothing, the library renders with the standard
sorted-transparency pipeline. You enable OIT by composing an `OITRenderPass` into a
`RenderingPipeline`. Only materials that are *OIT-capable* are affected; everything
else renders exactly as before.

---

## 1. Setting up the pipeline

OIT requires you to take control of the render loop with a `RenderingPipeline` and
an ordered list of passes. The minimal pipeline is `OITRenderPass` → `OutputPass`:

```tsx
import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import {
  OITRenderPass,
  OutputPass,
  Pass,
  RenderingPipeline,
} from '@equinor/videx-3d'; // or your local import paths

function Pipeline() {
  const scene = useThree(s => s.scene);
  const camera = useThree(s => s.camera);

  const passes = useMemo<Pass[]>(
    () => [new OITRenderPass(scene, camera), new OutputPass()],
    [scene, camera],
  );

  return <RenderingPipeline passes={passes} />;
}
```

Mount `<Pipeline />` inside your `<Canvas>`. The `RenderingPipeline` runs in a
`useFrame` at priority `1` by default and disables `renderer.autoClear` while
mounted.

### Canvas requirements

The pipeline expects a single-sample main buffer so the auxiliary OIT targets can
share the resolved depth texture. A typical canvas config:

```tsx
<Canvas
  gl={{
    logarithmicDepthBuffer: true,
    autoClear: false,        // the pipeline manages clearing
    antialias: true,
  }}
>
```

> **Tone mapping is your choice.** The library's Storybook examples set
> `toneMapping: NoToneMapping` only so colors are easy to reason about (unbiased by a
> tone-mapping curve while developing). It is **not** an OIT requirement — use
> whatever tone mapping (ACES, AgX, …) suits your application. The pipeline buffer is
> FP16/linear, so tone mapping is applied at output as usual.

### Adding annotations and anti-aliasing

A fuller pipeline adds an `AnnotationsPass` before the `OutputPass`. Anti-aliasing is
built into `OITRenderPass` via its `antialias` property (see §6), so no separate AA
pass is needed:

```tsx
const passes = useMemo<Pass[]>(() => {
  const oit = new OITRenderPass(scene, camera);
  oit.antialias = 'taa'; // default; also 'temporal' | 'smaa' | 'temporal-smaa' | 'fxaa' — see §6

  return [
    oit,
    new AnnotationsPass(camera, clock, pointer, 1000),
    new OutputPass(),
  ];
}, [scene, camera, clock, pointer]);
```

> **Order matters.** `OITRenderPass` must come first (it resolves the 3D scene into
> the buffer); AA passes operate on that buffer; `AnnotationsPass` composites 2D
> labels using the buffer's depth texture; `OutputPass` blits to the screen.

---

## 2. Making a material OIT-compatible

The OIT pass only routes a material through the transparency passes if it is
*OIT-capable*. **An unwired transparent material is silently treated as opaque** and
will occlude OIT geometry behind it — this is the single most common mistake.

There are three ways to make a material OIT-capable. Pick based on what kind of
material you have:

| You have… | Use | Notes |
|-----------|-----|-------|
| A stock Three.js material (`MeshStandardMaterial`, `LineBasicMaterial`, …) or a custom `ShaderMaterial` whose shader does **not** include `oit.glsl` | `makeOitCompatible(material)` | Patches the shader at compile time. `vViewPosition` is auto-injected if missing. |
| A library `ShaderMaterial` whose fragment shader already `#include`s `oit.glsl` and calls `oitProcess(gl_FragColor)` | `attachOitVariants(material)` | Just wires the variant machinery — no shader patching. |
| An inline `<shaderMaterial>` / `<meshStandardMaterial>` declared in JSX | `<OitMaterial />` | Declarative; drop it as a sibling of the material inside the mesh. |

### 2a. `makeOitCompatible` — stock & custom materials

```tsx
import { makeOitCompatible } from '@equinor/videx-3d';
import { MeshStandardMaterial, DoubleSide } from 'three';

const material = useMemo(() => {
  const m = new MeshStandardMaterial({ color: 'tomato', transparent: true });
  m.opacity = 0.5;
  // syncProperties keeps these live through the transparent passes if you recolor
  // (or change scalars) at runtime — see §3.
  return makeOitCompatible(m, { side: DoubleSide, syncProperties: ['color'] });
}, []);

return <mesh geometry={geometry} material={material} />;
```

`makeOitCompatible` works with any material Three.js compiles (built-ins and
`ShaderMaterial`/subclasses). Lit materials already expose `vViewPosition`; for ones
that don't (e.g. `LineBasicMaterial`) it is injected automatically. All injected
code is guarded by `#ifdef USE_OIT`, so the base program is untouched outside the
OIT pipeline. (Plain `RawShaderMaterial`, which has no Three.js shader prelude, is
not auto-patched — author the `oit.glsl` include yourself and use
`attachOitVariants`.)

### 2b. `attachOitVariants` — library shaders

If you author the shader, add the OIT hook directly (guarded so it stays a no-op in
the standard pipeline):

```glsl
// fragment shader, near the end of main(), after gl_FragColor is computed:
#ifdef USE_OIT
  #include <.../sdk/materials/shaderLib/oit.glsl>
#endif

void main() {
  // ... compute gl_FragColor ...
  #ifdef USE_OIT
    gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
```

```ts
const material = new ShaderMaterial({ /* ... */ });
attachOitVariants(material, { side: DoubleSide });
```

The fragment shader must provide `vViewPosition` (lit chunks like
`lights_lambert_pars_fragment` already declare it — don't redeclare).

`oit.glsl` also provides `oitInTail()`: true when the fragment is resolved in the
weighted tail, i.e. only seen through the front layer. Use it to skip costly shading
there (`ZoneMaterial` skips its procedural detail).

### 2c. `<OitMaterial>` — declarative inline materials

For materials declared in JSX, drop `<OitMaterial>` in as a sibling of the material:

```tsx
<mesh geometry={geometry}>
  <shaderMaterial
    uniforms={uniforms}
    vertexShader={vertexShader}
    fragmentShader={fragmentShader}
    transparent
  />
  <OitMaterial side={DoubleSide} />
</mesh>
```

Props:
- `side` — force a side on the variants (e.g. `DoubleSide`).
- `mode` — `inject` (default, equivalent to `makeOitCompatible`) or `attach` (the
  shader already includes `oit.glsl`, equivalent to `attachOitVariants`).
- `shareUniforms` — see §3.

---

## 3. Live appearance updates (the color/opacity gotcha)

> **This is important.** Whether runtime changes to a material's appearance
> (`color`, `metalness`, `map`, custom uniforms, …) are reflected in the transparent
> render depends on the material *type*.

Under the hood each OIT-capable material gets a small set of per-pass **variant**
materials. How those variants track the base material differs:

| Base material | Variants built by | What updates live | What is snapshotted |
|---------------|-------------------|-------------------|---------------------|
| `ShaderMaterial` / subclass | `.copy()` **sharing the same `uniforms` object** | **everything driven by uniforms** (color, opacity, custom params) | only program-level state (`defines`, `wireframe`, …) — re-synced automatically when it changes |
| Stock built-ins (`MeshStandardMaterial`, …) | `.clone()` | `opacity` always; plus any properties you list in `syncProperties` | `color`, `metalness`, `map`, etc. **unless listed** in `syncProperties` |

**Consequences and recommendations:**

- For a **stock built-in material**, `opacity` is always kept live. To also keep
  other appearance properties live (the common case: **recoloring**), pass their
  names via `syncProperties`:

  ```ts
  import { makeOitCompatible, COMMON_OIT_SYNC_PROPS } from '@equinor/videx-3d';

  // keep color + a couple of scalars live through the transparent passes
  makeOitCompatible(material, { syncProperties: ['color', 'metalness'] });

  // or use the convenience set (color, emissive, emissiveIntensity, metalness, roughness)
  makeOitCompatible(material, { syncProperties: [...COMMON_OIT_SYNC_PROPS] });
  ```

  Each listed property is synced from the base onto every variant each frame.
  Copyable value objects (`color`, `emissive` — `Color`; `Vector2/3/4`) are copied
  **in place** (no allocation, no recompile); primitives (`metalness`, `roughness`,
  …) are assigned. Both are cheap, so this is safe to leave on. Properties not
  present on the material are ignored, and `opacity` need not be listed.

  > **Restriction (by design):** `syncProperties` only supports **value** properties
  > that don't change the shader program. Do **not** list textures (`map`,
  > `normalMap`, …) or `vertexColors` — changing those needs a per-frame recompile
  > and is intentionally unsupported through this fast path. If you need live texture
  > swaps on a transparent object, use a `ShaderMaterial` driven by uniforms instead.

- If you'd rather not enumerate properties at all — or you need live **textures** or
  other program-affecting changes — **prefer a `ShaderMaterial`** that drives
  appearance via `uniforms`. Because variants share the `uniforms` object by
  reference, every update propagates to all passes automatically.
- `program`-affecting changes on a `ShaderMaterial` (toggling `defines`,
  `wireframe`, `flatShading`, `vertexColors`, `uniformsGroups`) are detected via a
  signature and the variants are re-synced — so e.g. toggling a color-ramp or
  contours `#define` on a surface is reflected.
- `shareUniforms: ['uniforms']` — for a *cloned* (built-in-based) material that
  reads a custom uniform container in its own `onBeforeCompile` (e.g. the casing
  slice uniforms), list those property names so the container is shared by
  reference with the variants and per-frame updates reach them. (This shares a
  whole uniform *container*; for plain material value props like `color`, use
  `syncProperties` instead.)

In short: **uniform-driven `ShaderMaterial` = fully live; cloned built-in = live
`opacity` + whatever you list in `syncProperties`.**

---

## 4. Routing and escape-hatch layers

By default an OIT-capable material is routed through the transparency passes only
when it is actually transparent. A fully-opaque OIT material (opacity ≥ 1) is drawn
in the opaque pass as a real depth-writing occluder. You can override routing
per-object with layers from `LAYERS` (`src/layers/layers.ts`):

| Layer | Effect |
|-------|--------|
| `LAYERS.OIT_EXCLUDED` (25) | Draw the object in the opaque pass, **material properties left intact** (no forced depthWrite/transparent). Use when you don't want the object's transparency resolved by OIT but also don't want its material mutated. |
| `LAYERS.FORCE_OPAQUE` (26) | Draw the object in the opaque pass as a depth-writing occluder, **temporarily forcing** `depthWrite=true, transparent=false` even if the material is transparent. |
| `LAYERS.OVERLAY` (27) | Always-on-top. Drawn **last**, after transparency is resolved, with the object's own material/blend. |
| `LAYERS.EMISSIVE` (28) | Additive/glow. Drawn **between** the opaque and transparent layers, so transparent surfaces in front attenuate it. |

Enable a layer while keeping layer `0` so the standard pipeline still renders the
object:

```tsx
import { createLayers, LAYERS } from '@equinor/videx-3d';

// declarative
const layers = useMemo(() => createLayers(0, LAYERS.OIT_EXCLUDED), []);
<line layers={layers} />

// imperative
object.layers.enable(LAYERS.OVERLAY); // keep layer 0 enabled too
```

> **Do not nest opaque children under an OIT mesh.** During the opaque pass a pure
> OIT mesh is hidden, and Three.js skips its entire subtree — so opaque children
> (e.g. drei `<Text>` labels) never render. Keep opaque decorations as **siblings**
> of OIT meshes, not children.

---

## 5. Optional features

All of these are fields on the `OITRenderPass` instance and default to the cheaper
setting (`mergeFront` on, the rest off).
Set them after constructing the pass (e.g. in an effect), not via the constructor,
so you don't recreate the pass:

```tsx
const oitPass = passes[0] as OITRenderPass;
useEffect(() => { oitPass.occlusionDepthStamp = true; }, [oitPass]);
```

| Field | Default | Purpose |
|-------|---------|---------|
| `skipFront` | `false` | Debug: disable the exact depth-peeled front layer; resolve *every* transparent fragment through the WBOIT tail. Useful for isolating tail behaviour. |
| `mergeFront` | `true` | Render the exact front layer in the same geometry pass as the tail (a second render-target attachment) instead of a separate front pass — one transparent geometry pass fewer, same image, and each transparent fragment shaded once instead of twice. Not used when the output is multisampled. Set `false` only to compare. See [What a transparent frame costs](#what-a-transparent-frame-costs). |
| `tailSlices` | `0` | Split the weighted-blended tail into 2 or 3 per-pixel depth slices, composited back to front, so ordering errors stay within a slice. No extra geometry pass. See [Tail depth slices](#tail-depth-slices-tailslices). |
| `tailSliceSpacing` | `'linear'` | How `tailSlices` divides each pixel's depth range: `'linear'` (equal depth) or `'log'` (equal depth ratio — thinner slices near the front). |
| `frontPeelTolerance` | `1e-7` | How close to the per-pixel nearest transparent fragment a fragment may be and still count as the front layer — see below. |
| `occlusionDepthStamp` | `false` | Let sufficiently-opaque **transparent surfaces** occlude 2D annotation labels behind them. Transparent surfaces normally write no depth, so labels are never occluded; this stamps depth where a surface's own alpha ≥ `occlusionDepthThreshold`. It rides along with the min-depth pre-pass (one more 32-bit channel in its target) and one fullscreen draw writes it into the depth; with `skipFront`, which skips that pre-pass, it draws the transparent geometry in a pass of its own. Off, it costs nothing. |
| `occlusionDepthThreshold` | `0.5` | Alpha threshold for `occlusionDepthStamp`. |
| `emitterDepthStamp` | `false` | Let the dense core of an additive **emitter** (e.g. perforation jets, `LAYERS.EMISSIVE`) occlude transparent surfaces *behind* it, preventing wash-out. The emitter opts in by exposing a depth-stamp material on `material.userData.occlusionDepthMaterial`. |
| `emitterDepthThreshold` | `0.5` | Strength threshold for `emitterDepthStamp`. |
| `debugTargets` | `false` | Draw thumbnails of the internal min-depth and accumulation targets in the bottom-left, for debugging. |
| `profile` | `false` | Measure per-segment GPU time via timer queries and expose it on `oitPass.timings`. The key figure for transparent cost is `timings.tail`. No-op where `EXT_disjoint_timer_query_webgl2` is unavailable. |

`oitPass.stats` (read-only) gives per-frame object counts (`opaque`, `oit`,
`oitOpaque`, `emissive`, `overlay`, …) — handy for verifying an object is actually
routed through OIT rather than silently treated as opaque.

These features cost nothing when off — the extra variant programs are only compiled
by Three.js the first time a pass actually renders them.

### `frontPeelTolerance` — units, and why it is not a style knob

The hybrid splits each pixel into an **exact front fragment** (alpha-over) and a
**weighted-average tail**. The split compares a fragment's linear view depth against
a per-pixel minimum written by a separate pre-pass, with a tolerance:

```glsl
float tol = minZ * oitFrontTolerance + 1e-9;
```

`minZ` is normalised by `camera.far`, so the tolerance is a **fraction of the view
distance**: the slab it defines is roughly `distance × frontPeelTolerance` metres —
about 1.4 mm at 14 km with the default `1e-7`.

Measured on a 33-layer field (2026-10-14, Intel Iris Xe), against `1e-7` at 15 km:
`1e-4` changed 0.2 % of the pixels and `1e-5` (the former default) 0.025 % — thin
bands where converging surfaces bled through each other — while `1e-8`, `1e-9` and
`0` drew the same image as `1e-7`. On that GPU the passes agree to the last bit; on
others, raise it if the front layer shimmers.

It exists *only* to absorb the last-ULP disagreement between the min-depth pre-pass
and the front/tail passes. Those rasterise the same geometry from the same vertex
source, but a per-pass `#define` makes them separate GL programs, and GLSL guarantees
no invariance across programs unless `invariant gl_Position` is declared (it is not,
here). So it is a numerical fudge, not a modelling parameter, and both directions
cost something:

- **Too large** — a second surface grazing the first falls inside the slab, so it is
  composited exactly *and* removed from the tail average. It then reads at full
  strength where the same surface reads washed-out elsewhere: a harder, more opaque
  band wherever two surfaces meet at a shallow angle (a horizon leaving a section or
  fence cut face is the common one). With several surfaces in the slab, the front
  pass blends them in scene-graph order — sorting is off during the OIT sub-passes —
  so a *farther* one can paint over a nearer one.
- **Too small** — the genuine front fragment fails its own test, nothing is drawn by
  the front pass, and the pixel resolves entirely through WBOIT. Shows as per-pixel
  shimmer, worst at grazing angles.

⚠️ Two earlier forms of this tolerance were bugs, so do not "simplify" it back:

- a **fixed** normalised epsilon is a fixed *world* slab of `eps × camera.far`, i.e.
  tens of metres at field scale — which is the "too large" case, everywhere;
- **`fwidth(linZ)`** spikes where a 2×2 derivative quad straddles a self-overlap
  silhouette, inflating the tolerance into visible bands along the seam.

Hence the current form: relative to depth (so it is a constant fraction of the view
distance rather than a fixed distance) and gradient-free (so it cannot explode at an
edge). The tail tests against a slab twice as wide as the front pass's, so a fragment
can never be drawn by the front *and* kept by the tail — double-counting would read
as extra opacity, which is the artefact class this whole knob is about. With
`mergeFront` the front/tail decision is made once, in one program, so the split is
exact and the wider tail slab is not needed.

`skipFront = true` is the A/B: if an artefact survives it, the peel did not cause it.

### What a transparent frame costs

Measured on a 33-layer zone column (2026-10-14, Intel Iris Xe, opacity 0.75, zone
LOD at 2 px), GPU ms per render target:

| View | Opaque | Min-depth | Tail | Composite + front | SMAA | Total |
|---|---|---|---|---|---|---|
| 15 km | 0.4 | 9.8 | 12.9 | 11.7 | 1.5 | 36 |
| 2.5 km | 0.4 | 15.6 | 21.1 | 18.1 | 1.5 | 57 |
| 15 km, LOD off | 0.4 | 17.9 | 19.1 | 18.9 | 1.5 | 58 |

The min-depth pass returns before any shading, yet costs nearly as much as the two
shaded passes. A generic benchmark (the OIT debug story's `transparentStack` scene:
16 wavy double-sided layers, 2.1M triangles, 1542×1261) breaks it down further:

- each transparent geometry pass costs about **3 ms per million triangles** — about
  70 % of the frame (0.13M triangles: 11 ms; 2.1M: 30 ms);
- turning blending off changes nothing, and depth testing costs 0.3 ms;
- shading matters only in the tail (an unlit material saves 5 ms there);
- linear instead of logarithmic depth saves about 3 ms.

So the number of transparent geometry passes is the lever, which is what
`mergeFront` reduces (three passes to two). Measured on the same GPU, `aaMode`
`'none'` except the column (SMAA):

| Scene | Separate front pass | `mergeFront` |
|---|---|---|
| Debug `transparentStack` (2.1M tris) | 29.8 ms | 23.7 ms (−20 %) |
| OIT example story, field-5c1be1 (2.5M tris) | 73.4 ms | 54.1 ms (−26 %) |
| FieldColumn, 14 km, no water | 17.8 ms | 15.0 ms (−16 %) |
| FieldColumn, 2.5 km | 16.4 ms | 14.1 ms (−14 %) |

The merged tail pass costs 1.2–1.7 ms more than the plain tail (it writes two
targets); the separate front pass it replaces cost 4.7–18.7 ms. The images match to
rounding: 0.0012 % (debug benchmark) and 0.0001 % (FieldColumn, no water) of the
pixels differ by more than 1/255. `skipFront` (one pass) is cheaper still, but drops
the exact front layer.

A see-through surface across the whole view shows it most: with a separate front pass
each transparent fragment is shaded twice, as the tail pass shades every fragment before
it discards the front's, and the front pass every one before it discards the tail's.
Merged, it is shaded once. The Scenery's staged sea, its surface the only object routed
through OIT (2026-11-20, RTX A1000, 1975 × 970, the camera orbiting and the clock
running; GPU ms of the surface's draws):

| View | Plain render | Separate front (3 draws) | `mergeFront` (2 draws) |
|---|---|---|---|
| Timelapse, 300 m | 2.20 | 4.12 | 2.02 |
| Timelapse, 2 km | 2.43 | 5.69 | 2.42 |
| Clouds Earth, ~1000 km | 1.60 | 4.96 | 2.50 |

The stand-alone `Water` near (OIT example): its surface 0.95 / 1.72 / 1.04 ms, its bed
0.45 / 0.94 / 0.59 ms. Merged, the Sea Bench's images matched the separate front's but
for 0.02–0.05 % of the pixels, single ones at foam and glint edges where SMAA's blend
turned. Hence `mergeFront` is on by default.

### Tail depth slices (`tailSlices`)

Only the front layer is placed exactly; everything behind it is a single weighted
average, so in a deep stack the colours of all the layers behind the front are mixed
together. `tailSlices` splits that average into 2 or 3 depth slices composited back
to front:

- The min-depth pre-pass also stores the negated depth, whose minimum is minus the
  farthest depth, so each pixel knows its own nearest and farthest transparent
  fragment from the same pass. The slices divide that range per pixel and per frame,
  so there is nothing to tune per scene or view.
- Each slice is one more attachment of the tail target; the front layer keeps its own
  (with `mergeFront`). At most 4 attachments, which every WebGL2 GPU supports.
- A fragment's weight is shared between the two nearest slice centres (a tent
  split). With hard boundaries, every place a boundary fell between two close layers
  drew a contour line across the image. The shares sum to the full weight, so the
  total transmittance is unchanged.

Measured on the same GPU (1542×857, with `mergeFront`): 3 slices took the debug
benchmark from 17.7 to 21.2 ms and the FieldColumn from 10.7 to 13.8 ms at 14 km and
from 10.1 to 12.4 ms at 2.5 km — about 1 ms per extra slice. `'log'` and `'linear'`
spacing measured the same; log puts more resolution near the front, where it shows
most.

⚠️ Only ONE layer is ever exact. Any transparent surface in front of the others — a
sea surface, a semi-transparent grid — takes that slot, and the surface that would
have been exact drops into a slice and is averaged with the layers behind it. Seen
from above, a column under water can therefore look more colourful than the same
column without it: what shows is deeper than the opacities say.

---

## 6. Anti-aliasing

OIT renders into an FP16 (linear) buffer, which interacts with AA in a few
non-obvious ways.

### MSAA is not recommended with OIT

Leave **both** MSAA knobs off with OIT — the pipeline's `samples` prop **and** the
`OITRenderPass.opaqueSamples` field. Use the built-in `antialias` modes below
(temporal / SMAA) or `supersample` instead.

Why MSAA cannot be made clean here: the OIT auxiliary buffers (min-depth, tail
accumulation) must be single-sample, because WebGL2 cannot sample a multisample
texture. So the transparent **tail** is composited as a single-sample fullscreen
pass over the multisample opaque edges. During the opaque pass every opaque edge is
matted against the cleared background *before* the transparent surfaces exist, and
the single-sample composite then cannot reconstruct per-sample coverage — so a
background-coloured fringe survives along opaque and thin-line edges over
transparent surfaces. This is structural: the no-AA single-sample image is clean, so
the fringe is introduced by MSAA. Deferring the background does not help (the
background enters the edge with the same weight no matter when it is added); only
supersampling the whole composite (temporal or SSAA) removes it.

```tsx
// Recommended: no MSAA. 'taa' is the default; 'temporal' / 'temporal-smaa' also work.
const oitPass = new OITRenderPass(scene, camera);
oitPass.antialias = 'taa';

<RenderingPipeline passes={passes} samples={0} />;
```

`opaqueSamples` remains available for the narrow case of an **opaque-only** close-up
(no transparent surfaces composited in front — e.g. a casing detail view), where the
fringe cannot occur. The pipeline `samples` prop remains valid for a plain opaque
`RenderPass` pipeline with no OIT.

### Supersampling (`RenderingPipeline supersample`)

```tsx
<RenderingPipeline passes={passes} supersample={2} />
```

Renders the whole pipeline at a higher resolution and box-downsamples on output.
This is the most uniform AA (it also smooths shading aliasing) but costs ~`N²×`
fill/memory.

### Built-in AA (`OITRenderPass.antialias`)

`OITRenderPass` anti-aliases the composited result itself, so no separate AA pass is
needed. Set `antialias` to one of (the default is **`'taa'`**):

- **`'taa'`** (default) — reprojected temporal anti-aliasing. Like `'temporal'` the
  camera is sub-pixel jittered, but the history is **reprojected every frame** using
  the depth of the nearest visible surface (opaque hardware depth refined by the OIT
  front-layer depth), so anti-aliasing is retained *during* camera motion — it
  anti-aliases both still and moving frames. The scene is effectively static (only the
  camera moves), so no per-object velocity buffer is needed. Ghosting from content the
  reprojection cannot follow (additive highlights, animated objects, disocclusions) is
  bounded by clamping the history into the current frame's local colour range; the
  anti-ghost knobs (`restClampStrength`, `restBoxGamma`, `restNeighbourhoodRadius`) are
  exposed on `oitPass.taaResolver` for tuning. Prefer `'temporal'` instead only if you
  need guaranteed ghost-free stills and don't mind losing motion AA.
- **`'temporal'`** — temporal supersampling: the camera is sub-pixel jittered and the
  frame is accumulated into a running average **while the camera is still**, converging
  to a genuinely supersampled image (it is the only mode that anti-aliases thin 1px
  lines well). No reprojection, so nothing ghosts; the moving frame is shown as-is.
- **`'smaa'`** — subpixel morphological AA every frame (quality via `smaaQuality`:
  `'low' | 'medium' | 'high' | 'ultra'`). Anti-aliases moving frames too, but (like all
  morphological techniques) cannot recover sub-pixel 1px lines. It finds edges on the
  linear FP16 buffer clamped to 0–1, and blends in linear space.
- **`'temporal-smaa'`** — both, mutually exclusive per frame: temporal while still
  (crisp, recovers 1px lines), SMAA while moving. SMAA never softens the converged
  still image and only costs GPU time during motion.
- **`'fxaa'`** — fast approximate AA: a single cheap spatial post pass every frame,
  running in the pipeline's linear FP16 space. Cheaper and softer than `'smaa'`, with
  no OIT or temporal coupling. Like all spatial techniques it cannot recover sub-pixel
  features (thin 1px lines/tubes that fall between samples). Also available standalone
  as `FXAAPass` for non-OIT pipelines (see below).

Do **not** pair the temporal modes (`'temporal'` / `'temporal-smaa'` / `'taa'`) with
MSAA (`opaqueSamples` or the pipeline `samples` prop) when transparent surfaces are
present — MSAA leaves a background-coloured fringe over transparent surfaces (see
“MSAA is not recommended with OIT” above), and it is wasteful to rasterise MSAA on
top of temporal supersampling that already anti-aliases the same edges.

### Standalone FXAA (non-OIT pipelines)

FXAA is also exposed as a standalone `FXAAPass`. Unlike the OIT-internal `antialias`
modes it does **not** require order-independent transparency, so it works after a
plain `RenderPass` too. Insert it between the base pass and the `OutputPass`:

```tsx
import { FXAAPass, OutputPass, RenderPass } from '@equinor/videx-3d';

const passes = useMemo<Pass[]>(
  () => [new RenderPass(scene, camera), new FXAAPass(), new OutputPass()],
  [scene, camera],
);
```

Inside an OIT pipeline, prefer `OITRenderPass.antialias = 'fxaa'` over adding a
separate `FXAAPass` — it's the same resolver wired into the pass.

### A pass that rewrites the whole buffer

A pass draws into the pipeline's shared buffer, or reads it:
`render(renderer, buffer, buffers)`. One that reads it to write a result of the same
size — an anti-aliasing resolve — cannot write the target it reads. In a
`RenderingPipeline` it gets `buffers` (`PassBuffers`): it writes the result into
`buffers.spare` and calls `buffers.swap()`, and the passes after it draw into and read
the spare, with no copy back. The spare is made on first use, single-sample, and shares
the buffer's depth texture: draw into it with `depthTest` and `depthWrite` off. SMAA and
FXAA work this way. The temporal modes copy their result back from their history, which
must stay as it was while later passes draw into the buffer. A pass driven by other code
gets no `buffers`: resolve into a target of its own and copy back.

### Shading aliasing is a separate problem

Edge-AA modes (SMAA/temporal) fundamentally **cannot** fix *shading* aliasing —
sub-pixel shimmer from sharp view/normal-dependent terms (specular highlights on
curved low-roughness metal, rim/Fresnel ramps). Only supersampling mitigates it via
brute force; the proper fix is analytic widening in the shader (clamp the ramp to
its screen-space footprint with `fwidth`, or roughness widening for specular). The
library already does this for the tube trajectories. If you author a material with a
sharp view-dependent term, apply the same technique.

---

## 7. Tone mapping and color

The pipeline renders the scene into a **linear, high-dynamic-range (FP16) buffer**
and applies tone mapping **once, at the very end**, in `OutputPass`. `OutputPass`
blits that buffer to the screen with a `MeshBasicMaterial` that has
`toneMapped: true`, so it applies `renderer.toneMapping` /
`renderer.toneMappingExposure` and the sRGB output encoding in a single step.

This is deliberate: OIT accumulation and additive/emissive glow must composite in
**linear** light, and tone mapping is non-linear
(`tonemap(a + b) ≠ tonemap(a) + tonemap(b)`), so it has to run **after** everything
is composited — not per material.

Two consequences follow.

**1. Scene materials must render linear (`toneMapped: false`).** A material left at
the Three.js default `toneMapped: true` would be tone-mapped in its own fragment
shader *and* again by `OutputPass` — a double tone-map (dark, desaturated). The OIT
variants set `toneMapped = false` automatically, but the **base** material (which
still renders in the opaque pass for fully-opaque objects) and any plain, non-OIT
material do not. If you author or add stock materials to an OIT pipeline, set
`toneMapped = false` on them.

**2. The per-material `toneMapped = false` opt-out is not honored as an opt-out.**
In stock Three.js, `toneMapped = false` means "leave this material's color alone."
Here it cannot: `OutputPass` tone-maps the whole buffer, so a material can neither
exclude itself from tone mapping nor preserve an authored, display-referred color.
This is the same limitation as Three.js's own post-processing `OutputPass` —
deferring tone mapping to a pass trades per-material granularity for HDR-correct
compositing. If you need content to bypass tone mapping (UI, gizmos, authored-sRGB
markers), composite it **on top of** `OutputPass` yourself (a separate overlay drawn
after the pipeline), rather than relying on `toneMapped = false`.

> Under the default storybook/dev canvas (`renderer.toneMapping = NoToneMapping`)
> none of this is visible: both the in-shader and the `OutputPass` tone-mapping steps
> are inert, and only the sRGB output encoding runs (once). The double-tone-map and
> the lost opt-out only appear once the host sets a real operator (ACES, AgX, …).

---

## 8. Gotchas checklist

- **Unwired transparent material → treated as opaque.** Any transparent material
  that isn't OIT-capable is drawn in the opaque pass and will occlude OIT geometry
  behind it. Wire it (§2), or verify via `oitPass.stats.oit`.
- **Routing reads `material.opacity` or `material.uniforms.opacity.value`.** A
  material that drives alpha through a differently-named custom uniform (e.g.
  `uOpacity`) is classified *opaque* and never routed through OIT. Mirror the value:
  set `material.opacity = yourAlpha` (or expose an `opacity` uniform) so the router
  sees it.
- **⚠️ A material with NO scalar alpha cannot be routed correctly — follow-up.**
  Where alpha is computed PER FRAGMENT (from a vertex attribute, a pattern or a
  texture), no single scalar summarises it: the router asks "is this opaque over its
  whole footprint", and for such a material the answer is never yes. Set
  `material.opacity` to 1 and it is drawn in the opaque pass as a real occluder —
  with the shader's alpha never applied, so the mesh comes out solid.

  Today the only remedy is to keep `opacity` strictly below 1 as a stand-in for the
  PEAK alpha, which works but states something false about the material and is
  enforced by nothing. Two components need it: `Zone`'s inference overlay
  (`createInferenceMaterial`, which clamps to `0.999`) and `PositionMarkers`, which
  is parked for the same reason (see `oit-component-status.md`).

  ⇒ Proposed: a `shaderAlpha?: boolean` option on `OitMaterialOptions`, recorded on
  the material, making `OITRenderPass.isMaterialOpaque` return false for it whatever
  `opacity` says. `isMaterialInvisible` would stay as it is — `opacity: 0` still
  honestly means "draw nothing". Default off, so nothing that does not opt in
  changes. **Not** for Water or Grid: they mirror a genuine scalar alpha, which is
  the bullet above and is correct as it stands.
- **An injected `vViewPosition` follows the vertex shader, not the `position`
  attribute.** `makeOitCompatible` injects `vViewPosition` for materials that lack
  one (`MeshBasicMaterial`, lines, points). Where the shader includes
  `<project_vertex>` it is taken from `mvPosition`, so any `<begin_vertex>` override,
  morph target, skinning or instancing is already folded in. A material supplying its
  own vertex `main` has no such anchor and falls back to the `position` attribute, so
  it MUST rasterise `position` as given — one that assembles its position from other
  attributes has to declare and write `vViewPosition` itself.

  This bit the `Zone` inference overlay: a zone cap ships `xz` + `y` and *no*
  `position` (`buildStackGeometries` deletes it after computing normals and bounds),
  so every fragment of the overlay reported the model origin's depth. A constant OIT
  depth is not a subtle error — it is stamped across the overlay's whole footprint in
  the min-depth pre-pass, which makes the overlay match its own stamp and claim the
  front layer, while the real surfaces at those pixels fail the front test and drop
  into the WBOIT tail. It renders as the marking pattern floating on top of geometry
  that is nowhere near it.
- **Cloned built-in variants snapshot appearance** (§3). To keep value properties
  live (e.g. `color`), pass `syncProperties` to `makeOitCompatible`; for live
  textures/program changes use a uniform-driven `ShaderMaterial`.
- **Don't nest opaque children under an OIT mesh** (§4) — they vanish in the opaque
  pass. Keep them as siblings.
- **`samples={0}` on the pipeline for OIT, and avoid `opaqueSamples` too.** The OIT
  auxiliary passes share the buffer's resolved single-sample depth texture and the
  result is composited single-sample, so MSAA (either the pipeline `samples` prop or
  `opaqueSamples`) adds cost and leaves a background-coloured fringe over transparent
  surfaces instead of anti-aliasing them (§6). Use `antialias` (temporal / SMAA) or
  `supersample` instead. (The pipeline `samples` prop is for plain opaque
  `RenderPass` pipelines with no OIT.)
- **Shading aliasing needs analytic widening, not an AA pass** (§6).
- **Tone mapping is applied once at `OutputPass`, for the whole buffer** (§7). Scene
  materials must render linear (`toneMapped = false`) or they double-tone-map, and
  the per-material `toneMapped = false` opt-out is **not** honored — composite
  display-referred content on top of the pipeline instead.

---

## 9. API reference

- `OITRenderPass` — [src/rendering/passes/OITRenderPass.ts](../../src/rendering/passes/OITRenderPass.ts)
- `RenderingPipeline` — [src/rendering/RenderingPipeline.tsx](../../src/rendering/RenderingPipeline.tsx)
- `Pass`, `PassBuffers` — [src/rendering/Pass.ts](../../src/rendering/Pass.ts)
- `makeOitCompatible`, `attachOitVariants`, `isOitCapable` — [src/rendering/oit-material.ts](../../src/rendering/oit-material.ts)
- `OitMaterial` — [src/rendering/OitMaterial.tsx](../../src/rendering/OitMaterial.tsx)
- `LAYERS`, `createLayers` — [src/layers/layers.ts](../../src/layers/layers.ts)
- AA passes — [src/rendering/passes](../../src/rendering/passes)
- `FXAAPass` (standalone FXAA post pass) — [src/rendering/passes/FXAAPass.ts](../../src/rendering/passes/FXAAPass.ts)
- Live example — [src/storybook/examples/OITRenderPass.example.stories.tsx](../../src/storybook/examples/OITRenderPass.example.stories.tsx)
