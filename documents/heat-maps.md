# Heat maps: value layers

Two layers draw values over the Earth through a colour ramp, both built on `GeoTileLayer`:

- `GeoGridLayer`: values on a regular grid of longitude and latitude (a sediment thickness, a
  heat flow map, a porosity map).
- `GeoPointHeatMap`: values measured at scattered points (heat flow at wells), as a field
  (`mode: 'mean'`), or how densely the points lie (`'density'`).

Both lie on the relief by default (`drape`, `water: 'clear'`), or flat at a height, and need
neither a relief nor a `Scenery`. Code: `src/sdk/layers/geo-value-tiles.ts` (the tiles),
`src/components/Layers/geo-value-layer.ts` and `shaders/geo-value-sample.glsl` (the look). Story:
`Components/Geo layers/GeoHeatMap`; the relief debug story's `heatMap` control draws them as a
tile consumer.

## Data in the tiles, not colours

A tile holds two half floats a texel (`GeoValueTile`, format RG `f16`): the value, mapped to
0…1 over the data's range, times its weight, and the weight. The GPU filters both alike, and the
shader divides them: the ratio is the data interpolated (never its colours), and the weight says
how much data there is about the pixel. The value goes back to its units (`uGeoValueDecode`, the
data's range as the tiles were made) and through `colorRampAt` with the ramp's row, ends and
direction as uniforms (`colorRampVector`). So `colorRamp`, `rampMin`, `rampMax`, `reverseRamp`,
`opacity` and a point layer's `minWeight` change the look at once: no tile is made again.

- **Grid**: a texel's value is the grid's bilinear value between the four nodes about it, each
  weighted by its bilinear weight, nodes with none (NaN) and past the grid's edge left out. The
  weight is 1 inside the data and falls toward holes and edges; the layer fades out under half
  (about half a cell). `interpolate: false` reads the nearest node and filters nearest: blocks.
- **Points, `'mean'`**: each point weighs by a Gaussian `radius` metres wide (σ), 1 at the point,
  tapered by (1 − d²/R²)² to 0 at R = 5σ (`GEO_POINTS_REACH`), flat there too. The mean is a
  ratio: where every point's weight is small, a point's share of it fell from its own to nothing
  over a few kilometres along its reach. At 3σ that drew creases and ridges through the field (a
  site's value against its neighbours'), whatever the taper; a reference computed on the CPU from
  the raw points showed the same (2026-12-16). At 5σ its share there is about 1e-5. Far from every
  site the mean drifts to the nearest site's value: the method's own look with σ much smaller
  than the sites' spacing. For a smooth map, a larger `radius`, or a gridded product
  (`ghfdb-kriged`, below) on a `GeoGridLayer`. It fades out under `minWeight` (default 0.5).- **Points, `'density'`**: the weights summed (1 at a lone point) in the first part, 1 in the
  second. Its ramp runs from 0 to the densest point's density by default
  (`GeoValuePointIndex.densityMax`).

Half floats keep about 1/2000 of the data's range: values are normalised before they are
stored, so units of any size (metres, pascals) fit.

## Which tiles

- **Grid**: a tile covers the grid's box (a cell more all round, `geoGridCovers`); it is a leaf
  once its texels are at most half a cell (`geoGridLeaf`). Tiles are made on the main thread as
  they are first drawn: 66 × 66 bilinear samples, a fraction of a millisecond.
- **Points**: `GeoValuePointIndex` buckets them in cells of a degree, and finds (and keeps) each
  tile's points within reach. Tiles are made by the `geoValuePoints` generator
  (`generateGeoValuePoints`) where one is registered, else on the main thread; the cost is the
  tile's texels times its points.
- **Points' levels**: drawn from texels of at most σ/5 (`geoPointsMinDepth`, as the layer's
  `minDepth`) down to leaves of σ/10 (`geoPointsLeaf`). Where a tile meets a finer one their
  linear filtering differs; on the demo heat flow (σ 25 km), where opaque, by 4.3 mW/m² at
  texels of 0.78σ, 1.6 at 0.39σ, 0.3 at 0.2σ and 0.09 at 0.1σ — the first two showed as lines
  (2 % of the ramp). Zoomed far out over many points this floor means many tiles; a bicubic
  filter with a wider tile border would lift it (not done).

A grid's tiles coarser than its cells sample it rather than average it; no seam was seen on the
demo grid, but the same reasoning applies to a grid with sharp detail.

## Over low land

Draped on the relief, a heat map is drawn into the relief's overlay and composited by the relief
where its own depth is the overlay's, before the relief pulls low land in front of the sea
([layers.md](./layers.md#composited-by-the-relief-the-overlay)). So coasts and skerries are drawn
over as any land is. Until 2026-12-16 the layer was drawn against the relief's depth, copying
that rule (`GEO_TILE_LAND_TIE`) but never quite matching it: islands poked through a layer
covering land. `maxGround` keeps a marine layer off the land altogether.

## Contour lines

`contours` on either layer (`GeoValueContours`, the relief's `ReliefContours` but `seabed`):
lines over the values every `interval` of the value, in the data's units, a heavier one every
`major`-th, fading where they crowd, shaded as `colorMode` and `factor` say. `true` takes the
defaults, with `interval` a round step for about ten lines over the ramp's range
(`geoValueContourStep`: 10 over the heat flow's 30–110 mW/m², 1000 over the sediments' 0–10 km).
Every option is a uniform: nothing is made again as they change.

- **Drawn in the layer's own shader** (geo-value-sample.glsl, `contours.glsl`), on the value
  decoded per pixel. So they are part of its colour: they fade where it fades, mix over the relief
  at its `opacity`, go through the relief's overlay with it and are shaded with it
  (`GeoRelief`'s `drape.shade`). With them, the tiles' two parts are filtered in the shader at full
  precision: the hardware's bilinear weights have some 8 bits on many GPUs, so the value stepped
  within a texel and lines broke into dashes along the steps.
- **Labels** (`labels`, the relief's `ReliefContourLabels` options) are found as the relief's are
  (`ContourLabels`, `reliefContourLabelPoints`), on each tile the layer draws, from its texels'
  values (`geoValueTileNodes`), and none where it fades under `minWeight`. Draped they lie on the
  relief's ground (`WorldReliefHeights.heightAt`), tilted with its slope; flat, at `height`.
  Shown while the layer is, and below their own `maxHeight`.
- **The relief's own lines** can be drawn over the layers too (`GeoRelief`'s `drape.contours`): a
  second set, in metres. Keeping the two from clashing is the host's.
- **Cost** (the kriged heat flow at 350 km, 1600 × 1000, 2026-12-16): lines and labels within the
  noise of the GPU's frame (4.7–5.0 ms either way).

## Debug views

`debug` on either layer (`GeoValueDebug`): `'tiles'` each tile tinted by its depth, its edges
outlined; `'weight'` the weight, grey; `'data'` the values with no fade. The relief tiles debug
story has them as `heatMapDebug`.

## Demo data

`npm run generate-heat-data` (`scripts/generate-heat-data.js`) writes `public/data/heat/`, cropped
to 0–12°E, 54–64°N, and credits both sources in `NOTICE.md` there:

- `globsed-north-sea.bin`/`.json`: GlobSed v3 total sediment thickness (NOAA NCEI, CC0), 145 ×
  121 nodes at 5 arc-minutes, float32, NaN on land; streamed from NCEI's ESRI ASCII grid and left
  once past the crop. Its cells (about 9 km) are far coarser than the coast: draped, the stories keep
  it to the seabed (`maxGround` 0, a `GeoTileLayer` option), so coasts and skerries are the
  relief's. GlobSed's compilations meet in steps (2.5 to 4.5 km between neighbouring
  nodes in the central North Sea): the layer draws them as they are.
- `ghfdb-kriged.bin`/`.json`: the same database's heat flow kriged on a grid of half a degree\n  (Petrunin et al., GFZ Data Services, CC BY 4.0), 81 × 45 nodes over 10°W–30°E, 50–72°N, 14.6 KB:\n  a smooth map of land and sea alike, from the release's 5.5 MB CSV.\n- `ghfdb-north-sea.json`: heat flow at 346 sites of the Global Heat Flow Database, Release 2024
  (GFZ Data Services, CC BY 4.0), 11–142 mW/m², read from the release's table inside its zip.
