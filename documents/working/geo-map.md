# GeoMap: a map of the Earth, on its own or over the 3D view

`GeoMap` is a 2D map: the relief drawn top-down from the same tiles as a `GeoRelief` (see
[relief.md](./relief.md) and [tiles.md](./tiles.md)), shaded by the ground's slope or as an
outline, in the scene's own map or a projection of the whole world, with layers over it. It
fills its container — a page, a `Panel`, an `Overlay` item — and draws on a canvas and a WebGL
context of its own, only when its view changes or tiles come in, so it costs no frame of the 3D
view's. It needs no 3D view at all: a map page of its own is a `GeoMap` in a `div`.

A `Minimap` ([minimap.md](../minimap.md)) is a `GeoMap` in a resizable, closable panel, with a
`GeoMapCamera` in it following the camera.

```tsx
// A map of its own, filling the page.
<GeneratorsProvider registry={registry /* with the dataTile generator */}>
  <div style={{ position: 'fixed', inset: 0 }}>
    <GeoMap frame={frame} layers={reliefLayers} defaultView={{ center: [2, 58.4], extent: 400000 }}>
      <GeoMapGraticule latLon labels />
      <GeoMapPolygons {...discoveries} />
      <GeoMapScenePoints points={[{ at: [0, 0], label: 'Volve' }]} />
    </GeoMap>
  </div>
</GeneratorsProvider>

// Over the 3D view, filling it, with the camera on it: in an Overlay in the World.
<Canvas>
  <World frame={frame}>
    <Overlay>
      <OverlayItem anchor="fill">
        <GeoMap layers={reliefLayers}>
          <GeoMapFields />
          <GeoMapCamera>
            <GeoMapTargetMarker />
            <GeoMapCameraMarker />
          </GeoMapCamera>
        </GeoMap>
      </OverlayItem>
    </Overlay>
  </World>
</Canvas>
```

Story: `Components/Html/GeoMap` (`src/components/Html/GeoMap/GeoMap.stories.tsx`), a map of
its own with no 3D view; `Components/Html/Overlay`, a full-view map over the 3D view.

## What it shows

- **The relief**, as a `GeoRelief` takes it: `layers` (ids coarse to fine, `feather` as the
  stage's) and `depth` (the flat seabed where no layer has data, default 100 m), merged onto the
  relief's data tiles by the `dataTile` generator exactly as the scene's are, their relief alone
  (`buildDataTileRelief`: no meshes); coloured by `color`, `contours` and `layerLooks` (default
  the terrain ramp over the bathymetry ramp). The two take the same props (`ReliefSourceProps`,
  `ReliefLookProps`): give one object to both and the map shows the scene's ground as the scene
  colours it. Both draw from `useReliefLooks`, which writes the looks texture by value. Without
  `layers`, or without a `GeneratorsProvider`, no relief is drawn: the `background` shows.
- **Where its tiles come from**: always a store of the data tiles (`TileStore`, see
  [tiles.md](./tiles.md#the-store)). In a `World` whose `GeoRelief` holds the same relief — the
  same layers and depth (`reliefSourceKey`) — the World's, beside the 3D view, its wants in a
  lane of their own, one load at a time
  ([tiles-redesign.md](./tiles-redesign.md#the-minimaps-selection-and-parts-on-demand-2026-12-08)).
  Elsewhere — other layers, or outside a `World` — a store of the map's own: no base level, two
  loads at a time, as many tiles kept as most of its slots hold, flushed by the map as it
  chooses (no `World` runs it), made anew for another relief and let go with the map.
- **The tiles it reads** (`TopDownTileSelection`, `selectGeoMapTiles`): over what it shows,
  down to the depth whose cells (128 to a tile) span at most `cellPixels` device pixels
  (default 2; `geoTileDepthFor`) — no finer than half its slots hold — or one level past a tile
  with no finer data under it (`pastLeaf`). A tile is gone into only once it is in, so the map
  fills in from the roots, coarse to fine (in the World's store from its base level, in at
  once), and where a tile is not in yet its nearest ancestor that is stands in. The tiles'
  heights, normals and layers are the store's slots in the map's own context
  (`reliefStoreSlots`), and the fragment shader (`geo-map-fragment.glsl`) reads the ground per
  pixel through an index of the tiles drawn (`relief-atlas.glsl`, `SceneryReliefAtlas`, about
  the view's middle so it keeps its precision at metre-sized cells), bilinear between their
  nodes.
- **`mode="shaded"`** (default): colour by height, lit from the upper left of the screen by the
  slope, from the tiles' normals filtered between their nodes as the stage shades them
  (`shading.exaggeration` 2, `shading.strength` 0.8). **`"outline"`**: the coast (where the
  height crosses the sea's level, one pixel wide), the contours if the look has them, over a
  faint land fill (`outline`).
- **Its frame**: `frame`, or the enclosing `World`'s. Without one it draws nothing (and warns).

## The view

The view is a longitude and latitude at the middle, an extent and a rotation (radians clockwise
from north to up): `GeoMapView`. The middle is geographic, not scene X/Z, so a map in a
projection of the whole world pans anywhere on the Earth — to the other side of it, where the
scene's own map does not reach — the globe kept within its frame.

- **The extent is the zoom**: ground metres across the map's shorter side at the latitude of
  the frame's origin. A pan leaves it as it is, so the map pans without zooming, as a slippy
  map does. In the scene's map, Equal Earth and a Lambert cone (which follows the view) the
  middle shows that much ground wherever it is; Web Mercator scales the Earth by 1 / cos φ, so
  there the ground across the middle is the extent times the scale at the frame's latitude over
  the scale at the middle's (`geoMapScaleAt`): less toward the poles, more toward the equator.
  The layers' bands, `minExtent`, `maxExtent`, `globalFrom` and a minimap's `zooms` are all
  measured in it, so none of them changes under a pan, nor does the graticule's step (taken
  from the plane); the extent label and the scale bar measure the ground at the middle, and
  do. With `'auto'`, the ground at the middle changes by that ratio as the projection changes:
  noticeably only where the middle is far from the frame's latitude.
- **Controlled or not**: `view` (changes to it are eased into), or `defaultView` (default 50 km
  across the frame's origin); `onViewChange` is told the view once a pan or a zoom by the user
  has settled — not on every frame of it. A ref (`GeoMapHandle`) reads and sets it:
  `getView()`, `setView(view, animate)`, `zoomBy(factor)`.
- **Limits**: `minExtent` (default 100 m) and `maxExtent` (default 40 000 km); a zoom eases over
  `smoothing` seconds (default 0.2, to close all but 1/e of it), in log space.
- **The globe kept within the frame** (`geoMapKeepWorld`), in a projection of the whole world
  (so with `'auto'` past `globalFrom`): a zoom out stops where the whole globe fits the map (an
  Equal Earth map of 1220 × 1025 at some 29 000 km across), and north–south a pan stops at the
  globe's edge — the frame stays on the globe where the globe is taller than it, the globe
  inside the frame where it is not. East–west the projection follows the middle's meridian, so
  a pan turns the globe and never takes it out of the frame. The scene's own map is left as it
  is: it holds about its frame only.
- **North up**: in the scene's map, its grid north; in a projection, true north. The compass
  turns with the map; a click on it turns the map north up again, eased (`onCompassClick` to do
  otherwise, as a minimap toggles heading-up). A rotation set (`view`, `setView` with
  `animate`) is eased into the short way round, as the zoom is (`smoothing`).

## Interaction

- **Drag** (the left button, or a finger) pans it: the ground under the pointer follows the
  pointer (`mapViewLonLatAt`, in any projection), and the zoom holds (see the extent, above).
  A map following something (a `GeoMapCamera` with `follow`) is dragged off what it follows,
  and eases back when let go.
- **The wheel** zooms `'smooth'`ly about the pointer — the ground under it stays under it while
  the zoom eases (`mapViewZoomAt`) — or by `'steps'` (`onStepZoom`, the host's levels, else half
  and double), or not at all (`wheel`). A trackpad's flicks add up to a step.
- **Pinch** zooms about the fingers' middle; **a double click** zooms in about the pointer, with
  Shift out (`doubleClickZoom`).
- **Turn** (`rotate`, on by default; a `Minimap` turns only by its compass): two fingers twisted
  past about 10° turn it with them, about their middle, as they pinch; a drag with the right
  button, or with Ctrl and the left, turns it about the map's middle, the ground following the
  pointer round it (the browser's menu is not shown over the map); Shift with ← and → turns it
  15°. Let go within 7° of north, it eases north up; the compass eases it there from anywhere.
  A map turned to a camera's heading (`headingUp`) is not turned by hand. `onViewChange` is told
  the rotation once it has settled.
- **Keys**, the map focused (`keyboard`): the arrows pan an eighth of it, + and − step the zoom,
  Shift with ← and → turn it.
  The map is an `application` to assistive technology (`aria-roledescription="map"`).
- **Hover and click** on its layers' features: see [Pointer events](#pointer-events).
- **The scene does not hear it.** Over the 3D view, in an `Overlay` or a `CanvasHtml`, a press,
  a wheel or a click on the map does not reach the scene's controls (see
  [overlay.md](../overlay.md)).

## Projection

`projection` is what the map is drawn in:

| | |
|--|--|
| `'scene'` | the scene's own map: the `frame`'s projection, a transverse Mercator such as UTM. What the 3D view shows; true to scale for a few hundred kilometres about it, and ever more distorted past that. Past 500 km across it is drawn on a finer grid, and where the map stops holding — a point does not come back through it, or a cell spans its far meridian or a pole — it is left out, the background showing, rather than smeared. |
| `'web-mercator'` | conformal: shapes and bearings hold, but areas grow toward the poles (twice as wide at 60°) and it ends at 85.05°. |
| `'equal-earth'` | equal-area: the whole world, every region its true size against the others; shapes squeezed toward the poles, which are lines on its rounded outline. |
| `'lambert-conformal-conic'` | conformal, and nearly true to scale between its two standard parallels: a region wider east–west than north–south at middle latitudes. Its parallels follow the view — a sixth of the map in from its top and bottom (`lambertParallelsFor`), kept in the middle's hemisphere 10° to 80° from the equator, so it never flattens into Mercator nor fans out — unless fixed with `lambertParallels`; its origin is the middle's parallel. The projection of a region, it zooms out no further than 60° of latitude across the map's longer side (`LAMBERT_MAX_SPAN`, some 6700 km). |
| `'auto'` (default) | the scene's map up to `globalFrom` (default 2000 km across), `globalProjection` (default `'web-mercator'`) past it, and back below 80 % of it. |

- **About the middle.** A projection's plane (`mapPlane`) is centred on the meridian under the
  map's middle, so the antimeridian is its edge, never a seam across it. The view
  (`geoMapView`) keeps its middle, its ground metres a pixel there (the scale bar is true
  there), and its way up.
- **Layers need nothing.** Points in scene X/Z go through the frame and the projection
  (`mapViewToPixel`); points in longitude and latitude straight into the plane
  (`mapViewLonLatToPixel`, `mapViewGeoPixel`), so data far from the scene lands where it is.
- **The field's data stays on one side of the edge.** Wrapped point by point about the
  middle's meridian, data the edge runs through — a pipeline crossing it, the map about the
  far side of the Earth — would be split between the map's two sides, joined by lines across
  it. So the layers are told a view (`GeoMapState.view`) whose points are placed about the
  frame's longitude (`mapViewNear`, `MapPlane.nearTo`): each the short way round from the
  field, the field's data together on the side the frame lies on — past the edge, over the
  background, where it lies across it — and moving to the other side all at once as the
  frame's longitude does. Every layer, marker and SVG helper draws in it.
- **What spans the world is cut at the edge.** The graticule and its zones draw in
  `GeoMapState.worldView`, about the middle, each line in runs that end at the edge on its
  own side (`mapViewLonLatRuns`, `splitAtMapEdge`): none across the map, none past its outline.
  A layer of your own with data spanning the world should do the same.
- **Drawn per pixel.** The grid's vertices carry their longitude and latitude, and their point
  of the plane, from which the fragment shader masks off what lies past the projection's
  outline. Past 100 m a device pixel they are worked out per pixel from the plane
  (`geoMapLonLat`, each projection's inverse in GLSL), as is the scene's map seen wide from
  directions; every angle that becomes a longitude or latitude there is taken by `atanPrecise`
  (`precise-angles.glsl`): ANGLE's own `atan` and `asin` on Direct3D are off by 35–160 m, a
  pixel or two of such a view, against the layers drawn from the CPU (2026-11-15). Tiles are
  chosen by each one's own scale: Web Mercator toward the poles gets finer ones.
- **A change cross-fades** over `GEO_MAP_PROJECTION_FADE` (0.3 s): both views are drawn, added
  premultiplied. The layers move to the new one at once.
- **The zone's bounds.** In the scene's map a dashed outline marks the zone it is laid out for:
  by default the `frame`'s UTM zone (`zoneBounds` to give another, `false` for none;
  `zoneColor`). It is hidden in a projection.

## Layers

Children are drawn over the relief: value layers in its WebGL context, then on two 2D canvases,
or in an SVG over them. Moving, the map draws them without a React render: they are told the map's state (`GeoMapState`: its view,
and the same about the map's middle for what spans the world (`worldView`, see Projection),
extent, compass angle, projection, the frame's conversions, the camera with a
`GeoMapCamera`, and `labelSpacer`, which every layer's labels on a canvas take their room
from — so no label covers another, the layers drawn first winning, nor the map's own compass,
buttons and labels).

- **WebGL**: the value layers' twins (`GeoMapGridLayer`, `GeoMapPointHeatMap`), over the relief
  and under the canvases, coloured per pixel from data tiles (see
  [The scene's layers on a map](#the-scenes-layers-on-a-map)).
- **The canvas** (`useGeoMapCanvasLayer(draw, { tier, order })`, `GeoMapCanvasLayer`): `draw(ctx,
  state)` in the map's CSS pixels, called when the map changes and when the layer asks
  (`invalidate`). Two tiers: `'features'`, drawn again when the map moves or a layer changes;
  and `'live'`, over it, drawn again also as the camera moves (the camera's cone, tracks), so a
  still map whose camera moves does not redraw its features. By `order`, then in the order they
  came. A tier with no layers is not composited.
- **SVG** (`GeoMapSvgLayer`, `useGeoMapFrame`): for a few things that are elements of their own —
  the camera's and the target's markers, dragged and dropped. Many things are far cheaper on
  the canvas, whose layers answer the pointer too ([Pointer events](#pointer-events)).
- **Ready-made, in scene X/Z**: `GeoMapScenePoints` (dots with labels that keep out of each other's
  way), `GeoMapPolyline` (a line or a filled outline, dashed or not).
- **The helpers** (`sdk/layers/map-draw`, free of three.js): `traceMapPixels` (a path cut to
  the map), `mapViewGeoLine` (a line of the Earth in pixels, vertices closer than a pixel
  dropped), `mapViewLonLatBox` and `lonLatBoxesMeet` (what the map shows, to pass over what it
  does not), `paintMapPath`, `drawMapLabel` and `MapLabelSpacer` (labels that do not overlap);
  the vector twins' painters (`sdk/layers/map-vector`): `MapPixelPaths` (a layer's paths in
  pixels, cut to the map and at its edge, kept flat from one drawing to the next), `strokeMapOutline`,
  `strokeMapRings` (outlines, none along a cut),
  `paintMapPattern`, `paintMapLine`, `paintMapPoints`, `traceMapPointShape`; and what the pointer
  is tested with (`MapPixelPaths.distanceTo`, `contains`, `mapPointsHit`,
  `mapPointShapeDistance`).
- `useGeoMap()` (`project`, `projectLonLat`, `unproject`, `state`) for your own.

⚠️ **Cut paths to the map.** A canvas, as a browser does an SVG path, strokes, dashes and fills
a path at its full length, off the map or not. Zoomed in to a kilometre, a route running on past
the map reaches a million pixels beyond it: when the minimap's layers were SVG, the `Pipelines`
story's routes took 120–160 ms a frame while the camera moved, and 17 ms once cut. The
ready-made layers write only what lies on the map and a margin round it (`traceMapPixels`,
`mapClipRect`). A layer of your own drawing long paths should do the same.

```tsx
const Rings = ({ at }: { at: [number, number] }) => {
  const draw = useCallback<GeoMapCanvasDraw>((ctx, { view }) => {
    const [x, y] = mapViewToPixel(view, at[0], at[1]);
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    paintMapPath(ctx, { stroke: '#ff5a36', strokeWidth: 2 });
  }, [at]);
  return <GeoMapCanvasLayer draw={draw} />;
};
```

## The scene's layers on a map

Each of the scene's geographic layers has a twin on the map that takes the same props: its
data, its style and its band of camera heights. Declare the data once, as an object, and give
it to both:

```tsx
const discoveries = {
  data,
  style: (f: GeoFeature<Discovery>) => ({ fill: f.properties.gas ? '#e5383b' : '#2fbf4a' }),
  maxHeight: 1500000,
};

<World frame={frame}>
  <GeoPolygons {...discoveries} />           {/* in the scene */}
  <Overlay>
    <Minimap layers={reliefLayers}>
      <GeoMapPolygons {...discoveries} />    {/* on the map */}
    </Minimap>
  </Overlay>
</World>
```

| scene | map | drawn as |
|--|--|--|
| `GeoRelief` | `GeoMap` itself (`layers`, `depth`, `color`, `contours`, `layerLooks`) | the relief, shaded or as an outline |
| `GeoPolygons` | `GeoMapPolygons` | filled, patterned and outlined (`strokeWidth` in pixels, `strokeAlign` about the edge; a style's own too) |
| `GeoLines` | `GeoMapLines` | lines of their styles' widths, casings, dashes and caps |
| `GeoPoints` | `GeoMapPoints` | shapes of their styles' sizes, with outlines, thinned as the map zooms out as the scene thins them (`spacing`, `priority`) |
| `GeoJsonLayer` | `GeoMapJsonLayer` | every kind in one layer, as the three above draw them (`polygons`, `lines`, `points`, `pointSpacing`) |
| `GeoTubes` | `GeoMapTubes` | lines `strokeWidth` pixels wide, over a dark casing (`casing`); a width per feature |
| `GeoSymbols` | `GeoMapSymbols` | dots `radius` pixels across; a radius per feature |
| `GeoLabels` | `GeoMapLabels` | text with a halo: a polygon's where it has the most room (`polygonLabelPoint`), a line's at its middle, a point's beside it; left out where one would cover another |
| `GeoGraticule` | `GeoMapGraticule` | latitude and longitude by the same steps (`graticuleStep`), thinned toward the poles as the scene's are (`graticuleMeridianThinning`); the UTM zones' edges; the time zones' meridians; named along the edges and in the cells |
| `GeoGridLayer` | `GeoMapGridLayer` | in the map's WebGL context over the relief, from the same tiles, interpolated and coloured per pixel through the same ramp; contour lines, not their labels |
| `GeoPointHeatMap` | `GeoMapPointHeatMap` | as `GeoMapGridLayer`: the points made a field the same way (`aggregate`, `kernel`, `radius`) |
| `GeoTracks` | `GeoMapTracks` | an arrow per track turned to its course, carried on between fixes by the same dead reckoning (`advanceTrack`), its annotation's text beside it; drawn again five times a second while they move |
| the `World`'s fields | `GeoMapFields` | each `UtmArea` with a `boundary` where it lies now, and the anchored stage's area highlighted |

- **What shows when.** A twin takes the scene layer's band of camera heights (`minHeight`,
  `maxHeight`, `fade`) to the extents a map shows from those heights
  (`layerExtentVisibilityAt`): `heightPerExtent` times them, 4 by default — a minimap's
  `autoZoomFactor`, so an adaptive minimap shows a layer when the scene does. Give `minExtent`
  and `maxExtent` for a band of its own.
- **Drawn as the scene draws them.** The vector twins (`GeoMapPolygons`, `GeoMapLines`,
  `GeoMapPoints`, `GeoMapJsonLayer`, `GeoMapTubes`) are one layer underneath, as their scene
  layers are: the polygons' fills and patterns under their outlines, under the lines and points,
  each in the data's order. Patterns are laid on the map's plane from the scene's origin (the
  scene's X and -Z in its own map) and dashes along each line from its start, so both stay put as
  the map pans — patterns exactly in the scene's map and Web Mercator, about the field in Equal
  Earth and a Lambert cone, whose planes change with the view — their spacing kept by powers of
  two as it zooms, as the scene keeps them. Points are thinned by the
  same squares (`geoPointLevels`), at the depth the map's scale draws (`mapPointDepth`). Where
  polygons overlap, their fills blend whatever the scene's `blendOverlaps`: the map's layers
  share one canvas.
- **Map-only options**: `filter` (what would clutter a small map: subsea templates under their
  platforms), `order`, the widths and radii in pixels.
- **Value layers in the map's WebGL context.** `GeoMapGridLayer` and `GeoMapPointHeatMap` hold
  data, not colours, as their scene layers do (see [heat-maps.md](./heat-maps.md)): in a
  `World` they draw from the scene layer's tiles of the same source (the store is shared by its
  name, `geoTileStoreName`), outside one from a store of their own. A tile is chosen until its
  texels span at most two device pixels, no more tiles than half the slots hold (256 at most);
  tiles with nothing on them are neither loaded nor drawn. They are drawn over the relief, by
  `order`, and under every canvas layer; `opacity` and the band fade them. No relief is needed:
  without one only they are drawn. The map's `opacity` is the relief's alone.
- **Carried once.** A twin densifies its features every 0.05° and carries them to scene X/Z
  once, for the scene's map; in a projection they go straight into its plane. Each frame it
  passes over the features off the map (by their bounds) and the vertices closer than a pixel,
  so the full data stays cheap at any extent: no simpler copy of it is needed.
- **Cut at the map's edge.** In a projection of the whole world the vector twins are placed
  about the map's middle, as the relief is (`worldView`), so they match it wherever the map is
  panned. A feature across the map's edge (the antimeridian of the middle) is cut there, each
  part on its side (`MapPixelPaths`): a line in a run each side, its dashes going on; a polygon
  closed along the edge, filled but not outlined there, nor hit as an outline; a ring round a
  pole closed over it. Data split at ±180° (as Natural Earth is) still crosses the map's edge
  wherever the map's middle is not at 0°: about Volve the edge runs at 178°W, through Russia's
  Chukotka, the Aleutians and Fiji. The field's data is cut only where the map's edge passes
  through it, at a world's extent with its middle on the far side; markers and the twins of
  symbols and labels stay about the frame (`view`).
- **Where the scene's map tears.** Zoomed out far in the scene's own map, a transverse Mercator
  (a UTM frame) tears across the equator opposite its meridian and is singular on the equator
  90° either side of it. The graticule's lines are split in longitude and latitude where a step
  spans more than 24 pixels, so they bend as the map does, and cut where one still jumps after
  14 halvings (`mapViewLonLatRuns`): no line is drawn across the map.
- **Nothing is mirrored for you.** A map shows what is declared in it: a minimap and a full
  map may show different layers of the same scene.

## Pointer events

The vector twins answer the pointer as their scene layers do (`GeoMapFeatureInteraction`:
`onPointerEnter`, `onPointerLeave`, `onPointerMove`, `onPointerClick`, `highlight`,
`highlightColor`):

```tsx
const [hovered, setHovered] = useState<number | null>(null);

<GeoMapJsonLayer
  data={fields}
  polygons={style}
  onPointerEnter={e => setHovered(e.instanceIndex)} // the feature's `index` in `fields`
  onPointerLeave={() => setHovered(null)}
  onPointerClick={e => select(fields.features[e.instanceIndex], e.lonLat)}
  highlight={hovered}
/>
```

- **What is hit** is what the layer drew on top under the pointer, as the scene picks it: a line
  or a point (3 pixels past it) over a polygon's outline, an outline over a fill, the later
  feature over the earlier. No pick is drawn: each layer keeps the paths it drew, in pixels, cut
  to the map (`MapPixelPaths`), and tests those of its last drawing — a box per feature first,
  then the distance to its edges (`distanceTo`), its inside by the even-odd rule (`contains`), a
  point's shape as the shader measures it (`mapPointsHit`).
- **The events** (`GeoMapPointerEvent`): `instanceIndex` the feature's `index`, `ref` the layer's
  `data`, `keys`, `button` (a click's) and `domElement` — a `GeoFeaturePointerEvent`, so a handler
  typed on it serves the scene's layer too, from one object of props — and `lonLat` and `pixel`,
  where on the map.
- **Across layers**: the topmost layer answering the pointer is told (the `'live'` tier over the
  `'features'`, each by its drawing order); a layer without handlers lets the pointer through to
  those under it. The map's own items (its buttons, the camera's markers) take the pointer first.
- **When**: tested at most once a frame as the pointer moves with no button down, and again when
  the map draws under a pointer held still (a zoom, new data, a highlight). A click is a press
  let go within 300 ms and 10 pixels of where it began, so a pan is none; a finger clicks but
  does not hover. Over a feature of a layer with `onPointerClick` the cursor is a hand.
- **Highlight** draws only the feature highlighted again, on top, on the map's `'live'` tier,
  from the paths its layer kept: its outline, line or point in `highlightColor`, a wash of it
  over a polygon's fill (half the fill's opacity). A hover draws one feature, however much the
  map shows, rather than every layer again.
- **Your own layers**: `useGeoMapCanvasLayer(draw, { pointer })`, or `GeoMapCanvasLayer`'s
  `pointer`, take a `GeoMapCanvasPointer`: `hit(x, y)` giving an id of your own or -1, and
  `onEnter`, `onMove`, `onLeave`, `onClick` told it with a `GeoMapCanvasPointerEvent`.

## The camera: `GeoMapCamera`

A `GeoMapCamera` in a map shows the 3D view's camera on it, and moves it. It needs the
`Canvas`'s contexts: the map in an `Overlay` or a `CanvasHtml` (or a `Minimap`, in one of
them).

- **Markers**: `GeoMapCameraMarker`, the camera's arrow turning with its heading, with its
  horizontal field of view as a cone round it (`shape` `'cone'`, `'circle'` or `'none'`); and
  `GeoMapTargetMarker`, what it looks at — the controls' target dropped to the sea's level, or
  where the view ray meets it without controls. The cone reaches as far as the map's scale bar
  measures (`mapScaleBar`), so it reads as the distance the bar shows at every zoom; `radius`
  gives metres of its own. It is laid out on the ground and carried onto the map
  (`mapViewCone`): its angle is the camera's even where the map is not conformal. The cone is
  drawn on the live canvas, the arrow and the crosshair in the SVG.
- **Following**: `follow` `'camera'` or `'target'` centres the map on it; `extent` holds a
  number of metres across, or `'auto'` follows the camera's height (`autoZoomFactor` times it,
  within `autoZoomRange`); `headingUp` turns the camera's heading up. Following starts at the
  extent asked for at once.
- **Dropping a marker** moves the scene's controls (`dragControls`; `onMarkerDrop` told
  either way): the camera's arrow flies the camera there, its target along, the view the same
  from the new place (`setLookAt` on drei's `CameraControls`; an `OrbitControls` is set
  directly: `setCameraPose`); the target marker re-aims the camera. Heights are kept. A marker
  is grabbed within 12 pixels of its centre, no further than half way to the other one; the map
  holds still under it while it is dragged; dropped outside the map, or with Escape, nothing
  moves. Without controls the markers cannot be dragged.
- **Home**: its ref's `home()` flies the camera back to `home`, or the pose it had at the first
  frame.
- **Each frame it costs nothing while the camera does not move**: it compares the camera, its
  target and its field of view with the last frame's before doing anything. When they move it
  tells the map, which draws in the same frame as the 3D view, so the map does not lag it.

Heights (the auto zoom, a minimap's readout) and the camera's place on the map are the globe's
in a `World` (`globeMapSurface`): far from the field the sea curves below Y = 0, and the map's
point under the camera is its foot on the globe. Without a `World`, the plane Y = `level`.

## Its own items

`compass`, `controls` (`'zoom-in'`, `'zoom-out'`; `buttons` of your own after them),
`extentLabel` (the ground across the map's middle) and `scaleBar` (a round length, 1, 2 or 5 times a
power of ten, about a quarter of the width and at least 72 pixels: `mapScaleBar`). `items` adds
your own, placed with them. `layout` places each at an anchor — a corner or the middle of an
edge — stacked by `order`, the lowest nearest the edge (`resolveAnchorLayout`, shared with the
`Overlay`): by default the compass top left, the buttons top right, the extent bottom left, the
scale bar bottom right. All the labels share one look: sharp white text with a hard one-pixel
outline, and change the page only when their text does.

## Costs and limits

- **On demand.** It draws on an animation frame of its own, only when something changed — a
  move, a tile in, a layer — and not at all while it is off the page (`IntersectionObserver`).
  A camera following it draws it in the 3D view's frame instead.
- **A WebGL context of its own**, holding the store's tiles on the GPU in slots of its own
  there: 64 of about 154 KB (some 10 MB) for a small map, growing with its size to two and a
  half times the tiles a view across it shows, at most 512 (some 79 MB) and what the GPU allows
  (`geoMapTileSlots`): grown, they are let go and taken again as drawn. Browsers limit
  contexts, so it is given back (`forceContextLoss`) on unmount, the slots with it; a context
  the browser takes back is made again, its tiles put in again.
- **A pixel budget**: the relief is drawn with at most `maxPixels` device pixels (default 4
  million), a larger map at a lower pixel ratio — a full-screen map at 1920 × 1080 on a display
  of ratio 2 at about 1.4 — so it costs what a mid-range laptop can give. The canvases' layers
  stay at the display's ratio (up to 2), sharp.
- **The shader** reads the ground once a pixel, shaded, and its normal; five times in outline
  mode, for the coast between neighbours. Its grid is drawn from one index buffer, the cells
  kept written to its front.
- Its tiles come from the same generator as the scene's, at most two at a time from its own
  store and one from the World's, so the scene's come first; on the same worker they share its
  block cache.
- The colour ramps and the looks are drawn from textures of the map's own that share their
  data: three keeps every renderer a texture was uploaded to alive through a listener on it, so
  sharing the scene's own would keep each disposed map's renderer alive.
- Across the 180th meridian it takes the tiles either side, each about the view's middle the
  short way round (`geoTileSquareFrom`).
- **The graticule** carries its lines' points through the scene's map once (`cacheLonLatXZ`:
  proj4, with a datum shift, is some 3 µs a point), on the same longitudes and latitudes
  wherever the map is, so a pan or a zoom carries few anew. Zoomed out to the world in the
  scene's map with the UTM zones (some 2400 lines and 1200 names), a frame took 117 ms before,
  50 ms after (2026-12-23); most of what is left is drawing those lines and names.
- **Value layers** take slots of their own in the map's context, up to 256 tiles of about
  17 KB (some 4.4 MB) per store, let go with the last layer drawing from it.
- **Not done**: drawing the vector twins in the map's WebGL context for very large data sets,
  and the value layers' contour labels.
- **Later, an idea**: a seamless zoom between a full-window `GeoMap` and the 3D view, handing
  over at a threshold at the same place: [map-3d-handoff.md](./map-3d-handoff.md).
