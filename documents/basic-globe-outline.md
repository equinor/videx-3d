# BasicGlobeOutline: a simple Earth instead of the Scenery (design)

> **Status (2026-12-15): design only, nothing of it built.** Parked, to be picked up on demand,
> a step at a time; each step gets its own review before it is built, the first as a concept
> to agree on the look. Settled with the user on 2026-12-14 and 2026-12-15 (see
> [Decided](#decided)). It was step E of the subsurface clean-up (2026-12-10), parked since
> ([tiles-redesign.md, Other](./tiles-redesign.md#other)).

- [Why](#why)
- [What there is](#what-there-is)
- [Decided](#decided)
- [`BasicGlobeOutline`: the orb](#basicglobeoutline-the-orb)
- [`SimpleGeoRelief`: flat land](#simplegeorelief-flat-land)
- [The geographic layers on it](#the-geographic-layers-on-it)
- [Back faces: inside the orb](#back-faces-inside-the-orb)
- [Masking past the horizon (optional)](#masking-past-the-horizon-optional)
- [Considered, not chosen](#considered-not-chosen)
- [Open questions](#open-questions)
- [Order of work](#order-of-work)
- [History](#history)

---

## Why

A `Scenery` draws the Earth as it looks: sky, sea, relief, the subsurface's lid. It needs a
relief (a flat `GeoRelief` with no layers counts), and it costs what realism costs. Some hosts
want less: the Earth as a light, diagram-like orb, with their data on it — discoveries,
pipelines, a graticule, the land's borders for context — seen from space down to a field, and
from inside the orb, below the sea's level, where the wells are.

So this is a second, simpler way to draw the world, used **instead of** a `Scenery`, not a mode
of it:

- **`BasicGlobeOutline`**, the orb: a faint glass sphere at mean sea level (MSL), its edge
  highlighted by an outward glow or a line.
- **`SimpleGeoRelief`**, flat land: the land's outline or a see-through fill at 0 m, from the
  same relief data as `GeoRelief`, as an alternative to it.
- **Every geographic layer** works on it, with an optional back-face mode for each, to see it
  from inside the orb.

## What there is

Facts as of 2026-12-14, which the design builds on.

| Piece | Gives | Lacks for this |
|--|--|--|
| `World` with `globe` on (`Globe`, `globe.ts`; `globe.glsl` its twin) | the Earth everything is placed on: a sphere at MSL, cut flat over the stage's disc by the sea's level plane (the cap over a 20 km disc stands about 31 m); its uniforms (`uGlobe*`) in forms safe in 32-bit floats about the disc's centre; `globeReach` (where a view meets MSL), `globeBelowHorizon` (an angle from the horizon, to ease an edge), `globeGeographic` (a point's latitude and longitude), `globeAltitude` | `globeReach` reports a miss from inside the sphere: the inner wall needs the far root. **The camera's uniforms (`Globe.setCamera`) are set only by the `Scenery`'s material** (`scenery-material.ts`): without a `Scenery` nothing sets them |
| The `Scenery`'s background layers (`scenery-layers.ts`, `scenery-vertex.glsl`) | a fullscreen triangle on the far plane (`DEPTH_FAR_NDC`, `depth.glsl`), depth tested, blended over the layers before it while in the opaque list: shaded only where nothing nearer is drawn, so it hides nothing and costs nothing under opaque content. The view ray is rebuilt from NDC depth 0, so a far plane of 50 000 km is no trouble and nothing ends at the far plane | the `Scenery`'s own |
| The `Scenery`'s rim glow (`scenerySurface`, `sky-gradient.glsl`) | a glow over the Earth's edge from space: `exp(−above / rimHeight)`, `above` how high the view passes over the surface, `rimHeight` never under 3 times the metres a pixel spans at the edge | meant for views passing over the edge: over the disc `above` is 0 and the glow is full (the "Death Star", 2026-12-10) |
| `GeoTileLayer` (`GeoPolygons`, `GeoGraticule`) | per-pixel area data on geographic tiles; `transparent`, no depth write; flat, drawn from `side`, front faces only by default (`'back'`, `'both'`; draped always front); tiles chosen by `geoTileInView`, which leaves out tiles wholly past the horizon; a horizon test per pixel for flat squares (`globeHorizonSide`, set by `uGeoTileOcclude`), on with a `Scenery` (2026-12-17); `reach: 'horizon'` chooses them past the far plane too (the graticule's) | the horizon test off without a `Scenery`; from inside, not drawn unless `side` is `'back'` or `'both'` (then from outside too, the far side of a tile across the horizon showing through the orb); OIT variants only with a `Scenery` (`createGeoTileMaterial`: `if (!scenery) return material`); `renderOrder` 999 (`OVER_SEA_ORDER`) without a `Scenery` |
| `GeoSymbols`, `GeoTubes`, `GeoTracks` | shown by height (`layerShownAt`); tubes and symbols keep their depth just inside the far plane | no horizon test: on the far side of the Earth they show through, with no opaque relief to hide them |
| `GeoLabels` | labels past the globe's horizon face away and are not drawn | — |
| Layers without a relief | each takes its own no-relief path, flat at its `height` (0 by default); the graticule lies at MSL (the Graticule story's "World only, no relief") | — |
| `GeoRelief` | the relief at its data heights (`geo-tile-data-vertex.glsl`); a waterline per pixel (`reliefWaterline`, `relief-tiles.glsl`: `abs(height)` over its slope per screen pixel, eased over a pixel, its width in pixels) | no flat look; without a `Scenery`, not drawn from below and ending at the far plane (no overview) |
| `GeoMap` | the relief drawn per pixel with no meshes: it shares the `World`'s `'relief'` store when its source matches, else keeps a `TileStore` of its own fed by the `dataTile` generator, and reads a `SceneryReliefAtlas` (an index into the tiles' slots, then heights, normals, looks); its `outline` mode draws the coast from a four-neighbour test of the height's sign | a 2D map's: its screen mapping |
| Relief data | heights only (raster, metres over MSL); the demo's whole Earth is `etopo-2022-world` at 10′ (about 18 km cells, `scripts/generate-relief.js`), finer layers about the Nordic seas and Volve | no vector coastline |

## Decided

| | |
|--|--|
| Where | Only in a `<World>` with `globe` on, instead of a `<Scenery>`. With the globe off, outside a `World` or beside a `Scenery`, it draws nothing and warns once. |
| Names | `BasicGlobeOutline` (the orb), `SimpleGeoRelief` (flat land). |
| What matters most | The interior, a faint glass orb. The boundary only highlights the edge. |
| The boundary | Outward from MSL, never inward (the concept of 2026-12-10 glowed inward: reversed). A choice of styles: a glow, a line, or both. Not drawn from inside. |
| The glass | Fresnel: strongest where the view meets the sphere at a slant, clear in the middle. Seen from inside too, as an option, if it gives the sense of being inside a huge glass sphere and does not look like a rendering artefact. Optional and tunable throughout. |
| The far plane | As the `Scenery`: drawn past the camera's far plane. |
| The land | `SimpleGeoRelief`, a flat look and an alternative to `GeoRelief`: land borders for context only. It reports 0 m to the other layers, so anything draped on it stays flat. For real heights, use `GeoRelief`. |
| Back faces | Per layer: `backFace: 'none' \| 'overhead' \| 'all'` and `backFaceOpacity`. Which part of the inner shell shows is the host's choice. |
| Masking past the horizon | Optional, the host's choice: a `World` feature. |
| A concept first | The orb is built first as a concept in a story, to agree on the look before the rest. |

## `BasicGlobeOutline`: the orb

```tsx
<World frame={frame} globe>
  <BackgroundGradient />
  <BasicGlobeOutline
    glass={{ color: '#9cc7ff', opacity: 0.03, fresnel: 0.6, exponent: 3, inside: false }}
    glow={{ color: '#7fb8ff', reach: 60000, minPixels: 3, intensity: 1 }}
    line={false}
  />
  <SimpleGeoRelief layers={layers} outline={{ color: '#cfe6ff', width: 1.5 }} />
  <GeoGraticule />
</World>
```

Props are a draft; the defaults are settled with the concept. Each part is off with `false`.

### How it is drawn

- **One fullscreen triangle on the far plane**, depth tested and blended over what is behind (the
  host's background, a `BackgroundGradient`), as the `Scenery`'s background layers are: shaded
  only where nothing nearer is drawn, so it never hides data and costs nothing under opaque
  content. With a logarithmic or reversed depth buffer as they are (`DEPTH_FAR_NDC`).
- **The view ray rebuilt from NDC depth 0** (as `scenery-vertex.glsl`), so it is drawn the same
  past the far plane, whatever its distance.
- **One ray–sphere test per pixel** against MSL, in `globe.glsl`'s forms about the disc's
  centre: from outside the near root (`globeReach`), from inside the far root (a helper to add).
  The shading uses the sphere; the flat cap over the disc changes nothing seen from afar, and
  close by the boundary lies past the disc.
- **Inside or outside** by the camera's altitude over MSL, the disc's plane included
  (`Globe.altitude`): on the field below 0 m is inside.
- **The globe's camera uniforms:** without a `Scenery` nobody calls `Globe.setCamera`. The orb
  sets them before it draws (`onBeforeRender`, for the camera drawing), or the `World` does for
  everyone (open).
- No lights, not fogged (as the `Scenery`'s background), no textures. Target: under 0.1 ms at
  1920 × 1080 on a mid-range laptop GPU (to measure).

### The glass

From outside, wherever the view meets the sphere:

- **A tint** (`glass.color`, `glass.opacity`) over the whole disc; may be 0.
- **Fresnel** (`glass.fresnel`, `glass.exponent`): `(1 − cos θ)^exponent`, θ between the view and
  the sphere's normal where it meets it: strongest toward the edge, clear in the middle, the
  hint of a sphere.
- ⚠️ **From close by**, nearly every view below the horizon meets the sphere at a slant, so a
  plain Fresnel lights half the screen (found 2026-12-10). The concept tries both: fading it
  inward from the edge over a width in pixels (no more than a share of the orb's apparent
  radius), and fading it out as the camera comes down.
- **To try in the concept**, kept only if they help the sense of glass: a soft highlight from a
  fixed direction, and the far wall seen through the near one, fainter.

From inside (`glass.inside`, off by default): the inner wall at the far root. The risk, seen in
the 2026-12-10 concept: a view level with the camera meets the wall most at a slant, so a
Fresnel draws a bright band at eye level all round, which reads as a horizon above the wells.
To try instead: a faint, broad shading by how far above the camera's level the wall is, no
band. Kept only if it reads as a huge glass sphere and not as an artefact; else dropped.

### The boundary

Never drawn from inside. Crossing MSL both fade over the last few hundred metres (tuned in the
concept), so nothing pops on the way through. Close to the ground the edge is the horizon: the
glow a band over it, the line the horizon itself.

- **`glow`**: outward from the edge, by how high the view passes over MSL (`above`, the ray's
  closest approach to the sphere less its radius): `exp(−above / reach)`, `reach` in metres,
  never narrower than `minPixels` (the metres a pixel spans at the edge, as the `Scenery`'s rim
  takes them); `color`, `intensity`. Only off the disc: unlike the `Scenery`'s rim, nothing
  over the sphere itself (that is the glass's).
- **`line`**: a line along the edge, eased over a pixel: its distance from the edge in pixels
  from the angle below the horizon (`globeBelowHorizon`) over a pixel's angle; `width` in
  pixels, `color`, `opacity`.

## `SimpleGeoRelief`: flat land

The land at 0 m, for context only: where real heights matter, `GeoRelief` is the one to use.

```tsx
<SimpleGeoRelief
  layers={layers}
  outline={{ color: '#cfe6ff', width: 1.5, opacity: 1 }}
  fill={{ color: '#9cc7ff', opacity: 0.15 }}
/>
```

- **Drawn per pixel, no meshes:** a fullscreen layer on the far plane, after the orb's. Where the
  view meets MSL (from inside, the far root, with `backFace`), its latitude and longitude
  (`globeGeographic`) are looked up in the relief's height atlas (`SceneryReliefAtlas`, as
  `GeoMap` reads it): land where the height is 0 or more. So it is drawn past the far plane with
  no handover, and from inside at the cost of a second root.
- **`fill`**: the land see-through, `color` and `opacity`.
- **`outline`**: the coast, eased over a pixel, `width` in pixels, `color`, `opacity`: from one
  read and the height's slope per pixel (`reliefWaterline`'s way), or from four neighbours
  (`GeoMap`'s outline); decided when built. At the orb's edge, where the hit jumps, the line
  fades with the boundary.
- **Its tiles**, as `GeoMap`'s: the `World`'s `'relief'` store when a `GeoRelief` with the same
  source shares it, else a store of its own fed by the `dataTile` generator; chosen out to the
  horizon by their cells' size on screen, the far plane left out. Only heights are read.
- **Reports 0 m:** it is not the `World`'s relief (no `addRelief`, no ground, no heights), so
  every layer takes its no-relief path, flat at its `height`.
- **Trade-off:** drawn as background, it lies behind every opaque object and never tints it. A
  see-through layer (`GeoPolygons`, the graticule) blends over it.
- **Data:** the demo's world layer has 18 km cells, so its coasts are coarse close up; finer
  layers where loaded. A vector coastline would be a new dependency: not now.
- Target: one index read and one height read per pixel where the view meets the sphere, under
  0.3 ms full screen (to measure).

## The geographic layers on it

Every layer works as without a relief, at its `height` (0 by default). Drawn in this order:
the host's background, the orb, `SimpleGeoRelief`, then the layers (tile layers at
`renderOrder` 999 without a `Scenery`, tubes, symbols), then labels.

- **The far side, from outside:** tile layers face outward and are drawn front faces only by
  default, and their tiles wholly past the horizon are not chosen, so nothing of them shows
  through the orb. A layer drawn `'both'` (or `'back'`) shows the far side of a tile across the
  horizon: wanted on a see-through orb, or hidden by [masking](#masking-past-the-horizon-optional).
  Tubes, symbols and tracks do show through: masking hides them, for a host that wants it.
  Labels hide themselves.
- **Past the far plane:** tile layers with `reach: 'horizon'` (the graticule's). Tubes and
  symbols keep their depth inside the far plane, as documented with a `Scenery`; to check
  without one.
- **OIT:** a tile layer gets its OIT variants only with a `Scenery`. With an `OITRenderPass` and
  no `Scenery`, to check and mend (attach them regardless).
- **The graticule** works as now: at MSL, over the glass and the land, its labels as now. From
  inside, as its `backFace` says.

## Back faces: inside the orb

Inside is the camera below MSL (the disc's plane included). Per layer:

- `backFace?: 'none' | 'overhead' | 'all'`, default `'none'`:
  - `'none'`: nothing of the layer from inside;
  - `'overhead'`: only what lies above the camera's level, the cap of the inner wall over it
    (from 2 km down, a cap about 160 km in radius: `√(2Rh)`);
  - `'all'`: the whole inner wall, the far side of the Earth too when looking down.
- `backFaceOpacity?: number`, 0 to 1: how strongly it is drawn from inside.
- On `GeoTileLayer` (so `GeoPolygons`, `GeoGraticule`), `SimpleGeoRelief`, `GeoSymbols`,
  `GeoTubes`, `GeoLabels` and `GeoTracks`. The orb's own is `glass.inside`.
- Applied only while the camera is inside, so from outside the far side never leaks.
- Labels and symbols stay readable, not mirrored (labels turn to read left to right already,
  `flip`).
- **For tile layers, two ways (decided when built):** both faces always, with a uniform test per
  pixel (`gl_FrontFacing`, and for `'overhead'` above the camera's level by the camera's up),
  so no program changes; or switching `side` (`GeoTileLayer`'s, 2026-12-16) while inside, which
  three compiles as another program (`doubleSided` is in its program key): both compiled ahead.

## Masking past the horizon (optional)

A switch on the `World` (name open), off by default, the host's choice; useful in any `World`
on the globe without an opaque relief, not only under the orb.

- A point `h` over MSL is past the camera's horizon where its angle from the camera's foot
  passes `acos(R / d) + acos(R / (R + h))`: the allowance `geoTileInView` makes, so the layers
  and the tiles agree.
- `GeoTracks` per object on the CPU; `GeoSymbols` and `GeoTubes` per instance in the vertex
  shader. No allocations per frame.
- Tile layers have it already (2026-12-17): `uGeoTileOcclude` on their flat materials turns on a
  test per pixel (`globeHorizonSide`, globe.glsl: this angle as a plane, exact per pixel), on
  with a `Scenery` (layers.md, "Past the globe's horizon"); the switch sets it too.
- From inside it does nothing: back faces decide.
- Later: stage content (a `UtmArea`'s data, wellbores) hidden as a whole when its field lies
  past the horizon.

## Considered, not chosen

- **Latitude and longitude lines in the orb:** no; a `GeoGraticule` over it is the graticule.
- **A depth-only sphere to hide the far side:** the background is drawn after the scene with a
  depth test, so it would hide the orb itself (2026-12-10).
- **An inward glow along the edge, clear in the middle** (the 2026-12-10 concept): reversed to
  an outward glow; the glass's Fresnel is the inward hint.
- **A band at eye level from inside** (the same concept): mistaken for a horizon.
- **The orb as a mode of the `Scenery`, shown where there is no relief:** a `Scenery` needs a
  relief; the orb replaces it instead.
- **A vector coastline set:** a new dependency.
- **A flat look on `GeoRelief` itself:** its meshes end at the far plane without a `Scenery`, and
  it would still report real heights to the layers.

## Open questions

- Who sets the globe's camera uniforms without a `Scenery`: the orb, or the `World` for everyone?
- The glass from close by: faded by pixels from the edge, by altitude, or both?
- The glass from inside: kept or dropped (the concept decides).
- Back faces for tile layers: both faces and a test per pixel, or switching `side`?
- `SimpleGeoRelief`'s coast: the slope per pixel or four neighbours? Heights only from the
  generator, to load less?
- The defaults: colours, glow reach, line width, `backFaceOpacity`.
- The masking switch's name and where it lives on the `World`.

## Order of work

| Step | What | Checked by |
|--|--|--|
| E1 | **The concept: `BasicGlobeOutline`.** `src/components/BasicGlobeOutline/`: the component, its material, `shaders/basic-globe-outline.glsl`, a story (a `World` on the globe, no `Scenery`, no relief, a dark `BackgroundGradient`, the graticule and the discoveries, a short far plane) with controls for the glass (tint, Fresnel, highlight, far wall, `inside`), `glow` and `line`. Not exported yet. | typecheck, oxlint; in the shared tab: the whole Earth from 20 000 km, from 3 000 km, 2 km over the field, 2 km under it (`inside` on and off); agreed with the user |
| E2 | **`SimpleGeoRelief`**: its tiles (shared or its own), the fullscreen layer, `fill` and `outline`. | the same poses with the demo reliefs; with a `GeoRelief` beside it sharing the store |
| E3 | **Back faces** on every layer; tile layers' OIT variants without a `Scenery`; the layers past a short far plane without one. | the poses from inside, each `backFace`; a `RenderingPipeline` with an `OITRenderPass` |
| E4 | **Masking** past the horizon, optional. | tubes and symbols on the far side, from 20 000 km |
| E5 | **Exports and documents**: `main.ts`; layers.md, world.md, scenery.md (the subsurface's note on a hologram look), tiles-redesign.md (the parked item); unit tests of the pure maths (inside or not, the horizon's angle, a width in pixels) in existing test files. | lint, typecheck, the tests related |

## History

- **2026-12-10** (the subsurface clean-up, step E): a shell at MSL where a `Scenery` has no
  relief. A concept rendered headless: a fixed-width rim glowing inward (about 20 px), clear in
  the middle, a soft halo outside. Then: nothing from inside (a band there reads as a horizon);
  the globe view an alternative to the `Scenery`, not part of it; masking the far side a
  `World` feature; land as an outline from the relief's heights. Parked.
- **2026-12-14 and 15**: this design. The boundary radiates outward; the glass matters more than
  the boundary; the glass may be seen from inside; drawn past the far plane as the `Scenery`;
  `SimpleGeoRelief` flat, reporting 0 m; back faces per layer, `'overhead'` or `'all'` the host's
  choice; masking optional.
