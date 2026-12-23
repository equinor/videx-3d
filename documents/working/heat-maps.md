# Heat maps: value layers

Two layers draw values over the Earth through a colour ramp, both built on `GeoTileLayer`:

- `GeoGridLayer`: values on a regular grid of longitude and latitude (a sediment thickness, a
  heat flow map, a porosity map).
- `GeoPointHeatMap`: values measured at scattered points (heat flow at wells), each place taking
  an `aggregate` of the points about it — their mean, a sum, their density, a percentile, the
  nearest one's — each point weighed by its `kernel`.

Both lie on the relief by default (`drape`, `water: 'clear'`), or flat at a height, and need
neither a relief nor a `Scenery`. Code: `src/sdk/layers/geo-value-tiles.ts` (the tiles),
`src/components/Layers/geo-value-layer.ts` and `shaders/geo-value-sample.glsl` (the look). Story:
`Components/Geo layers/GeoHeatMap`; the relief debug story's `heatMap` control draws them as a
tile consumer. On a map, their twins (`GeoMapGridLayer`, `GeoMapPointHeatMap`; see
[On a map](#on-a-map)).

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
- **Points, `'mean'`** (the default `aggregate`): each point weighs by a Gaussian `radius` metres wide (σ), 1 at the point,
  tapered by (1 − d²/R²)² to 0 at R = 5σ (`GEO_POINTS_REACH`), flat there too. The mean is a
  ratio: where every point's weight is small, a point's share of it fell from its own to nothing
  over a few kilometres along its reach. At 3σ that drew creases and ridges through the field (a
  site's value against its neighbours'), whatever the taper; a reference computed on the CPU from
  the raw points showed the same (2026-12-16). At 5σ its share there is about 1e-5. Far from every
  site the mean drifts to the nearest site's value: the method's own look with σ much smaller
  than the sites' spacing. For a smooth map, a larger `radius`, or a gridded product
  (`ghfdb-kriged`, below) on a `GeoGridLayer`. It fades out under `minWeight` (default 0.5).
- **Points, the kernel** (`kernel`): how a point's weight falls off, 1 at the point, each shape
  as wide as the Gaussian as drawn (the same variance along an axis: tapered to 5σ, 0.918σ), so
  a change of shape keeps the spread: `'gaussian'` (above, to 5σ), `'epanechnikov'` (1 − d²/h²,
  h = 2.25σ), `'triangular'` (1 − d/h, h = 2.37σ) and `'uniform'` (1 out to h = 1.84σ).
  `geoPointsReach` gives each one's reach, `geoPointsWeight` its weight.
- **Points, the aggregate** (`aggregate`), each the weights summed in the second part, which
  `minWeight` fades by:
  - `'mean'`: as above, the value times the weights summed in the first part.
  - `'sum'` and `'density'` hold the value itself in the first part (`geoPointsAbsolute`; the
    shader's `uGeoValueAbsolute`): a sum the values times their weights, summed (scaled by the
    greatest value alone, to fit half floats); a density the weights summed, 1 at a lone point.
    Their ramp runs by default from 0 (or a sum's least, below 0) to the greatest at a point
    (`GeoValuePointIndex.fieldRange`). Both filter linearly, as a mean does.
  - `'min'`, `'max'`, `'median'` and `'percentile'` (`percentile`, 0–100, the statistical way:
    the value with that share of the weight at or below it) rank the values of the points in
    the kernel's core — weighing at least e⁻² (`GEO_POINTS_CORE`), a Gaussian's 2σ — each at the
    middle of its own weight, linear between them. Farther, a point that barely counts would set
    a place's least or greatest value. Where no point is in the core, the nearest one's value.
  - `'nearest'`: the nearest point's value (a Voronoi map, faded as the others).

  These five are stored as a mean is (the value times the weights summed), so they fade alike.
  Unlike a mean they do not filter linearly between texels: up close a little blocky, a step
  where a point enters the core, and approximate in coarse tiles.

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
- **Points' levels**: as fine as the view needs, at any distance, down to leaves of σ/10
  (`geoPointsLeaf`). A tile is made with the kernel widened by its texels' box,
  σ' = √(σ² + t²/12) for texels t metres along a meridian (`geoPointsTileRadius`), its weights
  scaled by (σ/σ')² so a point's weight over the plane (and so a sum and a density) stays the
  same: the field averaged over each texel, as the eye sees it from where the tile is drawn, not
  sampled between texels. Up close (t = σ/10) it is under 0.1 % wider. Until 2026-12-17 the layer
  had a floor instead, texels of at most σ/5 (`geoPointsMinDepth`): where a tile met a finer one
  their linear filtering differed (on the demo heat flow, σ 25 km, by 4.3 mW/m² at texels of
  0.78σ, 1.6 at 0.39σ, 0.3 at 0.2σ), but shallower tiles were never loaded nor drawn, and from
  afar, where the view chose them, the layer was gone. A coarse tile is drawn only where its
  texels are a pixel or two on screen, so what differs where it meets a finer one is that small.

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

## On a map

`GeoMapGridLayer` and `GeoMapPointHeatMap` draw the same layers on a `GeoMap` or a `Minimap`,
from the same props (less the placement: `drape`, `height`, `maxGround`, `water`), so one object
of props draws both:

```tsx
const sediments = { grid, colorRamp: 'plasma', rampMax: 10000, opacity: 0.85 };
<GeoGridLayer {...sediments} />    // in the scene
<GeoMapGridLayer {...sediments} /> // on a map
```

- **The same tiles.** In a `World` the twin draws from the scene layer's store (shared by its
  source's key, size and format: `geoTileStoreName`), so nothing is made twice; outside one,
  from a store of its own. The map holds them in slots of its own context (256 at most) and
  chooses its own: until a tile's texels span at most two device pixels, the tiles with nothing
  on them neither loaded nor drawn (`TopDownTileSelection`'s `covers`).
- **The same look.** The same shader chunk (`geo-value-sample.glsl`, its uniforms from
  `useGeoValueLook`) samples them, per pixel of the map, in the scene's map or a projection
  (`geo-map-value-fragment.glsl`, placed as the relief is: `geo-map-place.glsl`): the ramp,
  `minWeight`'s fade, the contour lines and the debug views alike. Contour labels are not drawn
  on a map.
- **Over the relief, under the rest.** Drawn in the map's WebGL context after its relief, by
  `order`, under every canvas layer. No relief is needed. `opacity` and the band (`minExtent`,
  `maxExtent`, or the heights) fade them; one faded out chooses and loads nothing.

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
