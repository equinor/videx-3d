# Tiles: the relief's data tiles, and the bridge to the zone stack

> **Status (2026-12-13): built.** `GeoRelief` draws the data tiles: one geographic quadtree of
> the relief's data, each tile drawn with meshes made from its own data, shared by everything
> that reads the ground. This is the system as built, the maintainers' reference; what a user
> needs is in [relief.md](./relief.md), [data.md](../data.md), [layers.md](./layers.md),
> [scenery.md](./scenery.md) and the [zone stack's documents](./zone-stack/index.md). Why it is
> built so, and what was tried and measured on the way, is [tiles-redesign.md](./tiles-redesign.md).
> The relief's tiles before it (one patch per tile, stitched across depths, swapped region by
> region, with an overview of their own) were removed on 2026-12-13; their design and record are
> [this document as it was then](https://github.com/equinor/videx-3d/blob/c1a74d29/documents/tiles.md).
>
> Debugged in the development Storybook's `Debug/Scenery/Relief tiles` story (`--earth` and
> `--short-far-plane` too): the tile and layer views (`tileDebug`), a tile's account (Alt+click),
> the skirts (`skirts`) and the triangles (`tileWireframe`), the relief's limits (Relief limits),
> what reads the tiles (`pipelines`, `minimap`), and what the tiles draw and hold (`tileStats`).

- [Why](#why)
- [Decisions](#decisions)
- [1. The relief contract](#1-the-relief-contract)
- [2. Mappers](#2-mappers)
- [3. A relief tile](#3-a-relief-tile)
- [4. A data tile](#4-a-data-tile)
- [5. The tile core and the store](#5-the-tile-core-and-the-store)
- [6. Choosing](#6-choosing)
- [7. Drawing the relief](#7-drawing-the-relief)
- [8. Past a short far plane: the overview](#8-past-a-short-far-plane-the-overview)
- [9. What reads the ground](#9-what-reads-the-ground)
- [10. The bridge: relief to zone](#10-the-bridge-relief-to-zone)
- [11. Contracts and checks](#11-contracts-and-checks)
- [12. Later](#12-later)

---

## Why

A relief is several data sets at once — global, regional, local — each with its own detail and
reach, the finest wherever it has data. What is wanted:

- detail where the camera is, and no more anywhere else;
- the ground drawn everywhere by one system, a field's column included, and the column built
  against that very ground;
- a frame cost that does not grow with the number of data sets, and drops where the ground is
  plain;
- a coast and a shape that change only when finer data comes in, not at every level of geometry;
- the same tiles for everything that reads the ground: the relief, the sea and the clouds, a
  minimap, what is draped or placed on it.

A quadtree of tiles holds detail only where it is seen. Each tile merges the data sets once, in
a worker, so the shader reads one texture whatever their number. Each is drawn with meshes made
from its own data (Delatin, as the surfaces and the zone stack are), so vertices lie where the
data turns and a flat seabed costs a few triangles. Each square of the ground is drawn from the
finest tile in over it, the globe's coarse tiles loaded first and kept, so the ground is never
missing and changes only as finer tiles come in.

---

## Decisions

| | |
|--|--|
| Contract | ONE relief contract in videx-3d: `relief-meta` and `relief-values`, asked for by window of the data set's own grid. |
| Mappers | In the sdk, three.js-free: irapbin, the store's surfaces, synthetic relief, any regular grid. Downloading and parsing a particular online source is a script's job, not the library's. |
| Tiles | The data's: one geographic quadtree, keyed by latitude and longitude, every layer in WGS84. The layers merged once per tile in a worker; each tile meshed by Delatin at a few errors. |
| Core | Generic, in the sdk, not tied to what a tile holds: keys, the quadtree's choice, the streamer, the store, the budget. The zones' level-of-detail helpers are in it, unchanged. |
| Shared | One store of the relief's tiles per `World`, read by the relief, the `Scenery`'s ground maps (the sea, the clouds), a minimap, draped layers, tubes, contour labels and what samples the ground. |
| Relief | Covers everything while enabled, the column included. Flat at a depth you set wherever no data set has data. |
| Bridge | Relief → zone, in two parts: a plain-data SOURCE the host derives from the relief's props and hands the zone from the first render, which its worker builds the column's top from; and a generic `HeightFieldClip` the stage hands out once drawn, which the zone's faces are clipped against. Zone → relief: each occupant's outline and cut, which the relief cuts itself with inside that outline. |
| Occupants | A list: the clip holds one region per occupant, and the relief one scoped cut per occupant. |
| Exaggeration | The bridge needs the stack's vertical scale to be 1; otherwise the stack warns and builds on its own seabed. |
| Relief off | The zone draws its own seabed; the stage draws its flat seabed. |
| Separation | The zone stack knows the relief only through the bridge — a source its worker samples with `sampleReliefSource`, and a height field to clip against — and the relief never reads surfaces. A column surface reaches the relief only if the host bakes it into one (see [Bake helpers](#bake-helpers)). |
| Data | Generated on demand by scripts into `public/relief/`, which git ignores. Nothing is committed. |

---

## 1. The relief contract

Two data sets in the store (see [data.md](../data.md)):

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
mean sea level, positive up, `NaN` where there is none. The vertical datum is the host's to
settle: a source on another one (EMODnet's lowest astronomical tide, say) is shifted by its
mapper's `offset`.

**Levels.** Level `L` is the grid averaged over blocks of `2^L × 2^L` nodes, counted from
the north-west node: value `(i, j)` averages the nodes `[i·2^L, (i+1)·2^L) × [j·2^L,
(j+1)·2^L)` (rows from the north) that hold data, `NaN` where fewer than half do, and lies at
their centre. A block at the grid's east or south edge averages what is there. A window may run
past the grid: those values are `NaN`.

> A host may point-sample a level instead of averaging it — WCS and ERDDAP do when asked
> for a stride — taking the node nearest the block's centre. It aliases (a coarse level of
> rough ground shimmers as the camera moves), and that is all it costs.

**What the library asks for.** Blocks: `count` is `[128, 128]` and `first` a multiple of
128, at any level. A host can therefore cache by `(id, level, first)`, or keep the data
pre-cut into such blocks. A host that holds the whole grid in memory answers with
`reliefWindow` (see [Mappers](#2-mappers)) in one line.

**Where it lies on the Earth.** By latitude and longitude on WGS84, as the tiles are
(`RELIEF_TILES_CRS`): a layer in another `crs` is laid out in WGS84 once, the first time a
reader reads it (`reprojectRelief`; relief.md, "One map for every layer"). The `World`'s globe
places each tile's vertices by their latitude and longitude; heights are drawn from the sea's
`level`.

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
| `surfaceToRelief(meta, values, { crs?, targetCrs? })` | a `surface-meta` record and its `surface-values` | the store's encoding (`max − value`, −1 for none) to heights; `crs` defaults to `meta.projection`, which must then be a proj4 definition; `targetCrs` lays it out in another map (WGS84, say) where it is made |
| `functionRelief(meta, height)` | a height function of map X/Y | synthetic relief, computed per window where a reader places each value (`reliefLevelToNode`): nothing is held. Returns `{ meta, window }`, what a store hands out for `relief-meta` and `relief-values`; `min`/`max` estimated on a 129² lattice unless given |
| `reprojectRelief(data, crs?)` | a `ReliefData` in any map | the grid resampled onto one in `crs` (default WGS84, `RELIEF_TILES_CRS`), about as fine as its own: what a reader does once to a layer not in WGS84 |

Tested in `tests/relief-mappers.test.ts`.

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
zone still never knows its seabed was baked. In the stories, the demo store serves the
generated sea bed baked with `surfaceToRelief` (in WGS84) as the relief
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

The demo store loads each file the first time it is asked for, and answers windows with
`reliefWindow`. The contract maps one to one onto a live WCS or ERDDAP request, so a host
can stream straight from such a server; the demo does not, so Storybook needs no CORS.

---

## 3. A relief tile

What a data tile holds of the data, and what a map draws: a `ReliefTile`, built three.js-free
in the sdk (`buildGeoReliefTile`, `sdk/geometries/relief-tiles.ts`) where the generators run.

### Building one

1. **Footprint:** the tile's `(cells + 1)²` nodes over its longitudes and latitudes, and a
   border of one.
2. **Per layer:** pick the coarsest level no coarser than the tile's cell; fetch the blocks
   under it (kept in the worker's reader, least recently used first out, under a budget);
   resample, counting only values that are not `NaN`, into a height and a coverage: the levels of
   averages bilinearly, the data itself by the relief's `interpolation`
   ([Between the data's values](#between-the-datas-values)).
   A layer in longitude and latitude on WGS84, as every layer is once read, is read without
   projecting.
3. **Feather:** each layer's coverage fades in over its `feather` (metres) from where its data
   ends — its outline and its holes, a coast without land data included. That distance is a
   property of the layer, not of a tile: it is computed once per layer, on a coarse level of
   it, and read per tile.
4. **Merge:** from the base — the flat seabed at the relief's `depth` — each layer in turn,
   the winner last: `h = mix(h, layer, weight)`. A coverage of 1 hides everything under it.
   Where several layers have data the finest wins (see [Layer precedence](#layer-precedence)).
5. **Out:** heights (32-bit), normals (2 × 16-bit: the data's slopes, see
   [Lit as the data](#lit-as-the-data)), the lowest and highest height, the layer that gave
   each node (8-bit), and per layer with data under it, how it was read (`reads`: the level, its
   spacing, `across`, its cells per tile cell) — what a data tile judges `final` and its
   `spacing` from. Also what a map's choice reads: the error (the largest gap between the tile's
   surface and the merged data), `leaf` (no finer data under it), `sharp` (its heights hold all
   the data there is) and `edge` (a finer layer ends inside it), judged on a patch of
   `cells / detail` cells.

Neighbours at the same depth share their edge nodes exactly: the same positions, the same
merge. `heightsOnly` builds the heights alone, without the normals and the error that take most
of a build.

### Layer precedence

The finest wins by default, whatever the order, and a host ranks a layer over others with
`ReliefLayer.priority` (default 0; a higher one wins over any lower, whatever their resolution).
Among layers of one priority a layer's resolution is its grid's spacing at its middle (the mean
of along its columns and rows, in metres; `PreparedLayer.spacing`), ranked in sixteenths of its
log2 so grids alike but for rounding tie; a tie goes to the later in the list.

The layers are read from the winner down, to the first that covers the tile wholly
(a weight of 1 at every node and half-cell point, as its windows read it); none
under it is read, nor counts toward the tile's error, `leaf` or `edge`. Which one covers is
foreseen (`covers`): its windows hold data at every value the tile reads (`windowHolds`) and
its feather cannot reach the tile (`featherClears`, from its coarse edge distance), so the
layers are still read together; only where a hole finer than that coarse level shows does a
second read follow, for the rest.

⚠️ A sea-only layer (EMODnet) still fades out over its feather at its own edge, so the coarser
layer under it draws the coast there.

### The detail under a tile

A tile's error at its half-cell points is measured against the level under it: averages. A
layer much smaller than a tile's cells, over a flat base or smooth data, averages away there.
So each layer bounds its detail once, when the reader prepares it, from the coarse level its
edge distance is read from (at most 512 values a side): each level above it built from the one
under it as the store's are, and per value the most the values under it lie off its surface,
read bilinearly as a tile reads it, plus their own. A plane lies on every level's surface and
has none; a hill narrower than a level's values is all detail there. A tile's error is the
larger of its measured gap and the most detail of the level under its own, over its footprint,
of any layer under it; finer than that level, the tile reads the data itself. A layer under one
that covers the tile wholly is not read, so its detail does not count.

Whether finer data lies under a tile is told by the data in the layer's window, not by what
the tile's nodes took: a layer smaller than a cell can give no node at all. Where the window
holds none, the tile takes the layer's lowest and highest data under it from the layer's
detail, so such a tile still splits for it.

### A layer's edges and holes across levels

A level's value is the mean of the grid's values under it that hold data, `NaN` where fewer
than half do (`reliefLevel`, and the `ReliefWindow` contract), so a layer's edges and holes —
and with them a coast where a layer with sea alone (`NaN` over land, as EMODnet) lies over one
with land — stay put as finer tiles read finer levels. The feather's edge distance, read from
a coarse level, stays put with them. A store whose levels hold a value wherever any data lies
under it (as averaging overviews usually do) still works, but a layer's edges grow with each
level and the coast moves as finer tiles come in. A layer, or a patch of one, under half of
every value of the level a tile reads is not in that level; the tile still splits for it (the
detail above).

### Round the Earth

A layer in longitude and latitude, not turned, 360° across — or 360° and its first column
repeated — holds every longitude (`reliefWrapColumns`). The reader takes its columns round
rather than clamping them: a window across the antimeridian reads the last columns and the
first side by side (at a coarse level whose columns do not add up to whole ones, the
nearest), its edge distance meets east and west, and a feather never fades it there.

### Lit as the data

A node's normal is taken from the heights a node apart, except where the tile's heights lie
closer than a layer's own values (`LayerRead.across` under 1: the deepest tiles, past the
data's resolution). There it is the layer's own slope (`LevelWindow.slope`): at each of the
layer's values across its neighbours, blended bilinearly between them, as a tile no finer than
the data is lit between its nodes; turned into the tile's by how the layer's grid runs along it
(`Lattice.along`), and eased in by the layers' weights as the heights are (`GridSlopes`). The layer's
own slope is the same for every tile, so two meet without a seam.

⚠️ Needed with both interpolations. Taken from the heights a node apart, the light shows how they run
between the values: read bilinearly, their slope holds across a data cell and turns at once at its
edges, every cell a flat facet; read smoothly, they lie flat wherever a row or a column of the data
turns, a grid of flat spots. Light is far more telling of slope than a colour by height is.

### Between the data's values

The deepest tiles hold 8 or more nodes to a data cell (`final`), so how the heights run between the
values is what their coast, shallows, colour ramp and contours show. `GeoRelief`'s and `GeoMap`'s
`interpolation` (`ReliefInterpolation`, in the source and its key, so a zone column built on the relief
follows; built 2026-12-29) picks one, in `LevelWindow.sample` at level 0 only:

- **`'smooth'`** (default): cubic Hermite curves through the values, their slopes the harmonic mean of
  the steps either side and none where they turn (Fritsch–Butland), the result held within the four
  values about it. A layer's coverage is eased the same way, so where one ends another takes over
  gradually. Along each axis on its own, so a cell's edge depends on that edge's values alone: cells,
  windows and tiles meet.
- **`'linear'`**: bilinear, all there was until then.

It is worked out once, as a tile is built: the tint, the coast, the contours, the triangles and the ground
maps all read the tile.

**Which is truer.** Every other value of the demo's reliefs left out, and read back between the rest
(2026-12-29):

| Mean error | Linear | Smooth | Catmull-Rom |
|--|--|--|--|
| ETOPO 15″, land | 20.5 m | 19.1 m | 19.0 m |
| EMODnet, 0–30 m deep | 2.7 m | 2.4 m | 2.4 m |
| EMODnet, all | 0.31 m | 0.26 m | 0.26 m |
| On the wrong side of the sea's level, where the two values about it straddle it (ETOPO) | 47.5 % | 43.6 % | 44.9 % |

An island of a value or two can still swell: one of two values (2.0 and 2.1 m) went from 5.2 to 8.9 ha, flat
between the two.

**What it costs.** Over 192 builds taken in turn, weighted toward rough ground: a tile's relief 13.3 → 15.3
ms, its meshes 9.2 → 11.4 ms, its finest mesh 519 → 868 triangles, its bytes 160 → 166 KB. In five views at
1630 × 1264 the frame and the relief's draw were the same within the GPU's own swings (0.3 ms), with
5 to 43 % more triangles drawn.

**Tried and left:**

- **Catmull-Rom:** as true on average, but it overshoots. A 150 m step dipped 10.5 m past its foot, and in one
  coastal tile it put 402 points of land where the data about them is all sea.
- **Normals from the smooth heights** instead of the layer's own slope: the grid of flat spots above.
  That was how a monotone cubic was first tried (2026-12-01), and why it was dropped then.
- **Widening each node's slope across the data's cell** instead: the same light, but a band along each
  tile's edges, where it holds a node past them only.
- **Smoothing only the depth the water's tint reads**, the ground left bilinear: not built. The shallows would
  no longer follow the coast.
- **Smoothing the ground map's own texels too** (a B-spline over the 60 m map, for the sea's surface): no
  difference to see from 1.7 km down to 250 m, the tiles it is drawn from being smooth.

### Sampling the same ground elsewhere

`sampleReliefSource(reader, source, grid)` runs steps 2–4 onto any regular grid in the
scene: the same layers, merged the same way. The zone's worker builds the column's top
with it (see [the bridge](#10-the-bridge-relief-to-zone)), and long routes sample it
([The sampler](#the-sampler)). The grid is a `ReliefSampleGrid`, an origin and the steps along
its columns and rows, so a column's rotated grid fits as it is; one node wide too, a single
point or a route as a row. The tiles share its reading and merging (`readReliefLayers`,
`mergeReliefLayer`); a tile's nodes sampled as a grid are its heights exactly (tested). A layer
is read in WGS84, through the grid's map's projection.

---

## 4. A data tile

A `DataTile` (`sdk/geometries/data-tile.ts`), built by the `dataTile` generator
(`generateDataTile`) where the generators run, in two parts (`parts`):

- **Its relief** (`DATA_TILE_RELIEF`, `buildDataTileRelief`): a relief tile of
  `DATA_TILE_CELLS` (128) cells a side, read at `DATA_TILE_DETAIL` (2) — its heights, normals
  and layers, a border of one about its nodes. What every pixel is shaded from, whatever mesh is
  drawn — the coast, the contours, the colour, the light — and what a map draws.
- **Its meshes** (`DATA_TILE_MESHES`, `buildDataTileMeshes`): made from its relief's heights,
  on the generators' worker. A tile in with its relief alone (a map wanted it) is meshed in
  place once the main view wants it (`dataTileMeshes`, `generateDataTileMeshes`, on a copy of
  its heights; `dataTileWithMeshes`). `buildDataTile` builds both.

What it holds besides:

- **`final`:** it holds all the data there is — a mesh of 32 cells a side would be twice as
  dense as its finest data (`spacing`, metres between the read layers' points) — and its grid
  follows the globe's curve: never split.
- **`cell`:** metres between its grid's nodes along a meridian (their longest side): what the
  choice judges its cells on screen by. `min` and `max`: its lowest and highest height.
- **Its bytes** (`dataTileBytes`): some 160 KB on the demo reliefs (the base level at depth 3,
  170 tiles, 27 MB).

### Its meshes

- **Delatin** over its 129² heights less the sphere's drop from its middle (`dataTileDrop`), one
  refinement run kept at a few errors (`meshes`, coarsest first): down to half its cell, a final
  tile's down to its data's floor (`dataTileErrorFloor`: an 800th of the metres between its points,
  at least `DATA_TILE_ERROR_FLOOR`, 0.5 m), past which it only follows the data's interpolation.
  Data denser than every 400 m is refined to 0.5 m. Until 2026-12-29 all was: a mountain tile with
  a point every 1.8 km had 11 meshes and up to 20 000 triangles. Over 131 tiles about the field and
  the Norwegian coast (Node, warm) the meshes went from 8.5 to 4.1 ms a tile, the slowest from 76 to
  32 ms, beside 10 ms for the relief; a 400th saved 0.7 ms more a tile, its error 7 m for 4.
  The coarser meshes are the same, the finest left out. Over 577 final tiles across Norway the finest
  states 2.6 m at the median where it was 0.8 (one in ten over 4.8 m, was 2.0). A finer mesh's vertices are a coarser one's and more (Delatin only adds
  points), so the vertices are the tile's, shared (`coords`, x east and y south on its grid, and
  `heights`); each mesh's triangles are its own, not nested in the coarser one's.
- **A morph toward the coarser mesh** (`coarser`, per vertex): the surface there of the mesh
  before the one that adds it, as drawn on the globe. Drawn with a mesh, the vertices it adds
  blend toward it as the tile is drawn farther, so it turns into nearly that mesh before the
  switch.
- **Seeded with the globe's curve** (`dataTileLattice`): every side is cut into the fewest
  parts, a power of two, for a part's diagonal to sag under the sphere by no more than a quarter
  of a cell — 32 parts at depth 0, 16 at depths 1–2, 8 at 3–4, 4 at 5–6, 2 at 7–8, none from
  depth 9 — and those points go into the mesh first (`Delatin.seed`); the data refines from
  there. A side along a parallel then bows toward the pole by an eighth of the finest mesh's
  error at most.
- **Errors in space** (`dataTileSpatialError`): each mesh states how far it lies off the data as
  drawn on the globe, sampled along the globe's up, where the curve makes that more than the
  refinement's. Everything reading a mesh's error — the mesh drawn at a distance, the skirts,
  the land and sea tolerance, the choice — takes it so.

### Borders and skirts

- **Borders by position:** a side's heights are read by its position alone
  (`sampleGeoReliefLine`), the same in every tile holding a point, at all 129 of its grid's
  nodes, and refined as the inside is. Along a side a triangle is straight between the side's
  two points, so neighbours at the same depth refining the same heights to the same error pick
  the same points. `border`, per vertex, is its side (0 inside).
- **What sizes the skirts:** `edgeDetail`, per side and per level coarser k (1 to
  `DATA_TILE_EDGE_LEVELS`), how far its side's points lie off the straight lines between every
  2^k-th of them — how far a neighbour k levels coarser may read the data along it apart from
  this tile; and `smoothing`, how far its grid lies off the data read by position along its
  sides — how far a mesh of it may stray from its neighbours along a line inside it (a fill).
  Each draw sizes its skirts from them ([Skirts](#skirts)).

---

## 5. The tile core and the store

In the sdk (`src/sdk/tiles/`), not tied to what a tile holds.

### Keys and layout

The relief's tiles are geographic (`geo-tile-keys.ts`): two roots of 180° × 180°, a tile at
depth `d` `180 / 2^d` degrees each way, keys packed into one number for maps and sets. A
quadtree in scene X/Z (`tile-keys.ts`) serves anything laid in the scene's plane; the choice
takes either through a layout (`QuadtreeLayout`): its roots, each tile's square in its own
coordinates (for regions and pins), how far a tile is, whether it shows, and how wide it is
along the ground. `geoTileLayout` (`geo-tile-globe.ts`) is the geographic one: each tile's
corners and its box between two heights on the globe, kept per globe (by `Globe.version`, at
most 16k tiles), the eye placed once per frame and each tile's distance found once a frame
(`tests/geo-tile-cache.test.ts`).

### The quadtree's choice

`selectQuadtreeTiles` (`quadtree.ts`), from the roots within reach:

- a tile whose box — its square over its lowest and highest height — lies wholly outside the
  view, or past the horizon, is left out;
- a tile is split while its error, times the pixels a unit spans at its nearest point
  (`pixelsPerUnit`), is over `pixelError`, or while its cells (`QuadtreeTileInfo.cell`) span more
  than `cellPixels` there; it merges back only once under them by `LOD_COARSEN_MARGIN`, so a tile
  on the edge does not flip every frame (the last choice's `split` kept);
- a tile marked `leaf` (for the data tiles, `final`) is never split for its cells, and a
  `sharp` one for its error alone;
- a region may ask for more (`finer`): a tile over it is split while its error shows more than
  the region's own `pixelError`, whatever the rest;
- with `fill`, a split tile some of whose children in view are not in yet is not drawn whole:
  its children in are chosen as the view chooses, and the squares of those not in are filled
  from it (`fills`). Ground is never missing, and never drawn twice;
- with `prefetch`, each drawn tile's parent and the parent's siblings are wanted last
  (`PREFETCH_TILE_PRIORITY`): what a zoom-out or a turn draws from next;
- out: the tiles to draw, the fills, the tiles split, and the tiles wanted, each with how far
  over its limit it is, for the streamer's order.

It also takes what the data tiles do not use: `balance` (no tile more than a level coarser than
one touching it), `minSlope` and `rough` (cells counted only where the ground is rough or a coast
crosses it), and a per-distance easing of `cellPixels`. `selectPinnedTiles` walks squares down to
the leaves under them, each tile once with the squares over it, keeping what is in and wanting
the first missing tile on each path (`PINNED_TILE_PRIORITY`). The zones' helpers `tilesInView`,
`selectTileLevels` and `orderTileChanges` live beside them (`tile-lod.ts`;
`components/Zones/zone-lod.ts` re-exports them): the zones' tiles are a fixed grid with every
level built up front, chosen by the same rules.

### The store

A `TileStore` (`tile-store.ts`) is one source's tiles, whoever reads them:

- **Its source** (`TileStoreSource`): a `key` (what its tiles are made from), `load`, `bytes`,
  its `extent` and `covers`, `baseDepth`, `maxDepth`, and `heightAt` for elevation. The
  relief's key is its layers and base (`reliefSourceKey`); it loads through the `dataTile` and
  `dataTileMeshes` generators. `GeoRelief` makes a new store for another key, base level or
  slot count; a map of another relief, one of its own (no base level, the relief part alone,
  flushed by the map: [Maps](#maps)).
- **Its streamer** (`TileStreamer`): wanted tiles load in order of priority, at most `loads` at a
  time (`setConcurrency`); a queued tile no longer wanted is dropped. A want may name a lane, each
  loading on its own (`TILE_MAP_LANE`, one at a time: the maps'), and the parts it needs
  (`TileWant.parts`).
- **Its base level:** every tile over its extent down to `baseDepth` (3 by default for the
  relief: 170 tiles, 22.5° across), asked for first — the coarsest first, at each depth the
  nearest the focus first, before any lane's — and never let go. Nothing is drawn before all of
  it is in.
- **Its users:** what each selection and reader keeps in and wants, merged once a frame
  (`flush`). Resident tiles are let go least recently used first; one used this frame never, nor
  one with a tile under it still in.
- **Its room:** what the budget leaves it, the base level outside it (`roomBytes`).
- **Its slots** per renderer and kind (`TileSlots`): a tile's parts on the GPU, a layer of a
  texture array each. A slot is freed as the store lets the tile go, and kept while any user used
  it this frame or the last. The relief's (`reliefStoreSlots`, `scenery-relief-store.ts`): its
  heights, normals and layers, some 154 KB a slot; `RELIEF_STORE_SLOTS` (512, `GeoRelief`'s
  `slots`, no more than the GPU's array textures hold), of which a `Scenery`'s ground maps may
  take `RELIEF_GROUND_MAP_SLOTS` (192) in the frame they are drawn, the relief drawing from the
  rest (`reliefDrawSlots`). A map draws in a context of its own, with slots of its own there
  (64 to 512, by its size). A `GeoTileLayer`'s (`geoTileSlots`, `field`): its texels, a
  `GeoTileTextures` layer each, an empty tile none.
- **Its answers:** `heightAt` (the finest tile in over a point) and `baseHeightAt` (the base
  level's), null outside the extent, in a hole or before a tile is in: never a default.

### The World's tiles

A `TileRegistry` (`tile-registry.ts`; in the `World`, `components/World/world-tiles.ts`) holds a
`World`'s stores and selections by name — the relief's `RELIEF_TILES` and `RELIEF_TILES_MAIN`
(`useTileStore`, `useTileSelection`, null while there is none) — and runs a frame from one
`useFrame` at priority −0.25, after the camera's controls (−1) and its site (−0.5), before every
frame task at 0. Negative, so the host keeps its render loop. The budget is the `World`'s
`tileBudget` (`TILE_BUDGET`, 512 MB), shared by all its stores, their base levels outside it.

**Units, ordered by what they read** (`addUnit`, `useTilesUnit`): what runs each frame is a unit,
named for what it publishes or does, with the names it reads. The frame runs every unit after
every unit of each name it reads, otherwise in the order added — who needs whose data, declared
rather than left to the order things mount or their frame priorities — then flushes each store
with the room the others leave it. A name no unit has is passed over; units reading each other in
a cycle run in the order added, with one warning. The order is found again only as units come or
go. The relief's is `relief/main` (`GeoRelief`), reading nothing: it chooses what to load and
draw, then lays it out to draw (`DataTilesView.select`, `read`). A `GeoTileLayer`'s is
`layer/<id>` (or a name of its own), reading what it follows and, draped, `relief/main`, whose
layout its drape draws on. (Until 2026-12-14 two fixed phases did this coarsely: every
selection's choice, then every reader; layers ran after them, in a frame task at 0.)

**What a selection publishes** (`TileSelectionLike`), for what reads it: its store; the squares
it draws, each with the tile drawn over it (`draws`, `TileDrawnSquare`); `version` and
`keysVersion`, counting the changes to what it draws and to its squares; and, past a short far
plane, the squares it chose for the overview (`overview`, a new list as they change). A
`GeoTileLayer` with an `id` publishes what it draws as `layer/<id>` (`PublishedTileSelection`:
each square from its own tile).

**Following a selection** (`GeoTileLayer`'s `follow`): a layer may draw the squares another
selection draws rather than choose its own — the relief's, or another layer's — each from its
tiles `followLevels` deeper (`followedTiles`): choices that agree, and a drape with one draw a
relief square. Its unit reads the selection it follows, so it always follows this frame's
squares.

**Stores shared by what they are made from** (`shareStore`, `useSharedTileStore`): a name says
what a store's tiles are made from, and every user of the name gets the same store, made by the
first and disposed with the last; it is added as any other, so its tiles count in the budget and
it is flushed in the World's frame, and a reader finds it by name. A `GeoTileLayer`'s is
`field:<size>:<format>:<key>`, its source's `key` saying what its texels are made from
(`GeoPolygons`': its polygons, hashed). Outside a `World` the user makes a store of its own, and
flushes it.

### Generators and workers

The tiles are built by the `dataTile` and `dataTileMeshes` generators (keys in
`scenery-defs.ts`, `generateDataTile` and `generateDataTileMeshes` in `generators`), which the
nearest `GeneratorsProvider` answers. A host can nest a second provider around the `World`'s
relief and the `Scenery`, on a worker of its own, so tiles never wait behind a column's build;
it may hold a pool of workers ([generators.md](../generators.md#several-workers)), each call
sent to the least busy. The stories do it with `SceneryGenerators`
(`storybook/decorators/scenery-generators.tsx`). Each worker holds a reader per relief that
prepares its layers once (their spacing, edge distance and detail) and keeps the blocks it read.

---

## 6. Choosing

Two choices by the same rules (`DataTileChoiceRules`: `pixelError` 2, `cellPixels` 4,
`maxDepth` 20, `slots`) and the same judgement of a tile (`dataTileQuadtreeInfo`): a final tile
never splits, its error drawn by its meshes; another splits once its finest mesh's error shows
more than `pixelError` at its nearest point, or its cells span more than `cellPixels` there. The
two are kept apart: the cells hold the shading, the error where the ground is drawn.

### What to load, on the companion

`DataTileFrame` (`data-tile-frame.ts`), run as `dataTileFrameTask` on the companion worker (among
`LIBRARY_COMPANION_TASKS`; without one it runs on the main thread, [companion.md](./companion.md)).
It knows the tiles in by their `DataTileInfo` alone (`final`, `cell`, `min`, `max`, `bytes`, the
meshes' errors), told as they come and go, and answers what to keep in and what to load:

- the tiles the view draws once all are in (with `fill`), and the level fetched ahead
  (`prefetch`);
- the tiles under the pinned squares (`pinned`, what is placed on the ground) down to the final
  ones, whatever the view, the first missing on each path wanted ahead of the view's;
- over the ground handed out (`grounds`), the meshes to `DATA_TILE_GROUND_PIXEL_ERROR` (half a
  pixel), whatever else is asked (`finer`);
- from the first step whose squares, once their own tiles are in, fit the slots, and within the
  budget (`fitTileBudget`, `tile-budget.ts`): each step of `DATA_TILE_ERROR_STEPS` (1, 1.5, 2.25,
  3.375) takes `pixelError` and `cellPixels` that much larger, nothing fetched ahead past the
  first, and past the last what is asked for is trimmed to the room — the pinned first. The base
  level is held outside the budget (`keptDepth`). `step` tells the step taken.

It is chosen for a view wider than the camera's (`ReliefChoiceGate`, `RELIEF_CHOICE_MARGIN`)
and again once the camera has moved halfway out of it, or the tiles in or the settings change
(tiles coming in at most every `RELIEF_CHOICE_ARRIVALS_MS`, 100 ms): orbiting does not choose
every frame, and the frame's latency delays loading only. A new store starts it over (its `init`
anew).

### What to draw, on the main thread

`DataTileSelection` (`data-tile-selection.ts`), the camera's selection of the relief's store
(`RELIEF_TILES_MAIN`), takes the companion's answer to the store and chooses what to draw with
`DataTileDrawing` (`data-tile-draws.ts`) from the tiles in with their meshes, by the same rules:

- each square chosen is drawn from the finest tile in over it: its own, or the deepest ancestor
  in (a fill), so nothing is drawn coarser than the tiles in allow and nothing waits on a worker;
- each with the coarsest of its tile's meshes within `pixelError` at its distance (half a pixel
  on the ground handed out);
- a step coarser (`DATA_TILE_ERROR_STEPS`) while it would draw from more tiles than `draws`
  (`dataTilesDrawnFrom`: its squares' own tiles and the ancestors its fills are drawn from), never
  with holes; `drawStep` tells the step taken;
- nothing before the base level is in.

It chooses again whenever the camera's view, the screen, the reach, the tiles in, the rules, the
globe, the ground handed out or where the overview starts change (`DataTilesView`'s `drawnFor`),
else only its swaps move on. A tile's verdict as last chosen (`DataTileDrawing.judge`: its
finest mesh's error and its cells on screen against their limits, at the step taken and over the
ground handed out) is in its account ([Debug](#debug)).

**The reach** is past the horizon of what hides the ground beyond it — the sea where it is water,
else the deepest ground drawn (a dry sea's seabed is seen far past the sea's horizon) — plus the
highest ground's own, out to the far plane; past it under a `Scenery`, the overview's
([8](#8-past-a-short-far-plane-the-overview)).

### Pins and grounds

- **Pins:** what is placed with the relief's sampler pins squares of world X/Z (`ReliefPins`),
  laid on the tiles' squares (`geoSquareOver`) and handed to the selection
  (`DataTileSelection.pin`), which sends them to the companion's frame (`pinned`).
- **Grounds:** a stage asks for ground over each occupant's bounds. There the tiles are chosen to
  half a pixel, on the companion and in the drawing, and what is drawn is held still: each square
  touching it drawn as its mesh is, no morph toward the coarser mesh, no swap
  (`DataTileSelection.setGrounds`). Its cells are judged as anywhere: the ground tightens the
  meshes, not the shading.

---

## 7. Drawing the relief

`DataTilesView` (`components/Scenery/data-tiles-view.ts`) drives the selection in the relief's
unit of the `World`'s tiles (`relief/main`): it chooses (`select`), then lays out and draws what
it chose (`read`), all in one batched draw.

### The batch

- **One `BatchedMesh`** (`DataTileBatch`, `data-tile-batch.ts`): a geometry per tile and mesh
  (`dataTileLevelGeometry`: the mesh's triangles over the tile's vertices, with a skirt vertex
  under each border vertex), and per fill (below); each kept while drawn. Per vertex its
  `height`, `coarser`, its swap's `start` and what it is (`skirt`: 0 inside, 5 on the border, 1 +
  a side a skirt's).
- **A row per draw** in `uDataDraws`, 6 texels (`DATA_DRAW_TEXELS`, read by
  `data-tile-mesh-vertex.glsl`): the tile's west and east longitude, north, middle and south
  latitude on the conformal sphere; its slot, depth (+ 0.5 when final) and cell; the morph's
  distances, the first vertex its mesh adds and the swap's blend; (texel 3 unused); the most its
  triangles may lie off the data (`vReliefDataError`); and its skirts' depths, west, east, north
  and south.
- **The tiles' data** in the store's slots for this renderer (`SceneryReliefTileTextures`): the
  heights, normals and layers each pixel is shaded from, read per pixel as the relief's
  fragment shaders always have (`relief-tiles.glsl`).
- **Draw lists** (`DataTileDrawList`): `BatchedMesh`es over the batch's geometry whose draws read
  the batch's own rows through an indirect texture: the see-through regions' draws, and a draped
  layer's ([layers.md](./layers.md#on-the-relief-drape)).
- **The vertex shader** (`data-tile-mesh-vertex.glsl`, the height in `data-tile-height.glsl`'s
  `dataTileVertexHeight`, shared with the drape) places each vertex on the globe by its latitude
  and longitude, its height along up there. The materials are the relief's
  (`createSceneryReliefTileMaterial`, `relief-fragment.glsl`; without a `Scenery`
  `createReliefTilePlainMaterial`, `relief-plain-fragment.glsl`), with the materials from below,
  the see-through ones and the wireframe made from them.

### Morphs and swaps

- **Between a tile's meshes:** the vertices a mesh adds blend toward the coarser mesh's surface by
  distance, so the switch to the coarser mesh comes when the two nearly agree.
- **A finer tile in** is drawn at once: its square's vertices start from the coarser surface drawn
  there before (`DataTileSelection.startHeights`, read exactly from that mesh's triangles,
  `dataTileMeshLocator`) and move to their own over `transition` (`DATA_TILE_TRANSITION`, 150 ms;
  0 swaps at once). Its shading is its own at once, so the coast never sweeps between two tiles'.
- A merge, a fill and new ground are drawn as they are at once. Over the ground handed out
  nothing morphs or swaps.
- **The border is still:** a vertex on a tile's side (a fill's square's) is drawn at its own
  height always, no morph, no swap. Neighbours at the same depth drawn with the same mesh meet
  exactly whatever their distances and swaps, and the cracks left between meshes or depths stay
  still, within the meshes' errors. What it costs: where a finer mesh adds points along a side,
  they show at once at their own height, a step of up to the coarser mesh's error there; during
  a swap the triangles touching the border stretch between it and the inside moving in.

### Fills

A square drawn from an ancestor is its own geometry: the ancestor's mesh cut to the square
(`dataTileMeshClip`: a vertex where a triangle's edge crosses a side, one at each corner on the
triangle holding it, each made once), with skirts on all four of the square's sides
(`dataTileFillGeometry`), made once per tile, mesh and square and kept in the batch. A fill has
no morph and never swaps.

### Skirts

Each draw hangs a wall below each side, as deep as the widest crack to what is drawn across it
can be (`dataTileSkirts`, `data-tile-skirts.ts`), found each draw: the square at the same depth,
else the drawn square holding it, else the drawn squares inside it along the side. The depth is
its reach — its mesh's error, plus its tile's `smoothing` where the side lies inside its tile (a
fill) — plus the other draw's reach, plus the finer one's `edgeDetail` at their levels apart
(past 7 levels, the last level's), plus a metre. With nothing drawn across, its own reach.

A skirt vertex is its twin on the border hung its side's depth below it (from below the ground,
raised above it). Every varying is its twin's but how far below its edge it lies (`vReliefSkirt`):
a skirt is shaded as its edge, so one under a pixel tall reads the edge, not a point extrapolated
past it (4× MSAA shades a sliver at the pixel's centre outside it), and the sea's tests take it
where it lies: a skirt's point under the sea's level is seabed there, behind the sea.

⚠️ **Its depth is no nearer than its edge's** (`reliefSkirtDepth`, 2026-12-29), from above, where it
hangs behind the edge, and from below, where it stands up behind it. Its depth is the one value that is not
its edge's, and with MSAA a skirt far thinner than a pixel is drawn at the pixel's centre, off it: the
depth, extrapolated along its steep side, came out in front of the sea, and the seabed showed in dots along
every tile's border far off. An old leak, plain to see only once the seabed kept its full colour under a sea with
`tintBy` `'surface'` (2026-12-28; before, it darkened itself with its depth). Measured at 1630 × 1264, stray
pixels on the open sea from 180 km up: 333, none after, with either `tintBy` and either `interpolation`; the
cracks the skirts cover are covered as before. From below, where a skirt has the lid's own colour, up to 173
pixels of skirt too many at 400 km down were gone with nothing else changed. Tried and left: the depth
read inside the triangle (`centroid`), 19 strays left.

⚠️ No automated test sees this. To check it, count pixels unlike those about them on the open sea with
`skirts` on and off (the two should agree), and from below with `skirts` `'highlight'`. `skirts`
false collapses them onto their edges (the cracks seen), `'highlight'` paints them magenta, as
`debug` `'tiles'` does.

See-through ground has none (`RELIEF_SEE_THROUGH`, 2026-12-28). Drawn without depth writes, a skirt
showed through the ground in front of it: a light line along every tile's edge, a grid over the
field. What is left are the cracks, a pixel wide and dotted, darker where the subsurface shows,
along the stretches where neighbours differ in mesh or depth.

### See-through, the occupants' outlines and cut

- **See-through:** below the seabed's opacity of 1 (the sea's, or `fieldOpacity`), the draws over
  the see-through regions — the stage's area (the `World`'s `boundary`) and each field loaded in
  the `World`, each of its own shape in its own frame, up to `SCENERY_RELIEF_MAX_REGIONS` (8), the
  nearest the camera — are drawn again with see-through materials
  (`createSceneryReliefTileSeeThroughMaterial`, OIT-wired as the stage's see-through seabed), from
  above and from below, as `DataTileDrawList`s, keeping only what lies inside them
  (`reliefTileInRegion`); the batch's own draw leaves them out (`RELIEF_STAGE_AROUND`). The
  regions are placed where they lie each frame (`DataTilesView.setRegions`). Without a `Scenery`,
  below an `opacity` of 1 every draw is see-through (`RELIEF_SEE_THROUGH_ALL`, one draw).
- **The occupants' cuts:** the relief cuts itself with an occupant's `cut` (its section plane and
  fence, bound with `applyFenceField` as every fence-cut material is), but only inside that
  occupant's `outline` and only with its `keepBed` off (one occupant at most; past one the stage
  warns and the first cuts it). Each occupant's outline is a signed distance field
  (`polygonDistanceField`, 256 texels a side), a square of one float texture
  (`SceneryReliefOccupantFields`, up to 4), read with `texelFetch`: every outline keeps the
  cutaway off the ground over it (the cutaway takes the water, not the ground); the cutting
  occupant's says where its cut applies. The cut is tested where the ground lies flat
  (`vReliefFlat`: the height without the curve's drop), the frame the occupant's cut and the
  column are in; while it opens, the subsurface shows through it from above (`voidOpenings`).

### The Earth's curve, and what lies on it

The sky draws the Earth as a fixed globe (world.md
[step 2](./world.md#9-step-2-in-detail-the-sky-on-a-fixed-globe)): a sphere fixed below the
scene, its cap over the stage's disc cut flat. The relief's vertices are placed on it by their
latitudes and longitudes, their height along up there. Nothing is measured from the camera but
the horizon, so the relief and the sea hold still against each other as the camera moves.

- **What is drawn flat goes onto the globe, rigidly.** `SceneryAnchor` (inside the `Scenery`)
  and `SceneryStageOccupant.anchor` (a group outside it, such as the field's `UtmArea`) place it
  where the globe has its point, turned to the up there (`placeOnGlobe`). Over the disc that
  moves nothing, so a field never moves; across what is placed the plane and the globe part by
  `d² / 2R`, about 5 m at 8 km from its point. `UtmPosition` and `Wgs84Position` place flat
  ([world.md, For a host](./world.md#for-a-host)).

#### Land past the horizon stays behind

Where the triangles miss the curved sea, the relief would bring land in front of the sea it
should clear. Where the tile holds the point the view meets the sea and it is land, the land
stands in front of the sea. Otherwise land met within two of its cells of the sea stands for
that point (over the tile's own water too: looking almost level, the view meets the water just
off a coast whose triangles dip under the sea just past it); farther, it lies past the horizon,
reached only under the sea where coarse triangles sag, and the sea is met over open water well
in front. Land past the horizon is discarded rather than left for the stage's sea to hide by
depth: the stage leaves a few pixels at the horizon to the background, and claims nothing far off
or from space. A test by the horizon's distance (the camera's and the land's, √(2Rh) each) pulls
low land far off to where its view meets the sea, under the nearer shore, and draws it over that
shore: not used.

#### The coast's ties with the sea

The stage's sea writes its exact depth, the relief its triangles', and at the coast the two lie
within what the depth buffer tells apart (a logarithmic one some 1e-6 of the distance): they
fight, the coast speckling as the view moves. Two rules settle them, both writing only a pixel's
depth, never where it is drawn nor its colour (`relief-fragment.glsl`):

- **Land met in front of the sea, however near, comes in front of it**: its depth is taken
  1e-5 of the distance nearer (`RELIEF_DEPTH_TIE`).
  ⚠️ Only where the view meets the sea. One that misses it is told where it passes nearest the
  globe's centre instead (`globeReach`, a second value says it missed): 0 for a view looking up.
  Until 2026-12-29 the rule took that for the sea, so land over the horizon was written at the
  camera: from low over land, with the ground under the camera, a near hill and a far one all in
  one tile, the two hills had one depth and the far one showed through in patches, by the order of
  the triangles. A miss is now a sea infinitely far off, for every rule that asks.
- **Seabed met in front of the sea, or behind it by less than 1e-4 of the distance, lies
  behind it**: its depth is taken as the point 1e-4 behind where the view meets the sea. Along
  the view that is water shallower than some 1e-4 of the camera's height: 15 m from 150 km up,
  1 m from 10 km, 10 cm from 1 km. ⚠️ Anything drawn after the relief that lies between the
  seabed and that depth — buried less than 1e-4 of the distance under shallow seabed, say a
  wellbore's top — shows through the seabed there.
- Both need a depth buffer that tells apart less than 1e-5 of the distance: a logarithmic one,
  or a reversed one drawn into a float depth texture. A linear one, or a reversed one with the
  canvas's fixed-point buffer, ties them: [architecture.md, Depth buffers](./depth-buffers.md).
- Both need the relief to meet the sea where the stage's sea does: each takes its view ray from
  the pixel's place on the screen (`sceneryViewRay`, scenery.glsl, its uniforms set for every
  draw by `SceneryMaterial.prepareDraw`), not from its drawn point less the camera, which 240 km
  from the scene's origin parted from the stage's by 1e-4 rad.

The sea covers only what both put under it: ground the data puts under the sea whose triangle
stands more than a metre over it, or that the view meets before any sea, is drawn as dry ground
at the water's edge (relief.md, "Colour and contours").

### The ground under the camera, and from below

- **The ground under the camera:** read each frame as it is drawn there (`DataTilesView.heightUnder`,
  `DataTileSelection.drawnAt`), the camera site's ground probe
  ([camera.md](./camera.md#where-the-camera-is)), not from the data: a wide triangle's far corners blend
  toward the coarser mesh however near the camera is to its middle, so a flat seabed was drawn 0.2-0.5 m
  under its data 19 cm over the camera, which then saw through the gap from below. It is taken lower by
  the near plane's reach (`nearPlaneReach`), which would cut the ground away over a camera any closer
  under it; in that strip the water is seen without its seabed. What lies in the water is told the same
  (`WaterBody.cameraAboveBed`).
  Below the sea it is the sky's `seaGround` wherever no occupant's seabed is under the camera,
  at whatever depth: the sky knows the camera is under the ground anywhere the relief has data,
  and the lighting, the water and the subsurface follow. Over the ground in a trench, below the
  sea's own seabed, the camera is in the water (`SceneryMaterial.seaTrench`); in the ground above
  the sea's own seabed, in rock (`seaBuried`).
- **From below:** under the ground the relief is the subsurface's lid. The same draws are drawn
  with a second material instead (`createSceneryReliefTileFromBelowMaterial`,
  `RELIEF_FROM_BELOW`): their back faces alone, shaded as the lid the background draws
  (`sceneryVoidCeiling`), raked by a level light by the way they face (`sceneryVoidLidRake`), so
  the ground's shape shows and, level, the two lids meet in one colour. Nothing above the lid is
  drawn from there. The frame shows one material or the other.

#### Below the horizon

Ground met below the camera's level from under the ground is the lid sloping down, or the globe
curving it away. On the globe the background's lid goes on below the horizon, curving down all
round (`sceneryVoidLidCurves`), in the same shading as the relief's, so the relief draws all of its
own. ⚠️ It must not leave out ground by where it lies against the camera's level. A rule that left
out ground higher than the camera met below its level (`159d6e00`, when the background was black
there) cut a dashed slit along the camera's level, a pixel or two tall, wherever the lid slopes down
through it: fixed on 2026-11-27 by keeping the rule to where the lid curved, back on 2026-12-09 as it
came to curve everywhere, and removed on 2026-12-29. On a flat world the background is black there, and all of it
recedes into the black by its distance (`sceneryVoidLidNear`), eased in over three pixels under
the horizon so the horizon shows no step. The debug tint (amber relief, red background) shows the
line, and `debug` the tiles from below too.

- **From in the water:** land seen from in the water is seen through it, as the seabed is:
  fogged over the stretch of the view under the sea's surface, without the graticule (the sea's
  surface draws it).

### Debug

- **`debug`** (`tileDebug` in the story): `'tiles'` tints each tile by its depth and outlines it,
  in red where it is final (the flag rides on its depth in the draw's row, + 0.5); `'layers'`
  colours each node by the layer that gave it (grey for the base). Recompiles the materials.
- **A tile's account:** with `debug`, Alt+click logs the square drawn under the pointer (where
  the pointer's ray meets the ground as drawn, `dataTileUnder` on `rayGroundDistance`;
  `dataTileAccount`): what is drawn over it (its own tile or a fill, the mesh, its morph, a swap
  under way), its data (final, spacing, cells, heights, its meshes' errors and triangles), each
  layer under it as read, its parent's and children's state, and the verdict
  (`DataTileDrawing.judge`); its summary in `onStats` (`picked`).
- **`wireframe`** (`tileWireframe`): the triangles as lines over the ground
  (`createReliefTileWireframeMaterial`, `relief-wireframe-fragment.glsl`), on the same vertex
  shader, so they lie on the triangles as drawn; from above the ground only. Under the sea the
  relief writes the water's depth over its seabed: turn the sea off to see the seabed's lines.
- **`skirts`:** above.
- **`onStats`** (`DataTilesStats`, `tileStats`): the squares drawn and filled, the triangles, the
  deepest tile, the swaps under way; the tiles in and their bytes, the budget held
  (`budgetBytes` of `budgetOf`), loading, the base level's tiles back (`base` of `baseOf`); the
  tiles drawn from (`drawnFrom` of `drawsOf`) and the overview's; the companion's run and the
  choice's and frame's time on the main thread; the steps taken (`step`, `drawStep`); draws left
  out for want of a slot (`slotless`, 0 while the limits hold); the tile last clicked.

---

## 8. Past a short far plane: the overview

The tiles, and the stage's sea and seabed, reach the camera's far plane. Where the far plane
falls short of the horizon, under a `Scenery`, an overview draws the ground on past it, flat on
the curved sea, from the same choice as the meshes (`scenery-relief-overview.ts`,
`SceneryStageReliefOverview`):

- **Chosen with the meshes.** While ground in view lies past the far plane, the drawing and the
  companion choose out to the horizon with the far plane left out of the culling
  (`frustumPastFar`; `DataTileDrawView.overview`, `DataTileFrameInput.pastFar`), by the tiles'
  own rules. A square whose nearest point lies past the far plane is not drawn as a mesh; those
  reaching past where the overview starts are listed for it (`DataTileDrawing.overview`). Squares
  across the far plane are both, so the two meet without easing. Its tiles take slots and count
  against `draws` as the meshes' do.
- **With a slack** (`RELIEF_OVERVIEW_SLACK`, 5 % of the far plane: `overview.slack`): squares are
  drawn out to that far past the far plane, and listed from that short of where the overview
  starts, and what is drawn is chosen again once the camera has moved half of it, beside the
  gate's own rules. The hand-over lies at a fixed distance, but the gate moves on by a share of the
  camera's height: from 4 890 km over a far plane at 5 000 km, 170 km nearer (under its margin)
  took the ground inside the far plane from about 1 060 to 1 660 km out from under it, the ring not drawn and
  the overview leaving it to the tiles: holes to the background sea, and draped layers gone where the
  overview drew instead, until a tile came in (2026-12-16). Drawn on both sides, the tiles and the
  overview each still leave the other its side per pixel.
- **Read per pixel through an index** (`SceneryReliefAtlas`, `relief-atlas.glsl`): the listed
  squares' tiles, in their slots, by `buildHeightFieldIndex` over the region they cover in
  `geoTileSquare`'s coordinates (longitude east, latitude south), built again only when they or
  their slots change. Its entries are as wide as its narrowest tile, at most
  `RELIEF_OVERVIEW_MAX_ENTRIES` (512) along a side — 4 MB — so over a region too wide for its
  finest tiles each is drawn from its ancestor (`reliefOverviewRegion`, `dataTileOverviewTiles`).
  The entries lie on the tiles' grid, aligned to the narrowest tile, not to the coordinates'
  origin.
- **Drawn on a fullscreen layer just inside the far plane** (`createSceneryReliefFarMaterial`,
  `RELIEF_FAR` in `relief-fragment.glsl`; one step of the depth buffer inside it,
  `sceneryReliefFarStep`), after the meshes and before the sky's layers, so it shades only where
  no mesh is drawn and the sky's layers only where it is not. Merged and looked as the tiles: the
  height bilinear between a tile's nodes, the look of the layer that gave the nearest node, the
  normal's samples a footprint apart, no finer than the tile's cell, and finer than a cell the
  tiles' contour gradient and normals (`reliefAtlasNormal`). Where no tile is in, it is not drawn.
- **The handover** is where the view meets the deepest ground drawn or indexed past the reach
  (`reliefOverviewFrom`, `uReliefLowest`), a little short of where it meets the sea, no nearer
  than a share of the reach (`RELIEF_OVERVIEW_HANDOVER_MIN`: 0.8 under water, which hides what
  lies between; `RELIEF_OVERVIEW_HANDOVER_MIN_DRY`, 0.25, over a dry sea). Started where the view
  meets the sea's level, a ring of the background's own flat seabed showed between the two.
- **Compiled in the background** after the sky's own programs, so it is ready before the far
  ground first comes into view; `GeoRelief`'s `onProgress` reports it (`shaders`).
- Without a `Scenery` there is no overview: the relief ends at the far plane.

---

## 9. What reads the ground

Three answers ([tiles-redesign.md, The answers](./tiles-redesign.md#the-answers)): the base
level's, which never changes once in; the data's, from the finest tile in over a point, which
changes as tiles come and go; and the drawn ground's, from the triangle drawn over a point, which
changes with the drawing's choices and swaps.

### Heights: the data answer

`WorldReliefHeights` (`components/World/world-relief-heights.ts`), from the `World`'s relief store:
`heightAt` (the finest tile in over a point), `rangeAt` (over a key, its own tile's or its
nearest ancestor's in: its lowest and highest), `highest`, a version and a subscription. Null
where no tile is in, and everywhere without a store (a `Scenery` outside a `World`). Read by the
sea's depth under what floats, `useReliefCeiling` (labels lifted over land), `CameraNavigation`,
`GeoSymbols` on the ground (within the mesh's error of the drawn ground) and a `GeoTileLayer`'s
bounds.

### Drawn points

What must meet the ground as drawn, through its morphs and swaps:

- **On the CPU** (`DataTileSelection`): `locate(longitude, latitude)` gives the square drawn over
  a point, its tile and mesh and the triangle over it (`dataTileMeshTriangles`, a few triangles
  per bucket); `drawnAt(longitude, latitude, eye, globe)` its height `from`, `to` and `current`:
  where the point's vertical meets the flat triangle, its vertices placed as the vertex shader
  places them (`dataTileVertexOffset`). Meeting the plane, not weighting heights: on the sphere
  the vertices' ups part, and weighted heights were centimetres off on steep triangles.
- **On the GPU** (`DataTileDrawnPoints`, `sdk/tiles/data-tile-drawn-points.ts`): points placed
  by a reader, each its triangle in a texture (four texels: where each vertex lies, its own and
  coarser height, the start heights, its group), a group per square drawn under any point (its
  morph distances and its swap's blend, written each frame). Points are found again only where
  their square went or is drawn from another tile or mesh. `data-tile-drawn.glsl`'s
  `dataTileDrawnHeight` places the three vertices as the relief does and meets them with the
  point's vertical.
- **`GeoTubes`** lie on them: a point a node. The free spans are lifted, and the nodes no square
  holds are grounded on the data answer.
- Its limit: the triangle is found on the grid in degrees, and a flat triangle's interior curves
  against it on the globe by about R·Δλ·Δχ·tan χ / 4: under a millimetre for 100 m triangles,
  centimetres for kilometre ones.

### The sampler

Anything put on the ground — a pipeline, a facility, a marker under the pointer — asks the
ground's height. Inside a column that is the zone stack's `SurfaceSampler`
(`useSurfacePlacement`, `sampleSurfaceFootprint`, `Pipeline`, `SeabedFacility` read it); the
relief's sampler answers everywhere and agrees with the stack's inside the field.

```ts
// The same shape as `SurfaceSampler`, so its consumers work unchanged.
type ReliefSampler = SurfaceSampler & {
  /** the cell of the tile that answered, metres: how fine the answer is */
  cellAt(x: number, z: number): number | null;
  /** keep the finest tiles under these squares in, whatever the view; returns a release */
  pin(squares: [minX: number, minZ: number, maxX: number, maxZ: number][]): () => void;
};
```

- **Handed out:** `GeoRelief`'s `onSampler` (null once gone), made by
  `createDataTileReliefSampler` (`scenery-relief-sampler.ts`): from the finest tile in with its
  meshes at a point, on its finest mesh's triangles, at world X/Z on the level plane, heights
  from the globe's sea `level` along up, the Earth's curve left out (as a `HeightFieldClip`'s).
  Close up that is the mesh drawn, within its finest mesh's error of the data where the tile holds
  all there is; farther off the mesh drawn lies within `pixelError` of it. `surfaces` is
  `['relief']`; `solidAt` is below the relief. No context of its own: the host hands it on through
  `SurfaceSamplerContext`, which `useSurfacePlacement`, `LevelledBase` and `Pipeline` read, and to
  a `ZoneStack` on the relief (`reliefSampler`): the stack's own context then answers its sea bed
  from the relief wherever the column holds it (`createReliefTopSampler`), as the column's cap
  lies hidden `margin` above the ground.
- **Pins, then settling.** An object settled on the drawn surface would bob as the view moves,
  so a placement pins the finest tiles under its footprint ([Pins and grounds](#pins-and-grounds))
  and settles once they are in: `pin` is on `SurfaceSampler` itself, optional, so
  `useSurfacePlacement` pins its footprint, `LevelledBase` its bounds, `Pipeline` a square at
  every `spacing`. A tile coming in with its meshes under a pin makes the sampler anew, once a
  frame: the signal to settle again.
- **Long routes** — a pipeline to shore crosses hundreds of tiles — ask the worker instead:
  `sampleReliefSource(store, source, points)` ([Sampling the same ground elsewhere](#sampling-the-same-ground-elsewhere)),
  the same merge at full detail, one call for the whole route, nothing pinned.
- **The curve.** `SceneryAnchor` places field-sized content rigidly. Something long, outside the
  field, must be placed on the globe per vertex as the relief is, or it floats off it from afar:
  `applyGlobe(material, globe)` puts the sdk's `globe.glsl` into any stock material, each vertex
  placed after three's `project_vertex`, so log depth, lighting and OIT all see the globe. For
  content outside any anchor; under one it would be placed twice. GPU picking still picks the
  flat position.

### The ground handed to occupants: a HeightFieldClip

The relief as drawn, for anything that must meet it exactly, handed out through each occupant's
`onGround`. `HeightFieldClip` (`sdk/materials/height-field-clip.ts`) is a generic sdk type, not
a relief one, so what consumes it (the zone) knows nothing of the relief:

- **What it is:** `uniforms` for the GLSL that reads it (`shaderLib/height-field-clip.glsl`:
  `heightFieldGroundAt(xz, out ground)`, and `heightFieldClipped(p)`, whether a point stands
  above it; below the lowest ground in the region nothing is read: one compare for most of a
  column), `heightAt(x, z)` on the CPU, and `margin`, the most the ground as drawn
  strays from its data over the region. `createHeightFieldClipBinding()` gives uniforms that
  read whichever clip is `set`, or clip nothing: materials compiled once follow the clip as it
  comes, goes and changes.
- **What the relief hands out** (`DataTileGround`, `components/Scenery/data-tile-ground.ts`), one
  per occupant over its outline's bounds, where the ground is held still
  ([Pins and grounds](#pins-and-grounds)): each square drawn there baked as drawn — its mesh (a
  fill's, its ancestor's) at the square's 129 × 129 grid nodes, each triangle filling the nodes it
  holds (`bakeDataTileGround`), a layer of a texture of its own, kept per tile, mesh and square,
  and kept once no longer used, for when it is again, until a layer is needed and none is free
  (the one used longest ago goes first) — indexed (`buildHeightFieldIndex`, entries as wide as the
  narrowest square and aligned to it) in `geoTileSquare`'s coordinates scaled to metres about
  the region's middle, which its warp (`geoWarp`, `heightClipWarp`) takes world X/Z to; where none
  is drawn (out of view: a face in view may stand over ground that is not), the finest tile in,
  at the finest of its meshes baked over its own square (the one it was drawn with as it left
  the view: turning, nothing is baked for what leaves it), else at its finest. Exact at the
  grid's nodes; between them off only where an edge of the mesh crosses a cell. Baked on the main
  thread, as the drawn ground changes over the region. Live while the stage's ground is drawn and
  the relief shown (`groundLive`).

### Draped layers

A `GeoTileLayer` with `drape` draws the relief's own draws again (`GeoTileDataMirror`, a
`DataTileDrawList` over the batch, its draw lists set by the layer): each of the layer's tiles is
split over the relief's squares drawn under it (`tilesUnder`), each part one draw of the relief
draw's triangles, reading its row for where every vertex lies (`dataTileVertexHeight`) and the
layer tile across it (`geoTileAcross`), the rest of the relief draw discarded. Where no relief
draw is under it, flat. Without a floor, and not revealed, it is drawn into the relief's
screen-space overlay, which the relief composites where the depths are its own (`DrapeOverlay`).
See [layers.md](./layers.md#on-the-relief-drape).

### Contour labels

Found on the data tiles drawn whole over their own squares (a fill is not labelled), from their
data's heights (`GeoReliefContourLabels`, `labelTile`), and drawn by `ContourLabels`: see
[relief.md, Contour labels](./relief.md#contour-labels).

### Ground maps

The `Scenery`'s ground maps (`SceneryGround`, `scenery-ground.ts`, `ground-terrain.glsl`) — the
Earth's cube map, some 20 km a texel; NEAR, some 600 m, out to 100 km; FINE, some 76 m, out to
15 km — which the sea's depth and shoaling, the background's seabed past the stage and the
clouds' terrain read, are drawn from the relief store's tiles in their slots: each map through an
index of its squares, the finest tile in at or above each (`geoTileCoverIndex`, `tile-cover.ts`),
each texel's height bilinear from that tile's heights. The Earth's map from the base level, once
it is in; NEAR from tiles to depth 8, FINE to depth 11. They load nothing of their own: out of
view that is coarser, until it turns. Short of slots, a map is drawn again the next frame. Until
a map is drawn (and without a relief store), its readers take the sea's `depth`.

NEAR and FINE are drawn anew once the camera's foot is a fifth of their reach off their middle
(20 km, 3 km). They hold about the camera, not their middle (`groundLevelHold`): FINE out to
12 km, easing out from 10 km, NEAR to 80 km from 68 km, all of it covered wherever within that
fifth the camera is, so a map drawn anew shows nothing. Until 2026-12-28 they held to their own
sides: as FINE moved, a strip along its edge changed from fine to coarse depths, or back, in one
frame, and the sea's tint over shallows popped (15 to 66 of some 3,000 fixed points of the sea
jumped 6/255 or more in that step, 1 in any other; since then 1 to 4).

### Maps

A `GeoMap` (and a `Minimap`) always draws from a store of the data tiles, with a selection of its
own (`TopDownTileSelection`, `top-down-tile-selection.ts`): its bounds and depth chosen top-down
(`selectGeoMapTiles`), from the tiles in whoever loaded them; what it lacks wanted with its
relief alone; its slots the store's in the map's own context (64 to 512, by its size).

- **In a `World` whose `GeoRelief` holds the same relief** (`reliefSourceKey`: the layers and the
  base), the World's store: its base level stands in until finer tiles come, and the map's wants
  go in a lane of their own, one at a time, so the main view never waits behind it for more than
  a load.
- **Elsewhere** (other layers, or outside a `World`), a store of the map's own, made by the map
  from the same `dataTile` generator: no base level, so it fills in from the roots; its wants in
  the first lane, two at a time; as many tiles kept as most of its slots hold. No `World` runs
  it: the map flushes it after each choice.

See [geo-map.md](./geo-map.md).

---

## 10. The bridge: relief to zone

The two components stay apart and the host connects them. The bridge comes in two parts,
because the zone needs them at different times:

- the **source** at BUILD time: plain data the host derives from the very props it gives the
  relief (`reliefSource`), so the column is built on the relief from the first render and never
  once without it first;
- the **clip** at DRAW time: the `HeightFieldClip` the stage hands out through the occupant's
  `onGround` once the relief is drawn.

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
/** Plain data: what a worker needs to sample the relief as the tiles merge it. */
type ReliefSource = ReliefTileSource & {
  /** scene Y of mean sea level: the sea's `level` */
  level: number;
  /** how far above the relief the column's top is built (see Seams) */
  margin?: number;
  /** a content key: the column is rebuilt when it changes */
  key: string;
};
```

`ReliefSource` is in the sdk (`geometries/relief-tiles.ts`): the tiles' source (`frame`,
`layers`, and `base`, the flat seabed's height where no layer has data) plus the sea's level,
the margin and the key. `reliefSource(relief, ocean, margin?)` (`components/Scenery`) derives it
from the relief's layers and the `<ScenerySea>`'s props with the sky's own defaults, keyed by its
content, so it may be built inline; `undefined` for no layers. `margin` defaults, in
`ZoneStack`, to its `maxError` (5 m by default; see [Seams](#seams)).

### The relief is the column's top

While `ZoneStack` has a `relief`:

- the sea bed keeps its own layer spec (its id, and its header, which still plans the common
  grid) and gains `reliefSource`: `stackColumnSpec` sets it on the column's sea bed while the
  column holds one, and adds the source's key to the column's, so the shared column cache keeps
  them apart. Every zone and the sea are built from that one column;
- the column's worker merges that layer onto the common grid with `sampleReliefSource` (in scene
  Y, `level + height + margin`), covered everywhere, instead of fetching and resampling it. A
  zone built on its own (no `boundary` or `cutSource`) keeps the surface, and the stack warns;
- everything after that is the column as ever: the depth order cuts away whatever units lie above
  the relief, the top unit reaches up to it, and the walls, sections, fences and water body are
  built against it as against any surface;
- that layer's cap is drawn only while the stage does not draw the ground over the column
  (`onStage.seabed`): until the relief is drawn, the zone's own top stands in for it;
- a stack drawing its own water tints its bed from the column's bed channel, which the `stackSea`
  generator hands back with the sea (`StackSeaResponse.bed`): on a relief column, the relief plus
  the margin;
- placing things on what is drawn reads the relief's sampler ([The sampler](#the-sampler)).

⚠️ **Vertical exaggeration.** A stack may carry one (`scale={[1, k, 1]}`); the relief does not.
With `k ≠ 1` the column's top would not reach the ground, and no clip can mend that, so the
stack warns and builds on its own seabed, as without a relief. The stack finds it from its
frame each frame: its own group is an identity, so its world matrix shows a scale on any group
above it.

### Seams

The column's top is built `margin` ABOVE the relief, and every wall, section and fence face
compiles `ZONE_HEIGHT_CLIP`: a pixel above the ground (`heightFieldClipped`) is discarded. A face therefore
ends exactly where the ground is drawn, whatever its tiles. For that the faces must reach the
drawn ground: a face stands off it only where the ground is drawn above the column's top, by no
more than the mesh's error, so over each occupant's region the tiles' meshes show no more than
half a pixel (`DATA_TILE_GROUND_PIXEL_ERROR`) and a gap is never seen. `margin` covers the
column's own tessellation. The stage and the stack share no number.

Every zone material compiles the clip while the column is on a relief: walls, caps, section and
fence faces, the peel patches, the inference overlay, their picking twins (so what is clipped
away is not picked) and OIT variants. Below the lowest ground the shader reads nothing. The
relief's own cut is per pixel, and so is the faces' clip, so the relief's cut edge and the top
of a section face are the same line.

### `onStage`

What the stage tells each occupant: `seabed` is "the relief draws the ground over you" (a relief
is set, drawn and compiled, and the sea has a seabed), and `seabedOpacity` and `water` what the
sea's seabed and water are there. A zone layer uses it for `drawCap` and `capOpacity`.
`SceneryStage.occupants` each have an `outline` (scene X/Z), `cut`, `keepBed`, `onStage`,
`onGround` and `anchor`. Every occupant is told `onStage`; each gets its own ground (`onGround`)
over its outline's bounds, which is also where the relief's meshes show half a pixel at most;
each anchor is placed about the middle of its outline.

### Relief off

No bridge: the column builds on its declared seabed and the zone draws that cap; the stage
draws its flat seabed; each occupant hands it nothing but its outline and cut.

---

## 11. Contracts and checks

**The contracts** (`tests/data-tile-contracts.test.ts`, heavy): a recorded session of camera
moves over the demo reliefs (`tests/relief-session.ts`) replayed against the real tiles, built
for real, with the companion's frame, the store and the drawing on simulated time
(`tests/data-tile-harness.ts`):

- **C1, settles to the choice:** held still, once nothing loads, every tile drawn in view is
  drawn as chosen: none the choice splits, none drawn from an ancestor while its own is in.
- **C2, whatever the way there:** what it settles to equals a fresh start at the same view.
- **C3, no holes on the move:** through a zoom or a flight, the ground within sight is covered.
- **C4, no ping-pong:** held still, no tile drawn, let go and drawn again.
- **C5, the saved views fit in together:** what each holds once settled fits the byte budget
  (the base level outside it), and jumping between them builds few tiles again (at most 2 % of
  those they hold).
- **C6, the base level first and for good:** every tile of it is asked for before any other, and
  none is ever let go.
- **C7, the finest in:** no square is ever drawn from an ancestor while a tile between the two
  is in.

It logs what choosing what to draw costs the main thread. `tests/data-tile-map.test.ts` (heavy)
runs the same session with a minimap beside the main view.

**The core's contracts** (`tests/tile-contracts.test.ts`): the quadtree's choice and the budget
with explicit inputs, a flat quadtree one root wide, tiles coming in in a seeded random order —
determinism, adequacy (no tile chosen shows its error over the limit), never empty, balance, and
the budget held every round and fitting the same inputs the same way.

**The rest** (heavy ones need the demo reliefs, `npm run generate-relief`):

| Test | What |
|--|--|
| `tests/data-tile.test.ts` (heavy) | meshes, borders, skirts and fills on real tiles: same-depth neighbours meet at every mesh; edges within each mesh's error of the data; the cracks to finer tiles closed by the skirts sized for them; fills cut to their squares; the border still through morphs and swaps; sides along a parallel; errors in space |
| `tests/data-tile-drawn.test.ts` (heavy) | the drawn answers against the triangles drawn, within 1 mm, at rest and through swaps, and the GPU's packing |
| `tests/scenery-relief-geo.test.ts` (heavy) | which geographic tiles can be seen (`geoTileInView`, `geoTileDistance`), and the clip's warp (`geoWarp`) |
| `tests/tiles.test.ts` | the quadtree's choice, and the skirts' sizing across each side, at a fill, across the antimeridian and past a pole |
| `tests/delatin.test.ts` | grids sharing a side meet at each error; a seeded lattice |
| `tests/relief-tiles.test.ts`, `tests/geo-relief-tiles.test.ts` | building a relief tile: layers, precedence, detail, edges, wrapping, slopes |
| `tests/data-tile-ground.test.ts`, `tests/geo-tile-data-mirror.test.ts`, `tests/world-relief-heights.test.ts` | the ground handed out, the drape's mirror, the data answer |

Run the heavy ones with `npm run test:heavy` when changing the tiles. What a pixel shows — where
the skirts meet the sea, the background, MSAA and the fragment shader's land and sea rules — no
test covers: check those in the browser (the `Earth` story; the seam audit, `window.videx3d.seamAudit`).

---

## 12. Later

- **The overview drawn from the meshes:** the data tiles' meshes themselves out to the horizon,
  squashed onto the far plane, instead of the flat overview. Untried: the ordering of
  overlapping far ground at one depth, what draws behind far mountains, and the slots.
- **A map of the relief's own:** one map per relief rather than WGS84 always: a relief outside a
  `World` could take UTM, say, for all its layers, each laid out in it once. In a `World` it stays
  WGS84, as the globe's tiles are.
- **The coast as data:** a water mask (or distance field) per tile from the finest data under
  it, read per pixel (tiles-redesign.md, design point 6). Today the coast is the data's heights
  read per pixel: it moves only as finer tiles come in.
- **Pipelines on the base level** with supports, once the relief data's levels hold the highest
  ground over each cell (an envelope); until then they lie on the drawn ground.
- **Each drawn point's heights once a frame** in a small pass, a texel a point, which the tubes
  read, rather than every ring vertex working out both nodes' heights: some 18 times less.
- **Overlays per relief tile for draped layers:** each drawn square's overlay texture, the draped
  layers rendered into it in their units' order before the relief draws, rather than each layer
  drawing the relief's triangles again. Gains, costs and the order to try it in:
  tiles-redesign.md, "Follow-ups (2026-12-14)". Regional surfaces as stores of their own once
  there is data for them.
- **Overlays on the sea's surface:** polygons drawn over the sea are lifted; waves higher than the
  lift show through close up (layers.md, "Later").
