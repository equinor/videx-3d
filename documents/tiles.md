# Tiles: streamed relief, and the bridge between the relief and the zone stack

> **Replaced (2026-12-10):** `GeoRelief` draws the data tiles of the redesign
> ([tiles-redesign.md](./tiles-redesign.md)): tiles made the data's, shared by every kind of
> data, each drawn with a mesh from its data. What follows is today's tiles' design and record,
> drawn by `TodayRelief` in the debug stories for comparison until it is removed.

> **Status (2026-10-26): built, steps 1–7; [world.md step 2](./world.md#9-step-2-in-detail-the-sky-on-a-fixed-globe)
> (the sky on a fixed globe), then [overlays](#8-overlays-shapes-on-the-relief-the-sea-and-the-seabed),
> are next.** What a user needs is in [relief.md](./relief.md), [data.md](./data.md),
> [scenery.md](./scenery.md) and the [zone stack's documents](./zone-stack/index.md); this stays
> the maintainers' design and its record. The tiles are debugged in the development Storybook's
> `Debug/Scenery/Relief tiles` story: the tile and layer views (`debug`), a tile's account
> (Alt+click), the tiles drawn by hand (`manualTiles`), and what the tiles draw and hold
> (`onStats`).

- [Why](#why)
- [Decisions](#decisions)
- [1. The relief contract](#1-the-relief-contract)
- [2. Mappers](#2-mappers)
- [3. The tile core](#3-the-tile-core)
- [4. Relief tiles](#4-relief-tiles)
- [5. Drawing the relief](#5-drawing-the-relief)
- [6. The bridge: relief to zone](#6-the-bridge-relief-to-zone)
- [7. Sampling the relief](#7-sampling-the-relief)
- [8. Overlays: shapes on the relief, the sea and the seabed](#8-overlays-shapes-on-the-relief-the-sea-and-the-seabed)
- [9. What goes](#9-what-goes)
- [10. Order of work](#10-order-of-work)
- [11. Open questions](#11-open-questions)
- [12. Costs and risks](#12-costs-and-risks)

---

## Why

Today a `SceneryStage` relief is ONE data set, resampled whole into one texture of at most
2048² around the stage — about 2 km a texel over the 2000 km it must reach — and drawn
with CDLOD. The stage keeps a flat seabed over its `boundary` and eases it into the seabed an
occupant hands it.

What is wanted:

- several data sets at once, each with its own detail and reach — global, regional, local
  — with the finest wherever it has data;
- detail where the camera is, and no more anywhere else;
- the ground drawn everywhere by one system, the field's column included, and the column
  built against that very ground;
- headroom for the data under the seabed: the relief's frame cost must not grow with the
  number of data sets, and should drop where the ground is plain.

One texture cannot hold 2000 km at 25 m (80,000² texels). A quadtree of tiles can: it
holds detail only where it is seen. Merging the data sets once per tile, in a worker,
means the shader reads ONE texture whatever their number. And a tile that knows its own
error can stay coarse where the ground is flat, as the zones' tiles already do.

---

## Decisions

| | |
|--|--|
| Contract | ONE relief contract in videx-3d: `relief-meta` and `relief-values`, asked for by window of the data set's own grid. |
| Mappers | In the sdk, three.js-free: irapbin, the store's surfaces, synthetic relief, any regular grid. Downloading and parsing a particular online source is a script's job, not the library's. |
| Tile core | Generic, in the sdk, not tied to what a tile holds. The zones' level-of-detail helpers move into it unchanged. |
| Relief | Covers everything while enabled, the column included. Flat at a depth you set wherever no data set has data. |
| Bridge | Relief → zone, in two parts: a plain-data SOURCE the host derives from the relief's props and hands the zone from the first render, which its worker builds the column's top from; and a generic `HeightFieldClip` the stage publishes once drawn, which the zone's faces are clipped against. Zone → relief: each occupant's outline and cut, which the relief cuts itself with inside that outline. |
| Occupants | A list: the clip holds one region per occupant, and the relief one scoped cut per occupant. |
| Exaggeration | The bridge needs the stack's vertical scale to be 1; otherwise the stack warns and builds on its own seabed. |
| Relief off | The zone draws its own seabed; the stage draws its flat seabed. The occupant no longer hands a seabed to the stage. |
| Separation | The zone stack knows the relief only through the bridge — a source its worker samples with `sampleReliefSource`, and a height field to clip against — and the relief never reads surfaces. A column surface reaches the relief only if the host bakes it into one (see [Bake helpers](#bake-helpers)). |
| Data | Generated on demand by scripts into `public/relief/`, which git ignores. Nothing is committed. |

---

## 1. The relief contract

Two data sets in the store (see [data.md](./data.md)):

```ts
/** `relief-meta`: one record per relief. */
export type ReliefMeta = {
  id: string;
  name: string;
  description?: string;
  /** the credit the source asks for; for documentation, not drawn */
  attribution?: string;
  /** the map the grid is laid out in: a proj4 definition, or a name proj4 knows (`EPSG:4326`) */
  crs: string;
  /** the grid, laid out as an irapbin header lays it out */
  grid: {
    /** map coordinates of the south-west node */
    origin: Vec2;
    /** map units between nodes along the grid's X and Y */
    cell: Vec2;
    /** nodes along X and Y */
    size: Vec2;
    /** degrees counter-clockwise about `origin`. Default 0 */
    rotation?: number;
  };
  /** the lowest and highest heights it holds, metres above mean sea level */
  min: number;
  max: number;
};

/** The argument of `relief-values`: a window of one level of the grid. */
export type ReliefWindow = {
  /**
   * 0 is the grid itself; each level up holds a value per 2 x 2 of the one below: the
   * mean of the grid's values under it that hold data, NaN where fewer than half do
   */
  level: number;
  /** the first value: column from the west, row from the NORTH, in the level's own grid */
  first: Vec2;
  /** values along X and Y */
  count: Vec2;
};

// `relief-values`, for a window:
store.get<Float32Array>('relief-values', id, window);
```

**Values.** `count[0] × count[1]` of them, row-major from the northern row: metres above
mean sea level, positive up, `NaN` where there is none — the convention `relief-values`
has today. The vertical datum is the host's to settle: a source on another one (EMODnet's
lowest astronomical tide, say) is shifted by its mapper's `offset`.

**Levels.** Level `L` is the grid averaged over blocks of `2^L × 2^L` nodes, counted from
the north-west node: value `(i, j)` averages the nodes `[i·2^L, (i+1)·2^L) × [j·2^L,
(j+1)·2^L)` (rows from the north) that hold data, `NaN` if none does, and lies at their
centre. A block at the grid's east or south edge averages what is there. A window may run
past the grid: those values are `NaN`.

> A host may point-sample a level instead of averaging it — WCS and ERDDAP do when asked
> for a stride — taking the node nearest the block's centre. It aliases (a coarse level of
> rough ground shimmers as the camera moves), and that is all it costs.

**What the library asks for.** Blocks: `count` is `[128, 128]` and `first` a multiple of
128, at any level. A host can therefore cache by `(id, level, first)`, or keep the data
pre-cut into such blocks. A host that holds the whole grid in memory answers with
`reliefWindow` (see [Mappers](#2-mappers)) in one line.

**Where it lies in the scene.** As today: the stage's `frame` (a `GeoFrame`, by default the
`World`'s) says where the scene lies on a map; each relief is projected from its `crs` into
it with proj4. Scene X runs east, Z south, and heights are drawn from the sea's `level`.

Why a window and not a fixed tile pyramid (`level/x/y`): a window is what a WCS
`GetCoverage` (bbox, width, height), an ERDDAP request (`[start:stride:stop]`) and cutting
a grid held in memory each do directly, so no host has to build a pyramid to serve one
grid — while asking only for aligned blocks keeps it as cacheable as a pyramid.

---

## 2. Mappers

In the sdk, three.js-free, so a store can run them in a worker. They turn whatever a host
has into the contract: `ReliefData = { meta: ReliefMeta; values: Float32Array }`, or
straight into a window.

| Mapper | From | What it settles |
|--|--|--|
| `reliefWindow(data, window)` | a `ReliefData` held in memory | cuts a window; builds each level the first time it is asked for, and keeps it with the values (`WeakMap`) |
| `gridToRelief(grid, options)` | any regular grid: `values`, `size`, `origin`, `cell`, `rotation?`, `crs` | `rows: 'north' \| 'south'`, the no-data value (a number or a test), `scale` (−1 for depths) and `offset` (a datum shift) |
| `irapbinToRelief(buffer, { crs, depth })` | an IRAP binary grid | its Fortran records and rotation; the undefined value 9999900 and anything past ±1e30 to `NaN`; depths (`depth`, default true) to heights. Shares a synchronous record reader (`readIrapbin`) with `parseIrapbin`. |
| `surfaceToRelief(meta, values, { crs? })` | a `surface-meta` record and its `surface-values` | the store's encoding (`max − value`, −1 for none) to heights; `crs` defaults to `meta.projection`, which must then be a proj4 definition |
| `functionRelief(meta, height)` | a height function of map X/Y | synthetic relief, computed per window where a reader places each value (`reliefLevelToNode`): nothing is held. Returns `{ meta, window }`, what a store hands out for `relief-meta` and `relief-values`; `min`/`max` estimated on a 129² lattice unless given |

All built (2026-10-25), tested in `tests/relief-mappers.test.ts`.

### Bake helpers

For a field with no bathymetry of its own, the column's seabed can be made a relief data
set, and then listed as a relief layer like any other:

- `surfaceToRelief` for a surface, plus `clipReliefToOutline(data, outline)`, which sets
  everything outside an outline (in the relief's `crs`; a ring, or polygons with holes)
  to `NaN`, so the layer covers the column and the layers under it take over around it,
  eased by its `feather`;
- `stackLayerToRelief(layer, frame, { grid })` for a synthetic zone layer with a `depth`
  (and a `relief`), through `functionRelief` and the same procedural fields the zones
  use (`procedural-relief.ts`), evaluated in the layer's scene and placed on the map by
  `frame`. A layer given by `offset` is measured from the layer above it, which a relief
  does not have: it cannot be baked, and throws.

They make relief data, nothing more: the relief still never reads a surface, and the
zone still never knows its seabed was baked. In the story, the demo store serves the
generated sea bed baked with `surfaceToRelief` as the relief
`surface:synthetic:cap-seabed`, a layer to tick on.

### Online sources

Downloading a source and reading its format is a script's job
(`scripts/generate-relief.js`, one fetcher per source), and every fetcher ends in
`gridToRelief`. The demo data sets are **generated on demand, not committed**:
`npm run generate-relief` writes them into `public/relief/` (which git ignores) as raw
float32 grids, with a `ReliefMeta` each in `public/relief/relief-meta.json`;
`npm run generate-relief -- <id>…` writes only those named, and a data set already there
is skipped unless `--force` is given. A story whose relief is missing says which command
makes it.

| Id | Source | Area | Grid | Size |
|--|--|--|--|--|
| `etopo-2022-world` | ETOPO 2022, 60″, every 5th value averaged 2 × 2 to 10′ | the world | 2160 × 1080 | 9.3 MB |
| `etopo-2022-nordic` | ETOPO 2022, 60″, averaged to 2′ | 12°W–32°E, 49–72°N | 1320 × 690 | 3.6 MB |
| `etopo-2022-15s-sw-norway` | ETOPO 2022, 15″ | 1.5–6.5°E, 58–59.5°N | 1200 × 360 | 1.7 MB |
| `emodnet-2020-sw-norway` | EMODnet DTM 2020, 1/16′ averaged 2 × 2 (sea only) | 1.5–6.5°E, 58–59.5°N | 2400 × 720 | 6.9 MB |
| `emodnet-2020-volve` | EMODnet DTM 2020, 1/16′ (sea only) | 1.38–2.38°E, 58.19–58.69°N | 960 × 480 | 1.8 MB |

- ETOPO 2022: NOAA NCEI, public domain, DOI 10.25921/fd45-gt74, from NOAA's OPeNDAP
  server (the 15″ data from tile `N60E000`). The world's is read at a stride
  (`[j0:5:j1]`, the relief's `stride`): whole, the 60″ grid is 233 M values; every 5th,
  averaged 2 × 2, 9 M, a few minutes' download.
- EMODnet Digital Bathymetry (DTM 2020): EMODnet Bathymetry Consortium, free to use and
  redistribute with credit, DOI 10.12770/bb6a87dd-e579-4036-abe1-e649cea9881a, from
  ERDDAP (`dtm_2020_v2_e0bf_e7e4_5b8f`). Heights are above lowest astronomical tide, about
  a metre off mean sea level here; not corrected. No land: `NaN` there.
  - ⚠️ Its axes skip a cell here and there (ERDDAP says `evenlySpaced=false`): an index
    is NOT `(lat − first) × 960`, by 16 rows and 12 columns around here, which put the
    first version of the data 1–2 km off. The script reads each axis and takes the cell
    nearest each value of the regular grid it makes.
  - ⚠️ Its fill value is 0, which its `.asc` writes as it is (its CSV writes `NaN`):
    read as a height, the land under it is flat at 0 m.

`etopo-2022-nordic`, committed until now, leaves git: the script makes it as it makes the
others.

The demo store loads each file the first time it is asked for, and answers windows with
`reliefWindow`. The contract maps one to one onto a live WCS or ERDDAP request, so a host
can stream straight from such a server; the demo does not, so Storybook needs no CORS.

---

## 3. The tile core

In the sdk (`src/sdk/tiles/`), not tied to what a tile holds. Relief is its first user;
anything keyed by the same quadtree (a raster draped on the relief, say) can be the next.

### Addressing

A quadtree in scene X/Z (scene units, assumed metres, as the relief's are). Tile `(d, i,
j)` is `S / 2^d` wide, with `S` = 2^21 (about 2100 km) for the roots, and its min corner at
`(i, j) · S / 2^d`. Every tile is `T` cells across (default 32, see
[Open questions](#11-open-questions)), so at depth 11 a cell is 32 m and at depth 13, 8 m.
Keys pack into one number for maps and sets.

**The relief's tiles are geographic since 2026-10-26** (world.md
[step 6](./world.md#11-step-6-in-detail-tiles-on-the-globe)): keyed by latitude and
longitude (`sdk/tiles/geo-tile-keys.ts`), two roots of 180° x 180°, a tile at depth `d`
`180 / 2^d` degrees each way, packed as above. The X/Z quadtree stays for anything laid in
the scene's plane; the selection takes either (a `layout`, below).

### Choosing what to draw: `selectQuadtreeTiles`

Each frame, from the roots within reach:

- a tile whose prism — its square over its lowest and highest height — lies wholly outside
  the view is left out (the test `tilesInView` does for the zones' tiles);
- a tile is split while its height error, times the pixels a unit spans at its nearest
  point (`pixelsPerUnit`), is over `pixelError`; it merges back only once under it by
  `LOD_COARSEN_MARGIN`, so a tile on the edge does not flip every frame (as
  `selectLodLevel`);
- a tile marked `leaf` — no data finer than it under it, by the data in its layers'
  windows, not only what its nodes took — is never split for its cells, but still for its
  error (and for `balance`, below): drawn a patch cell to several of its nodes (`detail`), a
  leaf's triangles can miss steep data by far more than its cells suggest. **Until
  2026-12-02 a leaf was never split at all**, and over steep ground a leaf missed its data by
  100 m and more: a hillside drawn low enough for the ground behind it to show through.
  Split by its error, over Lysefjorden (15″ data) from 1.5 km the worst error shown fell from
  15.2 px to 2, for 259 tiles drawn where 79 were (settled 1.8 s, 1.0 before); over Jæren
  150 where 141 were, the zooms unchanged (the ladder probe, `tests/relief-tile-ladder.test.ts`). Most
  of the new tiles are 6–12 times finer than the data, chasing the gap between flat
  triangles and the data's bilinear surface. In the browser, at that pose, 4 times the
  triangles cost 2–3 ms of GPU a frame (17.0 and 16.2 ms against 14.2), the view
  unchanged to the eye. **Weighed and kept (2026-12-02):** stopping a leaf's error split
  once its patch cells are half a data cell drew 128 tiles there where 204 are (the probe,
  without guesses), but the drawn surface then leaves the data by up to 12.2 px close up; a
  quarter of a data cell, 193 and 3.6 px. Elsewhere neither changed anything. Where the
  surface leaves the data is where it matters: on steep ground, where triangles and node
  heights disagreeing opened the fjord walls (relief.md), and where pinned objects and
  sampled heights meet the ground. A tile
  marked `sharp` (its own heights hold all the data under
  it, finer than its patch: see [Detail](#detail-finer-heights-than-triangles-2026-12-01))
  is split for its error alone, not its cells. **Across a coast it takes more** (built 2026-11-15): where a layer's
  data under the tile crosses the sea's level, a leaf has at least 2.5 cells to one of the
  layer's (`COAST_CELLS`), along its columns and its rows. The coast is a level through the
  data, drawn from the tile's nodes; with about one node to a data cell each depth draws it
  apart, so it moved whenever the view chose another depth (the skerries off the
  Sognefjord's mouth, on 2′ data, from 2.4 × 4.9 km cells: 15 % of the ground on the wrong
  side at depth 7). Over five coasts of the demo's reliefs, 1.5 cells to a data cell left 1–7 %
  on the wrong side of it, 3 at most 1 %, 6 0.2 %; a leaf and its child now disagree on 0.4 %
  (2.4 % before). Only there: split for its cells everywhere, Volve's flat seabed drew 172
  tiles where 3 do. Relief triangles at the Sognefjord at 2 km rose from 51 k to 99 k, and
  from 417 k to 523 k for Norway from 400 km at 45°; frame times unchanged within noise;
- **a split tile is drawn until all four children are in**, and those not in are wanted.
  Ground is never missing, and never drawn twice;
- **balanced** (`balance`, built 2026-11-04): given each tile's neighbours at its depth
  (`geoTileNeighbours`: across its edges and corners), no tile is drawn more than a level
  coarser than one touching it; a coarser one is split, a leaf too, its children not in
  wanted at `BALANCE_TILE_PRIORITY`, and those in chosen as the view chooses (split on where
  their own error or cells would be). Until 2026-12-02 they were drawn as they were: one
  could show its error over the limit (2.9 px over 2 in the contract tests), and whether it
  was split on depended on which other tiles were in, so the camera's route changed the
  choice. A tile the balance can never split — none of its children in view, as at the
  frame's edge, or the deepest — is left as it is and told (`unbalanced`; the stats count
  them, `tileStats` in the debug story): the swaps go on beside it and nowhere else. The
  relief stitches a tile's edges to a coarser tile touching it, so neighbours at different
  depths meet (see [Seams between depths](#5-drawing-the-relief));
- a region may cap the error (the bridge does, see
  [Seams](#seams)): a tile over it is split while its error is over the cap, whatever its
  size on screen;
- **a tile is also split while its cells span more than `cellPixels` on screen**
  (built 2026-10-25), with the same margin to merge back. The error measures the shape
  only, and from high up even a mountain range's error is a pixel; but the relief is
  shaded from its tiles' cells — the normals, the coast, the colour by height — so with
  the error alone Norway seen from 1000 km was drawn from the 8 roots, 65 km a cell,
  blurred over 65 pixels. Only below the leaves (no finer data) does it stop. Default 8
  pixels:

  | Camera | `cellPixels` off (64) | 16 | 8 (default) | 4 |
  |--|--|--|--|--|
  | 1000 km, straight down on Norway | 11 tiles, 0.03 M triangles | 38, 0.09 M | 71, 0.16 M | 178, 0.41 M |
  | 300 km, 45° over the coast | 14, 0.03 M | 58, 0.13 M | 160, 0.37 M | 412, 0.95 M |
  | 100 km, straight down on the coast | 68, 0.16 M | 85, 0.20 M | 133, 0.31 M | 309, 0.71 M |
  | 2.5 km, the coast's horizon | 124, 0.29 M | | | 151, 0.35 M |

  8 costs at most what the coast close up already did; 4 is sharper still, at up to
  0.95 M triangles. Sharper for fewer triangles would be shading from a finer grid than
  the patch's (a tile's normals and heights at 4 x its cells), at 16 x the merge work
  per tile and its memory: kept for later.
- **only where the ground is rough: `minSlope`** (built 2026-10-25). The cells matter
  only where the shading varies across them. Split for its cells, Volve's flat seabed
  drew 216–236 tiles where 56–66 do now (relief 3.2 and 7.4 ms against 1.7 and 2.6). So
  the rule applies only to a tile whose error is over `minSlope` × half a cell, a slope
  that strays from the tile's by more than `minSlope`. The renderer uses 0.01. The error
  is measured against the pyramid's averages, so from far off even mountains show small
  slopes: 0.02 left Norway at depth 3 from 1000 km, blurred; 0.005 split the seabed
  again. With 0.01, Norway from 1000 km is 69 tiles of 4 km cells, and 300 km at 45° is
  138 tiles (the table above is without it);
- **but across a coast always** (built 2026-10-26): a tile that reaches both above and
  below the sea is `rough` (`QuadtreeTileInfo.rough`), split for its cells whatever its
  error: land and sea are shaded apart however flat it is. Without it, from 18 000 km the
  Earth stayed on its two roots, 627 km cells (their error, a few kilometres of averaged
  mountains, under `minSlope` × half a cell); with it, 24 tiles of 78 km cells. Over the
  coast from 300 km it draws 137 tiles where 122 did; Volve's seabed, Norway from 1000 km
  and the coast's horizon draw the same;
- **and where a finer layer ends** (built 2026-10-26): a tile is `edge`
  (`ReliefTile.edge`) where a layer finer than its cells has data in its footprint but
  does not cover all of its nodes, and the renderer takes it as `rough`. A layer smaller
  than a cell can give no node at all, so whether there is finer data under a tile is told
  by the data in the layer's window, not by what the nodes took: before, such a tile
  stayed a `leaf` at the base, and with only ETOPO 15″ over south-west Norway (300 km)
  the Earth stayed on its two roots from any height, the layer drawn only by the overview
  past the far plane — a disc of bare base around the camera hid it. Its error counts the
  layer's data lying between its nodes too (the window's range, widened by the layer's
  detail). Now the layer draws from every height: 8 tiles to depth 5 from 2840 km, 120 to
  depth 10 from 20 km;
- **and not under the ground:** with the camera below the ground under it, the tiles'
  tops face away, so their shading cannot be seen, and the renderer leaves `cellPixels`
  out. Below Volve's seabed that is 21 tiles instead of 45;
- out: the tiles to draw, and the tiles wanted, each with how many pixels its error (or
  its cells) is over the limit, for the streamer's order (as `orderTileChanges` orders
  the zones').

**A layout (built 2026-10-26):** `layout` (`QuadtreeLayout`) lays the tiles out
otherwise: its roots, each tile's square in its own coordinates (for finer regions and
pins), how far a tile is, whether it shows, and how wide it is along the ground (for
`cellPixels`). The relief's geographic tiles pass one; without one, the tiles are squares
in X/Z as above. `selectPinnedTiles` takes the same.

The zones' helpers `tilesInView`, `selectTileLevels` and `orderTileChanges` moved from
`components/Zones/zone-lod.ts` to `sdk/tiles/tile-lod.ts` (built 2026-10-25), exported
from the sdk; `zone-lod.ts` re-exports them, so its callers and its tests are as they
were. Nothing about the zones changed. What stays with the zones: the
`TilePool` (one index buffer drawn at a level per tile) — their tiles are a fixed grid
with every level built up front, the relief's a quadtree loaded as it is seen. The same
rules choose both.

### Loading: `TileStreamer`

```ts
type TileSource<T> = {
  load(key: number): Promise<T | null>;
  /** what a resident tile holds, for the budget */
  bytes(tile: T): number;
};
```

- Wanted tiles load in order of their excess, at most `concurrency` at a time (default 4).
  A queued tile no longer wanted is dropped: the queue is replaced every frame.
- Resident tiles are kept least recently drawn first out, under a `budget` in bytes. A
  tile drawn this frame, or the parent of one, is never evicted. Of tiles as recently drawn the
  deepest go first, and a tile with one under it still in is never let go (2026-12-08): a region
  left at once went in the order it loaded, its ancestors first, and what was left under them no
  choice could reach.
- **Measured, and left out (2026-10-25):** aborting a tile in flight, and a budget of
  uploads per frame. At most 4 tiles are in flight, and a tile builds in 2–7 ms in the
  worker (100 ms for a layer's first, which reads its edge distance); an abort would
  save a few milliseconds of worker time. A tile uploads two texture layers (35² 32-bit
  heights and 16-bit normals, 10 KB together; `addLayerUpdate` sends only those), and at
  most `concurrency` arrive in a frame: nothing a budget would smooth.
- **A worker of its own (built 2026-10-25),** with no change to the library: the stage
  asks `useGenerator`, which the nearest `GeneratorsProvider` answers, so a host nests a
  second provider around the `Scenery`, with a registry on a worker of its own holding the
  sky's generators (`sceneryReliefTile`). Each provider connects to
  the store by a port of its own. The stories do it with `SceneryGenerators`
  (`storybook/decorators/scenery-generators.tsx`); FieldColumn's column builds, with their
  serial phases of one to two seconds, then never hold up a tile.
- **A pool, and lanes (built 2026-12-01):** that provider may hold a pool of workers
  (`registry` as an array, [generators.md](./generators.md#a-pool-of-workers)), each call
  sent to the least busy; `SceneryGenerators` pools up to 3. With 3 workers, a cold start
  over the Jæren coast settled in 1.28 s in the probe. A want may name a `lane`
  (`TileWant`): each lane loads up to `concurrency` at a time on its own, so the overview's
  coarse tiles (lane 1) never wait behind the view's. Each worker prepares the layers it
  reads itself (about 0.3 s for the demo's five), and holds a reader of 64 MB.

### The budget (2026-12-02)

A relief tile in needs a layer of each tile texture (a slot: 1024 at `detail` 2, 434 at 4,
under 64 MB), and the streamer keeps 90 % of the slots' worth (`STREAM_SHARE`). What must
stay in — what is shown and blended from (`TileCommits.keep`), what is pinned, the top two
levels the streamer never lets go — with what the near tiles and the overview hold (drawn,
gone through, fetched ahead) and ask for must fit it. `fitTileBudget`
(`sdk/tiles/tile-budget.ts`) takes the choice as asked, then each of `RELIEF_BUDGET_STEPS` in turn
until it fits: nothing fetched ahead; the overview's cells larger on screen by half, three
times; the near tiles no longer eased toward its rules; their limits larger by half, three
times. Past the last, what is asked for is trimmed to the room left — the pinned first, then
the near tiles', then the overview's. From the first step every frame, so a pose fits the
same way whatever came before it; a choice is asked once a step needs it, the near tiles'
only where a step changes them.

Before, the overview went coarser alone against half the slots and the near tiles were
chosen again without easing past their own share; nothing bounded the two together, nor
the pins and what was shown. The streamer, asked for more than it held, let go of tiles
still wanted and loaded them again; and a tile came in with no slot left (`put` gave none),
in but never drawn, wanted on. The stats tell the budget (`budget 361 of 390 (step 1)` in
`tileStats`) and any tile in without a slot (`slotless`, 0 while it holds).

Measured in Chrome (`debug-scenery-relief-tiles--earth`, 2438 × 2050, the overview on), from
1.5 km over Lysefjorden: at `detail` 4 the choice as asked did not fit; without fetching
ahead it did, 361 of 390, 215 tiles drawn, none slotless. At `detail` 2, 373 of 921 as asked.
In the contract tests (`tests/tile-contracts.test.ts`), the choice and the budget together,
at a capacity the view as asked passes, never pass it, round after round as tiles come in,
and fit the same inputs the same way.

The whole choice — the near tiles, the overview, the pins, the budget — is one function of one
frame's inputs, `chooseReliefTiles` (`components/Scenery/scenery-relief-choice.ts`, free of
React and three.js), with the rules and constants it goes by. The stage builds its input
each frame; the ladder probe calls the same function, so what it measures is the stage's
choice, not a copy of it; `tests/scenery-relief-choice.test.ts` checks it from made-up tiles.
Moved there unchanged (2026-12-03): the probe's four zooms ended on the same tiles, depths
and worst error as before, and in Chrome the same tiles were drawn at both details (the
budget's count varies by a few tiles from run to run with what came in on the way).
---

## 4. Relief tiles

### Building one

A generator, `sceneryReliefTile` — run where the generators run at first, and on a worker of
its own from step 3 (see [Costs and risks](#12-costs-and-risks)); its work is
three.js-free in the sdk (`buildGeoReliefTile`; first `buildReliefTile`, in a frame):

1. **Footprint:** the tile's `(T + 1)²` nodes and a border of one, in scene X/Z.
2. **Per layer:** project the footprint into the layer's `crs` (proj4 on a lattice every
   8 nodes, interpolated between, as `resampleRelief` does); pick the coarsest level no
   coarser than the tile's cell; fetch the blocks under it (kept in the worker, least
   recently used first out, under a budget); resample bilinearly, counting only values
   that are not `NaN`, into a height and a coverage.
3. **Feather:** each layer's coverage fades in over its `feather` (scene units) from where
   its data ends — its outline and its holes, a coast without land data included. That
   distance is a property of the layer, not of a tile: it is computed once per layer, on a
   coarse level of it, and read per tile.
4. **Merge:** from the base — the flat seabed at the relief's `depth` — each layer in turn,
   the winner last: `h = mix(h, layer, weight)`. A coverage of 1 hides everything under it.
   Where several layers have data the finest wins (its grid's spacing at its middle, worked
   out once per layer), then the later in the list; a layer's `priority` ranks it over any
   of a lower one. A layer under one that covers the tile wholly — a weight of 1 at every
   node and half-cell point — is not read for it at all (see
   [Layer precedence](#layer-precedence-2026-12-01)).
5. **Out:** heights (32-bit; drawn as 16-bit floats about the tile's lowest height),
   normals (2 × 16-bit, from the bordered grid), the lowest and highest height, the error
   (the largest gap between the tile's surface and the merged data at its half-cell
   points), `leaf`, and which layer gave each node (8-bit, for the debug view).

Neighbours at the same depth share their edge nodes exactly: the same positions, the
same merge. Neighbours at different depths are stitched: a vertex on an edge a coarser tile
touches lies on that tile's edge (see [Patches and stitching](#patches-and-stitching-2026-12-03)).

**Geographic tiles (built 2026-10-26):** the relief draws `buildGeoReliefTile`'s, the
same steps over a tile's longitudes and latitudes rather than scene X/Z, with no frame:
normals east and south where each node lies, errors, cells and feathers in metres
(world.md [6b](./world.md#6b-geographic-tiles-built-2026-10-26)). `buildReliefTile`
built a tile in a frame until 2026-12-12, when it went: every layer is now in longitude and
latitude on WGS84, one in another map laid out in it once (relief.md, "One map for every
layer"), so step 2 projects nothing.

**Round the Earth.** A layer in longitude and latitude, not turned, 360° across — or 360° and
its first column repeated — holds every longitude (`reliefWrapColumns`). The reader takes its
columns round rather than clamping them: a window across the antimeridian reads the last
columns and the first side by side (at a coarse level whose columns do not add up to whole
ones, the nearest), its edge distance meets east and west, and a feather never fades it
there. Without it a tile ending at 180° had no data in its last column or its border, and the
minimap and the overview drew a line along the antimeridian.

**The detail under a tile (built 2026-10-25).** The error at the half-cell points is
measured against the level under the tile's: averages. A layer much smaller than a
tile's cells, over a flat base or smooth data, averages away there, so the tile reported
no error and was never split (StageDebug's 16 km ground stayed on the 65 km roots until
the camera was within 1.2 km). So each layer also bounds its detail once, when the reader
prepares it, from the coarse level its edge distance is read from (at most 512 values a
side): each level above it built from the one under it as the store's are, and per value
the most the values under it lie off its surface, read bilinearly as a tile reads it, plus
their own.
A plane lies on every level's surface and has none; a hill narrower than a level's values
is all detail there. A tile's error is the larger of its measured gap and the most detail
of the level under its own, over its footprint, of any layer under it. Finer than that
level, the tile reads the data itself.

- **Seen in StageDebug:** its ground shows from 30 km (128 m cells at a hill), where it
  needed 1.2 km.
- **The demo reliefs are unchanged:** with the bound on and off, at eight poses from
  40 m over Volve to Norway from 1000 km straight down, the same tiles are drawn (Volve
  40 m 56 tiles, 2 km 66, 100 km 109, 600 m under the seabed 17; Norway from 1000 km 59;
  the coast from 300 km 142, at 2.5 km 143; Lysefjord 36). Their own data is rough where
  it matters, so their tiles split anyway; the frame costs what it did. (Bounded from a
  level twice as fine, at most 3 tiles differed, for 100–165 ms per layer.)
- **Once per layer:** about 30 ms more for a layer as large as the bound is read at
  (512² values), in the worker, before its first tile.
- **Occluded since 2026-12-01:** a layer under one that covers the tile wholly is not
  read, so its detail no longer counts (it split a tile where a coarse layer was rough
  under a smooth finer one). Where the finer layer covers only part of the tile, the one
  under it still counts in full.
- **Skirts** dropped by the tile's error, so they closed the cracks a coarse tile left
  against finer neighbours where its layers held detail (gone since 2026-12-03: stitched).

**A layer's edges and holes stay put across levels (2026-11-30).** A level's value was the
mean of whatever data lay under it, so one value of the grid in the 4^L under it made a
value at level L: a layer's edges and holes grew with every level, and with them the coast
where a layer with sea alone (`NaN` over land, as EMODnet) lies over one with land. The
coast moved each time a tile read a finer level. Now a value is the mean of the grid's
values under it that hold data, `NaN` where fewer than half do (`reliefLevel`, and the
`ReliefWindow` contract). The feather's edge distance, read from a coarse level, moved with
the old rule too, and no longer does.

- **Measured** over the demo reliefs at the Jæren coast (58.71°N 5.53°E, 11 × 11 km,
  EMODnet over ETOPO 15″ feathered over 1500 m, 12.6 km of coast), the coast's offset
  from the full-resolution one, mean / worst: depth 9 (635 m cells) 134 / 440 m before,
  96 / 389 now; depth 10, 43 / 242 → 31 / 168; 11, 15 / 42 → 9 / 34; 12, 5.1 / 33 →
  2.6 / 11. A tile's swap from depth 10 to 11 moved it 47 m on average (236 at worst), now
  29 (168). Weighting each coarse value by its exact share of data instead (a coverage
  channel in `relief-values`) measured the same within 2 m. What remains is the tiles'
  own: full-resolution data at every level still leaves 25 m at depth 10.
- A store whose levels hold a value wherever any data lies under it (as averaging
  overviews usually do) still works, with the coast as before.
- **Too small to keep:** a layer, or a patch of one, under half of every value of the
  level a tile reads is no longer in that level, where it was smeared over it before. A
  tile told whether there is finer data under it by the data in its window; where the
  window holds none, it now takes the layer's lowest and highest data under it from the
  layer's detail (which counts any data, from the level its edge distance is read from),
  so such a tile still splits for it (`tests/relief-tiles.test.ts`).

### Layer precedence (2026-12-01)

Layers won in the order listed, the last where it had data. Now the finest wins by default,
whatever the order, and a host ranks a layer over others with `ReliefLayer.priority`
(default 0; a higher one wins over any lower, whatever their resolution). Among layers of
one priority a layer's resolution is its grid's spacing at its middle (the mean of along
its columns and rows, in metres; `PreparedLayer.spacing`), ranked in sixteenths of its log2
so grids alike but for rounding tie; a tie goes to the later in the list.

Every tile read every layer over its footprint, all at once, though where a finer layer
covers the tile the ones under it change no height. Now the layers are read from the winner
down, to the first that covers the tile wholly (`coversGrid`: a weight of 1 at every node
and half-cell point, as its windows read it); none under it is read, nor counts toward the
tile's error, `leaf` or `edge`. Which one covers is foreseen from the layers' edge
distances (no point of the footprint nearer its edge than its feather), so they are still
read together; only where a hole finer than that coarse level shows does a second read
follow, for the rest.

- The demo's layers were listed coarse to fine already, and the stories' own (baked field
  surfaces at 10–25 m, StageDebug's 50 m ground) are finer than any demo relief: their
  heights are unchanged. **Measured** over 140 tiles at depths 7–13 (the Jæren coast,
  inland, offshore and over Volve): heights, error, `leaf` and `edge` identical to before;
  3.70 → 3.49 ms a tile. Few of the demo's tiles lie wholly inside a finer layer's feather,
  so little is left unread.
- **Not the coast:** a sea-only layer (EMODnet) still fades out over its feather at its own
  edge, so the coarser layer under it draws the coast there; still open.

### Detail: finer heights than triangles (2026-12-01)

A tile's heights were its patch's nodes, 32 x 32 cells: the triangles drawn and what each
pixel is shaded from — its height (the coast, the contours, the colour), its slope — were the
same grid. Each depth reads another level of the data on another grid, so a contour moves
by about the height's change over the slope at each swap: on flat ground and at the coast,
much (`tests/relief-contour-probe.test.ts`, the Jæren coast and shelf against data-resolution
heights, per contour from −100 to +100 m):

- at a swap from depth 9 to 13 the coast moves, per point, 0–20 m in the median, about a
  quarter of the parent's cells at the 95th percentile and half of one at most: with cells
  8 pixels on screen, about 2 px and 4 px, at every swap of a zoom;
- heights k times finer at depth d drew exactly what depth d + log2 k draws, for every
  contour: where the lines lie is set by the heights' grid, not the triangles';
- a signed distance to the coast, at the tile's nodes, did no better than heights twice as
  fine, and for the coast alone;
- narrow land between deep water averages under the sea at a coarse level: from 12 000 km
  (depth 3, 78 km cells, about 7 px) the isthmus of Panama was cut and Cuba in pieces, whole
  again at depth 4.

So a tile now holds `RELIEF_TILE_CELLS × detail` cells of heights, slopes and layer ids
(`ReliefTile.detail`; `GeoRelief`'s `detail`, 1, 2 or 4, default 2), drawn with the same 32 x 32
patch, a node every `detail` of them:

- **Per pixel, all of them**: height, coast, contours, colour, light, the overview past the
  reach and the contour labels (`ReliefTile.cells` is the heights' cells).
- **On the triangles, a node every `detail`** (or 2 or 4 times that, the tile's patch: see
  [Patches and stitching](#patches-and-stitching-2026-12-03)): the vertex shader, a swap's geomorph and the
  edges stitched to a coarser neighbour (`reliefTileVertexHeight`, `shaderLib/relief-tile-vertex.glsl`,
  on `reliefTileTriangleAt`), what is draped on the relief (`GeoTileLayer`, `GeoTubes`: `SceneryReliefDrawn.detail`), the
  ground handed to a column (`HeightFieldClip`, its stride in `heightClipRegion.w`), the
  sampler and `heightAt` (`reliefTileDrawnCells`, `reliefTileDrawnNode`, on the full patch). The
  band a tile's shading blends over toward its parent stays 4 cells of the full patch.
- **Choosing**: `cellPixels` stays on the patch's cells, so the heights are `cellPixels /
  detail` pixels apart on screen. A tile's error is measured on its triangles, at its own
  nodes (at detail 1 at its half-cell points, as before). `leaf` is judged at the patch's
  cells; `sharp` (`QuadtreeTileInfo.sharp`) at its own: a tile whose heights hold all the
  data under it is not split for its cells, only for its error. The overview's 2-pixel limit
  is on the heights' cells.
- **Slots**: the textures may hold 64 MB: 1024 tiles at detail 1 and 2, 434 at 4.
- **Lit as the data, where finer than it (2026-12-02)**: where a tile's heights lie closer
  than a layer's own values (`LayerRead.across` under 1, the deepest tiles past the data's
  resolution), a node's normal is the layer's own slope there (`LevelWindow.slope`): at each
  of the layer's values across its neighbours, blended bilinearly between them, as a tile no
  finer than the data is lit between its nodes; turned into the tile's by how the layer's grid
  runs along it (`Lattice.along`), and eased in by the layers' weights as the heights are
  (`GridSlopes`). Taken from the heights a node apart, as elsewhere, it showed every data cell
  as a flat facet: the heights between the data's values are bilinear, so across a cell their
  slope holds and at its edges turns at once (ETOPO 15″, 460 × 230 m, from 10 km up over
  Rogaland, at detail 2 and worse at 4; at 1 the deepest tiles' nodes lay a data cell apart
  and the facets did not show). The layer's own slope is the same for every tile, so two
  meet without a seam. The heights stay bilinear: what lies between the data's values is not
  known, and the coast, the contours and a colour ramp keep to it (a ramp shows the data's
  cells as blocks once a pixel is far finer than they are, at any detail). Tried and left:
  - widening each node's slope across the data's cell, from the tile's own heights: the same
    light, but a band along each tile's edges at 4, where a tile holds a node past them only;
  - reading the data through a cubic: Catmull-Rom overshoots at a step (a 150 m step dipped
    10.5 m past its foot); a monotone cubic (Fritsch–Butland) does not, but lies flat at
    every data value a row or column turns at, a grid of flat spots in the light.

  Built over 36 tiles at depths 9–12 over Jæren against before, interleaved, the story's loop
  paused: the same at detail 1, 2.84 → 3.48 ms a tile at 2, 9.88 → 11.51 ms at 4 (four look-ups
  of the lattice per node instead of `along`'s one took 5.2 and 23.8).

Measured with `tests/relief-tile-ladder.test.ts` (the worker as one thread, its builds timed
here) and in Chrome on the RTX A1000:

| detail | build, ms a tile | zoom 300 → 8 km: settled after | cold, 2.5 km over the coast: settled | tiles drawn (zoom / cold / zoom-out) | coast moved over the zoom | coast flips per point (median / p95 / most) |
|--|--|--|--|--|--|--|
| 1 | 11 | 0.38 s | 2.7 s | 30 / 191 / 94 | 354 km | 2 / 2 / 4 |
| 2 | 10 | 0 s | 2.9 s | 16 / 128 / 80 | 122 km | 0 / 1 / 3 |
| 4 | 26–33 | 0.43 s | 5.2 s | 8 / 106 / 77 | 122 km | 0 / 1 / 3 |

- At 2 a tile builds as fast as at 1: the error is measured on its own nodes, not a level
  finer at its half-cell points, the most of a build (measuring both, a tile took 53 ms at 2
  and 149 at 4).
- Panama and Cuba stay whole at detail 2 from 15 000 km down; the coast 9 km over Jæren looks
  the same, from 199 tiles instead of 247, at 16.7 ms GPU a frame against 17.3 (1860 x 1265).
- Each point of the coast was still drawn by some 12 tiles on a zoom, one level after another,
  each swap blending on its own: see [Settled swaps](#settled-swaps-2026-12-01).
- **Building faster (2026-12-01):** profiled at detail 2, a build spent a fifth projecting its
  layers' lattices (`proj4`, for layers already in longitude and latitude on WGS84, as the
  tiles are), a fifth sampling every node again to tell whether a layer covers the tile, and
  a tenth in a closure made per node. Now a layer whose map leaves longitudes and latitudes as
  they are (`IDENTITY_PROBES`) is read without projecting; a layer covers the tile where its
  windows hold data at every value the tile reads and its feather cannot reach the tile
  (`windowHolds`; per node only where its coarse edge distance cannot tell,
  `featherClears`); and the lattice and the levels are read without allocating. Over 140
  tiles at depths 7–13 (no profiler, two rounds): 13 → 4.6 ms a tile at detail 1, 11.4 →
  5.5 at 2, 38.5 → 14.7 at 4. Heights within 3e-5 m, errors, `leaf`, `sharp` and the layers
  read the same over 488 tiles; `edge` is now off on 6 tiles read from one layer covering
  them whole, where a node's weight came out at 0.9999999 through `proj4` and counted as
  not whole.

### Sampling the same ground elsewhere

`sampleReliefSource(reader, source, grid)` runs steps 2–4 onto any regular grid in the
scene: the same layers, merged the same way. The zone's worker builds the column's top
boundary with it (see [the bridge](#6-the-bridge-relief-to-zone)); a tile is just one
call of it.

Built (2026-10-25): the grid is `ReliefSampleGrid`, an origin and the steps along its
columns and rows, so a column's rotated grid fits as it is; one node wide too, a single
point or a route as a row. The tiles share its reading
and merging (`readReliefLayers`, `mergeReliefLayer`); only their half-cell points, for
the error, are their own. Tile output is unchanged bit for bit, and a tile's nodes
sampled as a grid are its heights exactly (tested).

### The overview

> **With the data tiles (2026-12-12):** `GeoRelief` draws this overview from its data tiles'
> own choice, reaching the horizon with the far plane left out of its culling: the squares past
> the far plane are indexed for it rather than drawn (relief.md,
> [The far plane](./relief.md#the-far-plane); tiles-redesign.md, the migration's step 5). What
> follows is today's tiles' choice of it.

Built (2026-10-25) as the single-texture relief's own machinery, reused rather than a new
generator: when the camera's far plane falls short of the farthest horizon, the stage
draws the relief's FIRST, coarsest layer on a fullscreen far layer
(`SceneryStageReliefOverview`): land flat on the curved sea, just inside the far plane, past
where the tiles end. Drawn before the sky's layers and writing its depth, it leaves them only
where it is not drawn (until 2026-11-25 it drew after them, and from space the sky and the
sea's layer were shaded under all of it: ~7 ms of a 19 ms frame at 2440 × 2050). One step of
the depth buffer drawn into inside it (`sceneryReliefFarStep`): a reversed float buffer's is
near 0, as one 24-bit step would put everything past 2^24 near planes behind it. The first
layer stands for the merge out there: past a few hundred
kilometres the finer layers are regional and lie nearer. The `ShortFarPlane` story (a
200 km far plane) shows it.

**Geographic since 2026-10-26** (world.md
[6d](./world.md#6d-the-whole-globe-built-2026-10-26)): the `sceneryRelief` generator resamples
the first layer onto longitude and latitude over all of it (`resampleReliefGeographic`,
at most 4096 texels a side, all the way round for a world relief), and the far layer reads
it where each view meets the globe's sea (`globeGeographic`): from anywhere, the far side
of the Earth included, with any far plane. It was resampled in the map around the scene
over 2000 km, so it ended there. It is made once the relief is drawn under a drawn background
(the world's at 10′ is about 12 MB on the GPU), and compiled in the background after the sky's
own programs, so it is ready before the far ground first comes into view: made the first time
the ground in view reached past the far plane, as until 2026-11-25, its program took some 6 s,
and the Earth past the tiles was bare sea meanwhile. With a world
layer first, the overview is the world's 10′ (18 km), coarser near the field than the
Nordic layer's 2′ was.

**Every layer since 2026-10-27, merged and looked as the tiles.** The first layer alone
stood for the merge on the assumption that past a few hundred kilometres the finer layers
lie nearer. A short far plane seen from high up breaks it: from 472 km over the North Sea
with a 500 km far plane, the ground just past the far plane lies right below, under the
Nordic layer, and the tiles' disc (165 km about the nadir, at the Nordic 2′ and finer)
stood in a sea of the world's 10′. So each layer was baked on its own onto longitude and
latitude (the `sceneryRelief` generator), and the far layer merged them per pixel as the
tiles do, at most six (a texture unit each): the demo's five were about 31 MB on the GPU.
Checked at the pose above, the disc was gone, and the coasts and contour lines ran on
across where the tiles end.

**From the tiles since 2026-10-29.** Baking a layer whole does not scale: the generator
read level 0 of the entire grid (`count: meta.grid.size`) before downsampling it — for a
terabyte layer, all of it — and the shader's cost and the texture units grew with the
number of layers. Now the overview draws the relief's own tiles, as the `Minimap` does
([minimap.md](./minimap.md)):

- **Chosen with the tiles** (`chooseReliefTiles`, see the budget), by a second
  `selectQuadtreeTiles` over the same geographic layout and the same rules (error,
  `minSlope`, coasts), but out to the horizon (`seen`) with the camera's frustum less its far
  plane, no deeper than `RELIEF_OVERVIEW_MAX_DEPTH` (14: 38 m cells), and leaving out tiles wholly
  within the tiles' reach (their nearest point and twice their width). Its cells may span at
  most `RELIEF_OVERVIEW_CELL_PIXELS` (2) on screen, not the tiles' `cellPixels` (8): it colours,
  lights and draws its coast per pixel from the tiles' heights, where the tiles are geometry
  lit from filtered normals — at 8 the coast far off stepped in blocks of cells. For the same
  reason every tile reaching above the sea — and with the water off, every tile — is split by
  its cells' size however flat (`rough`): `minSlope` kept plains, lakes and the seabed at
  20 km cells from 3500 km up. Under the water only a slope's shading would show, and the
  water hides it.
- **One choice per pose.** Should it want tiles deeper than its index holds over the region
  they cover (below), it is chosen again in the same frame, no deeper. It first adapted
  across frames (a quarter coarser while over its share, finer once under half of it), which
  left it as coarse as the way to a pose had made it: 4.9 px cells over Europe from 3500 km
  where 2 were asked for, and a zoom that stepped finer, coarser and finer again. Until
  2026-12-02 it was also chosen again coarser by half, at most 3 times, while it wanted more
  than half the slots, and the near tiles chosen again without easing past their own share:
  [the budget](#the-budget-2026-12-02) now does both, for everything at once.
- **Shares the tiles' streamer.** Without `fill`: a tile is drawn until its four children
  are in. Its kept and wanted tiles go into the same `TileStreamer.update` as the tiles', so
  it shares their streamer, their slots and their textures: no maps of its own on the GPU,
  and the coarse tiles it wants are mostly the ancestors the tiles keep anyway.
- **Read per pixel through an index** (`SceneryReliefAtlas`, `relief-atlas.glsl`): the
  tiles drawn, by `buildHeightFieldIndex` over the region they cover in `geoTileSquare`'s
  coordinates (longitude east, latitude south), built again only when they change. The
  index's entries are as wide as its narrowest tile, at most `RELIEF_OVERVIEW_MAX_ENTRIES` (512)
  along a side — 4 MB — so over a region too wide for its finest tiles it is chosen no
  deeper than the region allows (above). Seen
  from 100 km over the coast with the 200 km far plane, the region is about 24° across and
  the overview reaches depth 11 (306 m cells, about a pixel there).
- **The index's entries lie on the tiles' grid** wherever the coordinates are taken about:
  `buildHeightFieldIndex` aligns them to its narrowest tile, as it always said, not to the
  coordinates' origin. Before, a tile given about a point off the grid (the minimap's, about
  its view's middle) left the entries whose middle fell just outside it empty: half the
  minimap stood blank. The ground handed out over a region (about its middle) was off the
  same way, its gaps filled from `fill`.
- **Merged and looked as the tiles**, since it is their data: the height bilinear between
  a tile's nodes, the look of the layer that gave the nearest node, and how much of it a
  layer gave (0 over the base, where the background's own sea and seabed show, as before).
  The normal's four samples are a footprint apart, no finer than the tile's cell there.
  Where no tile is in yet, it is not drawn.
- **No layer cap, and nothing read but what is seen.** `SCENERY_RELIEF_FAR_MAX_LAYERS`,
  `createSceneryReliefTexture`, `relief.glsl` and the `sceneryRelief` generator are gone;
  `resampleReliefGeographic` stays in the sdk.
- **Handed over at the tiles' ground, at the same detail** (2026-10-30). It starts where
  the view meets the deepest ground in past the tiles' reach, not the sea's level, and keeps
  its tiles that far in: the tiles win by depth where both draw, and no ring of the
  background's seabed is left between them. Toward their reach the tiles are chosen by its
  rules (`RELIEF_OVERVIEW_CELL_PIXELS`, and `rough` where it colours by height), eased in from half
  the reach through a `cellPixels.pixels` by distance (`selectQuadtreeTiles`); over the North
  Sea from 470 km up they stopped at depth 7 where it went on to 9. Finer than a cell, it
  takes the tiles' contour gradient and normals (`reliefAtlasNormal`).
Not done: drawing the overview under the tiles while their roots load (a moment at
start-up only).

---

## 5. Drawing the relief

```tsx
<World frame={frame} boundary={boundary}>           {/* where the scene lies on the map */}
  <Scenery>
    <ScenerySea />
    <SceneryStage occupants={[{ outline, cut, onStage, onGround }]} />
  </Scenery>
  <GeoRelief
    layers={[                                      // the finest wins where they have data
      { id: 'etopo-2022-nordic' },
      { id: 'etopo-2022-15s-sw-norway', feather: 2000 },
      { id: 'emodnet-2020-sw-norway', feather: 1000 },
      { id: 'emodnet-2020-volve', feather: 500 },
    ]}
    depth={120}                                    // where no layer has data; default the sea's depth
    color="ramp"
    pixelError={2}
  />
</World>
```

(Until 2026-11-02 this was `SceneryStage`'s `relief` prop; the relief is the `World`'s now,
see [world.md, 7d](./world.md#7d-1-built-2026-11-02).)

- **One draw a patch:** a `T × T` patch (or a half or a quarter as many cells: see [Patches
  and stitching](#patches-and-stitching-2026-12-03)), instanced once per tile drawn. Per tile:
  its edges on the globe (its west and east longitude, its north, middle and south latitude,
  as offsets on the conformal sphere from the disc's centre), its depth and slot. Heights and
  normals sit in two
  `DataArrayTexture`s (16-bit floats), one slot per resident tile; the layer ids in a third
  only while the debug view asks for them. The vertex shader reads its node with
  `texelFetch`.
- **Settled swaps (2026-12-01)** — see the section of that name below; what follows on soft
  swaps holds for how a swap blends, but the relief no longer swaps tile by tile.
- **Soft swaps (built 2026-10-28; until then no morph, a tile changing depth popped by up
  to `pixelError` pixels and its shading jumped):** `relief.transition` (default 300 ms).
  Each tile drawn blends from the tile it replaces (`TileTransitions`, `sdk/tiles`), both
  in the texture arrays: per instance a `reliefTileFrom` (where it lies in that tile,
  `tileOffsetIn`, and that tile's slot) and a `reliefTileBlend`.
  - The vertex shader mixes its node's height with the source's at the same place, on the
    source's triangles (`reliefTileTriangleHeight`, the GLSL twin of `heightFieldPatchAt`),
    so a split starts exactly on what the parent drew: a geomorph.
  - The fragment shader mixes the per-pixel height (colour, coast) and the normal the same
    way.
  - On a merge the children stay drawn, blending back toward the parent, and are replaced
    by it when they look the same — when they cover it all; else at once.
  - **Never a hole**: a tile drawn stays drawn (a stand-in) until the tiles chosen in its
    place are in and cover all of it that is in view; those in already wait for the rest,
    so nothing is drawn twice. The relief's choice already draws a parent until its four
    children are in, so this matters most for the overlay (layers.md), which chooses tiles
    not in yet.
  - The relief appears at once where nothing was drawn (an opaque fade would need
    dithering).
  - **Fixed (2026-10-28), what was seen then:** while the view shifted quickly or zoomed
    out, the relief at times showed a hole (the sea's blue) for a moment, and fell back to
    its coarsest tiles for about 80 ms after a large zoom-out before finer ones loaded.
    - **The hole:** a merge under way (its finer tiles held, blending back toward it) taken
      over by a coarser merge, or none, as a fast zoom-out goes on; its held tiles were let
      go at once, with nothing yet drawn over their area. `TileTransitions` now hands them
      back as ordinary drawn tiles, which the new choice keeps as stand-ins or holds for its
      own merge (`tests/tile-transitions.test.ts`, which fails without it).
    - **The coarse fallback: fills.** A split tile some of whose children in view are in no
      longer draws whole: its children in are drawn, each as chosen, and the squares of
      those not in are *filled* from it (`selectQuadtreeTiles`'s `fill`; `fills`). A fill
      is an instance in the child's square that samples the parent's data all the way
      (`reliefTileFrom` at blend 0: heights, normal, the layer look), so the children and
      the fills cover the parent exactly; `TileTransitions` takes them as in (`proxy`), and
      once the child's own tile is in it blends from the parent as a split does. The
      grounds handed out index a fill's source after the tiles drawn, for its fills there.
    - **Prefetch:** each drawn tile's parent and the parent's siblings are wanted last
      (`prefetch`, `PREFETCH_TILE_PRIORITY`), and kept in once loaded, so a zoom-out finds
      the next level in, and what turns into view is drawn meanwhile from them rather than
      from a tile levels coarser. While the choice went down by guesses (2026-12-01 to 12-02,
      [predicted descent](#predicted-descent-2026-12-01-removed-2026-12-02)), the parent level
      was never loaded, and a prefetched tile chose the view again after it settled — a
      second swap — until a guess's splits were held while the view was still. The relief
      fetches ahead always: fetching only once the view had settled left zoom-outs slower
      (1.05 s against 0.73 s to settle in the probe) and drawn from coarser stand-ins meanwhile.
    - **The frustum** is built from the camera's matrices of this frame
      (`camera.updateMatrixWorld()` first): controls move the camera before the frame loop
      but leave its matrices to the render. Measured, it changed nothing in the story; kept,
      as `useZoneLod` does it too.
    - Measured on Minimap/Subsurface (the relief alone drawn, the sea dry, so any gap is a
      pixel left at the clear colour): a zoom-out from 2 to 200 km in 40 frames had 7 frames
      with gaps (0.31 % of the view at worst), now none. During a zoom-out from 1.5 to 90 km
      the deepest tile drawn stays the finest (12) throughout, up to 29 of the instances
      fills, none once loaded. What is left: under 0.3 % of pixels, at the screen's edge,
      for a frame, when panning at 5 km a frame.
  - **Not over the ground handed out** (`grounds`, a column's `HeightFieldClip`): those tiles
    swap at once (`fixed`), so what meets the relief there meets what is drawn exactly.
  - Settled tiles take the old path (one branch per tile); the bookkeeping cost 0.2 ms a
    frame in `FieldColumn` while the camera moved.
- **Seams between depths (built 2026-11-04; until then skirts only):** a tile drawn next to
  a coarser one did not meet it. The coarse tile reads a coarser level of the data, and
  draws its edge straight between nodes twice as far apart, so the two edges differed:
  measured on the demo data, by up to 0.3 m on Volve's flat seabed (EMODnet, depth 10
  against 11) and up to 58 m inland at 59.25°N 7.8°E (ETOPO 2′, depth 7 against 8; 120 m
  against 9). Skirts closed the cracks, but the ground stepped at the seam: contour lines
  broke and jumped there, and on ground within a metre of a line's level its screen-space
  width read the step as a steep slope, a dashed line along the tile's edge. Two parts:
  - **No tile more than a level coarser than one touching it** (`selectQuadtreeTiles`'s
    `balance`, `geoTileNeighbours`): over all eight neighbours, edges and corners, as a
    corner two levels apart would still leave its four tiles disagreeing. A coarser tile
    is split as the view would split it — a leaf too, whose children hold no more than it
    but meet a finer neighbour's parent (inland the 15″ layer ends at 6.5°E, and the 2′
    data east of it leaves at depth 7) — its children not in wanted at
    `BALANCE_TILE_PRIORITY` (0) and filled meanwhile. A few more tiles where depths
    change: 7 instead of 5 inland from 45 km.
  - **Its edges blended toward its parent's surface** (`sdk/tiles/tile-edges.ts`,
    `tile-edges.glsl`): tiles at one depth meet node for node (both read the same level at
    the same points), so a tile's parent meets the coarser tile beside it exactly. Per
    instance a `reliefTileEdges` (its edge mask, `tileCoarserEdges`: which edges and
    corners a tile drawn coarser touches, by the depth of the data drawn over each, a fill's
    its source's; and its parent's slot): within `TILE_EDGE_BAND` (4) cells of a marked
    edge or corner, its shading's heights (bilinear) and normals ease toward its parent's
    (`tileEdgeWeight`, a smoothstep). Its triangles do not since 2026-12-03: their vertices on
    such an edge lie on the coarser tile's edge (see [Patches and stitching](#patches-and-stitching-2026-12-03)). From a corner
    the distance is the larger one along the axes, so two tiles at one depth either side of
    an edge — one with a coarser tile beside it, the other with that tile at its corner —
    blend alike along it. The parent is always in: the choice holds every tile it split.
    Not a fill's (drawn from its parent already), nor over the ground handed out.
  - What lies on the relief follows it: a draped `GeoTileLayer` (`layerTileReliefEdges`) and
    `GeoTubes` (the groups' texels' spare two floats) on the triangles as drawn
    (`reliefTileDrawnAt`), the contour labels on the shading's heights (`blendTileEdgeHeights`),
    from `SceneryReliefDrawn.edges`.
  - Seams remain only for a moment where a tile's children are still loading (a fill two
    levels finer than its neighbour), and over the ground handed out.
  - `tests/tile-edges.test.ts` builds two tiles at one depth and the finer child of one
    from bumpy data: unblended its edge is over a metre off the coarser tile's, blended
    within a millimetre.
- **The choice's cost (2026-10-28):** with the camera held still it ran in full every frame,
  some 7–9 ms of main thread over Volve (10k globe calls a frame: each tile's box rebuilt
  from up to 98 points, its corners and the eye placed on the sphere again for every
  tile, its distance found twice). Now:
  - **Nothing changed, nothing done:** the choice, the instances and the grounds handed out
    stand while the camera's matrices, the viewport, the tiles in, the pins, the grounds
    asked for and the props that feed the choice hold, and no swap is blending, as
    `GeoPolygons` already did.
  - **Kept per globe** (`geo-tile-globe.ts`, by `Globe.version`, at most 16k tiles): each
    tile's corners on the sphere and its box between two heights; the eye's place once per
    frame; each tile's distance once a frame (`geoTileLayout`).
  - Measured (Minimap/Subsurface, dev build): held still at 3 km, 300 km up or grazing, 0
    globe calls a frame (was 10k–25k); main thread 1.4 ms a frame in all (was 7.4). Moving
    at 3 km, about 1000 a frame (`tests/geo-tile-cache.test.ts` checks the kept answers
    against a fresh globe's).
  - **Garbage (2026-11-19):** moving, the relief's frame made some 500 KB a frame (sampled
    over a fast tour above the field): tuples and arrays per tile in the choice (`visit`,
    `balanceDrawn`, a square per tile and child), a pair per entry in `TileTransitions`'
    walks over its maps, a tuple per drawn tile in `tileCoarserEdges` and `geoTileOffsets`.
    Now 264 KB: children worked out in place (`tileChild`), squares only where `finer` or
    `errorCap` ask for them, the maps walked with `forEach`; the same choice, swaps and edge
    masks on 160 frames, 8–17 % less time. What is left is mostly the choice's sets: a tile
    key (over 2^47) is a boxed number in each.
- **The rest is today's relief:** the coast per pixel from the height map, the colour ramp,
  the land fading through the air, the drop with the Earth's curve, the cutaway, and the
  layer past the far plane (from the overview).
- **The stage:** with a relief, the stage draws no seabed of its own — the relief is the
  seabed, flat at `depth` where no layer has data. Without one, its flat seabed covers
  everything, as today without an occupant's seabed.
- **See-through (built 2026-10-25):** below the sea's `seabedOpacity` of 1, the tiles
  over the see-through regions (the stage's `boundary` and each loaded field's) are drawn a
  second time (`createSceneryReliefTileSubset`: the same patch,
  instances of its own) with a see-through variant
  (`createSceneryReliefTileSeeThroughMaterial`, OIT-wired as the stage's see-through seabed),
  which keeps only what lies inside them, each by its own shape, at the seabed's opacity; the opaque draw
  leaves it out (`RELIEF_STAGE_AROUND`). Its tiles take the full patch, the see-through
  draw's own (`full`).
- **The occupants' cuts:** the relief cuts itself with each occupant's `cut` (its section
  plane and fence, bound with `applyFenceField` as every fence-cut material is), but only
  inside that occupant's `outline`: a signed distance field of the outline (sdk
  `polygonDistanceField`, read with `sampleFieldMap`, as a fence's is) says where. Each
  occupant with a cut compiles in one more, up to a small fixed number (4). Inside an
  outline the cutaway takes the water but not the seabed, as it does for an occupant's
  seabed today.

  Built (2026-10-25), with these changes:
  - **The relief stays whole by default.** An occupant's `keepBed` (default true with
    tiles) keeps the relief over it as its floor, whatever its cut takes of the occupant,
    as a sea kept whole keeps its bed. Off, the relief is cut with the occupant inside its
    outline. Whether the relief should be cut at all is open, so cutting it is opt-in.
  - **One occupant cuts it, not 4.** `shaderLib/fence-field.glsl` declares one fence's
    uniforms, so a shader holds one fence. Several would mean passing its textures
    around, in a shader the zones, the ocean and the stage share. Only one occupant may
    turn `keepBed` off; past one, the stage warns and the first cuts it.
  - **Up to 4 outlines, in one texture.** Each occupant's `polygonDistanceField` (256
    texels a side, exact within 4 of the boundary, so a straight edge is found exactly) is
    a square of one float texture (`SceneryReliefOccupantFields`). The shader reads it with
    `texelFetch`, each read clamped to its own square, through one sampler and a
    uniform array of frames. Every outline keeps the cutaway off the ground over it; the
    cutting occupant's says where its cut applies.
  - **The cut is tested where the ground lies flat** (`vReliefFlat`: the height without the
    curve's drop), the frame the occupant's cut and the column are in. While it opens, the
    subsurface shows through it from above, as for the occupant's seabed (`voidOpenings`).
  - **Seen in `FieldColumn`** (`reliefCut`): a section opens the relief inside the outline
    on its side only, down to the column's cut face, whose top meets the relief's cut edge
    on one line at 700 m. With `keepBed` on, the relief stays whole over the same cut. With
    the cutaway on, it bites the sea and the relief around the field, and the relief over
    the outline stands, the column's walls meeting it.
- **The ground under the camera (built 2026-10-25):** read on the CPU each frame from the
  finest tile in under the camera (`geoReliefTileHeightAt`, the tile found with
  `geoTileKeyAt` at the camera's latitude and longitude), drawn or not. Below the sea it
  is the sky's `seaGround` wherever no
  occupant's seabed is under the camera, at whatever depth (since 2026-10-28; it was held
  no deeper than the sea's own seabed, which put a camera in a trench in the void); so the
  sky knows the camera is under the ground anywhere the relief has data, and the
  lighting, the water and the subsurface follow. Over the ground in a trench, below the sea's
  own seabed, the camera is in the water (`SceneryMaterial.seaTrench`): the background's
  layers see as from just above that seabed, as they see from just below it in rock
  (`seaBuried`). There the water's light is the camera's own depth's (`scenerySeaViewDepth`),
  the sea's own seabed (over the camera) is not drawn — below lies water down to the relief's
  ground — and the surface above is seen through all the water up to it. However deep, the
  water's light and the dimming of what lies in it stop at an optical depth of 1.6
  (`SCENERY_OCEAN_DARKEST`, some 400 m in the default water): a trench's floor at 4 km was black,
  now a dark blue (2026-11-05).
- **The relief from below (built 2026-10-28; it replaced the skirts' test below):** under
  the ground the relief is the subsurface's lid. The same tiles are drawn with a second
  material instead (`createSceneryReliefTileFromBelowMaterial`, `RELIEF_FROM_BELOW`): their
  back faces alone, shaded as the lid the background draws (`sceneryVoidCeiling`), raked by a
  level light by the way they face (`sceneryVoidLidRake`), so the ground's shape shows, and
  level, the two lids meet in one colour. Nothing above the lid is drawn from there — not the
  water, the land, nor a trench's floor deeper than the camera — and the tiles meet
  stitched, so no crack shows the subsurface through the lid. Where the tiles end at their reach,
  near the horizon from below, the background's lid goes on: a few pixels of it (71 of 2.35 M,
  1.5 km under Lysefjorden) where the skirts used to hang. Both materials are compiled with the
  stage; the frame shows one pair of meshes or the other (opaque and see-through).
  - **Below the horizon (2026-11-27):** ground met below the camera's level is the lid
    sloping down, or the globe curving it away. On the globe the background's lid goes on
    below the horizon, curving down all round (`sceneryVoidLidCurves`), and ground higher than
    the camera met there only as the globe curves it away is left to it. On a flat world the
    background is black there, and all of it recedes into the black by its distance
    (`sceneryVoidLidNear`), eased in over three pixels under the horizon so the horizon shows no
    step: a deep basin's floor tens of kilometres off is gone before its tiles end.
    The debug tint (amber relief, red background) shows the line, and `GeoRelief`'s `debug` its tiles
    from below too. Leaving out of the choice tiles wholly below the camera's level changed no
    count (the few at the horizon are the ones overhead), so the choice is as above the ground.
  - ⚠️ From 2026-10-28 to 2026-11-27, ground higher than the camera met below its level was
    left to the depths everywhere, so the lid ended at the horizon as the flat one does. Where
    the seabed sloped down through the camera's level it cut a strip as wide as the globe's
    drop there (distance / 2R: 0.6 px at 7 km), and the depths showed through as a dashed
    black line between the lid and the slope below it (the seam audit, 1143 line pixels at
    one pose; none since). With the hollow, deep ground did not fade at all and ended in a
    jagged band where its tiles did.
  - ⚠️ Until 2026-10-28 the tops were drawn from below too, every pixel above the camera
    dropped (`reliefTileHiddenFromBelow`), and what lay deeper (a trench seen from the
    void) shaded as seen from above through the water: blue streaks along the horizon in
    the void. The lid itself was the background's,
    flat at the sea's depth.
- **From in the water (2026-10-28):** land seen from in the water is seen through it, as
  the seabed is: fogged over the stretch of the view under the sea surface, without the
  graticule (the sea's surface draws it). Before, only ground below the sea took the water,
  and land on the horizon showed through it. Below the horizon, where the stage's seabed
  is opaque and nothing opens it, the background's water layer draws the water's own view
  under the stage too, so the pixel or so a relief deeper or shallower than the sea's
  depth leaves short of the horizon shows water, not the subsurface (a black hairline).
- **Debug (built 2026-10-25):** `GeoRelief`'s `debug`: `'tiles'` tints each tile by its depth
  and outlines it, `'layers'` colours each node by the layer that gave it (grey for the
  base; the tiles' layer ids are uploaded as a third texture, 1 byte a node). An
  `'error'` view is left out: the error is a tile's, which `'tiles'` already shows by
  depth.
  - **Leaves (2026-11-30):** `'tiles'` outlines a tile in red where its data says it is a leaf.
    The flag rides on the tile's depth in its instance data (`reliefTile.z` + 0.5), which only
    the debug view reads. `onStats` counts the leaves drawn.
  - **A tile's account (2026-11-30):** with `debug` or `manualTiles`, Alt+click logs the tile
    drawn under the pointer (found by stepping the pointer's ray against the drawn tiles'
    heights, `rayGroundDistance`): its key and square, its data (`leaf`, `edge`, error, range),
    its nodes by layer, its parent's and children's state, and the choice's verdict as
    `selectQuadtreeTiles` makes it (before its hysteresis, finer regions and balance). Each
    built tile carries `reads`: per layer with data under it, the level read, its spacing,
    `across` (its cells per tile cell), and whether it made the tile split for finer data
    (`across` over 1 / `FINER`) or for a coast (`COAST_CELLS`).
  - **By hand (2026-11-30):** `manualTiles` takes the tiles drawn when it is set and stops
    choosing (the overview held as last chosen): Ctrl+click draws a tile's four children, a
    leaf's too, Ctrl+right-click its parent in place of everything under it
    (`scenery-relief-manual.ts`). The tiles missing are loaded and filled from an ancestor
    meanwhile, as the view's choice does. Neighbours may then lie more than a level apart.
  - **Wireframe (2026-12-03):** `wireframe` (`tileWireframe` in the debug story) draws the
    triangles as lines over the ground (`createReliefTileWireframeMaterial`,
    `relief-wireframe-fragment.glsl`): the tiles' own vertex shader, so the lines lie on the
    triangles as drawn, a geomorph and the stitched edges included; from above
    the ground only. Under the sea the relief writes the water's depth over its seabed, so
    the seabed's lines lie behind it: turn the sea off to see them. Made only while on.

### Patches and stitching (2026-12-03)

A tile's depth is set by its shading (`cellPixels` on the per-pixel heights) and its error;
its triangles were always the full 32 x 32 patch, 2 × 32² of them, however flat the ground.
In the wireframe (`tileWireframe`) they were 2–4 px apart near the camera and under 2 px from
mid-distance on, and a tiny triangle is costly beyond its count: the relief's heavy fragment
shader runs for the pixels along its edges too.

- **One rule**: each tile is drawn with the coarsest of three patches — 32, 16 or 8 cells along a
  side (`RELIEF_PATCH_STEPS`) — whose triangles still miss the data by no more than `pixelError`
  on screen at its nearest point (`reliefTilePatch`), kept within `LOD_COARSEN_MARGIN` of the
  last so it does not flip. The build measures a tile's error on the coarser patches too
  (`ReliefTile.patchErrors`, never less than `error`): a few percent more building at
  `detail` 4, none to tell at 2. Fixed ground, the see-through regions (`full`) take the full
  patch, as what another draw meets must; a fill the patch its source was last drawn with.
- **Coasts keep the full patch**: a tile whose heights cross the sea's level (`min < 0 < max`),
  and a fill from one, is drawn full. relief-fragment takes seabed under a triangle standing
  over the sea (`RELIEF_ALOFT`) for dry ground; a coarse triangle across a coast stands over sea
  far out, and from 4000 km the Baltic, the Adriatic and the Caspian were drawn as stepped land
  (fixed the same day). So the waterline is the full patch's, whatever patch a tile would take.
- **Three draws**: the display writes the instances by patch (`ReliefDisplay.patchStart`,
  `patchCount`), the full patch's geometry holding them all for the hub, the others a copy of
  their range (`createSceneryReliefTilePatch`'s `step`: the same node coordinates, a node every
  2 or 4).
- **Stitching, not skirts**: a vertex on an edge where the tile across is drawn coarser — a level
  up (`tileCoarserEdges`: its parent's surface, which meets that tile) or with a coarser patch —
  lies on that tile's edge, a straight line between its vertices (`reliefTileVertexHeight`), so
  the two meet with no crack. (Since generalised to any depth: below.) It is
  applied after a swap's blend, so a blend never opens a crack either. What lies on the relief
  reads the same surface (`reliefTileDrawnAt`: the three vertices about a point, each as drawn).
- Measured (detail 2, the ladder probe's final views): grid triangles 32 768 → 2 432 zoomed in
  to 8 km, 292 864 → 85 120 cold over the coast, 163 840 → 29 824 zoomed out to 120 km,
  417 792 → 180 480 cold over Lysefjorden; the same tiles, depths and worst error. In Chrome
  (RTX A1000, 1860 × 1265, Lysefjorden from 1.5 km, 160 tiles): the tiles' draws 7.7 → 5.5 ms of
  GPU in six interleaved rounds, the sky's beside them unchanged (whole frames swing by several
  ms with the GPU's clock: time the draws, not the frame).
- **Seams**: the seam audit (`owners`) found no background through the ground with the
  skirts' drop set to 0, as with them, at four poses (Lysefjorden, the coast, grazing, 400 km);
  without the stitching, 8 px at Lysefjorden.
- **Skirts removed (2026-12-03)**: the patch is its grid alone, no `reliefTileSkirt`, no
  `vReliefSkirt`. The ground handed out is stitched at its border, toward tiles that are not
  fixed, so the ground inside the region stays as the clip reads it. Audited with the skirts
  gone: no background through the ground over Lysefjorden, the coast and from 400 km (as with
  them), the grazing view's 52 px of sky at the horizon as before, none through six audits of
  2-second swaps after a zoom in, none over the field model's handed ground. From below, the
  pixels at the lid's far edge (above). Left uncovered: a fill two levels or more coarser than its
  neighbour, and a tile the choice tells unbalanced, are stitched to their parent's edge only,
  as rare as the stats count them (`coarse`, `unbalanced`); and a vertex stitched in height
  lies on the globe, not on the coarser tile's straight chord, a sag under a pixel (30 m at
  depth 6 with the quarter patch, 0.2 px from 150 km up).
  **Open:** a draped `GeoTileLayer` shows a dashed 1 px seam along one line seen low over the
  sea (the layer's story, 6 km out), the same before this change.
- **Stitched at any depth (2026-12-03)**: until then a vertex met only its parent's edge, and
  fills met nothing: a tile two levels or more coarser across (an unbalanced one, a fill's), a
  fill's edges, and a swap's blend beside a tile not in it each opened a crack. Now each tile
  drawn carries a stitch (`reliefTileStitch`, `TILE_STITCH`, written by `reliefTileDisplay`):
  per edge and per corner, of the tiles drawn across it, the coarsest whose data is no deeper
  than its own — its depth as levels up from the tile, and its vertex step (a fill's, its
  source's; the larger of the two at the same depth); and the slots of its ancestors up to
  `TILE_STITCH_DEPTHS` (4) levels up. A vertex there lies on that ancestor's surface at that
  step (`reliefTileAncestorAt`), where the tile lies in it from its column and row modulo 16
  (`TILE_EDGE_PLACE`, in the edge mask): the ancestor is the tile across, or meets it, as tiles
  at one depth meet each other. While a tile blends, an edge or corner whose tiles across do not
  blend with it in the same swap is held as it settles (its `pin`): the region's border keeps
  still while its inside morphs, rather than opening a crack. A fill draws no sparser than its
  source's step, so what it draws along its edges is its source's surface. The drape and the
  tubes read the same (`SceneryReliefDrawn.stitch`; the tubes' groups three texels each). The
  stage checks the ancestors' slots of a result from the companion as it does the rest.
  Checked by a contract over random quadtrees (leaves six levels apart, fills, swaps, patches
  mixed: every edge names the tile drawn coarser across it, its step, and its hold while it
  blends). Left uncovered: a tile across more than four levels coarser (counted,
  `ReliefDisplay.unstitched`), an ancestor not in, and the sag of a stitched vertex on the
  globe (above).
### Settled swaps (2026-12-01)

A tile's children are known only once it is in: its error, its range and whether finer data
lies under it come from building it. So the choice goes a level down per load, and every
level it passed through was drawn — each tile blending from its parent on its own, a
grandchild starting from a child's own look while the child was still blending from its
parent (a jump). Over the Jæren coast at detail 2, a zoom from 300 to 8 km drew each point
of the coast from 11–12 tiles, 108 frames changed what was shown, 94 blends started from a
tile still blending, and the coast flipped land to sea up to 3 times a point
(`tests/relief-tile-ladder.test.ts`).

A worker answering cheap summaries of tiles, to choose down to the final depth at once, was
weighed and left out: a tile's error needs its layers merged at its own detail, most of a
build (about 70 % at detail 2), and deep levels need data finer than the layers' prepared
summaries hold. The levels in between still load; they are no longer shown (for a day they
were skipped by a guess: [predicted descent](#predicted-descent-2026-12-01-removed-2026-12-02)).

`TileCommits` (`sdk/tiles/tile-commits.ts`) stands between the choice and what is drawn, in
place of `TileTransitions` for the relief (`GeoTileLayer` keeps it):

- **A region refines once it has settled**: a tile shown is replaced by the tiles chosen
  under it once nothing is still wanted under it (prefetches aside) and all of them are in —
  in one frame, each blending from it (one geomorph for the region).
- **A region merges once its tile is in**: what is shown under it blends back toward it
  together, then it replaces them; where they leave it bare, its data (or a fill's source's)
  is drawn meanwhile.
- **Never from a blend under way**: a region waits until what is shown there has settled.
- **Neighbours a level apart, in groups**: a commit that would leave a tile more than a level
  finer than what covers a tile touching it (by the depth of the data drawn: a fill's, its
  source's) waits; regions ready together commit together. It never waits beside a tile the
  choice tells it leaves unbalanced for good (`unbalanced`, above), as far apart as the
  choice leaves them: not where the coarse side is shown coarser still (a fill from a tile
  over it), nor the fine side finer (waiting to merge). Until 2026-12-02 a commit waited on
  such a tile for ever, and every commit beside it in turn, finer than what it left; and
  with the view held still the frame loop asked again of nothing. Switched cold to
  `detail` 4 at a view 40 km out over Rogaland, 10 km up, 12 tiles stayed drawn from the
  root tile, the choice's 50 all in and none wanted; it settled in 6 s once the commits
  went on beside any chosen tile two levels coarser that nothing under it was wanted for
  (`chosenOver`, the same day). That guess also let a merge show beside a region still
  shown two levels finer, waiting for its own (1 in 100 of the contract tests' arrival
  orders with the target changing); told by the choice, none in 500. It costs a zoom-out
  time: in the probe, 8 → 120 km settled 0.68–0.75 s after the stop where it did in
  0.38–0.42 s, regions that merged alone beside a finer neighbour now merging with it.
  **Open:** in that zoom-out 56 frames still show tiles more than a level apart beside one
  the choice did not tell (`framesApart` in the probe; 84 places at most), under the rule
  before as now. Measured by what is wanted under the coarse side of each pair: 70 % the
  view's own (new ground drawn whole from a tile whose children are not in yet, beside
  ground already as fine as chosen: loading at the view's growing edge), 28 % nothing, 1 %
  the balance alone. Merging back a side split by the margin alone, rather than load tiles
  to balance it, changed nothing (tried and left out, 2026-12-02).
- **New ground** — nothing shown over a square chosen, at the start or turning into view —
  is shown at once from what is in; **out of view**, a tile shown goes at once, as does what is
  shown under a square the choice fills out of view (`aside`, [Over time](#over-time-2026-12-04)).
- Over the ground handed to a column, a region commits as chosen at once, unblended.
- `settleTimeout` (`GeoRelief`, default 0, off): a region that has waited that long shows the
  tiles in so far, the rest drawn from their ancestors, and swaps again as more come in.

Measured as above (`RELIEF_PROBE_SWAPS=transitions` swaps tile by tile as before):

| | swaps per coast point (median / p95 / most) | frames changed | blends from a blend | coast flips per point, most | settled after the camera stops |
|--|--|--|--|--|--|
| zoom 300 → 8 km, tile by tile | 11 / 12 / 12 | 108 | 94 | 3 | 0 s |
| the same, settled regions | 1 / 1 / 1 | 21 | 0 | 1 | 0 s |
| cold, 2.5 km over the coast, tile by tile | 11 / 12 / 12 | 107 | 82 | 3 | 1.9 s |
| the same, settled regions | 1 / 1 / 1 | 21 | 0 | 1 | 2.8 s |
| zoom out 8 → 120 km, tile by tile | 1 / 2 / 2 | 95 | 53 | 2 | 0.6 s |
| the same, settled regions | 1 / 2 / 2 | 97 | 0 | 2 | 0.63 s |

- A cold start shows the coarse ground until every tile in view is in, then the final tiles
  in one swap: later than finer tiles first showed before, never through the levels between.
- **While the camera moves on** — a zoom faster than tiles load — what is under it stays as
  it was until its region settles: in Chrome, a 2-second zoom from 300 km to 8 km over Jæren
  with nothing loaded held the depth-8 ground (1.2 km cells) and swapped to the final tiles
  within 0.8 s after it stopped; with the tiles in, each level settled as the camera reached it.
  `settleTimeout` trades that for steps.

What is shown is then drawn by `reliefTileDisplay` (`components/Scenery/scenery-relief-display.ts`,
free of React and three.js; 2026-12-03): each tile shown as an instance — its slot,
the tile it blends from and how much, its edge mask (`tileCoarserEdges`, none for a fill or
over the ground handed out). The stage and the ladder probe share it, so the probe's depths (`coarse`,
`framesApart`) are those drawn. A tile shown whose data is not in, or has no slot, was left
out silently, a hole; it is now counted (`missing` in the stats, shown when above 0, and the
probe's `missingMax`): 0 in the probe's four zooms. Moved there unchanged: the probe's zooms
ended on the same tiles, depths, worst error and gaps as before.

### Who reads which tiles (2026-12-03)

Four sets of tiles, each with its own readers:

| set | what it is | read by |
|--|--|--|
| the choice (`chooseReliefTiles`) | what the view wants drawn, held and loaded | the swaps, the streamer, the budget, the overview's index |
| what is shown (`reliefTileDisplay`) | what the swaps show this frame, as drawn | the draw, the hub's arrays (draped layers, contour labels), the see-through draw, the ground handed out, clicks |
| the finest tile in | whatever the streamer holds, shown or not | the relief's sampler, the camera's ground (under the camera looking level, out of view), the hub's `heightAt` and `rangeAt` (`GeoSymbols`, `GeoTubes`, the water's depth) |
| the wanted with nothing in over them (`reliefLoading`) | holes, prefetches aside | the progress display |

The ground handed out (`SceneryReliefTileGround`) was indexed from the choice — its tiles
drawn, then every fill's source reaching into the region — and is now indexed from what is
shown, a fill's source only for its fills there. Over that ground the swaps show what was
chosen at once (`fixed`), so the two agree: over the field model with its sky, a 900-frame
fly from 2.5 to 42 km and back found the tiles indexed alike in all 343 frames that chose
again. Counting every source reaching in, they differed in 189 of 552: beside the region a
split tile's other quarters wait to swap and are drawn meanwhile from it, and it reached in
under its child (harmless there, the child indexed first). A source reaching in could also
be indexed ahead of a finer one whose fill lies in the region, and answer there with the
coarser ground; not seen, no longer possible.

**Open:** `heightAt` answers from the finest tile in, not what is drawn (as documented for
`GeoSymbols` and `GeoTubes`: it holds past the far plane, where only the overview draws).
Measured in the ladder probe (2026-12-03, `standOff*`): at the middle of each tile drawn and
of its quarters, and of every tile in finer than the one drawn over it, in view, how far
`heightAt` stands off the ground drawn, on screen. Settled, nowhere: 0 % of the points over a
pixel in all four zooms, at detail 2 and 4; the finer tiles a zoom-out keeps in lie under a
pixel from 120 km. While a region waits to swap, across most of the view:

| detail 2 | frames over 1 px | worst frame's points over 1 px | worst | last after the stop |
|--|--|--|--|--|
| zoom in, 300 → 8 km | 61 | 84 % | 8.9 px (845 m) | before it |
| cold, 2.5 km over the coast | 73 | 76 % | 44 px (221 m) | 1.37 s |
| zoom out, 8 → 120 km | 35 | 1.6 % | 5 px (810 m) | 0.27 s |
| cold, 1.5 km over Lysefjorden | 95 | 95 % | 171 px (480 m) | 1.70 s |

At detail 4 the same, longer: 120 frames (cold) and 185 (Lysefjorden, until 3.2 s). A symbol
or a tube stands meanwhile on the ground still to be shown, up to hundreds of metres off the
surface drawn under it, until the region swaps.

### Per-frame cost (2026-12-03)

Orbiting at medium or high speed took 30 ms and more a frame. Profiled (orbiting at 40°/s about
a point 1 km ahead, 1.8 km over Lysefjorden, 1860 × 1265): the stage's frame loop chose, committed
and laid out every tile again on every frame anything changed — the camera at all, a tile
coming in, a swap's blend — 10–48 ms a frame (48 in a tab kept open all day, 10–13 freshly
loaded). Besides, Storybook's highlights scanned every element's style each time a readout's
text node was replaced (6–21 ms a frame, Storybook only): readouts write through `setHudText`,
which changes the text node in place.

- **Chosen for a wider view**: the tiles are chosen for a view wider than the camera's by
  `RELIEF_CHOICE_MARGIN` (a quarter of its half-width and half-height; `ReliefChoiceGate`,
  scenery-relief-gate.ts), and again only once the
  angle the camera turned and the distance it moved over its height above the ground together
  pass that margin, or for tiles coming in at most every `RELIEF_CHOICE_ARRIVALS_MS` (100). Some 13 %
  more tiles chosen (291 for 257).
- **Blends alone**: between the commits' changes (`TileCommits.changesAt`: a blend ends, a wait
  times out), with nothing chosen or come in anew, only the blending instances' `blends` are
  written again (`blendOf`), not the commits or the display.
- **No walks to the root**: looking up from a square across an edge, the display
  (`tileCoarserEdges`' `above`, `patchOver`) and the commits' neighbour test (`coverOf`) stop at
  the first tile with tiles under it.
- Measured, interleaved with HEAD in two rounds (a third, its HEAD run 2–4× faster throughout,
  left out): the tiles' work orbiting 13.4 → 8.1 and 10.9 → 8.3 ms a frame, frames over 33 ms
  in 5 s 26 → 21 and 31 → 18; after the camera stops, none over 33 ms either side. The choice fell
  to a third; the commits and the display did not: orbiting, tiles come in nearly every frame,
  and each runs them.
- **On the companion worker** (`sceneryReliefFrame`, scenery-relief-frame.ts;
  documents/companion.md): the choice, the swaps and the instances run off the main thread. The
  stage keeps the gating above, and when work is due sends one input of plain data — the view
  chosen for, the settings, the tiles come in and gone since (`ReliefTileInfo` and a slot each,
  not their heights), the globe when it changed (`Globe.state`) — built when it goes, so what was
  due meanwhile is one run; and draws what comes back a frame or two later: the instances'
  arrays (moved, not copied), what to keep in and ask for, and per blending instance when it
  started, its blends advanced here every frame. All the tiles and the globe go again to a
  state made anew (a new source, a worker restarted). A result made before a tile it draws from
  was let go (its slot since another's) is dropped and asked for again: the stage keeps which
  tile holds each slot. Without a worker the same runs here, as asynchronously.
- Measured, interleaved with the stage before it in three rounds (the fast orbit above, 1.8 km
  over Lysefjorden): main-thread tile work 8.4 → 1.0, 7.4 → 1.0, 7.8 → 1.3 ms a frame (what is left
  applies the result: the arrays, the streamer, the hub, the ground handed out); frames over
  33 ms in 5 s 27 → 19, 21 → 0, 19 → 4 (the first round's renders slower throughout). The
  latency opens no holes: with only the tiles and the overview drawn, the pixels nothing drew
  matched the stage before within 0.3 %, either way, through the orbit.

### Over time (2026-12-04)

Jumping between saved views, or zooming in and out fast, showed what no frame alone did: tiles
flickering in front of loading ground, holes in the near ground on a fast zoom out, tiles
let go and drawn again while the camera held still, and, after one fix, a view that never
refined. Each is now a contract over a whole session, on the stage's frame loop
(`tests/relief-frame-harness.ts`: the real `ReliefFrame`, `TileStreamer`, gate and stale check,
a slot pool as the stage's, the demo reliefs' tiles each built in 15 ms of simulated time, a
choosing run answered in 150 ms as in the browser, any other the frame after;
`tests/relief-frame-contracts.test.ts`, heavy; `RELIEF_SESSION_SEED` another order of jumps).
The session: in from space to the skerries off Stavanger, to 1 km over Lysefjorden, 55 km out
over it, 55 km further north, 30 jumps between the three with waits from a frame to settled, a
fast zoom out, view 1 once more.

| Contract | What it holds | Caught |
|--|--|--|
| C1 | held still, every tile in view is drawn as chosen | the view that never refined |
| C2 | the same tiles whatever the way there | (follows C1) |
| C3 | on the move, the ground within sight is covered | the holes, 94 frames of the session |
| C4 | held still, no tile drawn, let go and drawn again | 170 tiles; 8–202 over the seeds as the fixes went in |
| C5 | the saved views fit in together, and jumping builds no tile again | nothing yet |

Each fails with its fix taken out. What they led to:

- **The drawn tiles' ancestors stay in.** A tile is drawn from its parent's slot along edges a
  coarser tile touches, and from its ancestors' (`TILE_STITCH`); since the frame went to the
  companion its output could name a slot the streamer had since given another tile, drawn so
  until the next result. The frame's `keep` holds the drawn tiles' ancestors, up to
  `TILE_STITCH_DEPTHS`. In the browser, 15 frames of 11 754 drew such a slot, 0 of 22 020 after.
- **Squares out of view are filled, not left out** (`selectQuadtreeTiles`' `aside`). A split
  tile's children out of view but within reach are filled from it (never split, never wanted),
  and a root out of view within reach is drawn: the ground turning into view faster than the
  choice comes again shows, coarse. The swaps wait for none of them, let what is shown under one
  go, and the neighbour rule skips a pair with either side one (`TileCommits`); the deepest
  ground in view and a capture by hand leave them out. **Open:** they are drawn with the full
  patch (a fill from a source never drawn falls back to it): about half the triangles at the
  three views ([tiles-redesign.md](./tiles-redesign.md#what-the-current-design-costs)).
- **A choice is shown only while the camera is within it.** A choosing run takes some 150 ms;
  shown as it came, a choice for a view the camera had jumped from was shown at the next one,
  and that one's own brought back what it let go. The frame (`ReliefFrame`) holds a new choice a
  run and takes it up while the camera is within the view it was chosen for
  (`ReliefChoiceGate.margin`; the input's `direction`, `height`, `margin`), or, with no newer
  choice asked for, if made nearer the camera than what is shown; else drops it. A run that
  takes one up answers at once and makes a choice asked for with it in the next (`deferred`,
  the output's `chose`), and while a choice is held the swaps stand still (but where tiles went).
- **The gate and the stale check left the stage** (`ReliefChoiceGate`, `reliefFrameStale`), so
  the harness runs the stage's own. Choosing again at half the margin (`CHOICE_ASK_AT`, tried
  2026-12-03) was taken out: the contracts pass on eight seeds without it.

### Predicted descent (2026-12-01, removed 2026-12-02)

For a day the choice went on down through tiles not in yet by a guess from an ancestor in
(`selectQuadtreeTiles`'s `predict`, with `fill`): `guessGeoReliefTile` read the ancestor's
nodes over the descendant's square and its `spans` (the bounds and spacing of each layer over
it finer than its nodes), so the tiles the view would draw were wanted at once and the levels
between never loaded. A tile split by a guess stayed split while the view was still
(`guessed`), whatever it held once in.

**Removed: the choice then depended on the route the camera took.** Whether a tile came in
depended on whether a guess passed over it, and a guess held its splits. The hillside that
showed the ground behind it through its crest did so only coming from far out, where a
depth-10 leaf loaded on the way (see the leaf rule, above); the contract tests
(`tests/tile-contracts.test.ts`) found 492 tiles apart between two routes down to one view
where a guess put the leaves elsewhere than the build. Now a tile is chosen by what it holds
once in; the levels between load, and are not shown (settled swaps). Coming down, the choice
is the same whichever height the camera came from; balanced, one tile in the tests still
differs (`balance` adds children unchecked by their own error: the next step).

In the probe (`tests/relief-tile-ladder.test.ts`, one worker, after the leaf fix), with
guesses → without:

| | settled after the stop | drawn | built | frames that changed what was shown |
|--|--|--|--|--|
| zoom-in 300 → 8 km | 0 → 0 s | 16 → 16 | 269 → 263 | 85 → 60 |
| cold start over Jæren | 1.22 → 1.35 s | 150 → 143 | 267 → 255 | 39 → 20 |
| zoom-out 8 → 120 km | 0.73 → 0.40 s | 92 → 80 | 316 → 270 | 103 → 83 |
| cold start over Lysefjorden | 1.80 → 1.80 s | 259 → 204 | 419 → 347 | 31 → 19 |

The guess was meant to pay most where a level costs more than a build: in the browser each
level waits for a message to the worker, the store's answer and the next frame. It did not.
In Chrome (1859 × 1265, detail 2, `debug-scenery-relief-tiles--earth`), three runs each, a
fresh page each, a 2-second fly-in from 60 km to 2.5 km over Jæren then out to 300 km, with
guesses → without:

| | fly-in: settled after the stop / most coarse / drawn | zoom-out: settled after the stop / most coarse / drawn |
|--|--|--|
| with guesses | 1.72–2.01 s / 0–8 / 243–273 | 0.94–5.32 s / 122–183 / 240–243 |
| without | 0.79–2.36 s / 0 / 237 every run | 0.16–1.54 s / 3 / 213–216 |

The fly-in settles as soon either way, within the runs' spread; the zoom-out shows no
coarse stand-ins and settles sooner; and the same pose draws the same tiles every run.

Measured there with guesses before (2026-12-01):
- In Chrome (RTX A1000, 1860 × 1265, detail 2), prefetching once settled, a 2-second fly-in
  from 300 to 6 km after a
  page reload settled 54–488 ms after the camera stopped (prefetch off before: 144–512 ms);
  three 2-second zoom-outs from 6 to 300 km settled 0.74–1.00 s after the stop (0.64–1.26 s),
  0.1–3.1 % of the tiles drawn meanwhile from one two or more levels coarser, 15 % in the
  worst frame (0.5–3.4 %, 23 %). The stats count those (`coarse`).
- A cold start from a page reload settled 3.4 s after the pose, most of it start-up: the dev
  server's workers booting, the data fetched, the store's pyramids built on the main thread
  (about 0.4 s for the demo's five layers in Node, 0.25 s of it the world's), and each worker
  preparing its layers (about 0.19 s in Node: 0.02 s reading their coarse windows, the rest
  their edge distances and detail bounds). The workers prepare at once, so a pool costs CPU
  more than time.
- The near half of the screen is in long before the rest: on the probe's cold start its tiles
  were in 0.65–0.70 s after the pose, the whole view 1.18–1.27 s (3 workers; 1.03 s and
  1.62 s with one). Settling it apart would show it about 0.5 s sooner, but against tiles
  many levels coarser: the neighbours' rule would need the levels between loaded along its
  border. Not built.

### The Earth's curve, and what lies on it (built 2026-10-25; a fixed globe since 2026-10-26)

The sky draws the Earth as a fixed globe (world.md
[step 2](./world.md#9-step-2-in-detail-the-sky-on-a-fixed-globe)): a sphere fixed below
the scene, its cap over the stage's disc cut flat. The relief's vertices are placed on it
by their latitudes and longitudes (`globeGeodetic` in `relief-tiles-vertex.glsl`, since
2026-10-26; before, `globePlace` at their map X/Z), their height along up there.
Nothing is measured from the camera but the horizon, so the relief
and the sea hold still against each other as the camera moves or turns.

- **What is drawn flat goes onto the globe, rigidly.** `SceneryAnchor` (inside the `Scenery`) and
  `SceneryStageOccupant.anchor` (a group outside it, such as the field's `UtmArea`) place
  it where the globe has its point, turned to the up there (`placeOnGlobe`). Over the disc
  that moves nothing, so a field never moves; across what is placed the plane and the
  globe part by `d² / 2R`, about 5 m at 8 km from its point. `UtmPosition` and
  `Wgs84Position` place flat ([world.md, For a host](./world.md#for-a-host)).
- **Land past the horizon stays behind.** Where the triangles miss the curved sea, the
  relief brings land in front of the sea it should clear. Where the tile holds the point the
  view meets the sea and it is land, the land stands in front of the sea. Otherwise land met
  within two of its cells of the sea stands for that point; farther, it lies past the
  horizon, reached only under the sea where the coarse tiles' chords sag, and the sea is met
  over open water well in front. Land past the horizon is discarded rather than left
  for the stage's sea to hide by depth: the stage leaves a few pixels at the horizon to the
  background, and claims nothing far off or from space, so tiles behind the Earth's bulge
  showed there as dark dashes (2026-10-27). (Judged by the fragment's own height alone, the
  UK's coast showed as bright streaks below the horizon from 300 km off.)
  - **The coast seen from low down (2026-12-01).** The leeway of two cells used to hold only
    where the tile did not hold the sea's point. Over its own water it did not: looking almost
    level from a few metres up, the view meets the water just off a coast whose triangles dip
    under the sea just past it (finer heights than triangles, `detail`), and that land was
    taken past the horizon — a sawtooth of the background along the waterline, following the
    triangles. Now the leeway holds over the tile's water too. A test by the horizon's distance
    (the camera's and the land's, √(2Rh) each) was tried instead and left out: it pulled low
    land far off to where its view meets the sea, under the nearer shore, and drew it over
    that shore.
- **The coast's ties with the sea (2026-11-17).** The stage's sea writes its exact depth, the
  relief its triangles', and at the coast the two lie within what the depth buffer tells apart
  (a logarithmic one some 1e-6 of the distance): they fought, the coast speckled as the view
  moved by a few metres. Two rules settle them, both writing only a pixel's depth, never where
  it is drawn nor its colour (`relief-fragment.glsl`):
  - **Land met in front of the sea, however near, comes in front of it**: its depth is taken
    1e-5 of the distance nearer (`RELIEF_DEPTH_TIE`), as land just behind the sea's point that
    clears it (above) already was. Until then it was left to the depth test over open water.
  - **Seabed met in front of the sea, or behind it by less than 1e-4 of the distance, lies
    behind it**: its depth is taken as the point 1e-4 behind where the view meets the sea.
    Along the view that is water shallower than some 1e-4 of the camera's height: 15 m from
    150 km up, 1 m from 10 km, 10 cm from 1 km. Measured with a 50 m nudge from 151 km, the
    seabed pixels shown without their water went from 4912 to 56. ⚠️ If artifacts turn up in
    shallow water: anything drawn after the relief that lies between the seabed and that depth
    — buried less than 1e-4 of the distance under shallow seabed, say a wellbore's top — shows
    through the seabed there; and the band is ten times what the land's tie takes, which is
    still some eight times the depth buffer's grain and could be used instead.
  - Both need a depth buffer that tells apart less than 1e-5 of the distance: a logarithmic
    one, or a reversed one drawn into a float depth texture. A linear one, or a reversed one
    with the canvas's fixed-point buffer, ties them (the seabed speckles through the sea, the
    coast's land sinks under it): [architecture.md, Depth buffers](./architecture.md#depth-buffers).
  - **Both need the relief to meet the sea where the stage's sea does (2026-12-01).** The
    relief took its view ray as its drawn point minus the camera; the stage rebuilds it from
    the pixel's place on the screen. 240 km from the scene's origin, where fp32 keeps 1.5 cm,
    the two rays parted by 1e-4 rad, and looking almost level from 4 m up the relief met the
    sea 0.6 % off the stage's point — hundreds of times the land's tie: the low land just
    past a coast fought the sea, speckled. Both now take `sceneryViewRay` (scenery.glsl), its
    uniforms set for every draw by `SceneryMaterial.prepareDraw`.
- **Skirts are shaded as the edge they hang from (2026-11-17)**, not at their own height,
  except where one hangs from land down under the sea (seabed there, under the water). Seen
  through the cracks a coarser tile's straight edge leaves under its finer neighbour's as the
  globe curves, skirts shaded deeper drew every tile's border as a dotted grid over the sea from
  150 km up (`reliefTileSurfaceHeight`; gone with the skirts, 2026-12-03).

Before the globe (2026-10-25) the sky lowered its sea beyond a flat disc, measured along
each view's level line from where the view left the disc. Seen from far off to one side
that drop depended on the view's direction — a point's drop changed by up to 4.5 km as the
camera turned at 40 km near Stavanger — so the relief rose and sank as the camera orbited.
The curve then followed the camera far off (`followAway`, `followFlatSea`, the disc moved
under the camera from 5 to 40 km past its edge), and the anchors were lowered and tilted
each frame (`placeOnSkyCurve`). The globe made both unnecessary.

### What it publishes: a `HeightFieldClip`

The relief as drawn, for anything that must meet it exactly, through `onGround`. It is a
generic sdk type, not a relief one, so what consumes it (the zone) knows nothing of the
relief, and anything else that draws ground could hand one out:

- `heightFieldClipAt(xz)` in GLSL (`shaderLib/height-field-clip.glsl`), over a list of
  regions, one per occupant: an indirection texture over each region, one entry per finest
  tile, gives the slot and depth of the tile drawn there; the height is then the drawn
  triangle's, read with three `texelFetch`es and the patch's own diagonal. It is exact to
  what is drawn, whatever the depth.
- `heightAt(x, z)` on the CPU, from the same tiles.
- `margin`: the most the ground as drawn strays from its data over the regions.

Built (2026-10-25), one region per occupant, each handed out through the occupant's own
`onGround` (so the GLSL reads one region, not a list):

- **The type** is `HeightFieldClip` in `sdk/materials/height-field-clip.ts`: its
  `uniforms` (the tiles' heights array, the index, the region and `x` live, `y` the level
  heights are measured from, `z` the lowest ground, `w` cells per tile), `heightAt` and
  `margin`. The index is built by `buildHeightFieldIndex` (`sdk/geometries`, free of
  three.js). Its entries are as wide as the narrowest tile drawn over the region and
  aligned to it: 2 x 2 entries of 32 km over the field seen from 13 km, 9 x 8 of 2 km
  close up. It is built again only when the tiles drawn there, or those in, change.
- **Tiles out of view count too.** Only tiles in view are drawn, but a face in view may
  stand over ground that is not; an entry no drawn tile covers takes the finest tile in
  at its middle.
- **GLSL:** `heightFieldGroundAt(p, out ground)` and `heightFieldClipped(p)`. Below the
  lowest ground in the region nothing is read: one compare for most of a column.
- **For consumers built before there is a clip:** `createHeightFieldClipBinding()` gives
  uniforms that read whichever clip is `set`, or clip nothing. The materials are compiled
  once and follow the clip as it comes, goes and changes, with no copies and no lag.
- **Live only while the ground is drawn** (the stage draws the occupant's seabed, and the
  relief is shown). Otherwise the column draws its own top, which the clip would remove.
- **A warp (built 2026-10-26):** the relief's tiles are squares in degrees, not in X/Z,
  so the clip takes X/Z into their coordinates first: `heightClipWarp`, a quadratic
  about the region's middle (`heightFieldWarp`; `HEIGHT_FIELD_NO_WARP` for tiles in X/Z),
  fitted by the relief whenever the region or the globe changes. It is off by millimetres
  on the ground at a field's edge (world.md
  [6c](./world.md#6c-the-relief-drawn-from-geographic-tiles-built-2026-10-26)).

---

## 6. The bridge: relief to zone

The two components stay apart and the host connects them, as today. The bridge comes in
two parts, because the zone needs them at different times:

- the **source** at BUILD time: plain data the host derives from the very props it gives
  the stage (`reliefSource`), so the column is built on the relief from the first render
  and never once without it first;
- the **clip** at DRAW time: the `HeightFieldClip` the stage publishes through the
  occupant's `onGround` once the relief is drawn.

```tsx
const relief = { frame, layers };
const source = useMemo(() => reliefSource(relief, ocean), [relief, ocean]);
const [ground, setGround] = useState<HeightFieldClip | null>(null);
const [cut, setCut] = useState<CutUniforms | null>(null);
const [stage, setStage] = useState<SceneryStageOccupantState>(OFF_STAGE);

<World frame={frame} boundary={boundary}>
  <Scenery>
    <ScenerySea {...ocean} />
    <SceneryStage
      occupants={[
        { outline, cut: cut ?? undefined, onStage: setStage, onGround: setGround },
      ]}
    />
  </Scenery>
  <GeoRelief layers={layers} />
  <ZoneStack
    boundary={outline}
    seabed={seabedId}
    relief={source}
    clip={ground ?? undefined}
    onCut={setCut}
    drawSea={!stage.water}
  >
    <Zone layers={...} />
  </ZoneStack>
</World>
```

```ts
/** Plain data: what a worker needs to sample the relief as the stage merges it. */
type ReliefSource = ReliefTileSource & {
  /** scene Y of mean sea level: the sea's `level` */
  level: number;
  /** how far above the relief the column's top is built (see Seams) */
  margin?: number;
  /** a content key: the column is rebuilt when it changes */
  key: string;
};
```

Built (2026-10-25): `ReliefSource` in the sdk (`geometries/relief-tiles.ts`), the tiles'
source (`frame`, `layers`, and `base`, the flat seabed's height where no layer has data)
plus the sea's level, the margin and the key. `reliefSource(relief, ocean, margin?)` in
`components/Scenery` derives it from the stage's `relief` and the `<ScenerySea>`'s props with the
sky's own defaults, keyed by its content, so it may be built inline. It is `undefined`
for a relief drawn from one texture. `margin` defaults, in `ZoneStack`, to its
`maxError` (5 m by default; see Seams).

### The relief is the column's top

While `ZoneStack` has a `relief`:

- the layer it declares as its `seabed` is replaced, in the spec, by a layer backed by the
  relief: `{ relief: source }`, a third kind beside a surface and a synthetic layer. The
  column's key gains the source's, so the shared column cache keeps them apart;
- the column's worker builds that layer's channel with `sampleReliefSource` on the
  column's own grid, in scene Y (`level + height + margin`), covered everywhere;
- everything after that is the column as it is today: the depth order cuts away whatever
  units lie above the relief, the top unit reaches up to it, and the walls, sections,
  fences and water body are built against it as against any surface;
- that layer's cap is drawn only while the stage does not draw the ground over the column
  (`onStage.seabed`, as today): until the relief is compiled and in, the zone's own top
  stands in for it;
- placing things on what is drawn (`surface-sampler`, `LevelledBase`) reads the top from
  the clip's `heightAt` while there is one.

Built (2026-10-25), with these differences from the above:

- **No third kind of layer.** `relief` already names a synthetic layer's procedural
  relief, so the sea bed keeps its own layer spec (its id, and its header, which still
  plans the common grid) and gains `reliefSource`. `stackColumnSpec` sets it on the
  column's sea bed while the stack has a `relief` and the column holds its sea bed, and
  adds the source's key to the column's. Every zone and the sea are built from that one
  column, so they all get it.
- **The shared column only.** In the worker, a layer with a `reliefSource` is merged
  onto the common grid (`sampleReliefSource`) instead of fetched and resampled, with its
  mask all data. A zone built on its own (no `boundary` or `cutSource`) keeps the
  surface, and the stack warns.
- **Exaggeration found from the stack's frame.** The stack's own group is an identity, so
  its world matrix shows a scale on any group above it; checked each frame.
- **`onStage.seabed` is the relief's now (built ahead of step 4c):** with tiles the stage
  reports it whenever the relief draws, and no longer draws an occupant's seabed mesh,
  which would lie on the relief's own ground. So the column hides its sea bed's cap, as
  it did for the mesh. The occupant's cut does not cut the relief yet (step 4c).
- **Measured** in `FieldColumn` (`reliefTiles`): along the outline the top wall's upper
  edge lies on the relief as drawn, median 0.00 m, within −2.6 to +1.1 m. The spread is
  the drawn tiles' (64–128 m cells over Volve's flat seabed) against the column's finer
  grid; the clip is what closes it (Seams).
- **The bed tint (built, 2026-10-26).** A stack drawing its own water tints its bed from
  the column's bed CHANNEL, which the `stackSea` generator now hands back with the sea
  (`StackSeaResponse.bed`, packed by `buildChannelDepthMap`): on a relief column that
  is the relief plus the margin, the bed the sea and the zones are built on.
  `useStackBathymetry`, which read the raw bed surface, is gone. Measured in `FieldColumn`
  (sky on, `drawSky` off): the cap's vertices land on texel centres (10 325 of 10 586),
  their heights within ±5 m of the map (the cap's `maxError`), mean −0.08 m; switching
  the relief on lifts the whole map by the 5 m margin, a new texture replacing the old.

⚠️ **Vertical exaggeration.** A stack may carry one (`scale={[1, k, 1]}`); the relief
does not. With `k ≠ 1` the column's top would not reach the ground, and no clip can mend
that, so the stack warns and builds on its own seabed, as without a relief. Exaggerating
the relief and the sea's seabed with it is left for later, if it is wanted.

### Seams

The column's top is built `margin` ABOVE the relief, and every wall, section and fence
face compiles `ZONE_HEIGHT_CLIP`: a pixel above `heightFieldClipAt` is discarded. A face
therefore ends exactly where the ground is drawn, at any depth of its tiles. For that the
faces must reach the drawn ground, so over each occupant's region the relief caps its
error at `margin`, whatever its size on screen. A cap that comes within `margin` of the
relief (the build reports which) clips too; the others lie well under it and are spared
the lookup. The clip goes everywhere the face's material goes: its picking twin, so what
is clipped away is not picked, and its OIT variants.

The relief's own cut is per pixel, and so is the faces' clip, so the relief's cut edge and
the top of a section face are the same line.

Built (2026-10-25), with two changes:

- **Half a pixel over the region, not an error cap at `margin`.** A face stands off the
  ground only where the ground is drawn above the column's top, and then by no more than
  the tile's error. So over the occupant's region a tile's error may show no more than
  half a pixel (`QuadtreeSelectOptions.finer`): a gap is never seen, and from afar the
  region asks for no finer tiles than it needs. `margin` covers the column's own
  tessellation, and defaults to `maxError`. The stage and the stack share no number.
- **Every zone material compiles the clip** while the column is on a relief: walls,
  caps, section and fence faces, the peel patches, the inference overlay, their picking
  twins and OIT variants. No build reports which caps come near the relief: below the
  lowest ground the shader reads nothing.

Measured in `FieldColumn` (Iris Xe):

- **Every wall top stands above the ground as drawn:** along the outline, at 288 points,
  2.5 to 6.1 m above it (median 5.0, the margin), seen from 13 km and from 300 m. None is
  below it, so no face stops short of the ground.
- **What is above it is gone:** from the water just outside the outline, a strip across
  the outline renders the same as with the column hidden (0 of 154,000 pixels differ).
  Without the clip, 22,060 pixels differ: the walls' top 5 m standing out of the seabed.
- **No cost:** the zones' draws, clip on, off and on again: 0.51 / 0.51 / 0.50 ms from
  the default view; 0.81 / 0.87 / 0.95 ms inside the column under the seabed.

### `onStage`

What the stage tells each occupant keeps its shape: `seabed` is now "the relief draws the
ground over you" (a relief is set, loaded and compiled, and the sea has a seabed), and
`seabedOpacity` and `water` mean what they mean today. A zone layer still uses it for
`drawCap` and `capOpacity`.

Built (2026-10-25): `SceneryStage.occupants`, each with an `outline` (scene X/Z),
`cut`, `keepBed`, `onStage`, `onGround` and `anchor`. Every occupant is told `onStage`.
Each gets its own ground (`onGround`) over its outline's bounds, which is also where the
relief's error shows half a pixel at most. Each anchor is placed about the middle of its
outline. `occupant` stays as one occupant. Its seabed mesh, the old way, is the first
occupant's only, until step 5 removes it.

### Relief off

No bridge: the column builds on its declared seabed and the zone draws that cap; the
stage draws its flat seabed; each occupant hands it nothing but its outline and cut.

---

## 7. Sampling the relief

> Design (2026-10-25); built with the bridge (step 4), see below.

Anything put on the ground — a pipeline, a facility, a marker under the pointer — asks
the ground's height. Inside a column that is the zone stack's `SurfaceSampler`
(`useSurfacePlacement`, `sampleSurfaceFootprint`, `Pipeline`, `SeabedFacility` read it);
outside, nothing answers yet. With the bridge the relief is the column's top, so one
sampler of the relief answers everywhere and agrees with the stack's inside the field.

```ts
// The same shape as `SurfaceSampler`, so its consumers work unchanged.
type ReliefSampler = SurfaceSampler & {
  /** the cell of the tile that answered, metres: how fine the answer is */
  cellAt(x: number, z: number): number | null;
  /** keep the finest tiles under these squares in, whatever the view; returns a release */
  pin(squares: [minX: number, minZ: number, maxX: number, maxZ: number][]): () => void;
};
```

- **Provided by the stage** (`ReliefSamplerContext`, `useReliefSampler`), from the tiles
  in (`tileKeyAt` and `reliefTileHeightAt`, as the ground under the camera reads them;
  since 2026-10-26 the geographic tile at the point's latitude and longitude):
  synchronous, a few lookups per query. `surfaces` is `['relief']`; `solidAt` is below
  the relief. Its identity changes when a finer tile under a pinned square comes in,
  which is the signal to settle again, as a zone's rebuild is today.
- **Not what is drawn, but the finest there is.** The stack's sampler reads the drawn
  triangles, rightly: a zone's mesh is fixed once built. The relief's drawn surface
  changes with the camera by up to `pixelError` pixels; an object settled on it would
  bob as the view moves. So an object PINS the finest tiles (leaves) under its footprint
  — the streamer loads them whatever the view, as it loads the roots — and settles once
  they are in. Close up the drawn tile is that leaf, or one under it split for its error,
  standing for the same data: either meets the ground within `pixelError` pixels; far
  off it misses by less than `pixelError` pixels, by construction.
- **Long routes** — a pipeline to shore crosses hundreds of leaves — ask the worker
  instead: `sampleReliefSource(store, source, points)` (see [Sampling the same ground
  elsewhere](#sampling-the-same-ground-elsewhere)), the same merge at full detail, one
  call for the whole route, nothing pinned.
- **The curve.** `SceneryAnchor` places field-sized content rigidly. Something long, outside
  the field, must be placed on the globe per vertex as the relief is, or it floats off it
  from afar: the sdk's `globe.glsl` for any material to include, with `Globe` its CPU
  twin.

Built (2026-10-25), with these changes:

- **Handed out, not provided.** The stage tells `relief.onSampler` its `ReliefSampler`
  (null once gone), a new one whenever a tile under a pin comes in. No context of its own:
  the host hands it on through `SurfaceSamplerContext`, which `useSurfacePlacement`,
  `LevelledBase` and `Pipeline` already read, and to a `ZoneStack` on the relief
  (`reliefSampler`). The stack's own context then answers its sea bed from the relief
  wherever the column holds it (`createReliefTopSampler`): the column's cap lies hidden
  `margin` above the ground, and what stood on it would float. Without the relief's
  sampler the cap answers, less the margin. The stack's interior fog reads the same.
- **As the triangles draw it.** Heights come from `heightFieldPatchAt`, as the clip's do,
  over the finest tile in at the point (`streamer.get`, from the deepest down): the CPU
  copy of the heights, whatever the GPU holds. Normals are the triangle's
  (`heightFieldPatchSlope`).
- **Pins.** `pin` is on `SurfaceSampler` itself, optional, so a placement pins whatever
  sampler it is given: `useSurfacePlacement` its footprint, `LevelledBase` its bounds,
  `Pipeline` a square at every `spacing`. `selectPinnedTiles` walks all the squares
  together, each tile once with the squares over it, keeping what is in and wanting the
  first missing tile on each path at `PINNED_TILE_PRIORITY`, ahead of the view.
- **The globe's chunk** is the sdk's `materials/shaderLib/globe.glsl` (`globePlace`; the
  geographic tiles' `globeGeodetic` since 2026-10-26),
  which both relief vertex shaders include (until 2026-10-26 the sky's own
  `sky-curve.glsl`, `sceneryCurveDrop`). `applyGlobe(material, globe)` puts it into any stock
  material: each vertex is placed after three's `project_vertex`, so log depth, the view
  position lit materials read, and OIT's all see the globe. It is for content outside any
  anchor; under one it would be placed twice. GPU picking still picks the flat position.

Measured in `FieldColumn` (`reliefMarkers`): four facilities placed from UTM, two on the
column's top and two past the outline, one of each on a levelled base. Each lands within
3 mm of the ground the tiles draw under it, 0 to 2.7 mm off, the slope-placed ones fitting
a plane over their footprint. From 14 km away, with the camera never near, all four settle
on the same heights within 4 s, and stay put while the camera moves. (The first walk
shared one visited set across squares, so only the first pin went below a shared root;
the others got their leaves only when the view asked for them.) Two 4 km boxes on the sea
150 km out, seen from 2 km up: the one with `applySkyCurve` (now `applyGlobe`) sits on the
horizon, the plain one 1.5 km above it.

---

## 8. Overlays: shapes on the relief, the sea and the seabed

> Design (2026-10-25), not built as written. **Superseded (2026-10-28) by
> [layers.md](./layers.md)**: the overlay (`GeoPolygons`) draws geographic tiles of its own
> rather than the relief's again, so it needs no relief, and is split by its own detail —
> over flat seabed the relief's tiles stop too coarse for a distance field of small shapes.
> The distance field per tile, its id channel, the shared keys and the see-through,
> OIT-ready draw are as below; on the relief's ground is a later step there. Kept for the
> reasoning. **Built (2026-10-29):** any tiled layer lies on the relief's ground with
> `drape` — drawn per relief tile under each of its tiles, reading the relief's heights as
> the stage draws them — and is seen through the sea as the seabed with `water` `'fog'`
> (layers.md, "The core: `GeoTileLayer`").

Polygons — discoveries, fields, licences, safety zones — drawn on the ground or on the
sea, with effects of their own (glow, hatching, outlines, pulses, a fade with the water's
depth), without growing the relief's own shader, which is already its cost.

| Way | For | Against |
|--|--|--|
| In the relief's shader (a mask) | cheapest; exactly on the ground | every effect weighs on the heaviest shader; opaque only |
| A mesh draped by sampling | a material of its own, picking, transparency | must meet a surface that changes with the view and the curve: it fights or floats; a logarithmic depth makes depth offsets unreliable; a 50 km polygon needs fine triangles only near the camera |
| **The relief's tiles drawn again, under the shapes** | all of the above, exactly on the ground | one more draw, of the tiles under shapes only |

The third:

- **The same vertex shader** (`relief-tiles-vertex.glsl`): the same heights, the same
  level of detail, the same curve, so it meets the relief exactly at every view, with
  `depthFunc` `LessEqual` and no skirts. No geometry of its own; only tiles that touch a
  shape are drawn, and none while the camera is below every shape.
- **A fragment shader of its own,** reading a per-tile distance field of the shapes:
  edges sharp at any zoom and outlines of a constant width in pixels (`fwidth`), fills,
  the inference overlay's patterns (`hatched`, `checker`, `zigzag`), glow and pulses, a
  fade with the water over it. Transparent and OIT-ready like any overlay material.
- **The same draw as the see-through one** (see [Drawing the relief](#5-drawing-the-relief)):
  the tiles over an area drawn a second time with another material. Built once, for both.
- **On the sea,** the stage's surface material reads the same tiles of distance; blended
  before the water's fog a shape lies on the seabed, after it on the water.
- **Overlay tiles** are a second kind of tile in the same core (`TileStreamer<T>`, the
  relief's keys): per tile, each shape clipped to it, rasterised as a signed distance
  (R8, 64², with an id channel for picking) in the worker. Streamed only where shapes are.
- **Picking:** the GPU pick gives the point; the tile's id channel, or a point-in-polygon
  test on the CPU, gives the shape.

A contract of its own, as the relief has:

```ts
type OverlayMeta = { id: string; name: string; crs: string; attribution?: string };
type OverlayFeature = {
  id: string;
  /** polygons, each its outer ring and its holes, in `crs` */
  rings: Vec2[][][];
  properties?: Record<string, unknown>;
};
```

A mapper projects the rings into the relief's frame (a `GeoFrame`; today the scene's, the
`World`'s) and densifies long edges first (a straight edge in longitude and latitude is
curved in UTM). In the relief's frame, not a field's, the overlays' tiles share the
relief's keys wherever the relief goes (world.md step 6).
Sodir's FactMaps publish fields and discoveries openly: a demo set fetched by a script, as
the reliefs are.

Meshes still have their place for what does not lie on the ground: a discovery shown as
a curtain down to its reservoir, an anchor for a label.

---

## 9. What goes

None of this has been released. Gone (2026-10-25), with step 5:

- `SceneryStageOccupant.seabed`, `SceneryStageProps.seabedFalloff`, the single `occupant`
  (now `occupants`), the stage's `falloff`, `occupant-bed` and flat-bed-around-an-outline
  parts and the helpers that build them (`sceneryStageRim`, `sceneryStageNearBounds`,
  `createSkyStageRings`, `createSkyStageFalloff`, `createSkyStageBed`,
  `createSkyStageSeabed`);
- the `scenerySeabed` generator and its defs, `createSeabedMesh` and `SeabedMesh`;
- `ZoneStack.onSeabed` and `stackCapSeabed`;
- the relief's single texture and its level of detail: `resampleRelief`'s place in the
  stage, `selectTerrainNodes` and `terrain-lod.ts`, `relief.id` and `relief.falloff`.

What is left of them, and what changed with them:

- **The overview stays.** `resampleRelief` and the `sceneryRelief` generator then fed only the
  overview past a short far plane (`SceneryStageReliefOverview`, `createSceneryReliefFarMaterial`);
  since 2026-10-29 the overview reads the tiles themselves and that generator is gone too (see
  [The overview](#the-overview)). The near mesh, its vertex shader (`relief-vertex.glsl`) and
  its morph table are gone, and
  `relief-fragment.glsl` draws either the tiles (`RELIEF_TILES`) or the overview
  (`RELIEF_FAR`). The overview no longer eases into the stage's area: nothing of it is
  drawn near the scene.
- **`relief.layers` is required.** `relief` always means tiles; `reliefSource` is
  undefined only for an empty list.
- **The stage** draws its surface and, without a relief, one flat seabed on the same
  plane; its materials are `'surface'` and `'bed'`, and its shaders lost `STAGE_SHAPED`,
  `STAGE_OCCUPANT`, `STAGE_SECTION` and `STAGE_FENCE`. Its debug outline draws every
  occupant's outline (at the sea's seabed and surface), and its layers are `surface`,
  `bed` and `relief`.
- **`seaBuried`** stays: the camera under the relief's ground, above the sea's seabed,
  is in the rock, as it was inside an occupant's seabed.
- **Stories.** FieldColumn's `relief` now means tiles (`reliefTiles` and `seabedFalloff`
  are gone); the sky's flat seabed takes its depth from the column's top along its outline,
  sampled from the stack (it was the `scenerySeabed` generator's rim). StageDebug's occupant is
  its lobed outline alone. Baseline lost its "any surface as the seabed" path, which comes
  back as a baked layer (step 6). ReliefTiles lost its `single` relief.

---

## 10. Order of work

A thin slice first, to see the tiles and what they cost before building the rest on them.
New code is drawn in its own story, `Spikes/Scenery/ReliefTiles`; the old relief keeps
working beside it until step 4. Stories that break on the way may be switched off, and
are back by step 6.

| # | Step | Ends with |
|--|--|--|
| 1 | This document | ✅ reviewed |
| 2 | **The thin slice:** the contract with `reliefWindow` and `gridToRelief`; `generate-relief` on demand, every source; the demo store serving windows; `buildReliefTile` and its generator; `selectQuadtreeTiles` and a plain streamer; the tiles drawn opaque by `relief.layers`; the story | built (2026-10-25); **a stop:** a look, and timings per zone against the old relief |
| 3 | **The rest of the relief:** ✅ the other mappers and the bake helpers; ✅ the streamer (aborts and upload budgets measured and left out) and a worker of its own; ✅ tiles split by their cells' size on screen; ✅ see-through over `bounds`; ✅ the overview and the layer past the far plane; ✅ the ground under the camera (and the skirts from below); ✅ the debug views; ✅ the zone helpers moved to `sdk/tiles` | built (2026-10-25); timed again, [below](#timed-again-the-rest-of-the-relief-2026-10-25) |
| 4 | **The bridge:** ✅ (a) `reliefSource`, `sampleReliefSource` and the relief-backed layer, `onStage.seabed` from the relief; ✅ (b) `HeightFieldClip`, `ZONE_HEIGHT_CLIP`; ✅ (c) `occupants`, the scoped cuts (opt-in, `keepBed`); ✅ (d) the [relief sampler](#7-sampling-the-relief) and the curve's GLSL chunk | built (2026-10-25), seen and measured in `FieldColumn` |
| 5 | ✅ [What goes](#9-what-goes) | built (2026-10-25); every story still compiles and draws |
| 6 | ✅ Stories: layer toggles; FieldColumn and StageDebug through the bridge, baking the column's seabed by default | built (2026-10-25), [below](#the-stories-2026-10-25); with it, [the detail under a tile](#4-relief-tiles) and `sampleReliefSource` on one-node-wide grids (a route) fixed |
| 7 | ✅ Documents, checks, timings; the bed tint from the column's channel | built (2026-10-26), [timed below](#timed-the-column-with-the-relief-and-without-2026-10-26) |
| 8 | [Overlays](#8-overlays-shapes-on-the-relief-the-sea-and-the-seabed): the contract and its mapper, overlay tiles, the second draw's overlay material, on the sea, picking; a demo set of discoveries | ✅ built otherwise (2026-10-28): see [layers.md](./layers.md) — overlay tiles of their own, on the sea or at any height; on the relief's ground, on the sea's surface and picking not yet |

Measured as the sky's [frame cost by zone](./scenery.md#frame-cost-by-zone) is, before and
after. The bar: inside the column and below the seabed, no cost beyond the noise.

### The thin slice, measured (2026-10-25)

`Spikes/Scenery/ReliefTiles`, all four layers, `pixelError` 2, Iris Xe at 1.92 megapixels,
GPU ms (median of 120). "Relief" is the relief's own draw, timed apart; the frame moves
with the GPU's clock and with what the stage draws instead (with tiles it draws no flat
seabed of its own), so judge by it.

| Camera | Tiles drawn | Relief: tiles | Relief: one texture | Frame: tiles / one texture / none |
|--|--|--|--|--|
| 40 m, Volve | 27 (70k triangles) | 1.56 | 1.32 | 11.5 / 13.4 / 12.1 |
| 2 km, Volve | 21 | 1.44 | 1.72 | 8.2 / 9.7 / 8.9 |
| 100 km | 27 | 2.66 | 2.76 | 7.9 / 8.7 / 8.4 |
| −30 m, in the water | 29 | 1.60 | 1.35 | 8.4 / 10.3 / 9.1 |
| −500 m, below the seabed | 21 | 0.41 | 0.06 | 7.3 / 8.0 / 7.7 |
| 2.5 km, off the coast | 198 (0.51 M) | 6.64 | 2.21 | 12.8 / 8.5 / 8.7 |

- Over the sea the tiles cost what the one texture did, at up to 30 times its detail:
  Volve's flat seabed is drawn with 21–29 tiles.
- ⚠️ **Over land the cost follows the triangles:** 0.51 M → 6.6 ms, 0.29 M → 4.8 ms
  (`pixelError` 4), 0.10 M → 2.9 ms (8), about 8 ms per million against the zones' 0.6.
  The vertex work is a `texelFetch`; it is the relief's fragment shader (the air's haze
  per pixel above all) shading 2 x 2 quads of triangles a few pixels across. To take up
  in step 3: haze per vertex where it varies slowly, and larger triangles far off. The
  skirts now face out only; timed again below.
- ⚠️ **Below the seabed** the tiles cost 0.4 ms where the one texture, kept off the
  stage's area, cost nothing: seen from below, only the skirts (then drawn both ways
  round) draw. Timed again below.

### Timed again: the curve under the camera, skirts facing out (2026-10-25)

Same story, data and GPU. Each camera is a fixed pose, looking east at the horizon
(`pitch` = −dip) unless noted, so these can be run again: over Volve (0, 0) at 40 m, at
2 km looking 30° down, at 100 km; at Volve at −30 m and −500 m, level; at 2.5 km over the
coast (215, −40 km); at 300 m in Lysefjord (256, −62 km). Tiles A/B/A as a clock check
(the frame agreed to 0.2 ms, but at 100 km, −30 m and −500 m by 0.6–3 ms, while the
draws timed apart agreed to 0.25 ms). "Sky's draws" is the relief, the stage and the
background together, timed apart: steadier than the frame, and what the sky costs.

| Camera | Tiles (triangles) | Relief: tiles / one texture | Sky's draws: tiles / one texture / none |
|--|--|--|--|
| 40 m, Volve | 27 (0.06 M) | 1.46 / 1.31 | 10.8 / 12.7 / 11.4 |
| 2 km, Volve, 30° down | 21 (0.05 M) | 2.14 / 2.86 | 10.0 / 13.6 / 11.7 |
| 100 km | 26 (0.06 M) | 2.8 / 2.84 | 8.5 / 8.1 / 8.4 |
| −30 m, in the water | 29 (0.07 M) | 2.1 / 1.40 | 7.4 / 7.6 / 8.0 |
| −500 m, below the seabed | 21 (0.05 M) | 0.27 / 0.10 | 1.9 / 3.1 / 4.6 |
| 2.5 km, the coast | 124 (0.29 M) | 6.09 / 2.66 | 11.8 / 8.3 / 7.8 |
| the same, `air` off | 124 (0.29 M) | 3.50 / 2.02 | 9.0 / 8.1 / — |
| 300 m, Lysefjord | 34 (0.08 M) | 1.48 / 2.52 | 9.7 / 8.3 / 8.0 |

- ✅ **In the water and below the seabed the sky costs less with tiles than with either
  alternative** (7.4 ms against 7.6 and 8.0; 1.9 against 3.1 and 4.6): the stage draws no
  flat seabed of its own. The relief's own draw below the seabed is down to 0.27 ms from
  0.41 with the skirts facing out; it is one draw of skirts and culled triangles.
- ⚠️ **Over land the relief still follows its triangles.** At the coast, `pixelError` 2,
  4 and 8 draw 0.29, 0.25 and 0.12 M triangles for 6.1, 5.5 and 4.0 ms with the haze, and
  3.5, 3.2 and 2.4 ms without: about 12 ms per million plus 2.5 with it, 6.6 plus 1.6
  without. The haze is 2.6 of the 6.1 ms, and most of it grows with the triangles: it is
  paid per 2 x 2 quad that a small triangle partly covers.
- **No early depth test.** With a logarithmic depth buffer (Storybook's default) every
  three.js material writes `gl_FragDepth`, so every hidden fragment is shaded in full:
  the stage's sea cost 4.88 ms in Lysefjord with the tiles drawn in front of it or not.
  Only the background, which writes no depth, gains from what covers it (4.0 → 3.2 ms).
  So drawing near tiles first would not help; fewer and cheaper fragments would.
- **Lysefjord's frame is the sea, not the relief** (relief 1.48 against 2.52 ms): with
  the curve measured from under the camera, the stage shades the sea that the lopsided
  curve measured from Volve dropped out of view (its sea 4.88 ms with `followAway`, 3.15
  without). The one-texture relief keeps the old curve, so it gets the cheaper, wrong sea.
- To take up: see [Later](#later-performance) under Open questions.

### Timed again: the rest of the relief (2026-10-25)

The same poses, data and GPU, now with the cell rule (`cellPixels` 8, `minSlope` 0.01),
the ground under the camera, and the sky's own worker.

| Camera | Tiles (triangles) | Relief: tiles | Sky's draws: tiles / one texture / none |
|--|--|--|--|
| 40 m, Volve | 56–60 (0.13 M) | 1.73–1.86 | 11.1 / 12.7 / 11.4 |
| 2 km, Volve, 30° down | 66 (0.15 M) | 2.63 | 10.5 / —¹ / 11.6 |
| 100 km | 135 (0.31 M) | 6.37 | frame² 11.7 / 8.0 / 7.7 |
| −30 m, in the water | 53–58 | 1.65 | 8.7 / 10.4 / 9.3 |
| −500 m, below the seabed | 21 (0.05 M) | 0.36–0.39 | 2.8–3.0 / 3.6 / 3.9 |
| 2.5 km, the coast | 143 (0.33 M) | 6.39 | 12.1 / 8.5 / 8.4 |
| 300 m, Lysefjord | 39 | 1.53 | 9.9 / 8.2 / 7.5 |

¹ The one texture's draws timed apart were an outlier; its frame was 13.9 ms against
10.8 with tiles. ² Its draws timed apart were not taken; the frame is shown instead.

- ✅ **The bar holds: in the water and below the seabed the sky costs less with tiles**
  than with either alternative (8.7 against 10.4 and 9.3; 2.8–3.0 against 3.6 and 3.9).
  Below the seabed, the cell rule had raised the relief's draw to 0.69–0.99 ms over 45
  tiles. Left out under the ground, it is 21 tiles for 0.36–0.39 ms.
- ⚠️ **Sharpness from high up has a price.** At 100 km the relief went from 2.8 to 6.4 ms
  (26 to 135 tiles), at the coast from 6.1 to 6.4 (124 to 143). In return Norway from
  1000 km is drawn from 4 km cells instead of 65 km. Over land the relief costs 3–4 ms
  more than the one texture did. The items under [Later](#later-performance) are where
  that comes back: the haze per vertex, a floor on a cell's size on screen, and shading
  finer than the patch.
- Volve at 40 m and 2 km draws 56–66 tiles where the thin slice drew 21–27, for
  0.3–0.5 ms more: the rough seabed's tiles near the camera now split for their cells.

---

### The stories (2026-10-25)

- **One control for the demo reliefs**, `reliefLayers` (`sceneryReliefArgTypes`), in every
  story taking the shared `relief` toggle; `sceneryReliefFromArgs(args, frame, local)` adds a
  story's own layers over them, finest last, and draws them even with the demo reliefs
  off.
- **The demo store makes reliefs**: any store surface baked on demand under
  `surface:<id>` (`bakedReliefId`, `surfaceToRelief` in the field's map), the generated
  ones included, and StageDebug's synthetic ground (`synthetic:stage-ground:…`, a
  `functionRelief` in the stage's own map). `relief-meta` is answered per key, not
  preloaded.
- **FieldColumn** bakes its sea bed into the relief by default (`bakeSeabed`): Volve maps
  none, so it is the generated one, with its made-up coast and island. At the facilities
  the ground then lies 1.6–7.8 m from EMODnet's, and within 0.16 m of the generated
  surface sampled directly.
- **StageDebug** draws its synthetic ground (`ground`, on by default) under the
  occupant's outline: alone, as before, or over the demo reliefs.
- **Baseline** has its seabed surface back (`seabedSurface`), baked at its real depth.

### Timed: the column with the relief and without (2026-10-26)

`FieldColumn` under the sky (`wellbores` off, `reliefMarkers` on), relief on, off and on
again. The four-phase tour (300 frames a phase, the camera driven each frame) about the
column's centre and, for the tilt, the deepest point of a Volve well; the display's
interval moved from 18 to 16.7 ms between the first and the last run, so compare within
a run. Then `profile` at fixed poses for the GPU and main-thread time per frame.

| Phase | relief on: mean / p95 / max ms (upload KB/frame) | off | on again |
|--|--|--|--|
| zoom above | 20.5 / 36.3 / 37.5 (4.7) | 20.9 / 36.1 / 270 (0) | 22.7 / 33.4 / 50.2 (7.5) |
| tilt through level | 18.0 / 18.5 / 19.1 (0.3) | 18.0 / 18.6 / 19.0 (0) | 16.7 / 16.8 / 33.4 (4.2) |
| orbit below | 18.8 / 18.6 / 267 (0.8) | 17.9 / 18.5 / 19.1 (0) | 16.7 / 16.9 / 18.3 (0.8) |
| zoom below | 18.0 / 18.5 / 35.9 (0.1) | 19.1 / 18.7 / 243 (0) | 16.7 / 16.8 / 33.3 (0.1) |

| Pose (median ms) | GPU: on / off / on | main thread: on / off / on |
|--|--|--|
| inside the column, level, 2.5 km from a well's foot | 7.51 / 8.40 / 7.73 | 3.3 / 1.4 / 2.7 |
| below, 12 km at 130° | 7.51 / 8.09 / 7.85 | 4.0 / 2.0 / 4.6 |
| above, 20 km at 50° | 17.07 / 15.26 / 17.41 | 5.2 / 2.6 / 3.9 |
| inside, `reliefMarkers` off | 7.60 / 8.26 / 7.34 | 3.0 / 2.8 / 2.1 |
| below, `reliefMarkers` off | 7.78 / 8.35 / 6.92 | 2.2 / 2.8 / 2.9 |

- ✅ **The bar holds: inside the column and below the seabed the relief costs nothing
  beyond noise**, GPU or main thread. Its tiles are one instanced draw, and their
  selection each frame (`selectQuadtreeTiles`) about 0.2 ms of the tiles' 0.45 ms
  `useFrame`. The main thread's 1.5–2.5 ms more with the relief on was the story's
  facilities (`reliefMarkers`, 78 meshes: 111 against 33), placed only with the relief;
  without them the three runs agree.
- **Above the surface the relief costs about 2 ms of GPU** (17.1–17.4 against 15.3 at
  20 km), and the zoom from above is no slower with it than without: both run at a
  p95 of 33–36 ms at its far end.
- The single 240–270 ms frames come with the relief off as well as on.
- Streaming is small: 4.7–7.5 KB a frame zooming out above, under 1 KB below; nothing
  with the relief off.

## 11. Open questions

- **Tile size `T`:** 32 cells (2048 triangles a tile, as today's CDLOD patch) or 64 (8192,
  a quarter of the tiles and loads). Start at 32 and measure.
- **Defaults:** `pixelError` 2 (the zones'), a budget of 48 MB of resident tiles, 4 loads
  at a time, and a block cache of 128 MB in the worker.
- **`depth` or `base`:** the flat seabed where no layer has data is named `depth` here,
  positive down, as the sea's is.
- **Land inside the `boundary`** is see-through with the seabed: the opacity applies to all the
  ground over the scene.
- **The finer tiles over the occupants** (half a pixel of error, see Seams) cost more
  tiles near the camera where the seabed is rough. If that costs too much, a larger
  `margin` lets the region take the stage's own `pixelError` where the ground lies below
  the column's top anyway.

### Later: performance

Noted from the timings above (2026-10-25), and left for now: the relief performs well
enough, and the plan comes first.

- **The haze per vertex.** Over land it is 2.6 of the 6.1 ms at the coast, and paid per
  2 x 2 quad a small triangle partly covers. Per vertex where it varies slowly (most of
  the view); a risk of banding on large far triangles near the horizon. About −2 ms there.
- **A floor on a cell's size on screen.** Stop splitting a tile once its cells would be a
  few pixels (4–6) across, whatever its error: far tiles then stop drawing triangles of
  a pixel or two. `pixelError` 8 drew 0.12 M triangles for 4.0 ms against 0.29 M for 6.1;
  watch that mountains keep their outline on the horizon. The cap's counterpart,
  `cellPixels`, now splits tiles whose cells are too LARGE (see
  [Choosing what to draw](#choosing-what-to-draw-selectquadtreetiles)); the floor would
  bound it from the other side.
- **Shading finer than the patch:** normals and heights at 4 x a tile's cells, so the
  shading stays sharp from high up with a sixteenth of the tiles `cellPixels` now asks
  for; 16 x the merge work and memory per tile.
- **No relief draw when nothing of it can show:** with the camera below all the ground it
  would draw and no cutaway open, the tiles cost 0.3–0.4 ms for nothing (the tops face
  away, and the skirts are dropped per pixel).
- **Not near tiles first.** With a logarithmic depth buffer (Storybook's default) every
  three.js material writes its depth, so there is no early depth test, and hidden
  fragments cost in full: ordering the draws would not help; fewer and cheaper fragments
  would.

---

## 12. Costs and risks

- **See-through under the seabed:** below `seabedOpacity` 1 the ground over the `boundary` is
  thousands of see-through triangles, drawn in every OIT sub-pass — where the headroom
  matters most. If it costs too much, the see-through draw takes coarser tiles.
- **One worker:** the generators share one worker, and a column build has serial phases
  of one to two seconds, which would stall the tiles. Hence a worker of its own: a host
  nests a `GeneratorsProvider` for the sky (see [Loading](#loading-tilestreamer)); one
  that does not still works, its tiles waiting on its columns.
- **Rebuilds:** changing the relief's layers or `depth` rebuilds the column (about 10 s on
  a 34-surface field). Its tiles changing depth never does.
- **The clip:** each pixel of a wall or cut face reads the indirection and three heights.
- **Triangles:** data-aware tiles should draw fewer than today over sea, more over land;
  measured at step 2.
- **Streaming:** a quick fly-in shows coarser tiles for a moment.
- **Data that disagree:** where the bathymetry lies deeper than the column's horizons,
  units are cut away — the relief is the top. Baking the column's seabed avoids it, so
  the stories bake it by default, and hosts with a seabed of their own should too.
- **Coasts:** EMODnet has no land; at the coast the land fades in from ETOPO 15″ over the
  feather, which can move the coastline by a cell or so.
- **A local layer's detail from afar** is bounded down to the level a layer's edge is
  read at (512 values a side); finer than that, a tile sees it one level ahead, as
  before (see [The detail under a tile](#4-relief-tiles)). A layer larger than 512 values
  a side with sharp features much smaller than its 512th may still show them only close
  up.
- **FieldColumn's `seaLevel`** moves the sea and the relief but not the column: they part
  when it is not 0. A quirk of the story, noted, not fixed.
- **Anchored content and world-space cuts:** an anchor moves the field's geometry, but a
  section plane or fence given in world space stays: far off they part by the drop at the
  field, about 125 m once the camera is 40 km past the stage's edge. To look at with the
  bridge (step 4), where the cuts are scoped to the occupants anyway.
- **Data on demand:** a fresh clone has no relief until `npm run generate-relief` has run,
  which needs NOAA's and EMODnet's servers.
