# Tiles redesign: data tiles, meshes per tile

> **Status (2026-12-13): migrated.** `GeoRelief` draws the data tiles, and today's relief is gone
> with its code ([the migration](#the-migration-2026-12-10), step 6). [tiles.md](./tiles.md) is the
> system as built; this document is its design and record.
>
> **Status (2026-12-08): prototype, steps P1–P3 done ([P1–P2](#the-prototype-p1p2-2026-12-07), [P3](#the-prototype-drawn-p3-2026-12-07), [skirts and parity](#skirts-swaps-and-parity-2026-12-07)), reviewed and drawn from the tiles in ([2026-12-08](#drawn-from-the-tiles-in-2026-12-08)); how the tiles are shared by all that reads them agreed, its core built ([tiles as a service](#tiles-as-a-service-design-2026-12-08)); the seams free and skirted per draw ([2026-12-08](#seams-free-borders-skirts-sized-per-draw-2026-12-08)), the fills cut and the borders still ([2026-12-09](#static-borders-and-skirts-that-stood-up-2026-12-09)).** A redesign of the relief's tiles after the
> stabilisation work of 2026-11 and 2026-12 ([tiles.md](./tiles.md) is the system as built). The
> tiles become the data's: one quadtree, chosen once, shared by every kind of data on the globe,
> each tile drawn with a mesh made from its data (Delatin, as the surfaces and the zone stack
> are). Measurements, research and a spike below; the [staged plan](#staged-plan) decides by
> measurement at each step.

- [Why](#why)
- [What the current design costs](#what-the-current-design-costs)
- [What others do](#what-others-do)
- [The design](#the-design)
- [The spike (2026-12-07)](#the-spike-2026-12-07)
- [The prototype, P1–P2 (2026-12-07)](#the-prototype-p1p2-2026-12-07)
- [The prototype drawn, P3 (2026-12-07)](#the-prototype-drawn-p3-2026-12-07)
- [Skirts, swaps and parity (2026-12-07)](#skirts-swaps-and-parity-2026-12-07)
- [Drawn from the tiles in (2026-12-08)](#drawn-from-the-tiles-in-2026-12-08)
- [Tiles as a service (design, 2026-12-08)](#tiles-as-a-service-design-2026-12-08)
- [The sea, the clouds, the weather and the wind](#the-sea-the-clouds-the-weather-and-the-wind)
- [Risks and open questions](#risks-and-open-questions)
- [Staged plan](#staged-plan)
- [The migration (2026-12-10)](#the-migration-2026-12-10)

## Why

The relief is slow to settle (1–2 s a view change), its coast moves as levels change, its tiles
flicker in and out after quick moves, it once stopped refining altogether, and it draws some
710 000 triangles at 15–17 ms of GPU time where far less shows. Each of these was fixed in turn;
each fix brought the next. The cause is one structure doing four jobs. A quadtree tile is:

1. **the unit of data**: a build merging up to five layers, a texture slot, a share of the budget;
2. **the unit of geometry**: more triangles near the camera means deeper tiles;
3. **the unit of visual change**: swaps commit regions of tiles, blended, waiting on each other
   (`TileCommits`), stitched across up to four ancestors (`TILE_STITCH`);
4. **the coast**: the water meets the triangles, so the waterline moves with every level of
   geometry, whether the data under it changed or not.

So detail near the camera costs tiles; tiles cost builds, slots and budget; every level of
geometry is a visible swap needing regions, neighbour rules, merges and stitching; and the
companion's latency turns that state into ordering bugs.

## What the current design costs

Measured on the demo reliefs, at three views saved over Lysefjorden (1 km up, looking up the
fjord), 55 km over it, and 55 km over a place further north.

**It splits past the data.** Near Lysefjorden the finest data is EMODnet DTM 2020 averaged to
7.5″ under the fjord (232 × 119 m) and ETOPO 2022 15″ on land (463 × 238 m); the finest in the
demo is EMODnet 3.75″ about Volve (116 × 60 m). Tiles hold all the data there is (`leaf`) from
depth 12, where their triangles are some 80 m apart. Since 2026-12-02 a leaf is split by its
error as any tile, and that error is the gap between its triangles and the surface interpolated
between data points, which never runs out:

| Depth | 12 | 13 | 14 | 15 | 16 | 17 | 18 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Error, a tile under the camera (m) | 31.7 | 9.4 | 3.5 | 1.5 | 0.46 | 0.46 | 0.02 |

From 600 m up the choice drew to depth 18 (19 seen in the browser): on land 6–7 levels past what
the data holds, 4 000–16 000 times the tiles over the same ground.

**Its triangles go where nothing shows.** The squares out of view kept for quick moves
(`aside`) were drawn with the full patch: 133 000 of 280 000 triangles at the first view,
135 000 of 292 000 at the second.

**Its budget leaves little cache.** What the near tiles hold for those depths is held instead of
tiles the camera may come back to: moving about one place builds again what it let go.

**Its builds are slow when cold.** A tile takes 17 ms to build with its data's windows read, and
averaged 77 ms over a session, reads included.

**Its rules keep growing.** The tile system is some 8 450 lines over 13 files, touched by 42
commits since 2026-11-15; its comments record 18 dated changes of rule. On 2026-12-04 alone six
special cases were added, each for the last: the drawn tiles' ancestors kept in (their slots
were handed to other tiles), the squares out of view and their exceptions in the swaps, choices
held a run and weighed against what is shown, a choice deferred a run, and the swaps held still
while a choice is held. The contracts below caught them; they would catch the next.

**It chooses tiles four ways.** The near tiles, the overview past their reach, the ground maps
the sea and the clouds read (`scenery-ground.ts`), and each raster layer (`GeoTileLayer`) choose
their own tiles, and the layers that lie on the ground (`GeoTileLayer`, `geo-tubes.ts`, the
contour labels) replay the relief's edges and stitching to meet it.

**The contracts** (`tests/relief-frame-contracts.test.ts`, on the stage's frame loop in
`tests/relief-frame-harness.ts`; heavy) replay a session as a user has it (in from space to the
skerries off Stavanger, over to Lysefjorden, three views saved and jumped between at random, a
fast zoom out) and hold: C1, held still, every tile in view is drawn as chosen; C2, the same
tiles whatever the way there; C3, no holes on the move; C4, no tile drawn, let go and drawn
again while held still; C5, the saved views fit in together and jumping between them builds no
tile again. They carry over to the new design, defined on what is seen (coverage, the data
drawn per region, nothing undone).

## What others do

From the sources (links per claim); MSFS 2024, Google Earth's terrain and the Cesium tiler's
simplification have no public technical account.

- **Microsoft Flight Simulator** (2020; Lionel Fuentes, [GDC 2022](https://www.asobostudio.com/files/inline-images/Designing_Terrain_System_Fuentes_Lionel.pdf)):
  a Bing-style quadtree; a tile is a bundle of separately streamed data (elevation, aerial
  imagery, water mask, vector data, …), each with its own state, and drawn with the best data in
  so far, a parent's where its own is not (slides 20, 27). Elevation tiles are regular grids
  (15 shared index buffers, slide 23); cracks are hidden by skirts (slide 25). Water and coasts
  come from vector data, made into a distance field per tile and decided in the pixel shader
  (slide 61); flattening the water against the elevation "pops" as levels change (slide 63).
  Nothing is said of blending between levels.
- **Cesium** ([quantized-mesh](https://github.com/CesiumGS/quantized-mesh), [CesiumJS](https://github.com/CesiumGS/cesium)):
  irregular meshes per tile; tiles chosen by screen-space error (2 px by default); a tile is not
  refined where its children would only be upsampled from it (`upsampledFromParent`,
  `QuadtreePrimitive.js`), the rule against splitting past the data; imagery follows the
  terrain's choice (one selection, `ImageryLayer.js`); the water mask is a 256 × 256 raster per
  tile, read in the fragment shader; skirts; levels swap without a blend.
- **OGC 3D Tiles and Google Photorealistic 3D Tiles** ([spec](https://github.com/CesiumGS/3d-tiles/blob/main/specification/README.adoc),
  [Google](https://developers.google.com/maps/documentation/tile/3d-tiles)): a geometric error
  per tile, refined by screen-space error; terrain, imagery and the seabed baked into one mesh;
  no transition in the spec (3DTilesRendererJS crossfades).
- **MapLibre** ([terrain.ts](https://github.com/maplibre/maplibre-gl-js/blob/main/src/render/terrain.ts)):
  a regular 128 × 128 grid per elevation tile, skirts, and every other layer drawn into textures
  per terrain tile: one selection.
- **Meshes from grids**: [Delatin](https://github.com/mapbox/delatin) (Garland–Heckbert greedy
  insertion; ours is a modified copy, `sdk/geometries/delatin.ts`, with constrained edges and
  holes) and [Martini](https://github.com/mapbox/martini) (RTIN: an error hierarchy per tile, a
  mesh for any error); neither matches its neighbours' borders by itself.
- **Borders and transitions**: locked shared borders, so tiles made apart meet ([Nanite,
  SIGGRAPH 2021](https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf),
  slide 31); geomorphs, each vertex moved from the coarser surface to its own ([Hoppe 1998](https://hhoppe.com/svdlod.pdf),
  [CDLOD](https://github.com/fstrugar/CDLOD/blob/master/cdlod_paper_latest.pdf)). No published
  engine geomorphs between two unrelated irregular meshes.

What all of them share: **one tile selection with the data bundled per tile, a parent's data
where a tile's own is not in, and the coast as data, not geometry.**

## The design

1. **The tiles are the data's.** One geographic quadtree (the keys and layout of today), chosen
   once and shared by every kind of data on the globe: elevation, raster layers, the water mask,
   subsurface grids. A tile is a bundle: each kind is streamed into it on its own, and drawn
   from the tile's nearest ancestor holding it until it comes. Each kind stops at its own
   resolution: a key goes finer only for the kinds with finer data there.
2. **The choice is light.** By screen-space error, as today, but never past the finest data
   under a tile (Cesium's rule, judged by the data's spacing). No history, no budget steps for
   geometry, no regions: cheap enough each frame on the main thread (measured at 1.8 ms at the
   median, 18 ms at most: [still open](#the-prototype-p1p2-2026-12-07)).
3. **A mesh per tile, from its data, by Delatin.** Delatin, as the surfaces and the zone stack
   use, its holes too, so subsurface grids can be drawn the same way. One refinement run keeps a
   mesh at each of a few errors; a tile is drawn with the coarsest within its error at its
   distance. Vertices lie where the data has its detail, so nothing between data points is cut
   off at the data's own depth.
4. **Borders by position.** A side's heights are read by its position alone, the same for every
   tile holding a point, not from each tile's own reading of the data (which differs by depth),
   and refined as the inside is: neighbours at the same depth, refining the same heights to the
   same error, pick the same points. (Until 2026-12-08 each side was locked to 16 points at every
   depth, `Delatin.lockBorder`: the edges lay up to 62 times the mesh's error off the data,
   [below](#seams-free-borders-skirts-sized-per-draw-2026-12-08).) Between depths and meshes,
   cracks are closed by skirts: each draw hangs a wall below its edges as deep as the widest
   crack to what is drawn across them can be, from the two meshes' errors and the data's detail
   along the side (`dataTileSkirts`). Neighbours may be any number of levels apart (no neighbour
   rule; [below](#skirts-swaps-and-parity-2026-12-07)). The border is drawn still: its vertices
   neither morph nor swap, so the cracks stay within the meshes' errors and do not move
   ([below](#static-borders-and-skirts-that-stood-up-2026-12-09)).
5. **Change only when the data changes.** Each square is drawn from the finest tile in over it,
   a finer one shown as soon as it is in, the base level always in under everything
   ([below](#drawn-from-the-tiles-in-2026-12-08); until 2026-12-08 the commits were gathered over
   100 ms, [below](#skirts-swaps-and-parity-2026-12-07)). Its new vertices start at the old
   surface's height there and move to their own (a geomorph, the old heights read exactly from
   its triangles, dataTileMeshLocator), all but its border's; its shading, the coast with it, is
   its own at once. The switch between a tile's meshes blends by distance (the vertices a finer
   mesh adds toward the coarser one's surface, none on the border). Moving the camera changes
   only which of a tile's meshes is drawn.
6. **The coast is data.** A water mask (or distance field) per tile, from the finest data under
   it, read per pixel: the waterline follows the data and moves only when finer data comes, a
   few times on the way in, not at every level of geometry.
7. **Layers by position, draped.** A raster or polygon layer keeps its own tiles through the
   shared keys, a parent's while its own load, and is drawn draped (decided 2026-12-08): the
   relief's drawn triangles drawn again with the layer's shader, clipped to its tiles, by the
   same vertex maths, so it meets the ground exactly. What lies on the ground (tubes, tracks,
   symbols, labels) asks the drawn ground's height: of the meshes, or of a map of the ground
   drawn on the GPU, as the ground handed to the zone stack is today
   ([the answers](#the-answers)).

Gone: the swaps of geometry (`TileCommits` for it), the squares out of view and their fills,
the stitching across ancestors, the held and deferred choices, the budget steps. Kept: the
streamer, the texture slots, the globe and its layout, the companion for builds, the shading per
pixel, the harness and the contracts.

## The spike (2026-12-07)

A test (not kept) took each view's drawn tiles in view, replaced each with its ancestor at one
level past its finest data (depth 12 on land there, 13 under the fjord), covered the ground with
those, built each one's merged heights 128 cells a side, made a Delatin mesh within 2 px at its
nearest point, and added the coast as constrained edges.

| View | Tiles in view today (depths) | Triangles today | Data tiles (depths) | Triangles at 2 px | at 1 px |
| --- | --- | --- | --- | --- | --- |
| 1 km over Lysefjorden | 130 (5–15) | 133 000 | 48 (5–13) | 37 500 | 55 000 |
| 55 km over it | 71 (3–12) | 112 000 | 72 (3–12) | 44 000 | 55 000 |
| 55 km further north | 18 (3–9) | 35 000 | 21 (3–9) | 22 000 | 28 000 |

Per tile: the merged heights 3–4 ms warm, 6–13 ms cold; the mesh 1–4 ms; the coast's edges
2–4 ms with no failures (18 800 coast points over 46 tiles at the second view). Some 10 ms a
tile, against today's 17–77 ms. The nearest tile at the first view took 18 000 triangles to
follow the interpolated surface within 0.6 m: a floor on the error, set by the data's own
precision, would bound that. The coast was then taken out of the meshes in favour of a mask
(design point 6): none of the engines above draws it as geometry.

Not yet tried: the geomorph, drawing the meshes, GPU time (the borders and several meshes a tile:
[spike 2](#spike-2-borders-and-meshes-at-several-errors-2026-12-07)).

### Spike 2: borders and meshes at several errors (2026-12-07)

The same tiles, each mesh's border locked to B points an edge (border pixels never picked by the
refinement), and three meshes kept from one run, at 4, 2 and 1 times the tile's 2-px error.
Triangles of the mesh drawn (at 2 px), and the time for all three:

| View | Free border | Locked, B = 16 | Locked, B = 32 |
| --- | --- | --- | --- |
| 1 km over Lysefjorden | 31 058 (2.2 ms) | 32 126 (5.4 ms) | 35 326 (9.0 ms) |
| 55 km over it | 6 589 (1.4 ms) | 9 026 (3.7 ms) | 13 606 (7.3 ms) |
| 55 km further north | 4 289 (2.2 ms) | 4 544 (4.4 ms) | 5 902 (8.0 ms) |

- No locked mesh gained a border point beyond those seeded; neighbours at the same depth met
  exactly on all 166 shared edges (0.000 m).
- The fixed border is a floor on a far tile's triangles: +37 % at the 55 km view at B = 16, twice
  that at 32. B = 16.
- Between neighbours a level apart the finer tile's points between the coarser's lay up to
  190–280 m off its edge: snapping them is not optional. And the points both hold differed by up
  to 22.6 m, each depth reading the data at its own level of detail: hence border heights by
  position (design point 4).

`Delatin.lockBorder(segments, heightAt?)` and `Delatin.meshes(errors)` are in
(`sdk/geometries/delatin.ts`, `tests/delatin.test.ts`); the surfaces and the zone stack, which do
not lock their borders, are unchanged. (The lock was taken out again on 2026-12-08:
[free borders](#seams-free-borders-skirts-sized-per-draw-2026-12-08).)

## The prototype, P1–P2 (2026-12-07)

Not exported yet: `buildDataTile` (`sdk/geometries/data-tile.ts`) and `DataTileFrame`
(`sdk/tiles/data-tile-frame.ts`), measured on the session of the contracts by
`tests/data-tile-harness.ts` (the same simulated clock and screen as today's harness, builds of
8 ms on one worker, the demo reliefs' tiles built for real).

**A data tile** (P1) reads its heights 128 cells a side, locks its border to 16 points a side
read by position (`sampleGeoReliefLine`, at the data's finest level), and keeps a mesh at its
size's error (its span / 64), halving to a floor of 0.5 m where it holds all the data there is
(`final`: a mesh of 32 cells a side would be twice as dense as its finest data). Final tiles are
never split; the choice judges others by their coarsest mesh's error. Some 8 ms a tile.

Since 2026-12-12 a tile is final only once its grid also follows the globe's curve within that
floor (`dataTileFollowsCurve`: the sphere sags under a cell's diagonal by at most 0.5 m, from
depth 6). A tile holding no data at all, flat at the base, was final from the root: refined toward
the floor through 19 meshes up to its whole grid, each one's error measured in space, 3 s a
depth-1 tile. With a regional layer alone (the relief tiles story's North Europe) the 170 tiles of
the base level took 270 s to build, against 2 s with the world's, and those empty tiles still
drew the base as flat 78 km cells sagging 120 m under the sphere, never split to follow it. Now
they split by their cells as any tile does, three meshes each: 1.3 s for the 170.

**Nested meshes** (dropped after P3, [below](#the-prototype-drawn-p3-2026-12-07)). A vertex blending toward the coarser mesh as a tile is drawn farther needs
the coarser mesh's surface under it, and Delaunay refinement is not nested: a finer mesh's
triangles straddle the coarser's, and at the switch the surface popped by up to 1.56 times the
coarser mesh's error (some 3 px). `Delatin.meshes(errors, true)` locks each kept mesh's edges
(no flip, a split edge's halves locked too), so each finer mesh subdivides the coarser one and
the blend is exact. It costs 1.7–2.3 times the triangles at the finer meshes; switching at 1 px
instead would cost as many and still pop.

**One vertex array a tile.** Delatin only adds points, so a mesh's vertices are the coarser
one's and more: a tile holds its vertices once (16-bit grid positions, heights, the surface each
blends toward (`coarser`), border codes), and each mesh its count and 16-bit triangles; the
vertices a mesh adds (from the previous mesh's count on) are the ones that blend. 152 KB a tile
at the first view (vertices 37, triangles 99, water mask 16), 63 KB at the second; it was 425 KB,
and the budget then thrashed.

**Swaps start from the surface they replace.** A swap's vertices start at the replaced tile's
surface under them, exact: its triangles bucketed 16 × 16 (`dataTileMeshLocator`), read once a
swap. Under 0.2 ms a frame at p95; 14.5 ms once, for a swap of 634 tiles at once.

**A byte budget.** `fitTileBudget` takes a size per tile (default 1: today's stage unchanged).
The frame has one budget, 128 MB, for what it chooses (a tile in by its bytes, one wanted by
the mean of those in) and for the streamer. A count of tiles did not do: tiles differ five times
in size, and with today's 921 tiles in 64 MB the stream thrashed (819 tiles built again at the
skerries).

**The contracts** (`tests/data-tile-contracts.test.ts`, heavy): C1–C5 hold, the same session as
today's (`tests/relief-session.ts`).

Each view settled alone, from a cold start (settled: until 0.5 s passed with nothing loading or
swapping, those 0.5 s included):

| View | Tiles drawn (depths) | Triangles | Held | Settled | Today: tiles (depths), settled |
| --- | --- | --- | --- | --- | --- |
| The skerries, 3 km up | 634 (8–13) | 54 600 | 74 MB | 8.1 s | 268 (3–12), 7.9 s |
| 1 km over Lysefjorden | 95 (8–13) | 26 700 | 24 MB | 2.2 s | 211 (0–16), 7.1 s |
| 55 km over it | 250 (3–12) | 22 300 | 24 MB | 3.8 s | 173 (3–12), 6.2 s |
| 55 km further north | 19 (3–9) | 8 800 | 7 MB | 1.2 s | 82 (3–10), 5.0 s |

The session, both systems: no holes on the move, nothing built again in the jumps; time from
arriving to settled at the first view 0.3 s (today 3.2 s), the second 0.5 s (1.4 s), the third
already in (1.2 s); at the skerries 5.8 s (5.4 s). The data tiles built 1 481 tiles against 764,
and held up to 115 MB (today's tiles 29 MB, besides their 64 MB of texture slots).

**Open, for P3** (taken up [below](#the-prototype-drawn-p3-2026-12-07)):

- **Tiles at a low, oblique view.** A tile not final has one mesh, at its size's error, so at
  2 px it splits until it spans some 128 pixels: 634 tiles at the skerries (225 at a 1.5 times
  coarser error). Meshes finer than its size's error, down to what its own grid holds, would draw
  fewer, larger tiles; when a tile's grid is too coarse for the error asked is the open rule.
- **The choice on the main thread** takes 1.8 ms a frame at the median, 6.1 ms at p95 and 18 ms
  at most (7.9 ms at the median at the skerries), every frame. Today's runs on the companion
  only when something changed. To be gated, as today's, or moved off the main thread.
- **Snapping** looks only at a neighbour at the same depth whose parent is drawn; merges drawn
  from their target's mesh are not clipped to their square yet.

## The prototype drawn, P3 (2026-12-07)

**Split by cell size.** A tile not final keeps nested meshes too, from two of its cells' error
down to half a cell (3 meshes), and splits once its cells span more than `cellPixels` (4) at its
nearest point, judged as an error at `pixelError` (its cell × `pixelError` / `cellPixels`); by
then a mesh within `pixelError` needs half a cell. At the skerries 185 tiles instead of 634.

**The frame on the companion** (`dataTileFrameTask`), told the tiles' metadata alone
(`DataTileInfo`: final, cell, heights, bytes, meshes' errors); the main thread's
`DataTileHost` keeps the streamer, drops an answer drawing a tile gone meanwhile (stale), and
reads the swaps' start heights. Chosen for a view wider than the camera's (`ReliefChoiceGate`),
again halfway through its margin (`ahead`), the answer coming a frame later. A split tile's
child in view not in yet is drawn from it meanwhile (`fill`): without, the horizon reaching
further as higher tiles came in drew the parent whole and merged its other children, refined
again a few frames later (C4 failed). The session's moves turn the camera over the move (a pose
looking straight down started one with a turn in its first frame, which C3 counted as a hole).

On the session (`tests/data-tile-harness.ts`): C1–C5 hold, on four seeds. The main thread
0.01 ms a frame at the median, 0.82 at p95, 9.5 at most (the start heights of a large swap);
the companion runs on 995 of 2 229 frames, 2.2 ms at the median, 11 at most; no answer stale,
no tile built again; 1 051 builds, 61 MB at most. Each view settled alone:

| View | Tiles drawn (depths) | Triangles | Held | Settled |
| --- | --- | --- | --- | --- |
| The skerries, 3 km up | 185 (7–13) | 55 900 | 19 MB | 3.2 s |
| 1 km over Lysefjorden | 90 (8–13) | 29 900 | 17 MB | 2.2 s |
| 55 km over it | 56 (9–10) | 28 500 | 8 MB | 1.7 s |
| 55 km further north | 30 (9–10) | 10 600 | 9 MB | 1.6 s |

**Drawn** (`DataTilesRelief`, `Debug/Scenery/Relief tiles` with `tiles` DATA): one mesh per tile
from a pool, a geometry per mesh over the tile's shared vertices; in the vertex shader the
distance morph, the swap's geomorph and the snapping (each border point between a coarser
neighbour's lies on its edge, `DataTile.snap`); shaded per pixel from the tile's grid (half
floats, an R16F texture), the coast where it crosses 0. In the browser (1860 × 1265 at 1, the sea
off), against today's at the same pose, each settled from where the camera was:

| View | Data tiles (deepest) | Triangles | Settled | Today (deepest) | Triangles | Settled |
| --- | --- | --- | --- | --- | --- | --- |
| 3 km from Lysefjorden | 151 (13) | 70 000 | 3.4 s | 531 (16) | 730 000 | 2.5 s |
| 55 km over it | 58 (10) | 30 000 | 0.8 s | 198 (12) | 320 000 | 3.2 s |
| 5 km from the coast west | 145 (13) | 40 000 | 3.7 s | 329 (13) | 490 000 | 3.0 s |

No seams were seen between tiles, a level apart included; the coastlines match today's. The
frame's GPU time (interleaved, each held 20 s) was 3.7–9.6 ms against 5.6–5.9 ms, too noisy to
rank. The main thread took 4.9–5.2 ms a frame against 1.6–1.9 ms: the view's own update 0.6 ms,
the rest three.js's per draw, some 150 of them where today's relief is one instanced draw.

**The coast converges.** Over the skerries (160 × 160 points, some 60 m apart), land or water
from each depth's grid against the finest data read by position: 1.41 % of the points unlike it
at depth 8, 0.35 % at 9, 0.09 % at 10, 0.04 % at 11, 0.02 % at 12, none at 13; from one depth
to the next, 1.14 % changed at 9, 0.27 % at 10, under 0.06 % after. What moves, moves at the
coarse depths, drawn with cells of 4 pixels at most.

**Fixed after a look in the browser** (2026-12-07):

- **Nesting dropped.** Locked edges keep Delatin from flipping, so each point a finer mesh added
  split an existing triangle into thinner ones: 45–53 % of a nested mesh's triangles were over 20
  times longer than wide (0–2 % not nested), with 40–90 % more of them. The meshes are no longer
  nested; the vertices a finer mesh adds still blend toward the coarser one's surface, within
  twice its error at the switch (1.6 times measured). The inside is seeded at a 4 × 4 lattice
  (`lockBorder`'s `inner`), so a mesh with few points of its own fans out from them, not across
  the tile from its border.
- **The globe's curve.** A mesh refined on the heights alone drew a tile of 90° as a few flat
  triangles, sagging up to 1 870 km below the sphere (a dented Earth from afar). They are refined
  on the heights less the sphere's drop below the plane at the tile's middle (`dataTileDrop`),
  so a triangle strays from the globe's surface no more than from the data; a snapped border
  point lies on the coarser neighbour's edge as drawn, straight in space.
- **Shading** from the data's smooth slopes (`buildGeoReliefTile`'s normals, an RG8 texture),
  not differences of the half-float heights, which showed each data cell as a facet; both with a
  border of one, so tiles meet.
- **The World knows they draw the ground** (`addRelief`, as a `GeoRelief`): the sky drew its
  flat seabed under them, and the hollow lay open.
- **Wireframe**: three draws one only of a geometry with a `position`.
**Open, after P3:**

- **Draw calls**: one multi-draw per pass since ([below](#skirts-swaps-and-parity-2026-12-07));
  the frame's GPU and main-thread time against today's still to be measured.
- **Start heights** on the main thread: up to 27 ms once, for a swap of many tiles at once; to
  the companion or the tiles' worker, or spread over frames.
- **A jump** shows a frame of nothing where new ground turns into view (the companion's answer
  a frame later; today's squares out of view hid it): an always-held coarse layer would cover
  it, the overview folded in.
- **The look**: today's, since ([below](#skirts-swaps-and-parity-2026-12-07)); the sea reading
  the depth and the mask (step 4).
- **Building cold**: 3.4 s to settle at 3 km from Lysefjorden against 2.5 s, its tiles built on
  the generators' workers as today's are.

## Skirts, swaps and parity (2026-12-07)

**The neighbour rule dropped.** Keeping neighbours within a level (snapping, `balance`, the
commits waiting on neighbours) split tiles the data did not ask for and held back swaps that were
ready. Cracks between depths are closed by skirts instead (`DataTile.skirt`, a depth per side;
sized per draw since 2026-12-08, [below](#seams-free-borders-skirts-sized-per-draw-2026-12-08)):
deep enough to reach below a coarser neighbour's chord (read at 4 levels coarser) and a finer
neighbour's points (3 finer, read by position at 8 times the border's points), plus a metre.
Drawn from below the ground (`RELIEF_FROM_BELOW`) a skirt stands up instead, so no fin hangs into
the void. The tile test closes a gap of more than 5 m to a neighbour 1–3 levels finer. The frame
can still balance for comparison (`neighbours: true`).

**Swaps level by level, gathered.** `TileCommits.wait` `'none'` commits a tile once its own
children are in, rather than once the region's subtree has settled; `cadence` (100 ms) gathers
the commits coming in that window into one swap. On the harness, cold views:

| Policy | Near-final detail (skerries / V2) | Swaps per tile |
| --- | --- | --- |
| The subtree settled, neighbours within a level | 2.4 s / 1.0 s | 1.72 |
| Level by level, at once | 1.4 s / 0.6 s | 1.39 |
| Level by level, gathered over 100 ms | 1.4 s / 0.6 s | 1.29 |

The widest gap between neighbours seen was 3 levels; no move drew a hole.

**Budget.** A data tile carries today's relief payload (`buildGeoReliefTile`: heights, normals,
layers; some 154 KB at 128 cells) so it fits today's texture slots and fragment shaders. With it
the session peaked at the 128 MB budget and evicted a view's tiles on the flights between views
(318 evictions, one tile built again). The budget is 256 MB (`DATA_TILE_BUDGET`), and C5 allows
rebuilds of up to 2 % of the views' tiles; the CPU copy of the payload is redundant (three keeps
the slots' data) and could be slimmed with slots pinned to resident tiles.

**Parity.** The data tiles are drawn with today's relief materials, look and Scenery
registration (`addRelief`, the ground, the sea's reach, the stage), only the vertex shader
swapped (`data-tile-mesh-vertex.glsl`, `RELIEF_DATA_TILES`), as one `BatchedMesh` multi-draw per
pass with each draw's placement, slot, depth and morph in a texture. A tile's ancestor drawn over
a child square not in yet (a fill) is clipped in the fragment (cut as geometry since 2026-12-09,
[below](#fills-cut-to-their-squares-2026-12-09)). In the browser (1860 × 1265 at 1),
each settled from the last view, the images match today's (ramps, contours, the waterline, the
hollow, from below):

| View | Data tiles (deepest) | Triangles | Today (deepest) | Triangles |
| --- | --- | --- | --- | --- |
| 3 km from Lysefjorden | 137 (13) | 40 000 | 432 (17) | 560 000 |
| 3 km over the coast | 135 (13) | 20 000 | 317 (12) | 480 000 |
| Under Lysefjorden, looking up | 143 (13) | 30 000 | 327 (14) | 460 000 |

**The waterline** is an option of both reliefs (`waterline` on `GeoRelief`, a colour and a width
in pixels), drawn where the data's height crosses 0, antialiased by its screen-space gradient.

**Jumps** (2026-12-08; gone the same day, [below](#drawn-from-the-tiles-in-2026-12-08)). An
answer chosen for a view the camera has since left was not taken while the one drawn still
covered the camera (`reliefChoiceCovers`, the gate's own test): jumping between saved views drew,
for a frame, a set chosen for the other view (1 tile of 128 at 2 200 km). And the base level
(`DataTileHost.baseDepth`, 3: every tile down to it loaded last and never let go, some 26 MB) was
drawn wherever nothing chosen was in view (`TileCoverage`), clipped to the squares left bare: a
jump showed coarse ground for a frame or two, not the void.

**Land or sea by the data** (2026-12-08). Today's relief fragment takes the triangle's height in
two places: seabed whose triangle stands over the sea by more than a metre is drawn as dry land
(`RELIEF_ALOFT`), and land whose triangle sags under the sea with the view meeting the sea more
than two cells before it is left as past the horizon. Today's tiles crossing a coast are drawn
with their full patch, within metres of the data. The data tiles' meshes are not: far off they
lie kilometres off it (within `pixelError` on screen), and from 5 000 km whole triangles over
shallow sea were drawn as land, wedges of land as sea, changing with each refinement. Each draw
now carries its triangles' error (texel 5, 4 since 2026-12-09: its mesh's, the coarser one's it
morphs toward, the surface a swap starts from), and under `RELIEF_DATA_TILES` both tests allow
for it (`reliefDataTolerance`: 1 m + 1.5 × the error), measured at the point drawn
(`globeAltitude`, the chord between vertices included). Close up the error is centimetres and
both tests are today's. Settled, against today's at the same poses (1860 × 1265 at 1), the
pixels land in one and sea in the other, along coasts where the two read different depths of
the data: 1.2 % from 5 000 km, 1.1 % over the Baltic and 0.7 % over the Adriatic from 4 000 km,
0.1 % 3 km over the coast; none flip with the camera still, in either.

## Drawn from the tiles in (2026-12-08)

**A review.** A look at the whole (today's stage, its companion frame and commits, the
overview and its atlas, the ground maps, the sea, the void and the hollow, the layers on the hub)
and at the prototype found:

- **Today's swaps were back**, and more on top. The frame chose and swapped with today's
  `TileCommits` (regions, merges held and blended back, a gather cadence); to hide the
  companion's latency, answers were skipped where the camera had left their view, dropped as
  stale, and a cover was drawn from the base level on jumps: each fix for the last, as in today's
  system ([Why](#why)).
- **The base level loaded last**, below the frame's prefetches, and only the cover drew from it:
  never from finer tiles in.
- **Every swap blended the shading's heights** (`vReliefTileFrom`) from what it replaced. The
  coast, where they cross 0, swept between the two tiles' coasts over the blend; from a far
  ancestor (a fill, the cover, the first tiles after a jump: some 20 km cells at depth 3) over
  kilometres, and again at each level that came in, each waiting for the last blend to end.
- **The streamer let a region go in the order it loaded**: its ancestors first, leaving tiles under
  them that no choice could reach (it goes down through tiles in).
- **Nothing out of the chosen view was drawn** (no `aside`): turning or zooming out, the edges
  were the cover's until the next answer.

**The coast held still is the data's down to some 2 px.** Over inner Lysefjorden (some 1.3 km
wide; 681 × 1021 points about 28 m apart, read by position), the share of its water each depth's
grid draws as water, and with a water mask (each texel the share of the data under it below 0,
bilinear, over a half) of 256 texels a side:

| Depth | Cells (north–south) | Chosen with the fjord | Water drawn | With a mask of 256 |
| --- | --- | --- | --- | --- |
| 5 | 4.9 km | under 1 px | 0 % | 24 % |
| 6 | 2.4 km | 1–2 px | 5 % | 87 % |
| 7 | 1.2 km | 2–4 px | 82 % | 97 % |
| 8 | 611 m | 4–8 px | 96 % | 99 % |
| 9 | 306 m | 8–17 px | 98.5 % | 99.4 % |

So the fjord went to land on the fallbacks (the cover, a fill from a far ancestor) and swept back
in on the swaps, not because its tiles are too coarse.

**What changed:**

- **What is drawn is chosen on the main thread from the tiles in** (`DataTileDrawing`,
  `sdk/tiles/data-tile-draws.ts`), by the same rules as what is loaded, whenever the camera, the
  tiles in or the rules change: each square from the finest tile in over it (`fill`). The frame on
  the companion chooses only what to load (`held`, `want`, within the budget), the level a zoom-out
  or a turn draws from next fetched ahead (`prefetch`); its latency delays loading, never what is
  drawn. Gone: the commits, the cover, the skipped and stale answers.
- **The base level first and for good.** Every tile to depth 3 (170 tiles, 25 MB, cells of some
  20 km) is asked for ahead of all else, the coarsest first and at each depth the nearest the
  camera first, never let go, and nothing is drawn until all of it has come back
  (`DataTileHost.baseReady`, now `TileStore.baseReady`). Built in Node on one thread: 1.6 s, and 0.3 s before the first tile
  preparing the layers; depth 4 would add 512 tiles, 4.9 s and 77 MB.
- **A tile is drawn as soon as it is in.** Its square's vertices move from the coarser ground drawn
  there before (that tile and the mesh drawn there, `fromMesh`) to their own over `transition`; its
  shading, the coast with it, is its own at once (`reliefTileBlending` is false under
  `RELIEF_DATA_TILES`). A merge, a fill and new ground are drawn as they are at once.
- **The streamer** (all its users): of tiles as recently used the deepest go first, and a tile with
  one under it still in is never let go.

**Measured** on the session (`tests/data-tile-harness.ts`), on three seeds: C1–C5 hold, and two
more: C6, the base level asked for before any other tile and never let go; C7, no square drawn
from an ancestor while a tile between the two is in. Choosing what to draw took the main thread
0.2 ms at the median, 0.7–0.8 at p95 and 5–6.5 at most (some 2 100 frames a seed, chosen every
frame there; the view chooses only when something changed); its tile work in all 0.2, 1.3–1.4
and 10–12 (the most, a large swap's start heights). Each view settled alone from a cold start
(one simulated worker, 8 ms a tile):

| View | Base level in | Settled (P3) | Drawn (P3) | Triangles (P3) | Held |
| --- | --- | --- | --- | --- | --- |
| The skerries, 3 km up | 1.4 s | 4.4 s (3.2) | 162 (185) | 25 800 (55 900) | 51 MB |
| 1 km over Lysefjorden | 1.5 s | 3.1 s (2.2) | 64 (90) | 13 800 (29 900) | 26 MB |
| 55 km over it | 1.4 s | 2.9 s (1.7) | 32 (56) | 10 800 (28 500) | 20 MB |
| 55 km further north | 1.4 s | 2.6 s (1.6) | 20 (30) | 3 200 (10 600) | 17 MB |

The cold start pays for the base level first, some 1.4 s on one worker (the stories pool three).
Fewer tiles are drawn: they are chosen for the camera's own view, not the companion's wider one.

**Seen in the browser** (the `Earth` story, 1860 × 1265 at 1). At four views (1 km and 55 km over
Lysefjorden, 600 km up, the coast from 12 km) each settled with no square filled from an
ancestor, and held still no pixel was left undrawn. Found, for the next steps:

- **The borders are far coarser than the meshes.** Each side is locked to the same 16 points in
  every mesh, so along its edges the finest mesh lies off the data by up to 28 times its own
  error (17 m against 0.6 m, depth 13 over Lysefjorden; 29 m against 0.6 m, depth 10 in the
  mountains). The triangles touching the border, some 10 % of a fine mesh, hold 55–75 % of its
  slivers (longest edge over 10 times its height), fanned from the few border points into the
  dense inside: the bands along tile edges in the wireframe. A flat tile is the same 80
  triangles, 72 of them on its border.
- **Skirts show over the far sea** as faint dotted lines along tile edges (600 km up). With 4×
  MSAA a skirt under a pixel tall is shaded at the pixel's centre, off the skirt, its varyings
  extrapolated: it stands over the sea there, and is drawn as land in one sample. Gone with the
  skirts collapsed onto their edges; mostly gone with their varyings their edge's.
- **No sea shading from the data tiles.** They hand the `World` no loader, so the ground maps
  the sea and the clouds read are empty, and the sea is its constant depth everywhere
  ([below](#tiles-as-a-service-design-2026-12-08)). Fixed the same day: the maps are drawn from
  the relief store's tiles ([below](#ground-maps-from-the-tiles-2026-12-08)).

**Left:** a water mask per tile from the finest data (design point 6) would keep fjords as water
a level further out (above: 87 % at depth 6 with 256 texels, 5 % now), at 64 KB a tile, and needs
a share of water in the relief contract's levels (they are means of heights).

## Tiles as a service (design, 2026-12-08)

> **Agreed (2026-12-08), its core built ([below](#built-2026-12-08)).** How the tiles are shared
> by everything that reads them: one structure for the relief, what lies on it, the sea and the
> clouds, the minimap, regional surfaces, and vector layers with no elevation at all. Built for
> the data tiles only: today's relief and its readers stay as they are until the data tiles
> replace them.

**Today the same parts are put together five times** (`TileStreamer`, `selectQuadtreeTiles` or
`selectGeoMapTiles`, `TileTransitions`, a texture array of slots), each with a cache of its own:

| Who | Chooses | Holds | From |
| --- | --- | --- | --- |
| today's relief (`GeoRelief`) | the stage's choice, on the companion; past its reach the overview's atlas | its own tiles and slots | the relief's layers, merged |
| the ground maps (`scenery-ground.ts`) | fixed depths about the camera (1, 7 and 10) | its own grids, through `useReliefTileLoader` | the same layers, merged again |
| a `GeoMap` or `Minimap` (`geo-map-renderer.ts`) | top-down (`selectGeoMapTiles`) | its own tiles, through a loader of its own | the same layers, merged again |
| each `GeoTileLayer` (`GeoPolygons`, `GeoGraticule`, a raster) | its own, by its texels on screen | its own tiles and slots | its own data: no elevation |
| the data tiles (the prototype) | on the companion, and what to draw here | its own tiles and slots | the relief's layers |

And what lies on the relief replays its patch: the drape and the tubes read its slots, edges and
stitching (`SceneryReliefHub`); the contour labels, its tiles.

**What it must do:**

- **Need no elevation.** A tile holds what its source gives: a distance field (the discoveries),
  a raster, elevation, or nothing at all (the graticule's lines, worked out in the shader).
- **Hold the same data once**, whoever reads it.
- **Run more than once.** The relief, a minimap's view of it, regional surfaces, vector layers:
  each an instance of the same parts.
- **Know no default.** A regional surface (a horizon, say, thousands of metres under the seabed)
  has an extent and holes: outside it, or in a hole, there is nothing, not a depth to fall back
  to. The relief has a depth where no layer has data (its `base`) because its source says so,
  not the system.
- **Read in order.** A reader runs after what it reads: the sea after the relief's data is in, a
  pipeline after the relief has chosen what it draws.
- **Answer from, to and current**, and a constant answer that never changes, needing no
  subscription.

### The parts

1. **Keys.** The geographic quadtree (`geo-tile-keys`), the same for all: a key is the same square
   of the Earth in every instance, so one reads another's by key.
2. **A source** says what its tiles hold and how they are made:
   - its **extent** (no tile outside it exists), and `covers(key)`: whether anything is there (a
     vector layer's tiles away from its features are `empty`, as a `GeoTileLayer`'s are);
   - `load(key)`, on a worker, and the bytes a tile takes;
   - its **parts**, each of a kind: `elevation` (a grid of heights with a no-data value: holes),
     `surface` (meshes made from the elevation, by Delatin, which takes holes), `field` (texels
     for a shader: a distance field, a raster), later a water mask. None is required;
   - **how fine a tile must be**, as a `QuadtreeTileInfo` (its error, its height range, a leaf):
     known once the tile is in for data with an error (elevation: its spacing and its error,
     `final`), or before it is loaded for data without one (a field: its texels on screen,
     `fallbackPixels`, `minDepth`);
   - its **base level**, if any: the tiles over its extent to a depth, loaded first and never let
     go. The relief's is the globe to depth 3 (170 tiles, 25 MB); a regional surface's the
     coarsest depth whose tiles over its extent are few; a vector layer's none.
3. **A store**, one per source, whoever reads it: the tiles in and their cache (`TileStreamer`),
   the base level, the tiles' parts on the GPU (a texture array of slots per kind; a tile keeps
   its slot while any selection draws it or a reader holds it), and the answers about the data
   ([below](#the-answers)). The stores share the workers and one memory budget.
4. **A selection**, one per view of a store: the main camera's, a minimap's top-down extent, a
   second camera's. It chooses what its view wants loaded (into the store, at its priority, after
   the base level) and what it draws from the tiles in (each square from the finest tile in over
   it, as `DataTileDrawing` does), runs its swaps (a geomorph for a surface, a blend for a field,
   `TileTransitions`), and publishes what it draws, with a version. Two selections over one store
   share its tiles, each with its own view and zoom: a minimap wants what its own extent needs,
   and loads nothing the main view has in (the base level always, and what both show at about
   the same scale). Its wants go in a lane of their own, below the main view's, and the parts are
   built as asked for (a map needs no meshes); measured once there, a store of its own from the
   same source if it disturbs the main view (measured 2026-12-08: it does not,
   [below](#the-minimaps-selection-and-parts-on-demand-2026-12-08)).
5. **A registry** in the `World`: the stores and selections by name (`relief`, `relief/main`,
   `relief/minimap`, `surface:<id>/main`). A reader asks for one by name and gets null while there
   is none, so it works with or without it, as the layers do with or without a relief today.
6. **Units, ordered by what they read** (2026-12-14; until then fixed **frame phases**: the
   selections choose and publish, `select`, then the readers, `read`), run once a frame from the
   `World`: each unit named for what it publishes or does, with the names of what it reads, run
   after every unit of those names — who needs whose data, declared — the relief's `relief/main`
   first, a layer on it after; then the stores, flushed: what every user holds and wants, merged,
   each store's room what the budget leaves after the others' tiles. From one `useFrame` at
   priority -0.25: after the camera's controls (drei's, -1) and its site (`useCameraSite`, -0.5),
   before every frame task at the default 0, which then reads this frame's tiles; negative, so the
   host keeps its render loop (R3F takes it over only for a positive one). A reader of a constant
   answer registers for nothing.

The GPU slots are per renderer: a map drawn in the 3D view's renderer shares them with it, and a
seamless zoom from a 2D map into the 3D view is then one selection whose camera changes.

### The answers

Of a store with elevation, at a point (its longitude and latitude). Each may be **none**: outside
the extent, in a hole, or before the base level is in. A reader needing a value there gives its
own (the sea, its depth).

| Answer | From | Changes | For |
| --- | --- | --- | --- |
| **base** | the base level alone | never, once in | what must not move: the clouds, pipelines at a constant height |
| **data** | the finest tile in over the point, on its grid | as tiles come and go (the store's version) | what reads the ground, not the drawing: the sea's depth and shoaling, the contour labels, the minimap |
| **drawn**: from, to and current | a selection's drawing: the triangle drawn over the point | at its choices and swaps (the selection's version); current each frame | what meets the ground as drawn: pipelines, symbols, labels, a zone stack's ground, the camera |

- **On the CPU**: at a point, or at many at once.
- **On the GPU, base and data**: maps drawn from the tiles in, the finest on top, about the camera
  and over the Earth. What the ground maps are today, from no loader of their own; the Earth's
  map from the base level.
- **On the GPU, drawn**: per point, a reference into the drawing (the draw, its triangle's three
  vertices: where each lies, its own and its coarser mesh's height, and where a swap starts it),
  found on the CPU when the selection changes, and GLSL that places the vertices as the relief's
  vertex shader does and meets them with the point's vertical, giving from, to and current. A
  pipeline's node then lies on the drawn triangle exactly, through geomorphs and swaps, or at
  `to` or `from` as the reader chooses. Built: [below](#drawn-answers-2026-12-08).
- **Pipelines on the base level**, with supports: a constant height, needing no subscription, and
  legs every so many metres down to the drawn ground, so the pipe never looks afloat where finer
  ground is drawn. ⚠️ The base level's heights are means over cells of some 20 km (depth 3): a
  pipe at that height passes under finer ridges and over trenches. Decided (2026-12-08): the
  highest ground over each base cell, an envelope the relief data's levels (means) do not hold
  yet; until it does, pipelines lie on the drawn ground (`current`).

### Sources and stores

| Source | Parts | Extent | Base level | Detail known | Holes |
| --- | --- | --- | --- | --- | --- |
| the relief (`GeoRelief`'s layers) | elevation, surface; a water mask later | the globe | to depth 3 | once in | none: its `base` depth where no layer has data |
| a regional surface (a horizon) | elevation, surface | its own | its coarsest few tiles | once in | yes |
| polygons (`GeoPolygons`: the discoveries) | field (a distance field) | its features' bounds | none | before loading | `empty` tiles |
| a raster (`GeoTileLayer`) | field | its own | if wanted | before loading | `empty` tiles |
| the graticule | none: worked out in the shader | the globe | none | before loading | none |

**A store of its own, or a part of another's?** What is made from the same data is a part of the
same tiles (the meshes and the water mask, from the elevation). Other data is a store of its own:
stores share keys, workers and the budget, never tiles.

**A selection of its own, or another's?** A view drawing several sources together chooses once,
on the leading one, and wants the others' tiles at the same keys (imagery follows the terrain's
choice, as in Cesium): a layer draped over the relief (design point 7) needs no choice of its own
where it is drawn on the relief's triangles. A source drawn apart has its own: a horizon 2 km
under the seabed lies at other distances from the camera, with other spacing, than the seabed.

### Today's code in it

| Today | In the design |
| --- | --- |
| `TileStreamer` | a store's cache (`TileStore.streamer`) |
| `selectQuadtreeTiles`, `selectGeoMapTiles`, `selectPinnedTiles` | a selection's choice |
| `DataTileDrawing`, `TileTransitions` | a selection's draws and swaps (a surface's, a field's) |
| `GeoTileTextures`, `SceneryReliefTileTextures` | a store's slots per renderer and kind (`TileSlots`; the relief's built, a layer's too: `field`) |
| `DataTileHost` | gone: the relief's store (`TileStore`) and its main selection (`DataTileSelection`) |
| `DataTileFrame`, on the companion | the main selection's wants, the store's room with each run |
| `DataTilesView` | the main selection driven and drawn in the relief's unit (`relief/main`: its choice, then its layout), its slots the store's |
| `SceneryReliefHub` | a selection's published drawing (data tiles only) |
| `useReliefTileLoader`, the ground maps' grids, `GeoMap`'s loader | readers of the relief's store (the ground maps: done, [below](#ground-maps-from-the-tiles-2026-12-08); `GeoMap`: done, with a selection of its own, [below](#the-minimaps-selection-and-parts-on-demand-2026-12-08); of another relief, a store of its own, the loader gone: [the migration](#the-migration-2026-12-10), step 7) |
| `GeoTileLayer` | a field source and its selection; its drape a reader of the relief's (its store, shared by key: done, [the migration](#the-migration-2026-12-10), step 8; a unit, following a selection or its texels, and published: done, step 10) |

### Order

The data tiles first, through these parts; today's relief and its readers untouched until
replaced:

1. The core: stores, selections, the registry and the phases, with the relief as the first store
   and its main selection (C1–C7 still hold). Done 2026-12-08 ([below](#built-2026-12-08)).
2. Readers of the data: the ground maps from the relief's store (the sea, the seabed past the
   stage, the clouds). Done 2026-12-08 ([below](#ground-maps-from-the-tiles-2026-12-08)).
3. Readers of the drawing: the drawn answers, pipelines first (exactly on it, and on the base
   level with supports once the envelope is in the data). The drawn answers and pipelines on
   them: done 2026-12-08 ([below](#drawn-answers-2026-12-08)).
4. A second selection: the minimap's, over the relief's store, its tiles' parts built as asked
   for. Done 2026-12-08 ([below](#the-minimaps-selection-and-parts-on-demand-2026-12-08)).
5. The seams: free borders and skirts sized per draw, done 2026-12-08
   ([below](#seams-free-borders-skirts-sized-per-draw-2026-12-08)); fills cut to their squares,
   done 2026-12-09 ([below](#fills-cut-to-their-squares-2026-12-09)); the borders still, done
   2026-12-09 ([below](#static-borders-and-skirts-that-stood-up-2026-12-09)); skirts reaching past
   the sides along the parallels, done 2026-12-09 and replaced the same day by the lattice
   ([below](#cracks-along-the-parallels-2026-12-09)). Then the meshes: their errors measured in
   space and the choice splitting by them, done 2026-12-09
   ([below](#meshes-errors-measured-in-space-2026-12-09)); the coarse tiles seeded with the globe's
   curve, done 2026-12-09 ([below](#seeded-with-the-globes-curve-2026-12-09)). The void reworked
   (2026-12-10, scenery.md: the subsurface). Then the migration
   ([below](#the-migration-2026-12-10)); then `GeoTileLayer` onto the core, and regional surfaces
   once there is data for them.

### Decided (2026-12-08)

- **The budget**: one for all stores, 512 MB by default (`TILE_BUDGET`; the `World`'s
  `tileBudget` since 2026-12-12), shared by priority; the base levels outside it, never let go.
- **The data on the GPU for readers per pixel**: maps about the camera, as the ground maps are; a
  page table over the slots only if a reader needs any point.
- **Fields over the relief**: draped (design point 7).
- **Pipelines' constant height**: the envelope ([above](#the-answers)).
- **A swap's time** (`DATA_TILE_TRANSITION`): 150 ms, from 300; its shading is its own at once,
  only the geometry's step is softened (the story's `dataTransition`; 0 swaps at once).

### Open

- Where a selection's choice runs: the main selection's wants on the companion, as now; a
  minimap's on the main thread (built: 0.1 ms a choice at the median).
- The registry's names, and how a host adds a source of its own; the budget a `World` prop (public
  once settled).
- Everything else left: [Follow-ups](#follow-ups-2026-12-14).

### Built (2026-12-08)

- **`TileStore`** (`sdk/tiles/tile-store.ts`): a source (`TileStoreSource`: `key`, `load`,
  `bytes`, `extent`, `covers`, `baseDepth`, `maxDepth`, and `heightAt` for elevation), its
  streamer, the base level over its extent asked first (the coarsest first, at each depth the
  nearest the focus first) and never let go, its users' tiles held and wanted, merged at each
  `flush`, its room (the base level outside it), `heightAt` (data) and `baseHeightAt` (base),
  null outside the extent, in a hole or before a tile is in, and `slots` per renderer and kind
  (`TileSlots`): a tile's slot freed as the store lets it go, kept while any user uses it that
  frame (`slotOf`, or `touch` where it draws nothing anew).
- **`TileRegistry`** (`sdk/tiles/tile-registry.ts`): names, the phases, the budget; and in the
  `World` (`components/World/world-tiles.ts`): `WorldTilesContext`, `useTilesPhase`,
  `useTileStore`, `useTileSelection`, the frame at -0.25 inside a canvas, the relief's names
  `RELIEF_TILES` and `RELIEF_TILES_MAIN`.
- **`DataTileSelection`** (`sdk/tiles/data-tile-selection.ts`): `DataTileHost`'s view side (the
  companion's input and answers, the drawn tiles kept in, a swap's start heights) with
  `DataTileDrawing`, told the store at each change. The companion's frame takes the store's room
  with each run (`DataTileFrameInput.budget`) and counts the tiles it keeps outside it.
- **`DataTilesRelief`** registers its store and selection, selects in `select` and draws in
  `read`; its `budget` is the `World`'s.

Measured: C1–C7 hold on three seeds (C5 now counts the views' tiles without the base level, as
the budget does). Choosing what to draw took the main thread 0.22–0.44 ms at the median, 0.85–1.08
at p95 and 4–6.7 at most (it now includes the selection's note of the tiles drawn; the same seed
ran 0.22 and 0.37 at the median, so the spread is the machine's); its tile work in all 0.24–0.52,
1.31–1.61 and 6–10.8. In the browser (the `Earth` story, 2440 × 2050 at 2), the four views of
[the review](#drawn-from-the-tiles-in-2026-12-08) settled with no square filled, looking as before;
the store held 1 113 tiles (179 MB) after them.

### Ground maps from the tiles (2026-12-08)

The `Scenery`'s ground maps (`SceneryGround`: the Earth's cube map, some 20 km to a texel; NEAR,
some 400 m, out to 100 km; FINE, some 60 m, out to 15 km), which the sea's depth, how much seabed
shows through it, the background's seabed and the clouds' terrain read, are drawn from the
relief store's tiles where the `World` has one (`useTileStore(RELIEF_TILES)`), else from its
relief's loader as before:

- **Each map reads through an index**, a texel a square of one depth over the map's box: the
  finest tile in at or above each square (`geoTileCoverIndex`, `sdk/tiles/tile-cover.ts`), its
  slot and where it lies. `ground-terrain.glsl` takes each texel's place on the Earth as before,
  then its height from the index and the tile's heights in its slot, bilinear
  (`uTerrainSource` 1; 0, the grid, as before). The index holds a few dozen squares; nothing
  the size of a grid is built or uploaded.
- **The Earth's map** from the base level (depth 3: cells of 0.176°, a grid's step from the
  loader), drawn once it is in, again only for another globe. **NEAR** from tiles to depth 8 (128
  cells of 611 m; the loader's 600 m), **FINE** to depth 11 (76 m; the loader's 76 m), over the
  same boxes about the camera, drawn again as the camera's foot moves as far as before, or the
  tiles over their squares change (each look at the store's version).
- **The tiles' slots are the relief's** (`reliefStoreSlots`, `components/Scenery/scenery-relief-store.ts`):
  a tile is put in once for both. A slot used this frame or the last is never taken
  (`TileSlots`), as the ground draws at the default frame priority, after the store's flush.
  Short of slots, a map is drawn again the next frame.
- **No loading of their own:** the maps read what the relief has in. Out of view (behind the
  camera) that is coarser, until it turns.

Measured in the `Earth` story (2440 × 2050 at 2): every map drawn in data mode (`uGround` 1, 1,
1) at five views; a map's draw took the main thread 0.5–0.9 ms at the median, 1.2 at most (its
squares' slots, the index, the draw call), and the ground's update 0.6 ms at p95 against the
loader's 0.1, 1.9 ms at most against 2.0. At identical views low over the coast (3 km off, 62°
down, four bearings), the pixels more than 6 levels off today's: 0.0–0.5 % with the maps,
1.1–3.3 % without them, a lighter shallow band along the shore that was missing.

### Drawn answers (2026-12-08)

The ground's height at a point as a selection draws it, for readers that must meet it
(pipelines first):

- **On the CPU** (`DataTileSelection`): `locate(longitude, latitude)` gives the square drawn over
  the point, the tile and mesh drawn there and the triangle over it, found on the tile's grid
  (`dataTileMeshTriangles`, a few triangles per bucket); `drawnAt(longitude, latitude, eye,
  globe)` its height `from`, `to` and `current`: where the point's vertical meets the flat
  triangle, its vertices placed as the relief's vertex shader places them (the tile's place as
  float32, `dataTileVertexOffset`), each blended toward the coarser mesh by its distance from
  `eye` (`to`), and from where a swap starts it (`from`, `startHeights`; `current` between them
  at the swap's blend); on the tile's border, its own height in all three (since 2026-12-09,
  [below](#static-borders-and-skirts-that-stood-up-2026-12-09)).
- **Meeting the plane, not weighting heights.** Two shortcuts were each centimetres off on
  Lysefjorden's slopes, measured against the triangles drawn:
  - Weights taken on the grid, in degrees: a triangle flat in space is stretched against them
    on the globe, so the point sits a few centimetres off where they put it. On a kilometre
    triangle up a fjord wall that was 2.4 cm of height.
  - Weighted heights less a sag (the curve's drop under the triangle), even with exact weights:
    that holds only where the vertices rise along one up. On the sphere their ups part, so a
    steep triangle 750 m up was 8 mm off.
- **On the GPU** (`DataTileDrawnPoints`, `sdk/tiles/data-tile-drawn-points.ts`): points
  (longitude, latitude) placed by a reader, each its triangle in a texture, four texels a point
  (where each vertex lies, its own and coarser height, the start heights, its group). There is a
  group per square drawn under any point, a texel each: its morph distances and its swap's blend,
  written each frame. The points are found again only where their square went or is drawn from
  another tile or mesh (`keysVersion`). Points over nothing drawn are kept by the tile where
  looking stopped, and looked for again only once squares are drawn there. A swap's start heights
  are written as it starts. `data-tile-drawn.glsl`'s `dataTileDrawnHeight(point, at, which,
  fallback)` places the three vertices as the relief does and meets them with the point's
  vertical (`at`, its offset): `which` 0 current, 1 `to`, 2 `from`; `fallback` where nothing is
  drawn.
- **`GeoTubes`** lies on them where the `World` has the data tiles' main selection
  (`RELIEF_TILES_MAIN`): a point a node, A the instance's and B the next. The free spans are
  lifted, and the nodes no square holds are grounded, on the store's data answer (`heightAt`).
  Today's relief path is unchanged. Which answer the tubes take is internal (`uTubeDrawn`,
  `current`). In the story, `pipelines` lays the demo pipelines on either relief.

Measured:

- **Tests** (`tests/data-tile-drawn.test.ts`, heavy): `drawnAt` against the triangles drawn,
  within 1 mm, at rest over Lysefjorden (V1) and over the field (the globe's flat disc), and
  through swaps (V2 to V1). No point's vertical meets its triangle's plane 1 cm or more outside
  it. The GPU's packing, read as the shader reads it, gives `drawnAt`'s answers within 1 mm over
  400 frames of moves and swaps.
- **The browser** (`Earth`, 2440 × 2050 at 2, a sweep round and in at Volve's hub, 12 472 nodes
  laid 16 times):
  - Finding them all again took the main thread 4.0 ms at p95 and 5.6 at most (exact weights on
    the CPU were 15 and 52); the points' update per frame 2.1 ms at p95.
  - The tubes' draw took the GPU 0.36 ms for 12 198 segments, against today's path's 0.13 and
    0.08 with no drawn height. Every ring vertex of a segment works out both nodes' heights
    (four globe placements each).
  - Each node's heights once a frame (a small pass, a texel a point, which the tubes read) would
    take some 18 times less: proposed, not built.
- **Its limit:** the triangle is found on the grid in degrees, and a flat triangle's interior
  curves against it on the globe by about R·Δλ·Δχ·tan χ / 4: under a millimetre for 100 m
  triangles, centimetres for kilometre ones. Within that of an edge, a point's vertical may meet
  the neighbour's plane instead.

### The minimap's selection, and parts on demand (2026-12-08)

A `GeoMap` (so a `Minimap`) in a `World` whose data tiles hold the same relief (the store's key
and its loader's, `reliefSourceKey`: the layers and the base) draws from the relief's store
instead of building tiles of its own:

- **`TopDownTileSelection`** (`sdk/tiles/top-down-tile-selection.ts`, any store): the map's
  bounds and depth chosen as before (`selectGeoMapTiles`), from the tiles in, whoever loaded
  them — the base level standing in until finer ones come. What it lacks is wanted in a lane of
  its own (`TILE_MAP_LANE`), loading one at a time (`TileStreamer`'s `laneConcurrency`), so the
  main view never waits behind it for more than a load. It is not in the registry: nothing reads
  a map's drawing, and there may be several maps. The map is told to draw again only when a tile
  it drew, went through or wants comes in or goes, not on every tile the store takes in.
- **Its slots** are the store's in the map's own context (`reliefStoreSlots` with a count, 64 to
  512 by its size), the atlas reading the data tiles' relief as is (128 cells, about 154 KB a
  slot). They are given back with the context (`TileStore.releaseSlots`), and taken anew, more
  of them, as the map grows.
- **Parts on demand.** A data tile has two parts (`DataTile.parts`):
  - its relief (`buildDataTileRelief`): its heights, normals and layers, and what choosing it
    reads;
  - its meshes (`buildDataTileMeshes`), made from the relief's heights and the border's reads.

  A want carries the parts it needs (`TileWant.parts`, default all). The map wants its tiles'
  relief alone. A tile in without a part wanted is built onto, in its place: the
  `dataTileMeshes` generator meshes a copy of its relief's heights, and the store counts the
  tile again (`onLoad`'s `previous`). The main selection takes a tile in only once it has its
  meshes, and the companion's frame is told of it then.
- **The base level first, for every lane.** A lane of its own waits until every base tile has
  been asked for (the main lane already waits behind it by priority). Without that, the map's
  first loads went out before the base level's last (C6 failed with a map beside the main view).

Measured:

- **Tests**: `tests/data-tile-map.test.ts` (heavy) runs the contracts' session with a minimap
  following the camera (480 device pixels, 4 times its height across, 64 slots) and without one.
  - Beside the map, the main view holds C1, C3, C4, C6 and C7.
  - It settles at the saved views in as many frames: 0, 0, 0 and 9 in both.
  - The map built 29 tiles with their relief alone. 15 of those were later meshed for the main
    view, so none was built whole twice.
  - The worker's simulated time rose 0.7 %.
  - Built for real here, a tile's relief took 10.6 ms and its meshes 7.5 (cold, under the test
    runner), so meshes are some 40 % of a build that a map-only tile never pays.
- **The browser** (`Earth`, 2440 × 2050 at 2, the story's `minimap`):
  - At Volve and over Lysefjorden the minimap drew from the store: 64 slots in its context, 35
    and 11 tiles in with their relief alone.
  - Its choice took the main thread 0.1 ms at the median, 0.6 at most.
  - Its shading matched the map from its own tiles: 91 % of pixels identical over Lysefjorden,
    0.1 % more than 6 levels off. The data tiles' relief at depth 10 has the same nodes as the
    map's own 32-cell tiles at depth 12.

### Seams: free borders, skirts sized per draw (2026-12-08)

**Free borders.** The lock is gone (`Delatin.lockBorder` and the inside's seed with it). Each
side's heights are still read by position, the same in every tile holding a point, now at all
129 of its grid's nodes, and the border is refined as the inside is (`buildDataTileMeshes`). Along
a side a triangle is straight between the side's two points, whatever lies inside the tile, so two
neighbours refining the same heights there to the same error pick the same points.

Measured on blocks of demo tiles (a session script, not kept), locked to 16 points a side against
free, per tile:

| Block | Mesh build, ms | Coarsest mesh, triangles | All meshes, triangles | Worst mesh's slivers |
| --- | --- | --- | --- | --- |
| Lysefjorden, depth 13 | 13.0 → 7.6 | 94 → 42 | 3 630 → 3 381 | 3.6 → 27 % |
| Lysefjorden, depth 12 | 4.9 → 4.3 | 110 → 74 | 616 → 522 | 0.7 → 15 % |
| Lysefjorden, depth 11 | 5.6 → 3.8 | 115 → 62 | 1 129 → 929 | 4.9 → 14 % |
| The coast, depth 8 | 2.8 → 1.5 | 80 → 2 | 277 → 62 | 1 → 22 % |
| The sea, depth 6 | 2.8 → 1.4 | 80 → 2 | 246 → 23 | 0 → 33 % |

- **The edges follow the data**, within each mesh's error of it. Locked, the finest mesh's edge
  lay up to 62 times its error off (depth 13).
- **Neighbours at the same depth meet exactly** at the same mesh, in all 366 pairs measured, and a
  finer mesh only adds points along a side. It is not guaranteed: north and south neighbours lower
  their heights by the sphere's drop about different middles (under a metre apart at depth 8),
  which could tip a tie. The skirts cover it.
- **Between depths**, each edge lies within its mesh's error of its points, and the coarser one's
  points are every 2^k-th of the finer one's. The widest gap measured was 0.72 of eA + eF + D,
  where D is the finer side's detail at k levels apart (below). Locked, gaps reached 2.6–3.5 times
  that, closed by skirts of 50–360 m at depth 12.
- **Slivers** fan from a side's points into the inside along the edges; seeding the inside did
  not help. Off the edges, the meshes of 100 triangles or more keep slivers under 5 % (the tile
  test); a coarse mesh of 48 has 7. The shading is per pixel from the data, not the triangles.

**Skirts sized per draw** (`dataTileSkirts`, `sdk/tiles/data-tile-skirts.ts`). A tile carries
what sizes them:

- `edgeDetail`: per side and per level coarser k (1 to 7), how far its side's points lie off the
  straight lines between every 2^k-th of them.
- `smoothing`: how far its grid lies off those points.

Each draw, per side, finds what is drawn across it: the square at the same depth, else the drawn
square holding it, else the drawn squares inside it along the side. Its skirt hangs for the widest
crack to any of them:

- its reach: its error, plus its tile's smoothing where the side lies inside its tile (a fill;
  until 2026-12-09 also its start's where it swaps from one);
- the other draw's reach;
- the finer one's detail at their levels apart (past 7 levels, the last level's: a fill from far
  up);
- and a metre.

With nothing drawn across, a skirt hangs its own reach. Texel 5 of the draw's row (6 until the
fills were cut, [below](#fills-cut-to-their-squares-2026-12-09)) holds the four
depths. A skirt vertex is its twin on the border, hung its side's depth (until 2026-12-09 moved
with it through morphs and swaps, [below](#static-borders-and-skirts-that-stood-up-2026-12-09));
every varying is its twin's, so a skirt under a pixel tall is shaded as its edge
(the far sea's dotted skirts, [above](#drawn-from-the-tiles-in-2026-12-08)).

Measured:

- **Tests**:
  - `tests/data-tile.test.ts` (heavy): same-depth neighbours, east–west and north–south, meet at
    the same points in every mesh; the edges lie within each mesh's error of the data; the
    cracks to tiles 1 to 3 levels finer, for every pair of meshes, are closed by the skirts
    `dataTileSkirts` sizes (widest gap 5 m or more).
  - `tests/tiles.test.ts`: the sizing across each side, at a fill, across the
    antimeridian and past a pole.
  - `tests/delatin.test.ts`: grids sharing a side meet at each error.
- **Builds**: meshes 5.9 ms a tile, relief 8.5 (cold, under the test runner), against 7.5 and 10.6
  with the lock.
- **The browser** (`Earth`, 2440 × 2050 at 2): the relief's draws on the GPU, two runs each,
  against the locked borders: 4.6–5.1 ms against 5.5 at 1 km over Lysefjorden, 6.5 against 6.6 at
  55 km, 4.6 against 5.5 at 600 km (the skirts no longer kilometres deep). Settled, no pixel was
  left undrawn at four views, and no dots showed over the far sea.

**Found: cracks at fills.** On the move (a slow zoom out to 2 000 km and back, the sea dry, the
background hidden), frames with fills and swaps under way showed wedge-shaped cracks along tile
edges, up to some 10 000 pixels a frame, gone once settled; the locked borders showed them too.
With each draw's row written as its colour, every crack lay beside a fill (an ancestor's mesh
drawn over a child's square, clipped to it), on a side inside the fill's tile. Where the fill's
surface stands over its neighbour's edge the crack is under the fill's edge, and a fill has no
skirt there: its tile's skirts lie on its tile's sides. The other holes lay at the limb of the
far views, where a coarse tile's facets lie kilometres under the sphere while finer ones load (a
depth-3 tile's error is mostly the globe's curve).

### Fills cut to their squares (2026-12-09)

A fill is drawn from its own geometry: its tile's mesh cut to the square (`dataTileMeshClip`),
with skirts on all four of the square's sides (`dataTileFillGeometry`), hung by the depths
`dataTileSkirts` sizes for them, as a tile's own are.

- **The cut.** Where a triangle's edge crosses a side, it makes a vertex on that edge; at a corner
  of the square, one on the triangle holding it. Each is made once, so the triangles along a
  side meet, and the skirt hangs from the fill's edge exactly as drawn. A skirt hung beside an
  edge cut in the fragment would have needed each point placed in space between the two vertices
  of the edge it crosses: more attributes per vertex, or kilometres off on a coarse tile.
- **Drawn as it is.** A fill has no blend toward the coarser mesh (its cut vertices have none),
  and it never swaps. The drawn answers follow, as they read a draw's blend.
- **The fragment clip is gone** (`reliefDataClipped`, and the draw row's square: a row is 6
  texels). With it goes a fill's cost of its whole tile's mesh outside its square.

Measured:

- **Tests**: `tests/data-tile.test.ts` (heavy) cuts real tiles (depths 7 and 13, every other
  mesh) to a child's square, and to squares 6 and 8 levels down (half a cell). The piece covers
  its square once; every vertex lies on the mesh; every edge inside is shared by two triangles;
  the edges on the sides cover them once.
- **Cost**: a cut takes 0.01–0.1 ms on the main thread for the meshes fills are drawn with far
  off, and 0.5 ms for a mesh of 2 000 triangles at depth 13. It is made once per tile, mesh and
  square, and kept in the batch.

### Static borders, and skirts that stood up (2026-12-09)

Seen in the browser after the fills were cut: dense walls standing up from the ground, seen from
both sides (white or red with `tileDebug` TILES, which drew a skirt in its border line's colour),
and green walls over the water during swaps.

**Skirts stood up.** The vertex shader blends every vertex from the first one its mesh adds
(`added`) toward the coarser mesh, and every skirt vertex lies past the mesh's own. A skirt
vertex whose twin came with an earlier mesh blended toward that vertex's `coarser`: an older
mesh's surface, 73–290 m off on the tiles measured. Far out the skirts folded into sawtooth
walls standing up to it, dense in the wireframe though the meshes are not: a side of the finest
depth-13 mesh has 52 points, against 130 for a regular grid.

**The border moved.** Fixing that left steps between tiles in the distance and during swaps:

- Each tile morphs by its own distance, so two same-depth neighbours drawn with the same mesh
  stood 450–700 m apart at depth 7 in a view 33 km up, and up to 2.1 km where both had reached
  the coarser mesh.
- A swap started its sides on the replaced tile's surface, while its neighbours' edges stood at
  their own.
- The skirts sized for that hung 2–3.7 km at depths 6 and 7.

**Now the border is still.** A vertex on a tile's side (a fill's square's: it neither morphs nor
swaps anyway) is drawn at its own height always: no blend toward the coarser mesh, no swap
(`skirt` 5 in the batch's geometry, `data-tile-batch.ts`). Its skirt vertices hang from it.
Neighbours at the same depth drawn with the same mesh meet exactly, whatever their distances and
swaps. Neighbours a mesh or depths apart leave cracks that do not move, within the meshes'
errors, so a draw's skirts hang by its mesh's error alone (`dataTileSkirts` without the swap's
start). The drawn answers follow: `drawnAt` and the GPU's points (`DataTileDrawnPoints`) take a
border vertex's own height as its coarser and its start.

What it costs: where a finer mesh adds points along a side, they show at once at their own
height, a step of up to the coarser mesh's error there, which is `pixelError` on screen where
the switch is allowed. During a swap the triangles touching the border are stretched between it
and the inside moving in, for `transition` (150 ms).

**Debug views**: `DataTilesRelief`'s `skirts` (the story's `dataSkirts`): `false` (OFF) collapses
the skirts onto their edges, so what they close shows as cracks; `'highlight'` paints them
magenta, as `tileDebug` TILES now does.

Measured:

- **Tests**: `tests/data-tile.test.ts` (heavy) mirrors the vertex shader on the CPU over a tile's
  meshes with their skirts, each of a pair at its own distance and swap: the border stays at its
  own heights, every skirt vertex hangs its depth below its twin, and same-depth neighbours meet
  at every mesh. `tests/data-tile-drawn.test.ts` (heavy) checks the drawn answers against the same
  rule.
- **Debug controls**: the story's `dataSkirts` is under Debug; `pipelines` and `minimap`, which
  read the tiles, under Tile consumers.

### Cracks along the parallels (2026-12-09)

Seen with the borders still, from 1 850 km up: thin cracks along 56.25°N (over Jutland, Skåne,
Scotland, western Russia), the background showing through with the skirts on, on coarse tiles
only. A north or south side lies on a parallel, a small circle: the straight edge between two of
its points bows toward the pole, down and sideways. The skirts close the drop; the sideways part
opens a crack to a neighbour whose edge bows less (a finer one), which a skirt hung straight
down does not close. East and west sides lie on meridians, great circles: their edges bow only
down. Measured on the demo tiles across 56.25°N (a session probe, not kept):

| Across | Side's points | North–south gap | Vertical gap | Skirts |
| --- | --- | --- | --- | --- |
| depth 4 (coarsest mesh) \| depth 5 | 2 / 2 | 14.2 km | 9.45 km | 10–20 km |
| depth 4 (its finest) \| depth 5 | 3 / 3 | 3.4 km | 2.4 km | 6.5 km |
| depth 4 \| depth 4, the same mesh | the same | 0 | 0 | |

**Skirts reached past the side** (`data-tile-batch.ts`, removed the same day): on the side facing
the equator, each skirt's foot lay past the side along the grid's y by the most either of its
vertex's segments along the side bowed sideways, and 5 % more (a `reach` attribute, in cells). The
skirt sloped down and outward, under the crack. It treated the bow, not its cause: a side of a
few points across tens of degrees. Since the coarse tiles are seeded with the globe's curve
([below](#seeded-with-the-globes-curve-2026-12-09)) a side along a parallel bows by under an
eighth of the meshes' errors, the skirts hang straight down again, and the reach is gone.

- **Test**: `tests/data-tile.test.ts` (heavy) takes the depth-4 tile north of 56.25°N against a
  depth-5 and a depth-4 tile south of it, at every pair of meshes: along the parallel the two
  sides lie within an eighth of the larger of their meshes' errors of each other, sideways.
  Without the lattice, 14.19 km apart against 9.46 km of error (1.5 of it).

### Skirts under the sea (2026-12-09)

Seen from 355 m over the sea, looking at coasts 20–60 km off: fins a few pixels tall hanging below
the coasts into the water, gone up close. A skirt was shaded as its edge throughout, its
position, height and land or sea its edge's, and the fragment shader judged it as ground there:
at a coast, land, which the sea's tests for land (`standsOver`, and `clears`, which keeps land
whose triangles sag under the sea in front of it, within two of the tile's cells far off) put in
front of the water, however far below the sea's level the skirt hung. With each skirt fragment
coloured by where it lies (a session patch of the shaders), every fin was skirt under the sea's
level, drawn: 183 pixels of the view.

**A skirt is judged where it lies.** `vReliefSkirt` is how far below its edge a skirt's point
lies, metres (0 on the mesh); its other varyings stay its edge's, so it is shaded as its edge.
The data tiles' altitude for the sea's tests is the edge's less it, and a skirt's point under the
sea's level is the seabed there at its own depth: behind the stage's sea, left to the
background's past it, as the seabed is. Within a pixel the shallowest of it is taken (half the
pixel's change from its centre: the samples it covers lie within the pixel), so a skirt under a
pixel tall is still taken at its edge, without the dots a point extrapolated past a sliver gave
([above](#drawn-from-the-tiles-in-2026-12-08)). At the same view, 64 of the 183 pixels remain,
each a pixel's row at a coast whose shallowest point is the edge itself; no fin.

**Why no test caught these.** The tests check the geometry on the CPU (where the shader places
each vertex, that edges and skirts meet in space, the drawn answers), each against the model of
the problem it was written for: the edge test measured heights only, blind to the sideways bow;
none covers what a pixel shows, where the skirts meet the sea, the background, MSAA and the
fragment shader's land and sea rules. Those were seen in the browser only.

### Meshes' errors measured in space (2026-12-09)

The meshes are refined on their tile's heights less the sphere's drop from its middle, over the
lon/lat grid. On the coarsest depths that misplaces a flat triangle: drawn, its points sit
nearer the globe's middle and off to the side, so a mesh lay farther off the data than the error
it stated. Measured on the demo tiles over Norway, each triangle sampled as drawn against the
data along the globe's up through each point (a session probe):

| Depth | Stated, km (meshes 0 / 1 / 2) | In space, km | Ratio |
| --- | --- | --- | --- |
| 1 | 156 / 75.5 / 38.8 | 218 / 129 / 123 | 1.39 / 1.70 / 3.16 |
| 2 | 57.1 / 37.5 / 19.1 | 68.3 / 60.9 / 20.6 | 1.20 / 1.62 / 1.08 |
| 3 | 33.3 / 19.1 / 9.6 | 35.7 / 19.0 / 10.1 | 1.07 / 0.99 / 1.05 |
| 4 | 12.0 / 8.0 / 4.5 | 12.4 / 9.5 / 4.6 | 1.03 / 1.18 / 1.02 |
| 5–6 | | | 0.88–1.04 |

Everything that reads a mesh's error took it as how far the mesh lies off the data: the mesh
drawn at a distance, the skirts' depths, the land and sea tolerance. And the choice split a tile
only once its cells spanned `cellPixels`, on the understanding that its finest mesh (half a cell)
then lies within `pixelError`: at the Earth's rim a depth-1 tile, its cells 3.7 pixels, was drawn
with a mesh some 6 pixels off.

- **Each mesh states its error in space** (`dataTileSpatialError`, in `buildDataTileMeshes`):
  the refinement's, or more where a triangle the sphere sags under by more than 2 % of it lies
  farther off, sampled as drawn. Builds: a depth-1 tile 30 ms against 24, finer ones within
  their noise; errors change from depth 1 to 4 (and a depth-9 tile's coarsest, 0.61 to 0.69 km).
- **The choice splits by the finest mesh too** (`dataTileQuadtreeInfo`): a tile not final splits
  once its cells span `cellPixels`, or its finest mesh would show more than `pixelError`.
- **Test**: `tests/data-tile.test.ts` (heavy) samples every mesh's triangles as drawn on tiles
  of depths 1 to 6 (and two more over other latitudes): none lies more than 6 % past the error it
  states (bilinear between the grid's nodes here, at the nodes in the refinement). Without the
  measure, 3.16. It replaces the test of a 90° tile, which checked the coarsest mesh at the
  grid's nodes, blind to where the triangle lies.
- **Measured** in the `Earth` story (1860 × 1265 at 1): from 24 700 km, 20 tiles drawn, all of
  depth 2 (2 758 triangles), none of depth 1 (16 before, some of depth 1); from 1 850 km over
  Jutland, unchanged (123, depths 4 and 5). The skirts at the rim are not changed by it: a
  pixel's row along the silhouette, 131 skirt pixels before and 158 after (the skirts' sea fix,
  [above](#skirts-under-the-sea-2026-12-09), had taken the rest). Within `pixelError` a mesh may
  still lie under the sphere there, seen at its full size at the rim, and the skirts behind it
  show through a row. The lattice, next, took that row too.

### Seeded with the globe's curve (2026-12-09)

After a day of skirt fixes, each for what one view showed, the question was whether we were doing
something others do not. Cesium (read in its source): its `EllipsoidTerrainProvider` makes a
16 × 16 grid for every tile, with no data at all; its skirts are sized by the level's largest
error (5 × it for quantized meshes, the least of 4 × it and 1 000 m for height maps); and it hides
them where the globe is translucent or the camera is underground (`Globe.showSkirts`). Ours
differed most in the coarse tiles: a Delatin mesh on a tile's heights less the sphere's drop puts
points where the data turns, and a tile of 90° over flat ocean got 37 triangles. The curve was
then most of each mesh's error, and everything else followed from it: errors stated a third of
what they were ([above](#meshes-errors-measured-in-space-2026-12-09)), sides along the parallels
bowing 14 km apart ([above](#cracks-along-the-parallels-2026-12-09)), and skirts kilometres deep,
seen as dark slivers from space and as a row along the rim.

- **A lattice before the data** (`dataTileLattice`, `buildDataTileMeshes`): every side of a tile
  is cut into the fewest parts, a power of two, for a part's diagonal to sag under the sphere by
  no more than a quarter of a cell (`CURVE_SHARE`): 32 parts at depth 0, 16 at depths 1–2, 8 at
  3–4, 4 at 5–6, 2 at 7–8, none from depth 9. Its points go into the Delatin mesh first
  (`Delatin.seed`, one flush for all of them: a flush per point measured the tile's whole
  triangles over and over, 310 ms at depth 1), and the data refines from there. A side along a
  parallel then bows toward the pole by a quarter of a part's sag at most: an eighth of the
  finest mesh's error (half a cell), a quarter of a pixel at `pixelError` 2.
- **Skirts hang straight down** again: the sideways reach is gone (above).
- **Errors in space stay measured** (`dataTileSpatialError`); a mesh the same as the one before
  (the lattice alone meets the finest error at depths 1–5) takes its error.
- **Tests**: `tests/delatin.test.ts`, a flat grid seeded with a 5 × 5 lattice gives 32 triangles
  in every mesh (2 unseeded); `tests/data-tile.test.ts` (heavy), the parallels' test above and
  the errors in space (within 6 %).

Measured on the demo tiles: at (8°, 61°) each mesh in space against the error it states, and near
Lysefjorden (6.4°, 59.02°) the build, the least of three (session probes):

| Depth | Triangles (each mesh) | Stated, km | In space / stated | Build, ms |
| --- | --- | --- | --- | --- |
| 1 | 512 | 18.1 (156 / 75.5 / 38.8 before) | 1.00 (up to 3.16) | 29 (30) |
| 2 | 512 | 4.64 | 1.00 (up to 1.62) | 23 |
| 3 | 128 | 4.98 | 1.00 | 18 |
| 4 | 128 | 1.58 | 0.93 | 15 |
| 5–6 | 32 (70 the finest at 6) | 1.2–1.9 | 0.90–0.99 | 13 |
| 9, 12, 13 | as before | | | 21, 12, 20 |

In the `Earth` story (1860 × 1265 at 1), sea and sky off, the sun at 75° / 10°: pixels that differ
between the skirts on and off, over several poses about each place (in all, and by more than a
faint shade):

| Place | Poses | With the lattice | Before |
| --- | --- | --- | --- |
| Asia, 12 470 km out | 5 | 50–75 / 0–4 | 1 040 / 455 |
| The Earth, 24 700 km out | 3 | 17–22 / 0–1 | the rim's row, some 170 / 54 |
| Jutland, 1 850 km up | 3 | 56–69 / 0–1 | |
| A coast from 355 m | 3 | some 1 300 / 200 | |

At the coast the skirts close cracks far off at a grazing angle, which is what they are for; the
plain render is clean. From 24 700 km 16 tiles are drawn, the deepest of depth 2, some 10 000
triangles.

## The sea, the clouds, the weather and the wind

The sea's surface (its waves and its own grid about the camera) stays its own; what it reads
moves to the tiles: the depth under the water and the water mask, from the elevation tiles,
instead of the relief tiles it is told and the ground maps `scenery-ground.ts` builds for it.

The clouds read the ground from those same ground maps (an Earth cube map, and maps of some
400 m and 60 m a texel about the camera, built from relief tiles); they would read the shared
elevation tiles instead, one source of heights instead of two. The weather itself is not data:
the global systems are made from a seed (`WeatherSystems`) and drawn into maps about the camera
(`scenery-cloud-*.ts`), and the wind and the swell are numbers. Little is gained by putting
those in tiles: they cost nothing to make anywhere, and a volume marched about the camera is
best fed from maps about the camera, nested by distance (as they are). What would gain is weather
as data, a forecast's grids of wind, cover or rain, should they ever be loaded: they would be
one more kind in the shared tiles, chosen and cached with the rest.

## Risks and open questions

- **Borders**: free since 2026-12-08, their heights read by position; between depths and meshes,
  closed by skirts sized per draw ([above](#seams-free-borders-skirts-sized-per-draw-2026-12-08)).
  Fills are cut to their squares, their skirts on its sides
  ([above](#fills-cut-to-their-squares-2026-12-09)), the border is drawn still
  ([above](#static-borders-and-skirts-that-stood-up-2026-12-09)), and the coarse tiles are seeded
  with the globe's curve, so sides along the parallels meet and the skirts stay shallow
  ([above](#seeded-with-the-globes-curve-2026-12-09)).
- **The geomorph**: exact within a tile (nested meshes) and from the tile replaced (its surface
  located), the border left out of it; to be seen drawn whether the step where a finer mesh adds
  points along a side shows.
- **Meshes per tile**: how many errors to keep, the error's floor, upload and memory; a tile not
  final keeping finer meshes ([P2](#the-prototype-p1p2-2026-12-07)).
- **Draw calls**: batched, one `BatchedMesh` multi-draw per pass (above, below, see-through);
  unbatched, 150 tiles cost the main thread some 3 ms more than today's one instanced draw
  ([P3](#the-prototype-drawn-p3-2026-12-07)).
- **The other layers**: every user of the relief hub (the drape, the tubes, the ground handed to
  the zone stack, the sea, the contour labels) moves to the answers of the relief's store or its
  selection ([Tiles as a service](#tiles-as-a-service-design-2026-12-08)).
- **The overview** past the near tiles' reach becomes the coarse depths of the same tiles.
- **Precision** on the globe: each mesh about its tile's own origin, as tiles are placed today.
- **The stage's water over the tiles' seabed**: far off, where a stage claims the sea (out to
  3 000 km in the `Earth` story), its huge ring triangles clipped under the camera show the tint
  through the water along their edges under MSAA, dashed lines over the sea (parked 2026-12-09:
  scenery.md, the stage's notes; mostly fixed 2026-12-28, its mesh growing from the camera).

## Staged plan

1. **Spike 2** (done 2026-12-07, [above](#spike-2-borders-and-meshes-at-several-errors-2026-12-07)):
   the border rule and a tile's meshes at several errors hold, at 4–5 ms a tile for three meshes.
2. **A prototype**: the tiles and the frame, measured on the contracts' session (P1–P2, done
   2026-12-07, [above](#the-prototype-p1p2-2026-12-07)); then (P3, done 2026-12-07,
   [above](#the-prototype-drawn-p3-2026-12-07)) in a debug story: data tiles chosen as in design point 2, their meshes drawn,
   no swaps but the geomorph, beside today's relief at the same views: GPU and main-thread time,
   triangles, tiles held, time to settle, the coast. The contracts redefined for it.
3. **Decide**, from 2, between migrating and keeping today's system: decided 2026-12-10,
   migrating ([below](#the-migration-2026-12-10)).
4. **Migrate** through the shared parts ([Tiles as a service](#tiles-as-a-service-design-2026-12-08),
   its order): the relief, then the sea and the ground maps, then what lies on the ground, then
   the raster layers; the overview folded into the base level. The current tiles stay until each
   user has moved.

Before step 1, the fixes of 2026-12-04 (the ancestors kept in, the squares out of view and their
rules in the swaps, the held choices, the gate taken out of the stage) are committed as the
baseline the prototype is measured against.

## The migration (2026-12-10)

Decided: `GeoRelief` switched to the data tiles at once, the gaps filled after, rather than
the data tiles brought to parity first behind a switch. Today's relief is kept, unexported, as
`TodayRelief` (`components/Scenery/debug`), drawn by the `Debug/Scenery/Relief tiles` story's
`tiles` TODAY for comparison, and removed with its code at the end.

1. **The switch** (2026-12-10). `GeoRelief` is `DataTilesRelief`'s code, out of the debug
   folder (`data-tiles-view.ts`, `data-tile-batch.ts`, `shaders/data-tile-mesh-vertex.glsl` in
   `components/Scenery`), with today's no-layers case (with no `Scenery`, the flat base drawn
   plainly; with one, no tiles: the sky draws the flat seabed), its base the sea's last depth,
   and nothing chosen or loaded while hidden or while the sky is not drawn. Its generators
   (`dataTile`, `dataTileMeshes`, keys in `scenery-defs.ts`) are exported, and
   `dataTileFrameTask` is among `LIBRARY_COMPANION_TASKS`. Props: `detail`, `settleTimeout` and
   `manualTiles` gone; `transition` 150 ms and `cellPixels` 4 by default; `maxDepth` and
   `skirts` new; `onStats` the data tiles' (`GeoReliefStats`).
2. **What reads the ground** (2026-12-10). The data answer through `WorldReliefHeights`
   (`components/World`): `heightAt`, `rangeAt` (a key's own tile or its nearest ancestor in, its
   `min` and `max`), `highest`, a version and a subscription, from the `World`'s relief store,
   else from the hub (`TodayRelief`, a `Scenery` outside a `World`). Read by the sea's depth under
   what floats, `useReliefCeiling`, `CameraNavigation` and `GeoSymbols` (the data answer: within
   the mesh's error of the drawn ground). The contour labels found on the data tiles drawn whole
   over their own squares, from their data's heights (a fill is not labelled). `GeoTubes` lie on
   the drawn answers already. The drape (design point 7, 2026-12-10): a draped layer draws the
   relief's own draws again (`GeoTileDataMirror`, a `BatchedMesh` over the relief batch's
   geometry, its draw lists its own), each a relief draw's part under one of the layer's tiles,
   which the layer still chooses by its texels on screen: the relief row read for every vertex
   (`dataTileVertexHeight`, shared with the relief's shader), the layer tile read across it
   (`geoTileAcross`), the rest of the relief draw discarded (layers.md, "On the relief").
3. **The stage's part**. See-through over the fields and the stage's area (and `opacity` without
   a `Scenery`), the occupants' outlines and cut (2026-12-11), as today's: today's materials,
   leaving the regions out (`'around'`) and given the stage's occupants; the regions — the
   stage's area, or the `World`'s `boundary`, and each field loaded — placed where they lie each
   frame (`DataTilesView.setRegions`, `setReliefRegions`); and the relief's draws over the
   regions' squares drawn again with the see-through materials, from above and from below the
   ground: `DataTileDrawList`s, `BatchedMesh`es over the relief batch's geometry whose draws read
   the batch's own rows (through the indirect texture), what `GeoTileDataMirror` is built on too.
   Without a `Scenery`, below an `opacity` of 1 every draw is see-through (one draw, as today).
   `onSampler` (2026-12-12): what is placed on the relief samples the data tiles
   (`createDataTileReliefSampler`): the finest tile in with its meshes at a point, on its finest
   mesh's triangles, from the globe's level, the curve left out as today's sampler's. Its pins
   (`ReliefPins`, world squares) are laid on the tiles' squares (`geoSquareOver`) and handed to
   the selection (`DataTileSelection.pin`), and the frame on the companion holds the tiles
   under them down to the final ones whatever the view, the first missing on each path wanted
   ahead of the view's (`DataTileFrameInput.pinned`, `selectPinnedTiles`), within the budget. A
   tile coming in with its meshes under a pin makes the sampler anew, once a frame: the signal
   to settle again. The ground handed to occupants (2026-12-12): over each region a stage asks
   for (an occupant's bounds) what is drawn is held still — its tiles and meshes chosen to half a
   pixel on the companion and in the drawing (`finer`, `DATA_TILE_GROUND_PIXEL_ERROR`), and each
   square touching it drawn as its mesh is, no blend toward the coarser mesh, no swap
   (`DataTileSelection.setGrounds`) — and handed out as a `HeightFieldClip` baked as drawn
   (`DataTileGround`): each square's mesh (a fill's, its ancestor's) at the square's 129 × 129
   grid nodes, a layer of a texture of its own, kept per tile, mesh and square, indexed and
   warped as today's (`buildHeightFieldIndex`, `geoWarp`), the finest tile in past what is drawn.
   Exact at the nodes; between them off only where an edge of the mesh crosses a cell. Live while
   the stage's ground is drawn (`groundLive`) and the relief shown.

   **The ground's half pixel and the slots** (2026-12-12, fixed). With ground handed out, the
   Field model's relief went missing in squares (flat grey with the sea off, flickering under
   it): its draws had taken all 512 texture slots, and those past them went undrawn. A tile's
   cells were judged as an error (its cell × `pixelError` / `cellPixels`), so the ground's half
   pixel split them to a pixel rather than four, up to 16 times the tiles there: 415 drawn from at
   the user's pose on a 2440 × 2050 canvas, 253 without the ground (the harness). Now the cells
   are the quadtree's `cellPixels`, judged at each tile's own `cell` (along a meridian, as
   before: `QuadtreeTileInfo.cell`), and the error is its finest mesh's alone
   (`dataTileQuadtreeInfo`): the ground tightens the meshes, not the shading, as today's relief
   does. Without ground the choice is the same as before; over the field the ground now asks for
   no tile more (253 at that pose, at 3 km and at 1 km up alike), the cells taking the flat seabed
   to its final depth before its meshes (some 2 m off at depths 12–13) show half a pixel. There a
   tile's grid lies within 5 cm of the data from depth 11 (0.8 m at depth 8), so its mesh's error
   is the whole of it. ⚠️ A data tile does not measure how far its grid lies off finer data, as
   today's error does: under a column on steep data, the column's `margin` is what covers it.
   And a safety net: the drawing chooses again a step coarser (`DATA_TILE_ERROR_STEPS`,
   `pixelError` and `cellPixels` together) while it would draw from more tiles than its slots
   (`DataTileChoiceRules.slots`), and the companion loads no more squares than those from the
   same step on; the ground keeps its half pixel. The slots are `GeoRelief`'s `slots` (512 by
   default, the renderer's texture array) less 192 for the `Scenery`'s ground maps
   (`reliefDrawSlots`); `onStats` tells the steps taken (`step`, `drawStep`).
4. **Progress and accounts** (2026-12-12). `onProgress` (`dataTileLoading`): the base level
   first, each of its tiles not back yet waited for whether asked for or not, then the tiles the
   view wants where what is drawn over them is two levels coarser or more (`reliefLoading`'s
   `levels`), the pinned aside, counted from the frame's last answer and the tiles in with their
   meshes; nothing while hidden. Past the base level the ground has no holes, so today's rule
   (a tile with nothing drawn in its place) would have ended the first run with the view drawn
   from 22.5° tiles; about ground already loaded a fill is a level coarse at most (each drawn
   tile's parent and siblings held), so moving starts no run. A tile's account (Alt+click with
   `debug`, `dataTileAccount`): the square where the pointer's ray meets the ground as drawn
   (`dataTileUnder`, on `rayGroundDistance`, now in the sdk), what is drawn over it, its data,
   its layers as read, its parent's and children's state, and the verdict
   (`DataTileDrawing.judge`: its finest mesh's error and its cells on screen against their
   limits, at the step taken and over the ground handed out, before the split margin); its
   summary in `onStats` (`picked`). And the base level is the host's (`GeoRelief`'s
   `baseDepth`, 3 by default; on the demo reliefs 42 tiles and 7 MB at 2, 170 and 27 MB at 3,
   682 and 108 MB at 4), with a control in every relief story (`reliefBaseDepth`; since
   2026-12-18 in the debug stories only, the others at the default); a `Scenery`'s
   Earth map reads it no deeper than 3, its faces' detail (deeper, its 512 squares and more would
   take every slot at once). A new store starts the companion's frame over (its `init` anew):
   what it knew was the old store's tiles, which with a new base level or `slots` it would have
   taken as in.
5. **The ground past a short far plane** (2026-12-12): today's flat overview
   (`SceneryStageReliefOverview`, `createSceneryReliefFarMaterial`, `SceneryReliefAtlas`), fed by
   the data tiles' own choice rather than one of its own. Under a `Scenery`, while ground in view
   lies past the far plane, the drawing and the companion choose out to the horizon with the far
   plane left out of the culling (`frustumPastFar`, `DataTileDrawView.overview`,
   `DataTileFrameInput.pastFar`), by the tiles' own rules (4 pixel cells by default, not today's
   overview's 2); squares whose nearest point lies past the far plane are not drawn, and those
   reaching past where the overview starts (`reliefOverviewFrom`) are listed for it
   (`DataTileDrawing.overview`) and indexed in the atlas by `DataTilesView`, each from its tile
   or that tile's ancestor where the region is too wide (`dataTileOverviewTiles`). The handover,
   the shader and the region's index are today's (`scenery-relief-overview.ts`, shared). The
   overview's compile is `onProgress`'s `shaders` again; `onStats` tells its tiles (`overview`).
   Considered and left for later: drawing the data tiles' meshes themselves out to the horizon,
   squashed onto the far plane (the ordering of overlapping far ground at one depth, what draws
   behind far mountains, and the slots, untried).
6. **Today's relief removed** (2026-12-13), in three steps:
   - **6a:** `TodayRelief`, `SceneryStageReliefTiles`, today's choice, swaps and tiles drawn by
     hand (`scenery-relief-frame`, `-choice`, `-display`, `-manual`, `tile-commits`) and their
     tests; the story's `tiles` switch and today's controls (the data tiles' renamed: `cellPixels`,
     `maxDepth`, `slots`, `draws`, `loads`, `transition`, `skirts`).
   - **6b:** the hub (`SceneryReliefHub`) and the `World`'s tile loader: draped layers (the hub's
     drape and its separate floor draw), tubes (`GeoTubeReliefGroups`), contour labels and the
     `Scenery`'s ground maps read the data tiles alone; the relief grid mode (`loadGrid`,
     `buildGeoReliefTileGrid`); the patch shaders (`relief-tiles-vertex.glsl`,
     `relief-tile-vertex.glsl`, `relief-tile-triangles.glsl`, `tile-edges.glsl`) and
     `RELIEF_DATA_TILES`, the data tiles' path folded into the relief's shaders (the draw row
     unchanged, its texel 3 unused); `ReliefTile.patchErrors`, which only today's choice read.
   - **6c:** tiles.md rewritten as the data tiles' reference (today's design and record left to
     git: tiles.md at `c1a74d29`); relief.md, layers.md, the guides and the documents citing them
     without today's tiles.

   Kept: the overview (`SceneryStageReliefOverview`, its material and shader path,
   `SceneryReliefAtlas`, `scenery-relief-overview.ts`), which the data tiles draw; the
   `sceneryReliefTile` generator and `useReliefTileLoader`, a map's own tiles where no
   `GeoRelief` in its `World` holds the same relief; the tile core (`selectQuadtreeTiles`,
   `TileStreamer`, `fitTileBudget`, and `TileTransitions` for `GeoTileLayer`). Checked: lint and
   types clean; the tests importing what changed, and the tiles' heavy tests, pass.
7. **The maps on a store** (2026-12-13), the first step of the tile core's unification: a
   `GeoMap` (a `Minimap`) always draws from a store of the data tiles through its
   `TopDownTileSelection`, its slots the store's in its own context. In a `World` whose
   `GeoRelief` holds the same relief, the World's, as before; elsewhere (other layers, outside a
   `World`) a store of the map's own, made by the map from the same `dataTile` generator, the
   tiles' relief alone: no base level (it fills in from the roots), its wants in the first lane
   two at a time, as many tiles kept as 90 % of its slots hold, flushed by the map after each
   choice since no `World` runs it, made in an effect so a remount makes another. Removed: the
   map's own tiles and streamer (32-cell relief tiles, up to 2048 slots of 11 KB), the
   `sceneryReliefTile` generator (`generateSceneryReliefTile`, `SceneryReliefTileResponse`) and
   `useReliefTileLoader` (`ReliefTileLoader`); `reliefSourceKey` is in `relief-tiles.ts`.

   **Measured** (2026-12-13, against the commit before, in the browser, interleaved; a window of
   1600 × 1000 at a ratio of 1, Lysefjorden). The detail is the same: a depth-*d* tile of 128
   cells has the cells of a depth-*d*+2 tile of 32, so both choose the same cell on screen (at
   25 km across, 0.3 % of pixels more than 6 levels apart).
   - **Sooner sharp:** a standalone map from nothing at 400 km in 0.99 s at the median (0.74–1.35,
     3 runs) where it took 1.98 (1.75–2.40); after a zoom to 100 km its last tile 0–0.05 s after
     the clicks where it was 0.31–0.43; a minimap of its own store moved to Lysefjord at 10 km
     0.80–0.89 s where it was 0.91–1.16. Some 7 times fewer tiles, each a call to the worker with
     reads of its own, and two levels fewer from the roots, each waiting for the one above. (A
     minimap's first fill while the 3D scene starts, 3.0–5.7 s against 2.6–8.3, is the scene's.)
   - **More memory:** slots of 154 KB (64 to 512, by the map's size) where they were 11 KB (512
     to 2048): 15.4 MB on the GPU for that window where it was 12.2, 9.9 MB for a minimap where it
     was 5.6 (64 slots, which a minimap needs at 6 km across). A tile only partly in view is
     uploaded whole, and covers 16 times the ground: over the session 228 tiles and 35 MB built
     where it was some 1 700 tiles and 18.7 MB.
8. **Layer stores shared by key** (2026-12-13): a `GeoTileLayer`'s tiles are a `TileStore` (no
   base level, `covers`, an empty tile counted as 64 bytes), not a streamer of its own. In a
   `World`, stores are shared by name (`TileRegistry.shareStore`, `useSharedTileStore`: made by
   the first user, disposed with the last), so the layer's is
   `field:<size>:<format>:<key>`, its source's new `key` saying what its texels are made from
   (`GeoPolygons`': `overlayShapesKey`, its polygons' ids and coordinates hashed); its tiles count
   in the World's budget beside the relief's, flushed in the World's frame. Outside a `World`,
   the layer's own, as many tiles as 90 % of its slots hold (the old budget), flushed by the
   layer. Its texels are the store's slots in the renderer (`geoTileSlots`, `field`), shared by
   its layers there: taken as a tile is drawn, an empty tile none, and kept every frame for what
   the layer draws (`TileSlots.touch`) even while it chooses nothing new. Where it was, all of a
   layer's tiles in held slots from their load. The layer still chooses its tiles itself (C:
   a selection that may follow another's drawing). Checked in `Discoveries`: one store of the
   discoveries (154 of 512 slots at the story's pose, 194 over the shelf), `producingOnly`
   another, the first disposed; settled frames the same as before (over the shelf identical).
9. **Units ordered by what they read** (2026-12-14): the `World`'s tiles' two fixed phases
   (`select`, then `read`) replaced by units (`TileRegistry.addUnit`, `useTilesUnit`), each named
   for what it publishes or does and run after the units of the names it reads; the stores
   flushed after them all. Who needs whose data is declared, not left to mount order or frame
   priorities: a layer draped on the relief runs after the relief's unit because it reads it.
   The relief's choice and layout are one unit, `relief/main`, reading nothing: the phases' only
   user, its layout depending on no other selection. A selection publishes what a reader of it
   needs (`TileSelectionLike`): its squares and the tiles drawn over them (`draws`), `keysVersion`,
   and the overview's squares. Next: layers as units, choosing their tiles by following another
   selection's squares (`follow`), and publishing their own.
10. **Layers as units, following a selection** (2026-12-14): a `GeoTileLayer`'s frame is a unit
    of the `World`'s tiles, `layer/<id>` or a name of its own, reading what it follows and,
    draped, `relief/main`; its store is flushed in the same frame (it was the next). With
    `follow` (off by default) it draws another selection's squares — `relief/main`, or
    `layer/<id>` — from its tiles `followLevels` deeper (default 0), in view and covered
    (`followedTiles`), wanted nearest first; past a short far plane, with `reach` `'horizon'`,
    the overview's squares too. With an `id` it publishes what it draws
    (`PublishedTileSelection`). Checked in the `GeoTileLayer` story (its squares, flat: 25 by
    its texels, 15 following the relief, 49 a level deeper, 6 a level coarser; draped, the same
    frame following at 0 as not) and against the commit before in `Discoveries`, the graticule
    and the `GeoTileLayer` story, settled: the same frames. Following at 0, a drape draws one
    draw a relief square where by its texels a square is drawn whole once per layer tile over it
    and mostly discarded; not measured yet.

### The relief in the field model story (2026-12-11, fixed)

**The cause, and the fix (2026-12-12).** The column's baked seabed was a layer in UTM 31N. Each
tile projected every layer onto its own nodes in the layer's map, measuring the layer's spacing
at the tile's middle: a root's middle lies some 87° from the zone's meridian, where the
projection fails, so the spacing, the level read and the merge came out NaN (16 937 of a root's
17 161 nodes), every mesh error with them, and the choice never split the roots. Now every layer
is in longitude and latitude on WGS84, as the tiles are (relief.md, "One map for every layer"):
one in another map is laid out in it once as the reader first reads it (`reprojectRelief`), and
the demo store bakes its surfaces so already (`surfaceToRelief`'s `targetCrs`). A layer whose
map does not reach a tile's middle is left out of that tile rather than read as NaN. With it the
frame tiles went (`buildReliefTile`, unused since the relief became geographic): tiles are
geographic only, and what reads the ground in a map (`sampleReliefSource`, the column) reads the
layers in WGS84 through the map's projection.

**Later: a map of the relief's own.** One map per relief, not per layer: WGS84 by default, and
a relief outside a `World` could take another (UTM, say) for all its layers, each laid out in
it. In a `World` it stays WGS84, as the globe's tiles are.

What was seen before the fix:

In `Examples/Field model` `With Scenery` the relief draws next to nothing at the field's scale,
on HEAD too since the switch (0cd8f1e5). Seen in the shared tab with the water off (`sea`
false), from (9000, 4000, 9000) toward (0, −1500, 0):

- The data tiles drew two draws, both roots (depth 0, cells of 156 km). Their flat triangles
  lie kilometres under the seabed, so nothing of the relief is drawn about the column, and the
  background shows there. While the seabed is opaque that is the sky's flat seabed (grey), which
  hides the fault. With it see-through (`reliefFieldOpacity` 0.5), or cut with the column
  (`section`, `reliefCut`), it is the subsurface's background layer (`scenery-void`, at the far
  plane, drawn where nothing nearer is): the ground all black, the column standing in it.
- Nothing is drawn before the base level is in, so it was in then, yet the choice drew the roots.
- After a remount the store's base level loaded slowly (23 of its 170 tiles in after some 10 s,
  147 loading), and the companion had not answered yet (`DataTileSelection.loading` null, no
  run timed).
- The relief's source holds the column's baked seabed (`surface:synthetic:cap-seabed`): a new
  source key when it comes, so a new store, loaded from nothing.

Not the stage: with a relief present it draws no seabed of its own, as before. Suspected then,
none of them the cause: the store made anew as the column's baked seabed comes (and on each
rebuild of the column), the base level queued behind the column's build on the same generators,
the companion's frame not run in this story. The slow base level was its own fault: tiles with
no data were final from the root, 3 s each (fixed 2026-12-12, "The prototype, P1–P2").

## Follow-ups (2026-12-14)

Where it stands: the migration's steps 1–10 are done (the last, layers following a selection,
c9cefc38). What is left, and what was found on the way, each with what is known and where to
start. Measured is marked so; the rest is a suspicion until checked.

### The tile service

- **D: a base level that follows the data.** The relief's `baseDepth` (the story's
  `reliefBaseDepth`) forces its base level down to that depth everywhere, even where the data is
  no finer than a coarser tile's cells. Asked: should it split there at all? Proposed: the base
  level stops at a tile that holds all the data there is (`sharp`, as `selectQuadtreeTiles`
  already takes it), the depth a ceiling rather than a floor.
- **Maps' own stores shared by key.** A `GeoMap` of a relief other than the `World`'s has a store
  of its own (`useOwnReliefStore`, step 7): two maps of the same relief load it twice. Share it by
  `reliefSourceKey` (`shareStore` in a `World`, a share by key outside one).
- **Other readers as units.** `GeoTubes`, `GeoSymbols`, `GeoLabels` and the ground maps still run
  in frame tasks at 0, after the tiles' frame. As units they would say what they read
  (`relief/main`) and their stores would be flushed in the same frame, as `GeoTileLayer`'s are
  (step 10).
- **E: layers at the base level's height, with the envelope** (the highest ground over each base
  cell): tiles.md, "Later", pipelines on the base level.
- **The coast as data** (the waterline: Lysefjorden should show water wherever the pixels allow):
  a water mask per tile, design point 6; tiles.md, "Later".
- **The full-page map draws a level coarser than `cellPixels` asks** (cells of some 4.6 pixels),
  before and after step 7 alike: not looked into.
- Already written down: the overview drawn from the meshes (tiles.md, "Later"; parked
  2026-12-12), the registry's names and a host's own sources ([Open](#open)).

### Draped layers

- **Composited by the relief, through a screen-space overlay (done 2026-12-16).** The draped
  layers are drawn on the relief's geometry into a target the size of the view (depth first,
  then colour in `renderOrder`), and the relief, and the background's seabed past it, take the
  colour where the depths are their own ([layers.md](./layers.md#composited-by-the-relief-the-overlay)).
  This settles the depth fights and the order between layers without per-square overlay
  textures (below), at some 0.6 ms of GPU for two layers at 1600 × 1000. Still open: one program
  for all the draped layers the relief draws (no mirror draws), and reveal through the overlay.
- **Checks left from step 10:** following past a short far plane (`reach` `'horizon'`, the
  overview's squares followed; the script to shorten the far plane in the `GeoTileLayer` story
  hung and was dropped), and a relief swap under a draped layer (no frame of lag expected: its
  unit reads `relief/main`).
- **Measure the mirror.** A draped layer draws the relief's draws again, a draw per part of a
  layer tile over a relief square. A layer tile finer than the square under it draws the
  square's triangles whole and discards all but its part, after its samples: estimated, not
  measured, some 16 times over a square (128 cells at 4 pixels, 64-texel tiles at 2 pixels).
  Following the relief at level 0, one draw a square. Time the draped layers' draws on the GPU
  (`videx3d.profile` with groups) by their texels and following, in `Discoveries` and with the
  graticule, before deciding on the overlays below.
- **Their cost on the move** (2026-12-14; the relief tiles story's `polygons`, the demo
  discoveries draped, `Earth`, the low orbit, 1860 × 1265 at 1). Main thread a frame, warm, mean
  / p95: none 3.8 / 7.5 (sea off 4.5 / 10.5); draped 18.5 / 30.6 before (profiled), 12.5 / 26.1
  after (sea off 12.4 / 23.0); following the relief two levels deeper 12.6 / 28.5 (11.7 / 27.7).
  Made cheaper: the choice gated (`ReliefChoiceGate`: a wider view, chosen again past its margin,
  tiles in at most every 100 ms — it still chooses every 2–3 frames on this orbit, ~157 m a frame
  at 5 km), each tile's slot looked up once a frame (some 2800 lookups a frame for ~660 tiles),
  and `TileTransitions`' stand-in test at the stand-ins' depths alone (exact: the same draws over
  600 frames of a harness probe; a quarter off an update). What remains is the per-frame
  machinery over hundreds of draped tiles, whichever way they are chosen: its swaps
  (`TileTransitions.update`, ~1–1.3 ms a frame for ~370 tiles, every frame while either the layer
  or the relief swaps), its slots, and the mirror's parts composed again (`compose`, a part per
  layer tile and relief square under it) — following removes its own walk, not these. The
  structure, not the constants: see the overlays below, and volume decals for vector data.
  Open: a frame of 1–7.6 s the first time the layer comes on (not the heap: 57 MB; not the
  tiles, built on a worker) — trace it (a shader compiled at its first draw?).
  Its garbage cut 2026-12-15 (exact: the swaps' draws hashed the same): `TileTransitions`
  keeps its Sets, Maps, lists and draw objects between updates, the layer's frame and `compose`
  their lists and offsets (`tileOffsetInto`, `geoTileAcrossInto`, `composeTileOffsetsInto`,
  `tilesUnderInto`), the gate's key made again only as a setting changes. GC an orbit 304 →
  151 ms by texels, 83 ms following at 0; warm, mean / p95 / max 12.5 / 26.1 / 97 → 9.7 / 19.2
  / 37.5 by texels (frames over 16.7 ms 159 → 67), 6.3 / 11.9 / 28.3 following at 0 (7).
- **Volume decals for vector data** (2026-12-14, to weigh with the overlays): polygons, lines,
  grids, blocks and targets as volumes over the ground's height range under them (on the globe in
  the vertex shader), the relief's pixels inside marked in the stencil and filled (Cesium's
  `GroundPrimitive`; outlines as ground polylines). Nothing a frame on the CPU, built once per
  dataset and batched (instanced for regular grids); exact on whatever the relief draws (morphs,
  swaps, overview), edges sharp at any zoom, no tiles, store or LOD of their own. Needs: the
  relief marking its pixels in the stencil (or volumes paint pipelines, wells and the subsurface
  through see-through regions), drawn after the relief and before the rest, a depth-stencil
  attachment in the host's pipeline; the ground's position per pixel (depth decoded, with log or
  reversed depth) for the seabed's fog and for any texture. Texel data (heat maps, rasters, a
  shared labels layer) stays with the overlays.
- **Overlays per relief tile** (the user's idea, 2026-12-14): an overlay texture per relief square
  drawn, the draped layers rendered into it in their units' order, offscreen, before the relief
  draws; the relief samples it.
  - Gains: the relief's geometry drawn once; no lift, no depth fight, no order or OIT question
    between layers (the order is the units'); a layer costs only as what it draws on a square
    changes, a still view one more fetch in the relief's shader; the overlay moves with the
    relief's morphs and swaps (it is in the tile's own UV space); the store's slots and budget
    (`TileSlots`, a kind of the relief's); a parent's overlay at an offset while a new square's is
    drawn (the finest there is, swapped in once ready); a `'fog'` layer dimmed and lit by the
    relief's own shader, as the seabed is.
  - Costs: memory, a texture per square drawn with something draped (256² RGBA8 is 256 KB,
    512² — a texel a pixel at 4 pixels a cell — 1 MB; 80–320 MB over 320 squares, before mips);
    the texels resampled twice (magnified close up at a grazing angle, minified to the horizon:
    mips, and `generateMipmap` on a texture array rebuilds every layer of it); derivatives
    (`fwidth`, in `GeoTileLayerShader`'s contract) in the overlay's texels rather than on screen,
    so lines of a width in pixels (the graticule's), the checkerboard's box filter and edges
    smoothed per pixel change — a change to a public contract; `'clear'` and revealed layers,
    drawn over the sea's surface, stay draws of their own, as do squares past the far plane
    without overlays; overlays drawn again every frame while a layer's swaps blend or its uniforms
    change, and all of a new square's layers drawn as it comes (a budget a frame).
  - Against the relief's shader sampling every layer's tiles itself (Cesium's imagery): each
    layer here has GLSL of its own, which would all be compiled into the relief's, again as
    layers come and go; the overlay keeps them apart.
  - Order: measure the mirror first; then overlays for layers of texels (polygons, rasters, heat
    maps), the per-pixel path kept for layers worked out per pixel (graticule, checkerboard) until
    their derivatives have an answer.
- **Lines across the draped checkerboard** (the `GeoTileLayer` story): faint straight lines
  along tile edges, darker on the coloured cells. **Fixed (2026-12-15): MSAA.** Each draped
  draw discarded outside its part of the relief square (`vGeoTileClip`), at the square's own
  edges too. With MSAA a pixel the edge passes through is shaded at its centre, off the
  triangle, `vGeoTileLocal` extrapolated just past 0 or 1, so both squares discarded it. Now
  only cuts inside a square discard (the clip open, -1 or 2, along its own edges). Line pixels
  (`seamAudit.frame`, the layer alone, top-down; what is left is the pattern's and the
  outlines' own edges): the checkerboard following at 2, 5993 / 6061 → 1442 / 1452; the
  overlay polygons by texels, 4285 / 3887 → 2226 / 1829; the per-pixel polygons, 3389 /
  3433 → 1315 / 1367. The square-edge lines are gone from the shots.

### Per-frame cost on the move (2026-12-14)

Measured in the relief tiles story's `Earth`, 1860 × 1265 at 1, `seaClarity` 1000: an orbit of
600 frames at 15 km about the field, 70° from straight down (low), and one about the Earth from
space; the main thread's time in animation-frame callbacks a frame, after a warm-up orbit.

| low orbit, ms a frame | mean | p95 | p99 | max | frames dropped (gap > 33 ms) |
|--|--|--|--|--|--|
| before, pipelines off | 11.8 | 15.9 | 18.4 | 20.4 | 16 |
| before, pipelines on | 14.4 | 26.2 | 59.1 | 69.2 | 100 |
| after, pipelines off | 3.4 | 7.4 | 8.0 | 8.9 | 0 |
| after, pipelines on | 6.6 | 12.8 | 14.3 | 15.8 | 0 |

The "after" rows are from a run of the low orbits alone, the space orbits that come first in the
full set left out: to be confirmed with the full set.

What it took, each measured in turn:

- **What is drawn chosen behind a gate** (`DataTilesView`, a second `ReliefChoiceGate`): for a
  view wider than the camera's, again once the camera has turned and moved through its margin, at
  once as tiles come or go (C7: never a frame drawn coarser than the tiles in). Until then every
  frame the camera moved chose (3.5 ms) and built every draw row, skirt and instance again (3 ms).
- **A choice that draws the same counts for nothing** (`DataTileSelection.version` moves only
  where what is drawn changed; `blendVersion` where only swaps' blends moved), and the swaps'
  blends are written into their rows in place (`DataTileBatch.setBlend`) rather than every row
  built again for each frame of a swap.
- **Array textures allocated, not sent, at first**: the relief's slots, a draped layer's tiles
  and the ground's maps (as they grow) were uploaded whole the first time (the slots some 79 MB of
  zeros, 30–50 ms in one `texSubImage3D`); now only the layers written.
- **The pipelines** (above): their ground read with a hint (`TileStore.heightAt` from the last
  answer's depth), their nodes' points found and ground read aside a few ms a frame and swapped
  in whole, and their textures uploaded in spans without reading the GPU's state back
  (`uploadTextureSpans`).

What remains on a frame that chooses: the quadtree walk (`selectQuadtreeTiles`, `shows`,
`geoTileInView`, `geoTileNearest`), 1.2 ms a choice on the low orbit (p50; p90 2.0, at most
3.1), one frame in three, timed per call (`DataTileDrawing.choose`) — not the 5–7 ms first read
off the profile; and the pipelines' points found anew as squares change
(`DataTileDrawnPoints.relocate`).

The walk made cheaper (2026-12-14), nothing chosen differently — every frame's draws, meshes and
swaps and every tile asked hashed the same over 1083 frames of the data tile harness (a settle,
an orbit, a climb to space and down):

- each tile's point nearest the eye placed in the world once per eye with the way up there
  (`Globe.sphereAt`'s `upThere`): its distance at any height a few multiplications, the horizon
  test the same point; no map of distances filled again each choice (`geoTileLayout`);
- the cosines and sines of a tile's sides' latitudes, and its width, kept with it; the globe's
  cache looked up once a test, the tile last asked kept aside;
- a tile's quadtree info made once (`dataTileQuadtreeInfo`), not for every child looked at.

0.50 → 0.34 ms a choice on the harness (Node, A/B interleaved, four rounds). In the story p90
2.0 → 1.6 ms and the longest 3.1 → 2.1 ms; the median moves with the laptop's clock (1.3 ms over
half the orbit as before, 0.85 over the rest). Left: each tile's geometry looked up twice a
choice (tested, then visited) in a map of 53-bit keys, and the frustum test of its box.

#### Garbage a frame (2026-12-15)

A sampling heap profile (CDP, objects the minor and major collections took counted) over the low
orbit, every tile consumer on (pipelines, symbols, polygons per pixel, graticule, sea), at its
speed and four times it, KB made a frame:

| | still | orbit | orbit × 4 |
|--|--|--|--|
| before | 84 | 498 | 1 120 |
| after | 70 | 368 | 765 |

What made it, and what is kept now:

- **Lists and records filled in place**: the streamer's queue and stats, the store's flush and
  wants, the registry's stores, the selection's draws (two pools used in turn: the last choice's
  stand while the next is made, `DataTileSelection` tells them apart), the quadtree's answer
  (`QuadtreeScratch`: two answers in turn, never the one holding the `split` passed back), the
  draw rows, skirts and instances of the relief's batch, the drawn points' lists, groups and dirty
  rows, a draped layer's followed tiles and wants, the OIT pass's lists, the annotations' rects.
- **Out-parameter forms** (`…Into`) where a tuple or set was returned: `geoTileSquareInto`,
  `geoTileRegionInto`, `tileAncestorsInto`, `followedTilesInto`, `dataTileSkirtsInto`,
  `DataTileBatch.squareInto`, `QuadtreeLayout.squareInto`. A getter that hands out a kept object
  says so (`TileStreamer.stats`, `WaterCharts.chartAt`).
- **Compared as numbers, not strings or new arrays**: a draw's geometry name built only once its
  tile, mesh or square changes; a swap's start heights by tile, source and mesh; the ground
  clip's index; water charts' inputs; annotations' styles written only when they change.

Left, about 700 KB a frame at four times the speed: tile keys are 53-bit numbers, past V8's small
integers, so each one put in or looked up in a `Map` or `Set` (or passed through a call that is
not inlined) is boxed — `compose`, `followedTilesInto`, the skirts' `drawnInside`, the drawn
points. Removing that takes another key representation, or hash tables over typed arrays for the
hot sets.

### Pipelines (`GeoTubes`)

- **Their cost while the camera moves**, fixed 2026-12-14 (see "Per-frame cost on the move"):
  `groundGeoTubeNodes` walked every depth for every node (now from the last answer's depth); its
  pass, and the nodes' points found on the drawn squares, ran whole in one frame as the nodes
  were laid again (25–30 ms; now a few ms a frame aside, the new nodes swapped in at once); and
  three's partial upload read the unpack state back from the GPU (`uploadTextureSpans` sets it).
- **Laid again less, read cheaper** (2026-12-14): on the low orbit (warm, pipelines on, 11k nodes)
  they were laid again every ~8 frames (each time the camera moved a fifth of its height), and
  every lay's 11k points found and ground read whole aside: 903k points and 864k ground reads an
  orbit. Now laid again at half its height (`LAY_AGAIN`), made ready 1.5 ms a frame (`STAGE_MS`,
  was 3), the drawn nodes' ground read again only as tiles come or go (not as the squares drawn
  change: such a pass wrote nothing), the store's answer from the last answer's tile where none
  lies under it (`TileStore.answer`), and the points on a square found with its tile, triangles,
  region, place and group looked up once (`DataTileDrawnPoints.relocate`). The last two exact:
  the points' and groups' textures and the nodes' ground hashed the same over 843 frames of the
  harness. 394k points and 349k reads an orbit; ms a frame (mean / p95 / p99 / max) 5.2 / 10.0 /
  11.3 / 14.2 → 4.6 / 8.5 / 9.4 / 9.8 (3.4 / 7.4 / 8.0 / 8.9 without the pipelines).
- **Stretches that switch between a seabed and a surface look** as the camera moves (`Earth`,
  `seaClarity` 1000). Cause unknown; reproduce while moving first. Ruled out: the water's colour
  taken at the tube's axis (patched to the flattened vertex in the browser: no change) and
  `reveal` (off). Suspects, unchecked: nodes changing between lying on a drawn triangle and on the
  ground `groundGeoTubeNodes` found (or the `height` fallback) between its runs; the vertex
  shader's flattening under the surface where the least width's radius passes the water's depth
  (c07c2760).
- **Dashes and bright colour at the horizon**, fixed 2026-12-14: `minPixels` widened the tubes
  every way, 100–200 m across at the horizon. Over land past the horizon they stood up as bars;
  at sea they were flattened just under the surface, where they broke into dashes against the
  sea's coarse triangles (not its waves: the same with no wind) and the water barely dimmed
  them. Now widened across, along the ground only, their height as built (layers.md, "Width").

### Other

- **Following the up at the camera's target** (`CameraNavigation`): after a key move that moves
  the target, follow the globe's up there; guard targets far from the surface (the `Earth`
  story's is the Earth's centre).
- **The camera jumps on every turn in fly mode** (`CameraNavigation`, F; reported 2026-12-15 in
  the relief tiles story's `Earth`, circling along the horizon): not from `followUp` (off, and
  `levelHorizon` off, it persists; `followUp` only re-bases the up on key moves, never while the
  mouse turns). The look smoothing is not it either: it eases the mouse's pixels, and
  `turnView` turns the direction vector about the up, with no angle wrapped. Ruled out
  2026-12-15 in the user's pose (11.8 km up): the controls' polar limits (0–180°, the polar
  angle stayed at 86.0–86.4° over a whole turn; the camera's and the globe's up 0.2° apart), and
  the turn itself — two whole turns driven through the real fly mode by `pointermove` events,
  ~3° a frame, the camera never moved and the heading turned evenly through the azimuth's wrap.
  Those events got no pointer lock. Confirmed 2026-12-15 with the user's mouse (a logger in the
  page): Chrome's pointer lock on Windows reports the hidden cursor put back to the middle as
  movement — 20 of 494 locked `movementX` samples were 910–953 px (half the 1860 px view; the
  rest 29 px typical), each one a jerk of 70–152° in a frame (0.15° a pixel), the camera itself
  never moved, once or twice every turn. Fixed 2026-12-15 (`CameraNavigator`): fly mode asks for
  raw movement, `requestPointerLock({ unadjustedMovement: true })` (a plain lock where refused),
  and under a lock leaves out a sample past a third of the view in its axis (`pointerLockWarp`).
  The user circled again as before: no jerk.
- **A globe view** apart from `Scenery` (a rim outline, an optional land outline, data past the
  curve masked as the host chooses): parked for a design pass of its own.
- **34 unexported types** outside the tiles, noted 2026-12-13 as the data tiles' public types
  were exported (dc38dba7): to be checked, and exported where they are public.

## Draped vector layers, per pixel (design, 2026-12-15)

Not built. Proposed after measuring the draped polygons on the move ("Draped layers", "Their cost
on the move"): their cost is the machinery over hundreds of small tiles — their own quadtree,
their swaps, slots, budget and the mirror's parts composed again as either side changes — not the
drawing. Vector data (polygons, lines, grids, blocks, targets) needs none of it: draw the
relief's own squares again, one draw a square, and work out the shapes per pixel from their edges,
at the pixel's place on the square.

### What the drape already has

The mirror (`GeoTileDataMirror`, geo-tile-data-vertex.glsl) draws the relief's triangles again
with the relief's own rows (`uDataDraws`): every vertex where the relief puts it, through its
morphs and swaps. Per pixel it hands on where the pixel lies across the relief square's grid
(`vGeoTileLocal`, 0 to 1 east and south): linear in longitude and latitude within the square (a
geographic tile), exact for any triangle drawn, and in single floats to a fraction of a millimetre
at any depth the relief draws (relative to the square, not to the Earth). The square's key gives
its place (`geoTileRegion`); the relief's selection (`relief/main`) says which squares are drawn
and when they change (`keysVersion`).

### The shapes per pixel

Random-access vector graphics (Nehab and Hoppe, 2008), per relief square:

- **The square's edges.** The layer's edges that cross the square (and a margin of the widest
  outline), clipped to it, in the square's own coordinates (0 to 1, single floats), each with its
  feature's id. Simplified to a fraction of a pixel at the finest the square is drawn (its cells
  at `cellPixels`): a far square holds the outline it can show, not every vertex. A GeoJSON edge
  is straight in longitude and latitude, and so straight across the square.
- **A grid of cells over it** (8 × 8, say): each cell's edges (those crossing it, and those within
  the outline's margin), and which features hold the cell's corner (even-odd, as the overlay
  tiles read rings). Built on a worker when the square is first drawn, from the features' index
  (`GeoFeatureIndex`); a square inside a feature with no edge gets its corner from its parent's
  cell, so no polygon is tested whole.
- **Per pixel** (the layer's fragment shader): its cell from `vGeoTileLocal`; which features hold
  it — the corner's, each flipped by its own edges crossed between the corner and the pixel —
  each one's fill blended in the data's order; the distance to each one's nearest edge, in pixels (below), for the fill's
  antialiased edge and an outline of a width in pixels (`strokeWidth`, as `GeoPolygons` takes
  now) on every feature, the ones under others too. A few dozen edges a pixel at most; most
  cells hold none, a texel's read.
- **Overlaps** (the discoveries have them): a cell's corner holds a short list of the features
  over it (4, say), each edge flipping its own feature; a cell under more is split again (16 ×
  16 there), so the list never overflows.
- **Pixels, without derivatives of the distance.** The distance to the nearest edge comes from
  each cell's own edges: across a cell's border it can jump, and `fwidth` of it over a 2×2 quad
  straddling the border is far larger than a pixel's — the zones' contact lines painted hundreds
  of metres so (zone-frag.glsl), and on Direct3D (ANGLE) a derivative used past a branch reads 0
  at random (scenery.md, `sceneryPixelAngle`). So the derivatives are taken of
  `vGeoTileLocal` alone, smooth and continuous over the relief's triangles, once at the top of
  the shader before anything branches; an edge's distance in pixels is its distance across its
  normal mapped through them (exact at a grazing angle, each way); and capped by the projection
  matrix's (`projectionMatrix[1][1]`, the distance, the view's height, as tubes and labels size
  themselves), as the zones cap their lines.
- **On the GPU:** the squares' cells and edges in a float texture, a slot a square (as the relief's
  tiles: `TileSlots`, a kind of the relief store's, kept while drawn), its row in the mirror's
  draw saying which slot. Some 1024 edges and 64 cells a slot (`RGBA32F`: about 32 KB); 320 slots,
  some 10 MB. A square whose edges do not fit is simplified further.
- **While a square's cells are built** (a frame or more on the worker): drawn from its nearest
  ancestor's, at its offset in it (`tileOffsetIn`, exact in powers of two), as the relief's fills
  are. No hole, no swap of its own: the relief's swap moves the geometry, the shapes lie where
  they are.

What goes: the layer's own tiles, store, slots of texels and budget; its tile choice (quadtree or
following); `TileTransitions`; the overlay tiles' distance fields (`buildOverlayTile`, retired in step 3) and their
resolution — edges exact at any zoom, corners sharp, nothing blurs over a coarse seabed square.
On the CPU each frame: nothing, but the mirror's rows written again as the relief's squares
change (a row a square, as now at follow 0, without the parts per layer tile). On the worker: a
square's cells once, as it is first drawn (cached by key and dataset while in the relief store).

### Which layers

| data | per pixel | |
|--|--|--|
| polygons (discoveries, licences, targets) | fill and outline | as above |
| lines (boundaries, faults, seismic lines) | a stroke of a width in pixels | the edges' distance alone, no corners' state |
| regular grids (blocks, quadrants, the graticule) | lines and labels' cells | worked out from the pixel's place: no edges at all; `GeoGraticule` moves onto the per-square draw first (Steps) |
| points, clusters | a disc of a size in pixels | the cell's points' distance; clusters change with zoom: on the CPU, or `GeoSymbols` |
| heat maps, rasters, imagery | — | texels: `GeoTileLayer` (or the overlays per relief square) |
| a shared labels layer | — | texture: the overlays, or billboards |

Not draped, unchanged: wellbore trajectories, regional surfaces, rigs and models in global
coordinates.

### Against the other ways

- **The overlay tiles today** (`GeoPolygons`): what this replaces for vector data. Measured on the
  move: hundreds of tiles close up, ~1–1.3 ms of swaps a frame, the mirror's parts composed again,
  GC 83–151 ms an orbit after the fixes.
- **Volume decals** ("Draped layers"): nothing on the CPU either, but the stencil and an order
  among draws on the host's pipeline, and the ground's place per pixel from depth (log, reversed)
  for the seabed's fog; this has both from the relief's own triangles.
- **Overlays per relief tile** (the user's idea, above): texels again, at a square's resolution,
  drawn again as a layer's swaps blend. Still the way for texel data; vector data skips the
  texture.

### Risks and open questions

- **GPU:** a draped draw a layer, the relief's triangles again (as now at follow 0), and the
  edges' loop per pixel: to measure (`videx3d.profile` with groups) against the overlay tiles on
  the Iris Xe. Several vector layers as one draw (one shader, their edges together) if the draws
  cost.
- **Far views:** a depth-1 square over half the shelf, simplified to its pixels, still holds every
  feature's outline: the edges' room per slot decides; past it, a coarser simplification (and an
  outline thinned to its fill).
- **Outlines across a square's edge:** a feature's edge just outside the square still draws its
  outline inside it: the margin, in pixels at the square's finest, capped.
- **The minimap** (`GeoMapPolygons`) draws its own way: unchanged.
- **Water and reveal** as the drape now (`geoThroughWater`, `geoRevealHeight`); `'clear'` and a
  revealed layer over the sea's surface, drawn on the relief's squares too.

### Steps

1. **The per-square draw, with the graticule** (`GeoGraticule`, a `GeoTileLayer` drawn from its
   shader alone): draped, the relief's squares drawn again a draw each, no tiles, swaps or parts
   of its own, its lines worked out from the pixel's place across the square (longitude and
   latitude relative to the square: finer than `vGeoTileWorld`'s single floats far out) with
   the pixel sizes above. No data to build: it proves the draw, the derivatives and the GPU cost
   alone. (Before it, following the relief at level 0 already spares the graticule its own
   choice.)
   **Done (2026-12-15)** for the draw: a `GeoTileLayer` drawn from its shader alone, draped and
   following nothing given, follows `relief/main` at 0 by itself and draws each square at once
   (`perSquare`: no `TileTransitions`). `graticule.glsl` needed nothing: it already measures
   from a base under the camera and takes its derivatives of `local` first. In the relief tiles
   story (`graticule` on, the earth orbit, 1860 × 1265): the layer's unit 1.19 → 0.58 ms a
   frame, 3.0 → 1.55 ms at four times the speed; tiles chosen 152 / 455 → 0, swaps 0.3 / 0.9 →
   0 ms. Looks the same close up, at 40 and 600 km and at the horizon. A meridian near the
   camera at a grazing angle is speckled, as before the change and with the sea off: left for
   the per-pixel lines (step 4).
2. A spike of the polygons on it: the cells of the squares on the CPU, in the relief tiles story
   (`polygons`, a mode beside the overlay tiles): the look close up, far off and where the
   discoveries overlap, and the GPU cost against the overlay tiles'.
   **Done (2026-12-15)** as `GeoPolygonsPerPixel` (internal, not exported; the story's
   `polygonsPerPixel`): `buildVectorCells` (`sdk/layers/vector-cells.ts`, free of three.js) and
   `geo-polygons-vector-sample.glsl`, carried for now by the layer's own store as `f32` tiles
   (62 + 2 a side, 64 KB a square), following `relief/main` at 0 with `transition` 0 (so the
   derivatives of `uv` are never taken in a branch). An 8 × 8 grid; per cell, an entry a
   feature (id, inside at the cell's reference point, its edges), the edges a texel each.
   - **The reference point is not the cell's middle** (`VECTOR_CELLS_REFERENCE`, 0.4142,
     0.5773 into it): middles lie on dyadic fractions of the square, and so do edges on a
     regular grid — a hole's corner on a middle turned a whole cell's inside-ness over in the
     first test. Inside-ness at the reference points is worked out on the edges in single
     floats, as the GPU reads them.
   - **The look:** sharp edges and outlines at 12 and 60 km from above, at 15 km oblique and
     at a grazing angle (no dashes), and at 250 km. Where discoveries overlap, both fills and
     both outlines show; the overlay tiles drew the inner one as a broken outline with no
     fill. Faint straight lines across fills along the relief's squares' borders showed in both
     ways alike: the drape's clip under MSAA, fixed since ("Lines across the draped
     checkerboard").
   - **CPU on the move** (the earth orbit, 1860 × 1265; the machine busier than in the
     morning: the frame without layers 9.6 ms, not 4.2, so only the layers' units compare):
     the layer's unit 5.96 / 12.84 ms a frame by its texels, 1.91 / 2.94 following at 0, 0.83 /
     3.42 per pixel (the orbit's speed and four times it). Still the layer's store and swaps,
     which step 3 takes away; built on the main thread.
   - **Open:** the GPU cost against the overlay tiles (`videx3d.profile`, the layer's group
     and the relief's as the clock check: `gpu-poly`, not run to the end); the
     projection-matrix cap on a pixel's size, not needed yet; the shader's caps (32 entries a
     cell, 256 edges an entry) not enforced by the build; rings smaller than the tolerance
     dropped (the overlay tiles kept them as a dot). The last two done in step 3.
3. The worker's build and the cache, slots in the relief store, the ancestor's cells while
   building; `GeoPolygons` drawn this way when draped (the overlay tiles kept for a flat layer
   off the relief, or retired after).
   **Done (2026-12-15)**, with these choices (layers.md, "Polygons: `GeoPolygons`"):
   - **Not the relief store's slots:** the relief store's slots are filled at once from the
     relief's own tiles, the cells built later from the layer's data. A cache per square of its
     own instead (`SquareContents`, `sdk/tiles/square-contents.ts`, generic: built as first
     drawn, nearest first, a few at a time, LRU by bytes, a square building drawn from its
     nearest ancestor built), its contents in texture slots shared by every such layer of a size
     and format in the renderer (`GeoSquareSlots`, 384, 24 MB): one sampler, so the layers can
     be drawn as one later. A source says it is made per square (`GeoTileLayerSource.perSquare`);
     draped and following nothing given, no store, budget, choice or `TileTransitions`.
   - **The worker:** the `vectorCells` generator (`generateVectorCells`); on the main thread
     where none is registered.
   - **The overlay tiles retired** (`buildOverlayTile`, `generateOverlayTile`, `overlayTile`):
     flat polygons are drawn from the same cells, on tiles of the layer's own about 512 pixels
     across (`texelPixels` 8), so they blend overlaps too. Overlaps blend by default
     (`blendOverlaps`; false, the later's fill alone).
   - **The caps:** a cell over 32 features takes a finer grid (to 32 × 32), then keeps its
     largest; edges that do not fit simplify the rings to 2 pixels at most, then the smallest
     shapes over the square are left out; a dot is a fixed 1.5 pixels. The first version let
     the tolerance double 16 times under hundreds of discoveries, and a dot sized from it filled
     whole squares north of Norway (seen from space). The shelf's coarsest squares build in
     50–230 ms, the field's in under 5.
   - **Measured** (relief tiles story, `Earth`, 1860 × 1265, Iris Xe): the layer's unit 0.53 /
     1.27 ms a frame on the move (following at 0: 0.62 / 1.51 with swaps; the spike 0.83 / 3.42;
     the overlay tiles by their texels 5.96 / 12.84); GPU 0.13 ms from 60 km down, 0.6 ms at
     15 km oblique, the same with the graticule drawn too (0.16 / 1.6 ms). Merging the draped
     layers into one draw would save little now: decided against for the moment.
   - **Texel layers** (rasters, heat maps) stay on tiles of their own; carried per square
     later, as data and a colour ramp, not baked colours (a ramp's range changed without a
     rebuild, the data interpolated, as the fences' seismic). Demo data chosen: GlobSed v3
     sediment thickness (CC0, a grid) and the Global Heat Flow Database (CC BY 4.0, points to
     grid on a worker).
4. Lines and regular grids (blocks, quadrants); then points.

Decided with the user (2026-12-15): a draw per vector layer for a start (merged later if the draws
cost); outlines inside the edge, as now; `GeoPolygons` switches to it underneath, its props the
same; overlapping fills blended in the data's order, as the minimap (`GeoMapPolygons`, canvas)
already fills them — not the last alone, as the overlay tiles did.
