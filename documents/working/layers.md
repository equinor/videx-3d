# Geographic layers: polygons, lines, points, labels and tracks

Data of your own, in longitude and latitude, laid over the world: licences, fields,
discoveries and safety zones as polygons; pipelines and cables as tubes; facilities as
symbols; their names; ships and vehicles from a tracking feed; and lines of latitude and
longitude, the UTM zones and the time zones (`GeoGraticule`). Each layer places itself by
latitude and longitude on the `World`'s globe, and **needs no relief**: with one, without
one, or with no `Scenery` at all. With a `GeoRelief` in the `World` they can also lie on it,
the seabed and the land, and inside a `Scenery` be seen through its sea as the seabed is
(`water`).

```tsx
<World frame={frame} boundary={boundary}>
  <Scenery>
    <ScenerySea />
    <SceneryStage />
    {/* Inside the Scenery: seen through its sea. */}
    <GeoTubes
      data={pipelines}
      style={f => ({ color: '#e5383b', diameter: f.properties.diameter * 0.0254 })}
      exaggeration={20}
      span={60}
    />
    <GeoSymbols data={facilities} style={{ color: '#ffd43b', size: 80 }} />
  </Scenery>
  {/* The ground the pipelines and the facilities lie on. */}
  <GeoRelief layers={layers} />
  <GeoPolygons
    data={discoveries}
    style={f => ({ fill: f.properties.hcType === 'GAS' ? '#e5383b' : '#2fbf4a' })}
    maxHeight={1500000}
  />
  <GeoLabels data={discoveries} text={f => f.properties.name} maxHeight={250000} />
  <GeoTracks tracks={ships} annotations={{ layer: 'ships', text: s => s.name }}>
    {(ship, ref) => <Tanker ref={ref} length={ship.length} />}
  </GeoTracks>
  <Overlay>
    {/* The same data on a map: the twins take the scene's layers' props. */}
    <Minimap layers={layers}>
      <GeoMapPolygons
        data={discoveries}
        style={f => ({ fill: f.properties.hcType === 'GAS' ? '#e5383b' : '#2fbf4a' })}
        maxHeight={1500000}
      />
      <GeoMapTracks tracks={ships} annotations={{ text: s => s.name }} />
    </Minimap>
  </Overlay>
</World>
```

Stories: `Components/Layers/GeoLayers` (the Norwegian continental shelf's discoveries,
`Discoveries` and `Discoveries (World only)`), `Components/Layers/Pipelines` (its pipelines
and facilities on the seabed, `On the seabed` and `To the coast`), `Components/Geo layers/GeoLines
and GeoPoints` (the same pipelines and facilities drawn per pixel, `On the seabed` and `From afar`),
`Components/Geo layers/GeoJsonLayer` (`Sodir`: the shelf's structural elements, fields, faults and
wellbores; `Natural Earth`: the world's countries, rivers and towns in one collection),
`Components/Layers/Tracks` (`Ships`) and `Components/Layers/Graticule` (with a `Scenery`, in a
`World` alone, and with no relief).

## The pieces

| piece | draws | how |
| --- | --- | --- |
| `GeoTileLayer` | area data from tiles of your own: the core `GeoPolygons` is built on | geographic tiles: your texels per tile, your GLSL per pixel |
| `GeoPolygons` | polygons, filled, patterned and outlined | their edges per geographic square, worked out per pixel |
| `GeoLines` | lines a width in pixels, with a casing, dashes and caps | the same, their edges and their distance along the line |
| `GeoPoints` | points as shapes a size in pixels, thinned as the view zooms out | the same, each point listed in the cells it reaches |
| `GeoJsonLayer` | GeoJSON of any mix of kinds, a style for each kind | the same: all kinds in one layer's cells |
| `GeoGraticule` | lines on the Earth: latitude and longitude, the UTM zones, the nautical time zones, and their names | a `GeoTileLayer` with no data: each pixel's lines worked out from where it lies |
| `GeoTubes` | lines as 3D tubes on the ground, their diameter as built (exaggerated), never thinner than a few pixels | one instanced tube, a segment per instance, nodes laid about the camera |
| `GeoSymbols` | points as 3D symbols of any geometry, standing on the ground, their size as built (exaggerated), never narrower than a few pixels | one instanced mesh (`Symbols`) |
| `GeoLabels` | a label per feature: a polygon's fitted inside it, broken into lines and turned along it where that fits better; by a point | a `LabelLayer`, placed on the globe |
| `GeoMapPolygons`, `GeoMapLines`, `GeoMapPoints`, `GeoMapJsonLayer`, `GeoMapTubes`, `GeoMapSymbols`, `GeoMapLabels`, `GeoMapGraticule`, `GeoMapTracks` | the same data on a `GeoMap` or a `Minimap`, from the same props as the scene's layers | the map's canvas, carried to its map once (see [On a map](#on-a-map-the-twins)) |
| `GeoMapGridLayer`, `GeoMapPointHeatMap` | the value layers (`GeoGridLayer`, `GeoPointHeatMap`) on a map, from the same props | the map's WebGL context, from the scene layer's tiles (see [heat-maps.md](./heat-maps.md#on-a-map)) |
| `GeoTracks` | things that move: anything you render, a `Tanker` say | dead reckoning between fixes, an object moved per frame, stood upright on the globe where it is |

The data is GeoJSON (`GeoJsonFeatureCollection`) or features read from it
(`geoFeaturesFromGeoJson`, `GeoFeature`): their geometry a `PlanarGeometry` in longitude and
latitude, multi-part kinds folded in. Read once per collection, so pass the same object
until the data changes.

### Where it lies on the Earth

`useLayerGlobe(frame?)` is what each layer is placed on: the enclosing `World`'s globe, else
the `Scenery`'s, else a globe of its own that does not curve, laid on `frame`. In a `World`
the layer lies in the same place with or without a `Scenery`. With the curve off, the globe lays the Earth flat stereographically about the
scene's origin, as the relief draws it then, while a `UtmArea` uses its map's projection: the
two agree to centimetres over a field and drift to metres 100 km out.

## Visibility by height

Every layer takes `LayerVisibility`: `visible`, `minHeight`, `maxHeight` — the camera's
height over the sea, in metres — and `fade`, a ratio of the bound (a layer up to 50 km with
`fade` 0.2 is gone at 60 km), so it fades alike at 1 km and at 1000 km
(`layerVisibilityAt`). The height is the camera site's `altitude` (see
[camera.md](./camera.md#where-the-camera-is)), else `globe.altitude(camera)`: under a `Scenery` far from the
field, scene Y is not the height (see [scenery.md](./scenery.md#the-globe)). Outside its
heights a layer draws nothing and loads nothing. On a map, its twin takes the same band to the
extents the map shows from those heights (`layerExtentVisibilityAt`), or a band of extents of
its own (`minExtent`, `maxExtent`).

## When a layer is drawn

One test, made by every scene layer — `GeoTileLayer` (so `GeoPolygons` and `GeoGraticule`), `GeoTubes`,
`GeoSymbols`, `GeoLabels`, `GeoTracks` — before it draws or does any work for the frame:
`layerShownAt(site, globe, visibility, lies)`, with where the camera is worked out once a frame
for all of them (`useCameraSite().get(camera)`, see [camera.md](./camera.md#where-the-camera-is)). Not shown, its mesh is
hidden: no draw call, no vertex work, and none of its CPU work (laying nodes, choosing
tiles). Hiding what cannot be seen this way is cheaper, and surer, than leaving it to the
depth buffer or a shader to discard. It holds:

- its heights (`layerVisibilityAt`, above);
- **in the ground**: inside a `Scenery` with a sea, while the camera is under the ground —
  the relief a stage draws, else the sea's flat seabed — the subsurface's lid hides all above it
  (see [relief.md](./relief.md)), so nothing lying above it is drawn (`sceneryLidOverCamera`).
  Depth alone does not hide it: the lid leaves pixels to the background, which writes none —
  toward the horizon where the globe curves the ground below the camera's level — and a layer drawn without the depth test (a `GeoLabels` given `depthTest` false)
  is hidden by nothing. `lies` says where the layer is: `'ground'` (draped, on the relief),
  always above the lid; or a height over the sea, above it where it is at the lid's height
  over the camera or higher. A layer laid deeper, at a reservoir's depth say, is still seen
  from the subsurface.

A new layer calls it too: what it must not show is decided in one place.

## The core: `GeoTileLayer`

`GeoPolygons` (as `GeoLines` and `GeoPoints`) is a `GeoTileLayer` with a source and sampling of its own; give it yours to draw
other area data (a raster, a heat map). It takes two things, both kept stable (`useMemo`):

```tsx
const source: GeoTileLayerSource = {
  key: `heat:${datasetId}`,                 // what the tiles are made from: layers of one key share them
  size: 64,                                 // texels a side, a border of one aside
  format: { channels: 4, type: 'u8' },      // R, RG or RGBA; 'u8', 'f16' or 'f32'
  covers: key => index.over(key).length > 0, // is anything over the geographic tile?
  load: key => generate(index.pack(key), key), // its texels: on a worker, or here
};
const shader: GeoTileLayerShader = {
  // the premultiplied colour at uv (0…1 east and south) across the tile in `slot`
  sample: `vec4 geoTileSample(float slot, vec2 uv, float texelMetres) {
    return geoTileRead(slot, uv) * uMyTint;
  }`,
  uniforms: { uMyTint: new Uniform(new Vector4(1, 1, 1, 1)) },
};
<GeoTileLayer source={source} shader={shader} drape maxHeight={200000} />
```

- **A tile** (`GeoTileContent`) is `size + 2` texels a side, row by row from the north-west,
  with a `leaf` (nothing finer to see: never split) and an `empty` flag (nothing on it: it
  holds no texels and no slot).
- **Its tiles' store** (`TileStore`, see [tiles.md](./tiles.md#the-store)): in a `World`, shared
  by every layer whose source has the same `key`, `size` and `format`
  (`TileRegistry.shareStore`, under `field:<size>:<format>:<key>`), so the same data is loaded
  once, kept within the World's tile budget beside the relief's, and let go with the last layer
  drawing it; a source without a `key` has a store of its own. Outside a `World`, the layer's
  own, as many tiles as most of its slots hold. Its tiles are put in a texture array of the
  store's in each renderer (`GeoTileTextures`, `field` slots: at most 512 or the GPU's limit),
  shared by its layers there, a slot taken as a tile is drawn and given back the least recently
  used first; an empty tile takes none. A layer keeps the slots of what it draws every frame,
  so another layer of the store cannot take them.
- **The sampling** reads them through `geoTileRead(slot, uv)` (filtered as the format
  says), `geoTileFetch(slot, uv)` (the texel under it) and `geoTileTexel(uv)`; `texelMetres`
  is a texel's width along a meridian, for sizes given in metres. Both a tile and the tile it
  blends from are sampled, so the colour may depend only on the arguments and uniforms; and
  derivatives (`fwidth`) only before any branch that is not the same over the tile. Per
  feature styles go in a `GeoTileStyles` texture, read with `geoTileStyle(index)`, and ids
  in a tile's G and B channels with `geoTileId` (`shaders/geo-tile-styles.glsl`).
- **Everything else is the core's**, as described for the polygons below: chosen only where
  `covers` says, split by `texelPixels`, never a blur nor a hole while loading, soft swaps,
  nothing done while the view holds still, `LayerVisibility`.
- **Pointer events** (`shader.pick`, inside an `EventEmitter`): GLSL defining
  `float geoTilePick(float slot, vec2 uv, float texelMetres)` — the id of what lies at `uv`, 0
  to the layer's `pickIds` − 1, negative for nothing — makes the layer answer `onPointerEnter`,
  `onPointerLeave`, `onPointerMove` and `onPointerClick`, the id the events' `instanceIndex`
  and `pickRef` their `ref`. It is put in after the sample, under `GEO_TILE_PICK`, so nothing of
  it is compiled to draw; with handlers, each of the layer's meshes is picked with its material's
  twin (`GeoTilePickingMaterial`), the same shaders compiled to pick, bound to the same uniform
  objects. See [Pointer events](#pointer-events-picking-features) for how the vector layers use it.
- **Drawn from the shader alone:** a source with no `load` holds no texels. Every tile chosen
  is drawn at once, in no slot of its own; `size` still splits it, until `size` cells of it
  span no more than `texelPixels`. The sampling may read where the pixel lies on the Earth
  before the lift, `vGeoTileWorld`: a formula of the place, as `GeoGraticule`'s lines are.
  With derivatives in it, swap at once (`transition` 0): the tile a swap blends from is
  sampled in a branch.
- **Out to the horizon** (`reach` `'horizon'`): tiles are chosen past the camera's far plane
  too — its plane left out of the culling — out to the globe's horizon, drawn at the far
  plane's depth there (as `GeoTubes` and `GeoSymbols` are). Default `'far'`. Draped over a dry
  sea, the horizon is the seabed's, as the relief's tiles take it (relief.md).
- **Following another selection** (`follow`, in a `World`): rather than choosing its tiles by
  their texels, the layer draws the squares another selection of the World's tiles draws —
  `'relief/main'`, the relief's, or `'layer/<id>'`, a layer's — each from its tiles
  `followLevels` deeper (default 0; negative, coarser), only those `covers` holds and in view,
  wanted nearest first (`followedTiles`, `tile-cover.ts`). With `reach` `'horizon'`, past a short
  far plane the relief's overview's squares too. Where the selection draws nothing, nor does the
  layer. A name with no selection (yet, or outside a `World`): chosen by its texels, with a
  warning after two seconds. Off by default. An `id` publishes what the layer draws as
  `layer/<id>` (`PublishedTileSelection`), for others to follow; one drawn from its shader alone
  has no store and publishes nothing.
- **Its frame**, in a `World`, is a unit of the World's tiles ([tiles.md](./tiles.md#the-worlds-tiles)),
  named `layer/<id>` (or a name of its own), reading what it follows and, draped, `relief/main`:
  it runs after them, and its store is flushed in the same frame. Outside a `World`, a frame task
  of its own, as before.
- **Made per square** (`perSquare` on a source with `load`): content worked out per pixel from
  what each geographic square holds (`GeoPolygons`' vector cells). Draped on a relief and
  following nothing given, drawn on the relief's own squares, its content per relief square
  (`SquareContents`: built as first drawn, nearest first, a square still building drawn from its
  nearest ancestor built), in texture slots shared by every such layer of a size and format in
  the renderer; no tiles of its own chosen, stored or swapped. Flat, its tiles are chosen as any
  layer's. Its shader takes its derivatives before any branch, so it is drawn with `transition` 0.
  Texel data (a raster, a heat map) stays on tiles of its own for now: carried per square too,
  later, as data and a colour ramp rather than baked colours, so a ramp's range can change
  without a rebuild and the data, not the colours, is interpolated (as the fences' seismic).
- **Sides** (`side`, flat only): `'front'` by default, seen from above only; `'back'` from below
  only, `'both'` either. A new material when it changes (its OIT variants are copied from it as
  first drawn). Draped, always its front: from under the ground the relief draws its lid (the
  squares a draped layer draws flat into the relief's overlay too). A layer above the ground is
  still hidden from a camera in the ground inside a `Scenery` with a sea (`layerShownAt`): the lid
  hides all above it. ⚠️ `water` `'fog'` from under water, looking up, was not looked into
  (2026-12-16).

  > ⚠️ **To see a flat layer from below, set `side` to `'both'`** (or `'back'`): a layer at a
  > height seen from under it, or one laid deeper than the ground (a reservoir's depth, say) seen
  > from the subsurface. By default it is not drawn from below. (`'both'` was the default from
  > 2026-12-16 to 2026-12-17, never released.)
- **Past the globe's horizon** (flat, with a `Scenery` in the `World`): the Earth hides it, per
  pixel. Within the far plane the relief's depth hides most of the far side, but past it nothing
  does — every depth there is held just inside the far plane — nor in the relief's overlay, which
  holds no depth of the Earth at all: there a layer's far side showed through the Earth near its
  rim, Greenland and Britain over the Pacific (2026-12-17). The vertex shader works out how far a
  node lies on the camera's side of the plane through the circle where points at the layer's
  height pass behind the Earth (`globeHorizonSide`, globe.glsl; the angle `geoTileInView` allows,
  so the tiles chosen and the pixels drawn agree), and the fragment shader leaves out what lies
  more than 2 m past it, in the overlay's depth pass too. Linear in the position for one height, it
  is exact at each pixel when interpolated; under the sea it is the sea level's horizon. The Earth
  it takes is the ball about the sphere's centre touching the sea's level plane at the disc's
  centre: inside the sphere cut flat over the disc, so it never hides what can be seen, and short of
  the sphere by no more than the cut cap (31 m over a 20 km disc, nothing past a pixel). Taking the
  sphere itself hid the disc's squares from a camera within some 60 m of the sea, as the cap cut
  away stood in the view (found before release). From inside the ball (under the sea's level)
  nothing is hidden: the faces drawn decide. Without a `Scenery` it is off (`uGeoTileOcclude`), so
  on a see-through globe a layer drawn `'both'` can show its far side; the masking switch planned
  for that case (basic-globe-outline.md) would set the same uniform.
- ⚠️ **Lines and points not rasterised into texels.** Tiles are split by their texels' size on
  screen the same every way, but at a grazing angle a texel is squeezed one way, by up to tens of
  times. Anything only a few texels wide — a line, a dot — is then thinner than a pixel that way,
  missed between pixels, and breaks into dashes. Lines and points drawn into texels were dropped
  for it (2026-10-29); they are now vector cells, worked out per pixel (`GeoLines`, `GeoPoints`,
  [below](#lines-and-points-per-pixel-geolines-geopoints)). Area fills keep their look at any
  angle.

### On the relief: `drape`

With `drape`, the layer lies on the relief the `World`'s `GeoRelief` draws — the seabed and
the land — exactly as drawn, through its swaps between levels of detail too.

The layer draws the relief's own draws again (`GeoTileDataMirror`, a `BatchedMesh` over the relief
batch's geometry, nothing uploaded twice, its draw lists set by the layer). Each of the layer's
tiles is split over the relief's squares drawn under it (`tilesUnder`), and each part is one
draw: the relief draw's triangles, reading its row (`uDataDraws`) for where every vertex lies
(`dataTileVertexHeight`, the relief's own function), and a row of its own
(`geo-tile-data-vertex.glsl`): the layer tile's slot and where the relief tile's grid lies across
it (`geoTileAcross`), its blend from the tile it replaces, and the part of the relief tile's
grid it keeps, the rest discarded after the samples. Parts that meet keep the same edge values,
so every pixel is drawn once. Skirts hang below their edges as the relief's do (its row's texel 5),
shaded as their edges, so the cracks the relief closes between squares drawn at different detail
are closed in the layer too; collapsed onto their edges, as until 2026-12-15, an opaque layer
showed the ground through each as dotted lines along the squares' edges. A layer may keep to the
seabed (`maxGround`): its fragments read the relief tile's height texels under the pixel, as the
relief tells land from sea, so coasts and skerries are the relief's, not the layer data's.
The layer is drawn into the relief's overlay, never against the relief's depth: see "Composited
by the relief" below.

With no `GeoRelief` in the `World` there is nothing to drape on: the layer lies flat at its
`height`, out to the horizon (as `reach` `'horizon'`), not only to the far plane. A `GeoRelief`
with no layers is a relief: flat at its `depth`, from tiles that read nothing, and the layer drapes
on it as on any (until 2026-12-17, under a `Scenery`, it drew no tiles, and a draped layer lay flat
to the far plane only, its far parts missing).
Only cuts inside a relief square discard: along the square's own edges the part is left open
(its triangles end there anyway). With MSAA a pixel the edge passes through is shaded at its
centre, off the triangle, its place across the square extrapolated just past it, so a cut there
left those pixels to neither square: faint lines along every square's edge (2026-12-15).
Where no relief draw is under it, flat at `height`, as below. The layer keeps its own tiles,
chosen by its texels on screen, its material and its options. A layer tile finer than the
relief square under it draws that square's triangles whole and discards all but its part: a
square drawn some 16 times (estimated, not measured: a 128-cell relief square at 4 pixels a
cell, 64-texel layer tiles at 2 pixels a texel). Following the relief (`follow` `'relief/main'`,
`followLevels` 0), each of its tiles is a relief square: one draw a square, none of it
discarded. A layer drawn from its shader alone (`GeoGraticule`), draped and following nothing
given, draws so by itself, and each square at once: no tiles of its own to choose, nothing
swapped (2026-12-15: its CPU on the move 1.2 → 0.6 ms a frame, 3.0 → 1.6 ms at four times the
speed, in the relief tiles story).

**A floor** (`floor`, metres over the sea): the layer never lies lower — 0 lies on the land
above the sea and on the sea's level over the sea, as `GeoGraticule` does with a sea that
has water. A tile whose ground lies wholly at or below it (the relief's `rangeAt`; the open
sea) is drawn flat on it, a 16-cell square among the layer's flat ones, rather than over the
relief's draws under it: only the coast and the land are draped. Without a floor, nothing
changes.

The choosing then bounds each tile by the ground under it: the lowest and highest of the
finest relief tile in over it (`WorldReliefHeights.rangeAt`, `GeoTileBounds` with a range per
tile), so no tile on a mountain is culled for lying at sea level. ⚠️ Not by the relief's
lowest and highest ground in all: a box from the deepest trench to the highest peak puts the
camera next to every tile, and the layer split down to its deepest level near it, its texels
so much finer than the pixels that a line's distance reached under a pixel and lines showed
as broken dashes (found in the `Pipelines` story, 2026-10-29).

### Composited by the relief: the overlay

A draped layer with no `floor` that is not revealed is not drawn into the scene. The relief's
view (`DataTilesView`) holds a screen-space overlay (`DrapeOverlay`, `drape-overlay.ts`): a scene of
its own with every such layer's mirror mesh, and a target the size of the view (× `scale`),
RGBA8 sRGB with a float depth texture. It is drawn from the relief's draws' `onBeforeRender`,
once a frame for each camera and viewport, as three's `Reflector` draws its own (the renderer's
target, clear colour, XR and shadow state put back):

1. **Depth alone**: every layer's mirror, its fragment leaving at once (`uGeoTileDepthPass`).
   This is the nearest surface of the relief any layer draws at each pixel.
2. **Colour** where each layer lies on that surface (depth test `LessEqual`, no depth write),
   premultiplied and linear, in `renderOrder` (higher over lower; at a tie the later mounted
   over the earlier). What lies behind a hill never blends in.

The mirror lies exactly where the relief draws it: the same vertex functions, no lift, floor or
reveal (`GEO_TILE_OVERLAY`), `invariant gl_Position`. So the relief's tile materials
(`RELIEF_DRAPE`, `relief-drape.glsl`, always compiled in) take the overlay's colour where its depth
is their own. That depth is taken before any of the relief's depth rules moves it (land pulled in
front of the sea, seabed pushed behind it). So no layer ever meets those rules, nor ties with
them: until 2026-12-16 a draped layer was drawn against the relief's depth, lost to it over low
land and skerries, and copied its rules (`GEO_TILE_LAND_TIE`) without matching them.

- **Matching depths.** The relief predicts its own depth at the overlay texel's middle from its
  depth gradient (so a coarser overlay matches too), within 1.5 pixels of that gradient. Where the
  texel under the pixel holds another surface, the eight about it are searched and the nearest
  match taken. This happens along a silhouette with MSAA: the samples of the ridge in front are
  shaded at the pixel's middle, which lies on the ground behind, and the overlay (one sample a
  pixel) holds that. Left over: a few pixels at the far horizon, where a pixel spans several
  surfaces.
- **Past the far plane.** The relief's overview (`RELIEF_FAR`, compiled with `RELIEF_DRAPE`)
  composites the overlay too, where it holds a surface past the tiles' reach (`reliefDrapePast`):
  the mirror's draws on the squares the relief draws across the far plane, which the tiles cut off
  there, and the layer's squares past every relief draw. Those are drawn flat at the sea's level
  into the overlay as well (`overlay` on a flat material: no lift), not over the scene, and the layer
  follows the relief's overview squares as well as its draws while there are any. A layer that
  chooses its own tiles (a value layer: `GeoGridLayer`, `GeoPointHeatMap`) chooses them past the far
  plane too while the overview draws: until 2026-12-17 it stopped at the far plane, and from afar was
  gone from the overview. Lit and lined as
  the tiles' layers are, from the overview's own normals. Until 2026-12-16 the overview drew no layer:
  past the far plane a draped layer showed only on squares wholly past it (drawn flat over the scene),
  and a band without it lay between, on the squares across the far plane. The flat squares in the
  overlay are drawn from the front only and left out past the globe's horizon
  ([above](#the-core-geotilelayer)): every depth past the far plane is the same, so the far side's squares,
  drawn from both sides until 2026-12-17, were blended over the near side's.
- **The sea.** Where the relief leaves its seabed to the background's sea (past the stage, or
  under its water), the background's `sea` layer composites the overlay where its surface lies
  under the sea's level. It does not do so for land past the horizon, which only the sea hides:
  that is reached only with the view passing under the sea's bulge (the relief's own test).
- **`water`** is the relief's, for every layer draped on it (`GeoRelief`'s `drape.water`).
  - `'clear'` (the default) lies over the water and the air, as a map: composited after the
    relief's water and haze, and the background seabed's. The sea's surfaces (the background's
    `surface` layer, a stage's surface and its tint pass) are drawn under it
    (`reliefDrapeOverSurface`: the surface's colour makes up what its blend takes of the layer,
    so the result is the layer over the surface, whatever lies between in the water: a well
    stays in front).
  - `'fog'` is composited into the ground's colour, before the water and the air it is seen
    through, dimmed with the depth as the seabed is.

  A layer's own `water` applies only to its flat parts (where no relief is drawn).
- **Cost.** With the kriged heat flow and the graticule draped, in the relief tiles story at
  1600 × 1000: GPU 9.87 → 10.50 ms a frame (the layers 3.88 → 4.46 ms; nothing without draped
  layers: 5.99 → 6.04 ms; 2026-12-16). `drape.scale` 0.5 draws a quarter of the pixels.
- **Mix and shading.** Each layer's `opacity` is how much of its colour it mixes over the relief's
  own (lit, with its contours): per layer. `drape.shade` shades every draped layer alike, lines
  too, as the ground under them: `'hillshade'` by a light of its own on the relief's normal
  (`azimuth`, `elevation`, default north-west at 45°), over the light on level ground, so level
  ground keeps the layers' colours and the legend holds there; or `'scene'`, the scene's lights
  on a white surface where the ground lies, dark where the sun is down. Mixed in by `strength`
  (default 0.5). The relief takes its light once, as the light on a white surface
  (`sceneBlinnPhongLight`), for itself and the layers alike, and its lines once, as what they do
  to a colour (`reliefContourLines`): `drape.contours` lays the relief's contours and waterline
  over the layers too, as much as they cover. The background's seabed past the stage lies level:
  hillshade leaves the layers there as they are, `'scene'` takes its light. Nothing compiled
  again; off, the frame costs what it did (2026-12-16).
- **Debug.** `drape.debug`: `'overlay'` composites it at every pixel, whatever it was drawn on;
  `'mismatch'` paints magenta where it holds a layer the relief leaves out (`drapeDebug` in the
  relief tiles story).
- **Not yet:**
  - From in the water (the sea's `water` layer) and through the cutaway's opening the background
    composites nothing.
  - A floor or `reveal` keeps the old path: drawn over the relief, lifted and tested against its
    depth.
  - Combining the draped layers into one program the relief draws (`drape-merge`) would spare
    their draws.

### Through the sea: `water`

Inside a `Scenery` with a sea, `water` `'fog'` (the default, but `GeoPolygons`') draws the
layer as the seabed under it is seen: from above, dimmed with its depth and through the
water in front of it; from in the water, through the water between; taken with the seabed
by the cutaway (the relief's own water, `scenerySeaFog` and its kin). As the seabed, it is
gone under water too deep to see through, and far off, where the sea turns opaque. It is
then drawn among
the see-through objects, after the relief and before the sea's surface (`renderOrder` 0.5,
wired for an `OITRenderPass`), so the waves lie over it. `'clear'` draws it on top of
everything see-through, as a map (`LAYERS.OVERLAY`, `renderOrder` 999). Outside a `Scenery`,
always `'clear'`. Draped in the relief's overlay, the relief's `drape.water` decides for what lies
on it (above); the layer's own `water` keeps to its flat parts.

**Under the background's sea.** A stage draws the sea out to the far plane, but no farther
than 3000 km, and only while the camera is over its area (see
[scenery.md](./scenery.md#the-globe)); past that the background draws it, on the far plane,
where it hides nothing by depth. So with `'fog'` a layer hides itself under it
(`scenerySeaCover`, scenery-sea.glsl, taken in `geo-water.glsl`): its alpha takes the cover of
what the background draws between the camera and it, by the layer's own height, with no depth
needed — the same past the far plane:

- the sea's surface, from above the water, over what lies under it, as opaque as the surface
  is there (far off, all of it);
- the seabed, from anywhere above it, with the water on or off, over what lies below it, as
  much as it hides: from the air over water as deep as the ground map has it there, give or
  take half its texel (so data on the true seabed is never taken for under it where the map
  is coarse), else below the sea's `depth` (the relief's `fieldOpacity`, the cutaway; nothing
  without a seabed). Not where a relief's tiles draw the seabed — out to the far plane from in the water
  and over a dry sea, where they hide what lies below by depth;
- either over what lies past the Earth's curve: nothing shows through the globe.

What lies above both stays in sight, past the far plane too: `GeoTubes` and `GeoSymbols`
keep their depth just inside it, in front of the background and the relief's overview drawn
on it. Field data needs none of this: it lies in a stage's area, whose surface and seabed hide
it by drawing and by depth.

### Revealed as a map: `reveal`

A `'fog'` layer can be shown through the sea and its seabed — `GeoTubes`, `GeoSymbols` and
`GeoTileLayer` (so `GeoPolygons`) take `reveal` (`LayerReveal`): `true` always, or by the
camera's height over the sea as a `LayerVisibility` says — `visible` the toggle, `minHeight`
and `maxHeight` the band, `fade` its soft edge (`layerRevealAt`):

```tsx
// On the sea as a map from 20 km up, fading in just below it; under the water, closer in.
<GeoTubes data={pipelines} reveal={{ minHeight: 20000, fade: 0.5 }} />
```

Revealed, it is projected onto the sea as a map: lifted to the sea's level where it lies
below it (`geo-reveal.glsl`, `geoRevealHeight`; for `GeoSymbols` in their matrices, so a
material of your own is lifted too), and drawn over the sea (`drawOverSea`: on
`LAYERS.OVERLAY`, which an `OITRenderPass` draws after the see-through layers, and at
`renderOrder` 999 without one, after the sea's surface). Nothing else changes: lying on the
sea, the water's dimming and cover leave it (`geoThroughWater`), depth puts it in front of
every seabed and behind the land and what stands out of the sea, and what lies past the
Earth's curve stays hidden. What lies on land stays where it is.

- **Fading in**, its alpha takes the share revealed; opaque tubes and symbols are left out
  by a screen door (a 4x4 Bayer pattern, `geoRevealDoor`), so they stay opaque. At 0 it is
  drawn as before, at its depth: the two are never drawn at once, so the swap is seamless
  where the sea is opaque — far off, and over water too deep to see through — and shows
  over clear, shallow water.
- **Where it lies on the map**, not in 3D: an outline 2.5 km down is drawn at the surface,
  over where it lies, so in an oblique view it does not meet a well's path at its depth.
  Data at different depths share the sea's level (tubes keep their volume; flat layers their
  lift toward the camera and their order).
- **Under land** it stays under it: lifted to the sea's level only.
- Only with `water` `'fog'` inside a `Scenery` with a sea; `'clear'` is always drawn as it is.

## Polygons: `GeoPolygons`

**Worked out per pixel from their edges** (Nehab and Hoppe's random-access vector graphics), not
from meshes of the polygons nor from rasters of them: a `GeoTileLayer` whose source is made per
geographic square (`GeoTileLayerSource.perSquare`), `water` `'clear'` by default.

- **Per square, its edges in a grid of cells** (`buildVectorCells`, `VectorCells`): the edges of
  the polygons over the square (and within a margin of 6 of its 512 pixels, for outlines across
  its edge), in the square's own coordinates (0 to 1 across it, single floats), simplified to a
  quarter of a pixel where the square is drawn finest. An 8 × 8 grid of cells: each lists the
  polygons over it (an entry each: its id, whether the cell's reference point lies inside it,
  even-odd over all its rings, and its edges near the cell). RGBA floats, read by index; only
  the texels used are uploaded (62 + 2 a side at most, 64 KB). Built by the `vectorCells`
  generator (`generateVectorCells`) where it is registered, else on the main thread; only the
  polygons over a square are sent to it (`packGeoShapes`).
- **Per pixel** (`shaders/geo-vector-sample.glsl`, shared by every vector layer): the pixel's cell; for each polygon over
  it, inside-ness is the reference point's, flipped by each of its edges crossed between it and
  the pixel; the distance to its nearest edge, in pixels, softens the fill's edge and draws the
  outline `strokeWidth` pixels wide about it, sharp at any zoom and angle. Pixels come from the
  derivatives of the place across the square alone, taken before any branch (smooth over the
  relief's triangles; never `fwidth` of a distance, which jumps across a cell's border), and an
  edge's distance is mapped through their inverse, exact at a grazing angle each way. Styles
  (`fill`, `fillOpacity`, `stroke`, `strokeOpacity`, `strokeWidth`, `strokeAlign`, the
  pattern's) from a small texture by id, 4 texels a feature (`GeoTileStyles(4)`).
- **Where the outline lies** (`strokeAlign`, the layer's or a style's): astride the edge by
  default (`'center'`), so neighbours sharing an edge draw one line where outlines inside each
  drew two; within the polygon (`'inside'`); or round it (`'outside'`, the fill reaching a pixel
  under the outline so their soft edges leave no seam). A cell lists the edges within its margin
  on either side, as for a line, and a square the polygons within it, so an outline outside its
  polygon or across a square's edge finds its edge; the margin covers the outline's reach (half
  its width astride, all of it inside or out), and where it spans fewer pixels than that (seen at
  a grazing angle) the outline is drawn narrower, as a line is. Each ring is simplified on its
  own, so two neighbours' shared edge agrees to a quarter of a pixel (up to 2 on a square
  simplified further); outlines over each other blend, darker where they are see-through. The
  minimap (`GeoMapPolygons`) draws them alike.
- **Patterns** (`GeoPolygonStyle.pattern`: `'hatch'`, `'crosshatch'`, `'dots'`, per polygon, in
  `patternColor` over the fill): laid on the map, not the screen, so they stay put as the view
  pans and zooms and run on across squares. Each tile is told its north-west corner in metres
  east and north of the layer's anchor (the whole degree about the globe's place; east by the
  cosine of its latitude), worked out in doubles on the CPU, modulo 1024 m and 2^24 m, and its span
  in metres (`geoTilePlaceInto`: texels 4 and 5 of a mirror's row draped, `layerTilePlace` and
  `layerTilePlaceSpan` flat); the pixel's place is that plus its place across the tile, in single
  floats. A period of a power of two metres divides the modulus, so the pattern is exact across
  any tile's edge; angles snap to multiples of 45° (lines along whole multiples of east and north)
  for the same reason. The spacing is kept in pixels by powers of two: the period is the power of
  two metres below `patternSpacing` pixels, faded into the next up (whose lines are every other
  of its), so the spacing on screen lies within a factor of two of it. The lines' width
  (`patternWidth`) is in pixels, measured through the inverse of the place's derivatives as an
  edge's distance is. The minimap (`GeoMapPolygons`) lays them alike, on the map's plane, by the
  same powers of two (`paintMapPattern`).
- **Overlaps** (`blendOverlaps`, default true): the fills of polygons over each other blend in
  the data's order, the later over the earlier, as the minimap fills them; false, the later's
  fill alone. Every outline shows either way, over the fills.
- **The reference point is not the cell's middle** (`VECTOR_CELLS_REFERENCE`, 0.4142, 0.5773
  into it): middles lie on dyadic fractions of the square, as do edges on a regular grid (a
  block's corner), which would turn a whole cell's inside-ness over. It is worked out on the
  edges as the GPU reads them (single floats), so both sides agree.
- **Far off, many polygons in a cell**: a cell over the shader's 32 polygons takes a grid twice
  as fine, up to 32 × 32; past it the cell keeps its 32 largest (still in order). Edges that do
  not fit a slot simplify the rings further, to 2 pixels at most; past that the smallest
  polygons over the square are left out, and its cells say so (`overflow`). A polygon smaller than
  the tolerance is a dot of about 1.5 pixels, whatever the tolerance, so none is lost from afar
  and none grows. (A dot sized from the tolerance once filled whole squares north of Norway,
  2026-12-15.) The coarsest squares over the shelf (depths 0 to 5, 385 to 598 discoveries) build
  in 50–230 ms on the worker, the field's in under 5 ms.
- **Too much for one square** (`overflow`): draped, such a square is drawn as its four children
  instead, each built and drawn from it until it is, theirs in turn, down to 4 levels deeper
  (`SquareContents.refineInto`, the source's `split`; `GeoTileContent.overflow`). Flat, on tiles
  of its own (no relief under it, or `drape` off), such a tile is split as one whose error shows,
  drawn until its children are in, while its texels show wider than a sixteenth of `texelPixels`:
  the same 4 levels deeper than its size on screen asks. Until 2026-12-17 its smallest features
  were simply missing: from afar, where a draped layer follows the relief's overview's coarse
  squares, every country of Europe but Russia, the rest coming and going with the zoom; flat, a
  third of the tiles over Europe from 5 000 km. Natural Earth's world (1 955 features) fits at
  5.6° squares over Europe, depth 5; from 14 000 to 30 000 km the draped layer then draws 75–79
  squares, depths 2 to 5, in 171–175 slots.
- **Draped** (`drape`, on a relief, following nothing given): drawn on the relief's own squares,
  a draw each, as the graticule is ([On the relief](#on-the-relief-drape)): each square's cells
  built as it is first drawn, nearest first, a few at a time, and kept per square
  (`SquareContents`, LRU, 64 MB); a square still building drawn from its nearest ancestor built,
  at its place in it, so nothing is missing as the view moves. No tiles of its own are chosen,
  stored or swapped (`texelPixels`, `fallbackPixels` and `transition` are not used). The cells
  of every such layer in a renderer share one texture array of slots (384, 24 MB), each layer's
  squares in slots of their own, the least recently drawn let go; a square refused one (all drawn
  this frame or the last) is left out of the frame, and the layer warns once.
- **Flat** (at `height`, or where no relief is drawn): on tiles of its own, chosen where there
  are polygons (`GeoFeatureIndex`, by their bounds) and split while a tile spans more than about
  512 pixels (`texelPixels` 8, a pixel per 8 of its 64 texels), with the same cells; stored and
  chosen as any `GeoTileLayer`'s, at once (`transition` 0). Two `GeoPolygons` of the same
  polygons share them (`key` `vector-cells:<hash>`, `geoShapesKey`: every polygon's id and
  coordinates, in order).
- **On top of the see-through** by default (`water` `'clear'`): on `LAYERS.OVERLAY` (after
  the transparent layers with an `OITRenderPass`, at `renderOrder` 999 without), tested
  against what is opaque; picked only with pointer handlers
  ([Pointer events](#pointer-events-picking-features)).

Costs, measured in the relief tiles story (`Earth`, 598 discoveries; Iris Xe, 1860 × 1265 at 1,
2026-12-15): on the GPU 0.13 ms from 60 km straight down and 0.6 ms at 15 km oblique (the
graticule beside it 0.16 and 1.6 ms, the relief's own draws 0.5 and 2.8 ms). On the main thread
on the low orbit, the layer's unit 0.53 ms a frame (1.27 ms at four times the speed), no swaps
and no tiles chosen; following the relief at 0 instead, 0.62 / 1.51 ms with swaps; the distance
field tiles it replaced, chosen by their texels, 5.96 / 12.84 ms
([tiles-redesign.md](./tiles-redesign.md#draped-vector-layers-per-pixel-design-2026-12-15)).

### Why not meshes, nor rasters

| way | against |
| --- | --- |
| a mesh per polygon, draped on the ground | must meet a surface that changes with the view and the curve: it floats or fights; a 50 km polygon needs fine triangles only near the camera; depth offsets fail with a logarithmic depth |
| distance fields per tile of its own (until 2026-12-15, `buildOverlayTile`) | hundreds of small tiles close up, their quadtree, swaps, slots and budget cost 6–13 ms a frame on the move; a field blurs over a coarse square; overlaps showed the later fill alone |
| **edges per square, per pixel** | exact at any zoom, nothing to swap; draped, the relief's own squares and nothing of its own to choose |

## Lines and points per pixel: `GeoLines`, `GeoPoints`

The vector layers share one internal layer (`GeoVectorLayer`) and one shader
(`shaders/geo-vector-sample.glsl`): `GeoPolygons`, `GeoLines` and `GeoPoints` are each that layer with one kind
of shape, and a GeoJSON layer draws all three. Their cells are the polygons' (`buildVectorCells`),
with an entry kind per feature: a fill, a line (2 texels an edge: its ends; then where it starts along the
line in metres, modulo 4096 and 2^24, its length, and which of its ends are the line's own), or points (a
texel each). Styles are 4 texels a feature.

- **Lines** (`GeoLineStyle`): drawn about the nearest edge, `width` pixels wide, a `casing` either
  side (`casingWidth`), each pixel's distance mapped to pixels as an outline's is, so they keep their
  width at any zoom and angle. `cap` (`'butt'`, `'round'`, `'square'`) at a line's own ends only:
  where a line runs on past a square, its edge's end is no end. `dash` `[dash, gap]` in pixels, laid
  along the line in metres (`packGeoShapes` measures it, east by the cosine of the latitude), so dashes
  stay put as the view moves; their period is a power of two metres, the next one up faded in, as a
  pattern's spacing is.
- **Points** (`GeoPointStyle`): `shape` (circle, square, diamond, triangle, cross) of `size`
  pixels, upright on the screen and turned by `rotation`, with an `outline` outside it. A point is
  listed in every cell within the margin of it, so it is never cut at a square's edge.
- **Thinning** (`GeoPoints`' `spacing`, `priority`): each point's level is the shallowest
  square it is drawn on (`geoPointLevels`): greedy in priority order (none: the data's order), a
  point kept at a depth where it lies `spacing` of 512 pixels from every point kept before it there.
  A square leaves out the points deeper than itself, so neighbouring squares agree and more come in as
  the view closes in. The levels are part of the cells' key.
- **The margin** (`VectorCellsOptions.margin`): how far past a cell its items are listed, from the
  widest stroke, casing or point of the layer, for a square drawn at 256 pixels and seen up to 3 times
  squeezed one way, in steps of 4 pixels; at most 32 of 256 (a cell of 8). Past it, where the view
  squeezes a square more, strokes and points are drawn smaller, the same on both sides of a square's
  edge (`uGeoVectorMargin`), rather than cut off at their cells' edges.

- **GeoJSON** (`GeoJsonLayer`): any mix of kinds in one layer, each with its own style, one for all
  or per feature (`polygons`, `lines`, `points`), `false` leaving a kind out; every kind drawn by
  default. `filter` chooses the features, `pointSpacing` and `pointPriority` thin its points. Single
  and multi-part geometries alike; a `GeometryCollection` is not drawn. Polygons' fills lie under
  every line and point, which are drawn in the data's order. Several layers draw in the order they
  are mounted (draped, in the overlay's `renderOrder`).

For lines and points sized in metres, standing in the scene, use `GeoTubes` and `GeoSymbols`. On a
map, `GeoMapLines`, `GeoMapPoints` and `GeoMapJsonLayer` draw the same styles (see
[On a map](#on-a-map-the-twins)).

## Pointer events: picking features

Inside an `EventEmitter`, `GeoPolygons`, `GeoLines`, `GeoPoints` and `GeoJsonLayer` take the
standard `onPointerEnter`, `onPointerLeave`, `onPointerMove` and `onPointerClick`
(`GeoFeatureInteraction`). There is no mesh per feature to pick: every feature is worked out per
pixel, and draped ones are drawn on the relief's own squares into its overlay, outside the scene.
So the layer is picked with its own shader, as it is drawn:

```tsx
<GeoJsonLayer
  data={fields}
  polygons={style}
  drape
  onPointerEnter={e => setHovered(e.instanceIndex)} // the feature's `index` in `fields`
  onPointerLeave={() => setHovered(null)}
  onPointerClick={e => select(fields.features[e.instanceIndex!], e.position)}
  highlight={hovered}
/>
```

- **What is picked** is what is drawn on top under the pointer, among the layer's features: a
  line or a point over a polygon's outline, an outline over a fill, the later feature over the
  earlier (geo-vector-sample.glsl's `geoVectorDraw`, the same loops as its colour, compiled with
  `GEO_TILE_PICK`). A polygon is hit where it is drawn — on its outline, or inside it however
  faint its fill; a line or a point 3 pixels past what it draws (`PICK_SLACK`, as the
  `EventEmitter`'s default threshold for lines and points), within the cells' margin.
- **The events are the standard ones**: `instanceIndex` the feature's `index` (its place in a
  GeoJSON collection: `data.features[e.instanceIndex]`), `ref` the layer's `data`, `position`
  where it was hit in the scene (draped, on the relief), `target` the layer's own group. Anything
  else about the feature is the handler's to look up.
- **How**: the shader gives each pixel the feature's place among those drawn, which the layer turns
  into its `index` before the handler sees it. Each of the layer's meshes — flat squares, the
  mirror of the relief's draws, the flat squares in the overlay — claims as many ids as features
  (`userData.emitterIds`) and is picked with its material's twin (`userData.emitterMaterial`,
  `GeoTilePickingMaterial`). Those drawn into the relief's overlay, outside the scene, are given to
  the `EventEmitter` as the listener's `objects`, which a pick draws after the scene into the same
  patch, tested against its depth. Nothing more is drawn or kept each frame: a pick draws the
  7 × 7 patch under the pointer when one is due; the twins compile at the first pick.
- **Other layers do not block it**: only layers with handlers (and other registered objects) are
  drawn in a pick, so a layer drawn over another without handlers lets the pointer through to it.
- **Highlight** (`highlight`, a feature's `index`; `highlightColor`, default white): its outline,
  line or point drawn in the colour, its fill tinted halfway with it. A uniform: nothing rebuilt.
- **On a map** the twins (`GeoMapPolygons`, `GeoMapLines`, `GeoMapPoints`, `GeoMapJsonLayer`,
  `GeoMapTubes`) take the same handlers and `highlight`, the feature hit found the same way on
  the map's canvas (see [geo-map.md](./geo-map.md#pointer-events)). Type a shared handler on
  `GeoFeaturePointerEvent` (`instanceIndex`, `ref`, `keys`, `button`, `domElement`) and one
  object of props serves both; one typed on the scene's event (`position`, `camera`) is the
  scene's alone.

## Lines: `GeoTubes`

Pipelines, cables and routes as 3D tubes lying on the ground, one instanced draw for the
whole network: a segment per instance between two nodes, its ring built in the vertex shader
(`tube-segment.glsl`, shared with `Trajectory`), its silhouette darkened (`tube-rim.glsl`,
shared too), unlit so its colour reads the same from any side.

- **Width:** each feature's `diameter` as built (`GeoTubeStyle`), `exaggeration` times as
  wide, and never thinner across than `minPixels` (a width found per vertex from its distance,
  as `Trajectory`'s `minPixelRadius`): the same tube is a pipe close up and a line of a couple
  of pixels from 100 km, seen from above. Widened across, along the ground only: its height
  stays as built, so from the side and toward the horizon it is as thin as it is. Widened every
  way (until 2026-12-14), a tube 100–200 m across at the horizon stood up off the land past it
  as bars, and at sea had to be flattened just under the surface, where it broke into dashes
  against the sea's coarse triangles and was barely dimmed by the water. `minPixels` 0 turns the
  floor off: the tube is drawn as built and thins out of sight with distance, as any geometry
  does.
- **Nodes** (`geoTubeNodesAround`, `layGeoTubeNodes`): every route vertex, and between them
  one every `spacing` metres (20) near the camera, `spacingPerDistance` (1 %) of the distance
  to the camera farther off, the camera's height counted, so nodes go where they are seen.
  Laid again once the camera has moved half its height (a fifth until 2026-12-14: every ~8
  frames on an orbit at 15 km, each lay made ready whole); spaced wider until they fit in
  `maxNodes`. Laid on a worker by the `geoTubeNodes` generator (`generateGeoTubeNodes`) where
  it is registered, else on the main thread: the routes go packed in typed arrays
  (`packGeoTubeRoutes`), the globe as its conformal sphere (`Globe.conformalOrigin`,
  `conformalOffset`), the nodes come back transferred; one request out at a time. Measured
  on the demo's 84 pipelines: 12.5k segments from 300 m over Volve, 6.5k from 150 km.
- **On the ground, on the GPU:** each node lies on the triangle the relief draws under it,
  through its morph and swaps (`DataTileDrawnPoints`, `data-tile-drawn.glsl`; tiles.md,
  [Drawn points](./tiles.md#drawn-points)): the triangle is found on the CPU only where what is
  drawn there changed, and the vertex shader places its vertices as the relief does and meets
  them with the node's vertical, so the tube meets the ground as drawn at any distance. The axis
  is lifted by the radius, so it rests on the ground. Nodes over no square drawn (past the far
  plane, say) lie on the relief store's ground instead (`groundGeoTubeNodes`,
  `TileStore.heightAt`), so a pipeline on land stays on land. Without a relief, flat at
  `height`.
- **Free spans:** a stiff pipe rests on the high points and bridges the hollows (`span`,
  `smoothing`): the nodes closer than the span are marked `near` where they are laid — farther
  off a span is under a pixel — and rested on the ground on the main thread, where the
  relief's finest tiles in are (`liftGeoTubeNodes`: `TileStore.heightAt`,
  `geoSpanLift`), again as finer tiles come in, without laying the nodes again; handed to the
  GPU per node, over the ground it reads.
- **Through the sea:** `water` `'fog'` dims it as the seabed under it (`geo-water.glsl`); like
  the seabed, it is gone where the water over it is too deep to see through, and under the
  background's sea and seabed past a stage (see [Through the sea](#through-the-sea-water)).

## Points: `GeoSymbols`

Facilities, wells and buoys as 3D symbols: one `Symbols` instanced mesh, of any `geometry`
(default a disc a unit across) and `material`, each placed on the globe where it lies, upright
on the relief (the relief's ground on the CPU, `heightAt`, again as finer tiles come in), its
`size` in metres as it stands, `exaggeration` times as large. Never narrower than `minPixels`
on screen — **widened, never raised**, so a symbol on the seabed stays under the water from
afar. On the globe too: widened, its own material keeps each vertex as high over the globe as
built over the symbol's foot, so a wide one follows the curve rather than stand off it at its
rim (from 9000 km a 6 pixel disc is 60 km across, its rim 75 m over its foot's level), and the
water over it is taken at that height. Past the far plane it stands on the relief's tiles in
there (the overview's). With its own material the widening is the vertex shader's, so a symbol's matrix is made
only when it moves on the Earth (its ground, the globe), never for the camera; with a material
of your own, on the CPU each frame the camera moves. `minPixels` 0 turns the floor off: drawn
as built, shrinking out of sight with distance. Its own material shades each face by
how it turns up and is seen through the sea (`water`); a material of your own is drawn as it
is.

## The demo data

`npm run generate-overlays` (Sodir, NLOD 2.0): the shelf's 84 pipelines and 786 facilities in
place. Sodir publishes the routes at a low resolution and cut 500 m short of each facility,
some with none; the script joins each end to its facility within 60 km (the landfalls to their
terminals onshore too), draws a route missing straight between its facilities, and makes up a
hub at Volve with lines to Navion Saga and Sleipner A (`joinNearestEnd`, `greatCircleSteps`).
The minimap draws the same two files: one dataset, whatever draws it.

For `GeoJsonLayer` (`npm run generate-overlays -- <names>` makes only those named): from Sodir,
`wellbores` (every wellbore's top, 9 831 points, 2.1 MB), `fields` (141), `faults` (faults and
boundaries, 3 590 lines) and `structural-elements` (263); from Natural Earth (public domain, 1:50m),
`natural-earth`: the world's countries, rivers and populated places in one collection (1 955
features, 2.9 MB; `NATURAL_EARTH_BOX` crops them to a region: Europe and the Mediterranean until
2026-12-17), each feature's `layer` saying which. Served by Storybook, not part of the package.

## Labels: `GeoLabels`

Each feature's `text`, as a `Label` lying flat (read from above): a line's at the middle of
its longest part, points' at the first, reading east. On the globe by latitude and
longitude (`Globe.geodetic`, its normal and reading direction there), placed again when the
globe is. The rest is `LabelLayer`'s: kept apart on screen from every label layer's in the
scene (`priority` 0, over the graticule's names), faded when too small on screen
(`minPixels`), every `LabelStyle` option.

**In a polygon**, its name goes where it fits best (`geoPolygonLabelPlaces`): for each way
of breaking it into lines, up to `maxLines` (default 3; `labelTextVariants`, balanced:
`wrapLabelText`), the largest rectangle of that shape inside the polygon
(`polygonLabelPlaces`), its room the rectangle's, 85 % of it each way
(`GEO_LABEL_PADDING`), so the text keeps clear of the edge. The rectangle reads east, or,
with `turn` (default on), along the polygon's main axis (`polygonMainAxis`, its area's
second moments) where the polygon is elongated (1.5 or more) and that gives 1.25 times the
room (`POLYGON_LABEL_TURN_GAIN`): text reads best level. A way whose text could be no larger
than in fewer lines is left out, never drawn. Then, by `size`:

- **`'fit'`** (default; metres, `sizing` `'world'`): each name as large as it fits
  between `minSize` (150 m: smaller still, it overflows) and `maxSize` (3 km), in the fewest
  lines that make it so (more lines must make it 15 % larger) — but never drawn larger on
  screen than reads clearly: `maxPixels`, 18 CSS pixels by default
  (`GEO_LABEL_MAX_PIXELS`). Nearer, a name is held at that size rather than filling its
  polygon, and broken into fewer lines where the polygon then has room: every way is a
  `Label.places` entry, its room the polygon's (made as much larger where `minSize` makes
  the name overflow, so it is never shrunk below it), and the label group draws the first
  that fits at the size drawn.
- **On screen** (a preset, or `sizing` `'screen'` or `'auto'`; `'fit'` is then `'small'`),
  or **a number of metres**: every way is a `Label.places` entry, and the label group draws
  the first that fits at the size it is drawn, else the roomiest, shrunk to fit — again as
  the view zooms (see labels.md, *Wrapping and places*). Zooming out, names break into more
  lines, then shrink, then fade out once too small to read: a polygon labels itself only
  while its name fits in it. `maxPixels` is 18 by default in metres, none on screen (the
  size is on screen already).

The rectangle is `polygonLabelRect`: stretched along its angle by one over its aspect, a
rectangle is a square, and the largest square about a point inside the polygon reaches its
Chebyshev (L∞) distance to the edge — so the rectangle's middle is the polygon's pole of
inaccessibility in that norm, found as `polylabel` finds the Euclidean one
(`polygonLabelPoint`), with a binary heap, the distance to each segment exact (convex and
piecewise linear along it), segments whose box lies farther than the nearest so far
skipped. Its default precision is a twentieth of the stretched polygon's smaller side
(within 10 % of the best; never larger than fits). Rings are simplified to a fiftieth of
their size first (`simplifyRing`). Measured 2026-11-03 on the 598 discoveries (61 654
vertices; up to 3 ways each, two angles where elongated): 1.6 s as first written, with a
closure per segment, a sorted array for a queue and a hundredth's precision; ~95 ms now.
Still too long for one frame, so `GeoLabels` fits polygons a few at a time between frames
(4 ms a turn, `setTimeout`), handing its labels on as they come in (every 100 ms, and when
done): all 598 in about 0.7 s, no frame waiting on them.

**Over the relief**: each label lies at `height` (the sea's, by default), or over the highest
ground of the relief under it where that is higher (`useReliefCeiling`), placed again as the
relief's tiles come in, and is depth tested: ground between it and the camera hides it, the
ground under it never buries it. The highest ground is `reliefCeiling`'s: the most of the
relief's heights' `rangeAt` (`WorldReliefHeights`) over the geographic tiles about as large as the label's footprint (a
polygon place's room, or `labelReachEstimate` from a point's text and size), each from the
finest relief tile in there — never lower than the ground as drawn, as a tile's range holds
its nodes and a coarser tile's nodes average its children's. Over the sea it changes
nothing; over land a label floats over lower ground near a peak, at a slant by as much off
its place. A first version drew them without the depth test, over everything, as the relief
rose through them; they then showed through mountains in front of them as well. Lifted 5 m,
and 1 m more each kilometre off (`lift`, `liftPerDistance`), over the waves near the field
and clear of the sea far off. As every label layer's,
they turn to read left to right whichever way the camera looks (`flip`). Labels past the globe's horizon
face away from the camera and are not drawn.

Not drawn far off either: past `maxDistance` (default 150 km, fading over its last tenth,
`fadeDistance`) a label is dropped, and while none of a layer's could show — all past it, or
too small to read at the nearest any could be (`minPixels`) — the `LabelLayer` costs nothing
(`LabelBounds.reachable`: a sphere round its labels, their size at the least depth
in view). In the ground under them (see [When a layer is drawn](#when-a-layer-is-drawn)) the
layer is hidden: the subsurface's lid leaves pixels to the background, which would not hide it.

Where polygons crowd, their names are kept apart on screen, the less wanted fading out
(see labels.md, *Overlap and priority*). For a label that keeps its size on screen and
follows something that moves, use an `Annotations` layer (as `GeoTracks` does).

## Tracks: `GeoTracks`

`Track`: an id, `longitude`, `latitude`, `speed` (m/s; `knots()` converts), `course`
(degrees from true north) and the `time` of the fix. The layer, each frame and without a
React render:

- carries each track on from its fix along its speed and course (`advanceTrack`, a rhumb
  line), unless `extrapolate` is off;
- turns it to its course in the scene (`courseToHeading`: a short step along the course
  carried into the scene, so the map's convergence is counted — 1.7° 2° east of the meridian
  at 58° N);
- eases into a new fix over `smoothing` seconds, its position (in degrees) and its heading
  the short way round, instead of jumping;
- moves what `children(track, ref)` attached to `ref`: its `position.x`, `position.z` and
  `rotation.y` only, and its `position.y` once, so a `Tanker`'s buoyancy keeps its own height,
  pitch and roll (its ref is its group).

A new fix is a new array with a changed track (another `time`, position, speed or course).
`annotations` puts a label per track on an `Annotations` layer, anchored to its object's
world matrix, so it follows it.

**Anywhere on the Earth.** Each object is drawn in a group of the layer's, which stands it
upright on the globe where its track is (`placeTrackOnGlobe`): the point the globe places at
its latitude and longitude on the sea's level (`Globe.geodetic`), turned from the scene's up
to the globe's up there by the least rotation (`globeUprightMatrix`, in the sdk). The
object's own X/Z stay the point's in the scene, and its heading is the course's step carried
onto the globe and turned back into the group. Over the globe's flat disc the group is the
identity, so a ship there is drawn exactly as flat; beyond it, it floats on the curved sea —
150 km out, 400 km out, or the mid-Atlantic seen from the North Sea (the `Ships` story's
`far`). No map is involved, unlike `Globe.tangent`, so it holds where the `World`'s
transverse Mercator does not (90° from its meridian); only at the disc's antipode is the turn
ill defined. Without a globe with a frame (a `Scenery` alone), flat on `frame`.

- **Waves far off:** `useBuoyancy` reads the waves drawn under the object anywhere on the
  globe: under a `Scenery` its sampler takes a point along up onto the still sea, into the
  chart the sea is drawn in there (`WaterCharts`, `chartedSeaHeights`), and the pose is the
  object's group's, whose +Y is up there. Its contact foam (a `Tanker` names its group as the
  footprint's `frame`) is taken through the world into the plane the sea draws it in. Checked
  399 km out: the ship rides ±0.2 m about the still sea, its foam at its waterline
  (2026-11-16).
- **Cost:** two `Globe.geodetic` and one `upAt` a track a frame. Each track is an object of
  its own: for thousands, instance them.

## Graticule: `GeoGraticule`

`<GeoGraticule>` draws lines on the Earth — latitude and longitude, the UTM zones and the
nautical time zones — each a width in screen pixels at any distance, from the field out to
the horizon and from space. A layer of its own since 2026-11-03 (it was `SceneryGraticule`,
drawn inside the `Scenery`'s sea, stage and relief shaders, built 2026-10-27): it needs no
`Scenery` and no relief.

```tsx
<World frame={frame} boundary={boundary}>
  <Scenery observer={observer}>
    <ScenerySea />
    <SceneryStage />
    <GeoGraticule
      utm={{ color: '#ffd23f', thickness: 2 }}
      timeZones
      labels={{ latLon: true }}
    />
  </Scenery>
  <GeoRelief layers={layers} />
</World>
```

| Kind | Lines | Default |
|--|--|--|
| `latLon` | parallels and meridians every `interval` degrees; left out, following the zoom (below) | on |
| `utm` | the zones' edges every 6° from 80°S to 84°N, Norway's 32V reaching west to 3°E (56°N–64°N) and Svalbard's 31X, 33X, 35X and 37X edged at 9°, 21°, 33° and 42°E (72°N–84°N); and the latitude bands' parallels every 8° from 80°S, the last (X) 12° to 84°N | off |
| `timeZones` | the nautical time zones: meridians at 7.5° and every 15° from it, and the date line at 180° | off |

Each kind is `true` (its defaults), `false`, or `{ color, thickness, opacity }` (`latLon`
also `interval` and `minSpacing`): white, 1.5 pixels and 0.8 by default. The lines are the
SDK's pristine lines (`pristineLine`, `grid.glsl`, after Ben Golus's grid shader, as `Grid`
and `Surface` draw theirs), their width in screen pixels at any distance, measured by how
fast latitude and longitude change across the pixel (their screen derivatives, longitude's
unwrapped across 180°), so a line is as wide seen edge-on as from above. A set of lines
fades out only where it crowds too close to tell apart, from 6 pixels apart to none at 2:
toward the horizon, and meridians toward the poles. UTM lines go over the time zones', and
those over latitude and longitude.

**Following the zoom.** Without an `interval`, latitude and longitude take one step for the
whole view, the same for meridians and parallels everywhere on screen: the finest of 30°,
10°, 5°, 1°, 30′, 10′, 5′ and 1′ whose lines lie `minSpacing` pixels apart (default 120) on
the ground the view is centred on, and the next finer one fading in as its lines go from
half that apart to all of it (`graticuleStep`). The layer measures it each frame: the
distance along the view's centre to the sea (or, over the horizon, to the horizon), its
pixel's span there, and how foreshortened the ground is (the mean of along and across the
view), so an oblique view follows what it looks at, not what lies under it
(`graticuleViewDegreesPerPixel`, `graticuleDegreesPerPixel`). A first try chose the step pixel by pixel, each direction on
its own: at an angle the parallels, squeezed along the view, dropped to a coarser step than
the meridians, and lines went missing or half faded everywhere but from straight above.

**Where it lies.** A `GeoTileLayer` with no data (see
[The core](#the-core-geotilelayer)): each pixel's lines worked out from where it lies on the
Earth (`vGeoTileWorld`; `graticuleAt`, then `graticuleLines`, `graticule.glsl`), drawn over
everything see-through as a map is (`water` `'clear'`), tested against what is opaque.

- **In a `World` alone,** or with a `frame`: flat on the sea's level (`height`, default 0).
- **With a `GeoRelief` in the `World`:** on the land and the seabed as drawn (`drape`, on by
  default where there is a relief).
- **With a `Scenery`'s sea that has water** — inside the `Scenery`, or anywhere in its `World`
  (`WorldReliefState.sky`): on the sea's level over the sea and on the land above it (`floor`
  0), and hidden while the camera is under the sea's surface (`minHeight` 0 unless given one).
  With the water off, on the dry seabed. Inside the `Scenery`, hidden under the ground too
  (`layerShownAt`).
- **Out to the horizon,** past the camera's far plane (`reach` `'horizon'`): the whole Earth
  is lined from space.
- **Lifted toward the camera** (`lift`), not drawn on the waves: close up, waves higher than
  the lift may cut through it unless an `OITRenderPass` draws it after the sea
  (`LAYERS.OVERLAY`).
- **Past the far plane over land,** at the sea's level: it is not draped on the relief's
  overview (see [Not done](#not-done)). In a `Scenery` with the water off and no relief, at
  `height`, not on the stage's flat seabed: set `height` to its depth.

**Cost**, measured in the `Graticule` story (Iris Xe, 1 megapixel, 30 km over the North Sea,
latitude and longitude and the UTM zones): about 1.5 ms of GPU flat (`drape` false, 82k
triangles), 1.8 ms draped (118k), the frame about 14 ms against 11.2 without. Draped with a
floor, the tiles wholly at or below it — the open sea — are drawn flat in a draw of their
own, and only the coast and the land are draped: before that split, 330k triangles and
about 4 ms. Most pixels lie far from every line and skip the lines' work after one test per
kind (`graticuleClear`: exact, a line covers nothing past its width and its softening); each
pixel still works out where it lies. With no kind on, or hidden, nothing is drawn and no
tile chosen; the step and the origin are set once a frame on the CPU. Taken out of the
sea's, the stages' and the relief's shaders, the lines no longer cost them a uniform branch
and their code, nor the bakes a define of their own (`SCENERY_NO_GRATICULE`, gone).

**Labels** (`labels`, off by default): `true` names every kind drawn, or per kind
`{ latLon, utm, timeZones }`, each `true` or its own look; a kind not drawn is not named,
and each takes its lines' colour unless given its own (`graticuleLatLonLabels`,
`graticuleZoneLabelsOf`). Latitude and longitude's (`labels: { latLon: true }`): each line's name, `60°30′N`,
`2°E`, painted flat on the sea's level along it (a `LabelLayer`, see
[labels.md](./labels.md)), a parallel's in the middle of a cell along it, a meridian's in
the middle of a cell along it, at least `reach` lines (default 10) either way from where the
view is centred (`graticuleLabels`, named by `graticuleLabelText`: minutes and seconds only
as the step needs). **Every line is named**, each once every `k` cells along it: `density`
(0.1–1, default 0.5) sets `k` (`graticuleLabelPeriod`: 4 at 1, 8 at 0.5, 40 at 0.1). A
parallel's name reaches the meridians either side of it and a meridian's the parallels
above and below, so names closer than 4 cells along a line would meet across a crossing,
however placed. The names are spread by `graticuleLabelPattern`: parallel `i` in the
columns `≡ s·i`, meridian `j` in the rows `≡ t·j + h` (mod `k`), the pattern that never
meets and keeps every name farthest from every other, found once per `k` (`s` 3 for 8: a
lattice, where `s` 1 — the first try — set them in diagonal bands; `k` 4 and 6 allow
diagonals only). **Toward the poles** the meridians close in: the names' columns widen to
`m` meridians (`graticuleLabelThinning`, a power of two, so those named farther poleward
are among those nearer), once they would be closer than 4/5 of their spacing at the
latitude the font is sized at (the field's); a row between parallels of different `m`
names no meridians. Where they lie depends on the step, density and that latitude alone.
Their font is a fraction (`size`, default 0.18) of a cell's narrower side, the
east–west one, which shrinks with the cosine of the latitude (`graticuleLabelSize`): sized
by the step alone, a parallel's labels ran into each other end to end at 58°N. A test
keeps every label clear of every other at any latitude up to 88°, step and density, drawn
smooth too. They
follow **the step the lines are seen at**: the finer of the two drawn once its weight passes
0.55, back below 0.45 (`graticuleLabelStep`, `GRATICULE_LABEL_SWITCH`). Following the step
`graticuleStep` chooses, the coarser, they doubled — up to six times — as the view tilted,
while the finer lines, all but faded in, kept the cells the same on screen. `sizing`:
`'stepped'` (default) sizes them by that step, fixed between changes of it, so they stay
glued; `'smooth'` by the lines' spacing between their two steps on a log scale
(`graticuleLabelSpacing`), set on the GPU each frame (`LabelLayer`'s `scaleRef`), so they
scale with the cells and never jump, up to `GRATICULE_LABEL_SMOOTH_MAX` (1.6) times the
stepped size. They come and go with the lines but never slide, and the layer writes nothing
again while the nearest lines to the view's centre stay the same: where the view meets the
sea, or, looking past the horizon, the horizon the way it looks (`graticuleLabelCentre`),
where the step is judged then — centred under the camera, they were drawn at a step meant
for the horizon right below it, several times too large. In a label layer's default look
(a thin crisp halo, turned to read left to right; see labels.md), in the lines' colour,
never faded for being seen at a slant (`minFacing` 0, `GRATICULE_LABEL_STYLE`) but when too small on screen as seen
(`minPixels`, their slant included: toward the horizon they thin to slivers that would only
shimmer), and never drawn larger than 48 pixels (`maxPixels`: nearer, shrunk to it),
always centred (`align`, `baseline` and `offset`
fixed), lifted over the waves near the field (`lift`, 5 % of the font, 5 m at least). They
fade out just before the camera's far plane rather than be cut by it (see labels.md): a
farther plane shows them farther. Each lies at sea level or over the highest ground of the
relief under it, its text at its largest (`'smooth'`), as `GeoLabels`' do (`heightAt`,
`useReliefCeiling`): the plateau of southern Norway, 1–1.5 km high, buried the names lying at
sea level in all but its fjords, seen from 530 km up. Kept by their lines and places (`Label.id`) as
their heights change. Where labels meet on screen they give way to data labels (`priority` −1,
`GRATICULE_LABEL_PRIORITY`; see labels.md, *Overlap and priority*).

Found on the way: `globeSphereOffset` lost the latitude across the Earth from the field,
where `e² / (q + w)` rounds to nothing in 32-bit floats: speckled lines and missing
meridians along 180° seen from Volve. It is `w − q` there, written so neither cancels.

**Close in, the lines are measured from under the camera.** Latitude and longitude are near
1 radian, which 32-bit floats hold to about half a metre: a few hundred metres up, the
lines' offsets and their change over a pixel came in steps of that, and the lines broke
into parallel strands and dashes. Each frame the lines are drawn, `setGraticuleOrigin`
works out in 64-bit floats where the ground under the camera lies: its whole degrees and
what is left of them (`uGraticuleBase`), its offset on the globe's sphere
(`uGraticuleOrigin`), and the latitude's change as a series in the sphere's latitude
offset (`uGraticuleSeries`, three terms by central differences of
`Globe.sphereGeographicLatitude`). `graticuleAt` takes a pixel's latitude and longitude as
whole degrees plus what is left (`local`), from the sphere offset's difference — the
longitude in closed form, everywhere; the latitude by the series, within 0.03 rad (~190 km)
north or south of the camera — which 32-bit floats hold to a centimetre (a test emulates it
in `Math.fround`); farther north or south, from the latitude itself, where a pixel is far
larger than its error. Not limited by longitude: about a pole, ground a few kilometres off
lies at any longitude, and the latitude itself is coarsest there (an `asin` near 1: tens
of metres), so the ring around a polar cap came out grainy. Every line's offset is measured along `base + local` (`graticuleOffAt`): the whole
degrees brought to the nearest line first (exact for steps of whole degrees, none for
steps that divide a degree), then `local`; the UTM zones' and time zones' edges the same
way. Only the geometry's precision changed: still a geometric measure in each pixel, so
it holds with any depth buffer. ⚠️ Measured from the camera's longitude, a meridian may lie
a turn away from it: anything not reduced by a step that divides 360° (the UTM zones'
exceptions about Norway and Svalbard, at 3°, 9°, 21° and 33°E) is taken the shorter way
round (`graticuleFromLon`). Looking across the pole, they were 360° out and vanished.

**Toward the poles, cells keep their proportion.** Meridians close in by the cosine of the
latitude while parallels stay as far apart, so cells narrow to slivers: at 0.5° over 89°N,
720 meridians lay a kilometre apart (3–4 px from 174 km up), a moiré just above the
crowding fade. Now each band between two parallels draws every m-th meridian
(`graticuleMeridianThinning`): the least that keeps its cells at least half as wide as
tall (`GRATICULE_CELL_ASPECT`) where they are narrowest, at its poleward parallel. `m` steps
by twos or threes (`graticuleMeridianChain`), each dividing the meridians round the Earth
— so cells keep between ½ and 1.5 times as wide as tall, those kept meet themselves evenly
at the date line, and are among those kept nearer the equator — while four or more are
left (`GRATICULE_MIN_MERIDIANS`); past that, none: a plain cap. The band reaching the pole
keeps its meridians only if its parallel lies within 60° (`GRATICULE_POLE_CAP`; 30°: twelve
to the pole), else it is a cap too. Changing only at a parallel — the shader tells the band
by which side of the nearest parallel a pixel lies — the meridians are cut clean under it,
never faded. Judged on the ground, not on screen, so nothing pops as the view moves. So 10°
draws every 2nd from 60°, every 4th from 70°, none past 80°; 0.5° every 16th (8°) from
87.5°, 48th (24°) from 88°, 144th (72°) from 89°, none past 89.5°. Each step's chain (twelve at most,
`GRATICULE_THINNING_MAX`) is set with the step (`setGraticuleStep`, `uGraticuleThinning`),
the finer step's beside it, so the shader picks from it unrolled. The labels follow
(`graticuleLabelColumns`): their columns as wide as the meridians drawn either side, so a
meridian is named only where it is drawn, and a parallel in the middle of the narrower
drawn cell beside it. No parallel is drawn at a pole itself, a point that came out as a
ring a line wide. UTM and the time zones are left as they are (UTM stops at 84°N and 80°S
anyway).

Labels are drawn with the layer while it is `visible`, whatever its heights (`minHeight`,
`maxHeight`); each kind a `LabelLayer` of its own inside the `GeoGraticule`, placed by the
layer's globe and step — there is no label component to mount on its own.

**Zone names** (`labels: { utm: true, timeZones: true }`, off by default): the
UTM zones and the nautical time zones name areas, not lines, so each cell is named once, at
its middle, flat on the sea reading east (`graticuleZoneLabels`). UTM zones as their
projections are named, `32N`, `23S` (`utmZoneLabelText`), in cells by zone and latitude band
(`utmZoneCells`): every 6°, bands every 8° from 80°S, X 12° to 84°N, Norway's 31V/32V split
at 3°E and Svalbard's 31X, 33X, 35X and 37X (no 32X, 34X or 36X), as the lines draw them.
Time zones by their offset, `UTC+1`, `UTC−3` (a true minus), `UTC±0`
(`timeZoneLabelText`), 15° about every 15th meridian, the zone about 180° split at the date
line into UTC+12 and UTC−12, in the same rows as the UTM bands (`timeZoneCells`), so a
zone is named wherever along it the view is. Each name as large as `size` (0.18) of its
cell's narrower side, east–west at its poleward edge (`graticuleZoneLabelSize`), so it
fits its cell at any latitude: a label's own size (`Label.size`, see labels.md), the layer
at `size` 1. All of them at once — about 1200 UTM names, 500 time zones — made once for the
globe's place on the Earth, nothing written as the view moves; those facing away are not
drawn. Their look is latitude and longitude's (`GRATICULE_LABEL_STYLE` over a label layer's
defaults: flipped to read, 48 pixels at the most, depth tested), in their lines' colour, each
over the highest ground of the relief under it, lifted 5 m and 1 m more per
kilometre off, over the waves near the field and clear of the sea far off. Where labels meet
on screen they give way to latitude and longitude's (`priority` −2,
`GRATICULE_ZONE_LABEL_PRIORITY`); a UTM zone's and a time zone's name, of one priority,
keep whichever was shown first. Tests keep the
cells tiling 80°S–84°N without gaps, the exceptions as drawn, and every name clear of every
other and inside its cell.

## On a map: the twins

Each layer has a twin for a `GeoMap` or a `Minimap` that takes the same props — its data, its
style and its band of heights — so one object of props draws it in the scene and on the map:

```tsx
const discoveries = { data, style: f => ({ fill: colour(f) }), maxHeight: 1500000 };
<GeoPolygons {...discoveries} />    // in the scene
<GeoMapPolygons {...discoveries} /> // on a map
```

`GeoMapPolygons` (↔ `GeoPolygons`), `GeoMapLines` (↔ `GeoLines`), `GeoMapPoints` (↔
`GeoPoints`), `GeoMapJsonLayer` (↔ `GeoJsonLayer`), `GeoMapTubes` (↔ `GeoTubes`, drawn as
lines), `GeoMapSymbols` (↔ `GeoSymbols`), `GeoMapLabels` (↔ `GeoLabels`), `GeoMapGraticule` (↔ `GeoGraticule`) and
`GeoMapTracks` (↔ `GeoTracks`), and `GeoMapFields` for the `World`'s fields. They draw on the
map's canvas: carried to scene X/Z once (densified every 0.05° so long edges keep their
shape) for the scene's map, and straight into a projection's plane in one, so data far from
the scene lands where it is; those off the map passed over, vertices closer than a pixel
dropped, what is left cut to the map and a margin (`traceMapPixels`), so the scene's own data
is drawn as it is: no simpler copy is needed. `filter` leaves out what would clutter a small
map (the `Pipelines` story's subsea templates). The value layers' twins, `GeoMapGridLayer` (↔
`GeoGridLayer`) and `GeoMapPointHeatMap` (↔ `GeoPointHeatMap`), draw in the map's WebGL context
instead, from the scene layer's tiles (see [heat-maps.md](./heat-maps.md#on-a-map)). Nothing is
mirrored: a map shows what is declared in it. See
[geo-map.md](./geo-map.md#the-scenes-layers-on-a-map).

## Helpers (sdk)

`geoFeaturesFromGeoJson`, `densifyPlanarGeometry`, `projectGeoFeature`; `polygonLabelPoint`,
`polygonLabelRect`, `polygonLabelPlaces`, `polygonMainAxis` (where a label goes in a
polygon); `layerVisibilityAt`, `layerShownAt` (see [When a layer is drawn](#when-a-layer-is-drawn)),
`layerExtentVisibilityAt` (a band of heights on a map); drawing on a map's canvas
(`sdk/layers/map-draw.ts`: `traceMapPixels`, `mapPathData`, `mapViewGeoLine`,
`mapViewLonLatBox`, `lonLatBoxesMeet`, `paintMapPath`, `drawMapLabel`, `MapLabelSpacer`;
`sdk/layers/map-vector.ts`: `MapPixelPaths`, `paintMapLine`, `paintMapPoints`, `paintMapPattern`,
`strokeMapOutline`, `strokeMapRings`, `mapPointDepth`);
`advanceTrack`, `courseToHeading`, `knots`; `globeUprightMatrix` (what is drawn flat about a
point, stood upright on the globe there, through no map); `buildVectorCells`,
`packGeoShapes`, `geoShapesKey` (polygons per pixel); `geoDistance`, `greatCircleSteps`, `joinNearestEnd`, `simplifyGeoLine`
(lines in longitude and latitude); `packGeoTubeRoutes`, `geoTubeNodesAround`,
`layGeoTubeNodes`, `liftGeoTubeNodes`, `geoSpanLift` (tubes' nodes); `conformalOffset`
(`Globe.sphereOffset` without a globe, for workers);
`createTubeSegmentGeometry` and the GLSL chunks `tube-segment.glsl` and `tube-rim.glsl`
(tubes drawn in the vertex shader, shared with `Trajectory`);
`geoFrameXZ` (the reverse of `geoFrameLonLat`); the geographic tiles
on a globe, shared with the relief (`sdk/tiles/geo-tile-globe.ts`: `geoTileLayout`,
`geoTileOffsets`, `geoTileSquare`, …) and its GLSL (`shaderLib/geo-tile.glsl`, with
`geoTileFrom`); soft swaps between levels of detail for any quadtree
(`sdk/tiles/tile-transitions.ts`: `TileTransitions`, `tileOffsetIn`); one quadtree layer
laid on another's tiles (`sdk/tiles/tile-cover.ts`: `tilesUnder`, `tileAncestors`,
`composeTileOffsets`); and the graticule's lines for any shader on the globe
(`sdk/materials/graticule.ts`: its uniforms, its step for a view, `graticuleStep`,
`graticuleViewDegreesPerPixel`, and where they are measured from, `setGraticuleOrigin`;
`shaderLib/graticule.glsl`: `graticuleAt`, then `graticuleLines`).

## Not done

- **On the land, through the air**: draped over land, a layer is not hazed with distance as
  the land is (`reliefThroughAir`); seen from space, not lit as the land is.
- **The relief past the far plane**: there only its overview is drawn. `GeoTubes` and
  `GeoSymbols` stand on its tiles' ground (`heightAt`, from the tiles in), but a draped
  `GeoTileLayer` lies flat at the sea's level there (composited by the overview, which lies there
  too, so it shows where the overview draws, but with no relief under it in depth); and what lies
  under the ground is hidden only below the sea's `depth` (`scenerySeaCover`), not under the
  relief's own land and seabed. Reading the overview's index (`SceneryReliefAtlas`) per
  vertex would mend both.
- **Labels on the ground**: `GeoLabels` lie flat at a height (the sea's, say), not on the
  relief. Draped labels would ask the worker (`sampleReliefSource`) rather than pin tiles
  under hundreds of features.
- **On the sea's own surface**: polygons are drawn over the sea, lifted; waves higher than the
  lift show through close up. In the sea's shader they would lie on the waves.
- **Picking**: every feature under the pointer (the overlapping polygons under the top one), and
  layers over an interactive one that should block it (an occluder layer, needing its own
  design); and tubes and symbols (`Symbols` takes pointer events; `GeoSymbols` does not pass them
  on yet).
- **Tubes' nodes** are laid on the main thread; for a much larger network than the demo's,
  lay them on a worker and cull those behind the camera.
- **Instanced tracks** for large fleets, and a time scale for replaying a feed.
- **Wells, surfaces and models on the Earth** as layers — a region's wells with their related
  data close up, surfaces in their own CRS, glTF models on the relief: a draft plan,
  [geo-subsurface.md](./geo-subsurface.md).
- Features across the 180th meridian.
