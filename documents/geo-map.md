# GeoMap

`<GeoMap>` is a 2D map of the Earth, drawn from your own elevation data. It can fill a page by itself, without any 3D view,
or lie over the 3D view and show where the camera is. For a small map in the corner that follows the camera, use a
[`<Minimap>`](./minimap.md), which is a `GeoMap` in a panel.

```tsx
import {
  GeneratorsProvider,
  GeoMap,
  GeoMapGraticule,
  GeoMapPolygons,
} from '@equinor/videx-3d';
import type {
  GeneratorRegistry,
  GeoJsonFeatureCollection,
} from '@equinor/videx-3d/sdk';
import { geoFrameAt } from '@equinor/videx-3d/sdk';

const frame = geoFrameAt(1.89, 58.44);
const layers = [{ id: 'world' }];

type MapPageProps = {
  registry: GeneratorRegistry;
  licences: GeoJsonFeatureCollection;
};

export const MapPage = ({ registry, licences }: MapPageProps) => (
  <GeneratorsProvider registry={registry}>
    <div style={{ position: 'fixed', inset: 0 }}>
      <GeoMap
        frame={frame}
        layers={layers}
        defaultView={{ center: [1.89, 58.44], extent: 400000 }}
      >
        <GeoMapGraticule labels />
        <GeoMapPolygons data={licences} style={{ fill: '#2fbf4a' }} />
      </GeoMap>
    </div>
  </GeneratorsProvider>
);
```

- **`layers`** are the same elevation data as a [`GeoRelief`](./relief.md#your-elevation-data) takes. It needs a
  [`DataProvider`](./data.md) around it, and the `dataTile` [generator](./generators.md).
- **`frame`** says where your scene lies on the Earth. Inside a [`World`](./georeferencing.md) it is the world's.

## Over the 3D view

Put it in an [`<Overlay>`](./overlay.md) inside the `World`:

```tsx
<Overlay>
  <OverlayItem anchor="fill">
    <GeoMap layers={layers}>
      <GeoMapFields />
      <GeoMapCamera>
        <GeoMapTargetMarker />
        <GeoMapCameraMarker />
      </GeoMapCamera>
    </GeoMap>
  </OverlayItem>
</Overlay>
```

If the scene has a `GeoRelief` with the same `layers`, the map uses the data it has already loaded.

`GeoMapCamera` shows the 3D camera on the map. Drag its marker to fly the camera there, or the target's marker to look at
another place. `follow="camera"` keeps the map centred on it. `GeoMapFields` outlines your fields.

## Look

- **`color`**, **`contours`** and **`layerLooks`**: as on a [`GeoRelief`](./relief.md#colour).
- **`mode`**: `'shaded'` (default) or `'outline'`, which draws only the coast and contour lines.
- **`compass`**, **`scaleBar`**, **`extentLabel`**, **`controls`**: what is shown around the map. `layout` moves them, and
  `buttons` adds your own.

## Moving around

The user can drag, zoom with the wheel or two fingers, turn with the right mouse button or two fingers, and use the arrow keys.
A click on the compass turns north up. `pan`, `wheel`, `rotate`, `doubleClickZoom` and `keyboard` turn these off.

A view is a `center` in longitude and latitude, an `extent` (the metres shown across the shorter side) and a `rotation`:

- **`defaultView`** is where the map starts.
- **`view`** with **`onViewChange`** lets you control it.
- **`minExtent`** and **`maxExtent`** limit the zoom.

## Projection

| `projection` | |
| --- | --- |
| `'auto'` | the default: the scene's own map close in, and Web Mercator when zoomed out |
| `'scene'` | the scene's own map, such as UTM: true to size around the field, distorted far away |
| `'web-mercator'` | as most web maps: shapes are right, but sizes grow toward the poles |
| `'equal-earth'` | the whole world, with sizes right |
| `'lambert-conformal-conic'` | for a region wider than it is high |

`globalFrom` sets how far out `'auto'` changes, and `globalProjection` what it changes to.

## Layers on the map

Every [geographic layer](./layers.md) has a twin for the map, which takes the same props. Keep the data in one object, and give
it to both:

```tsx
const licences = { data, style: { fill: '#2fbf4a' }, maxHeight: 1500000 };

<GeoPolygons {...licences} />        // in the 3D scene
<GeoMapPolygons {...licences} />     // on the map
```

| In the scene | On the map |
| --- | --- |
| `GeoJsonLayer`, `GeoPolygons`, `GeoLines`, `GeoPoints` | `GeoMapJsonLayer`, `GeoMapPolygons`, `GeoMapLines`, `GeoMapPoints` |
| `GeoTubes`, `GeoSymbols` | `GeoMapTubes`, `GeoMapSymbols` |
| `GeoLabels`, `GeoTracks`, `GeoGraticule` | `GeoMapLabels`, `GeoMapTracks`, `GeoMapGraticule` |
| [`GeoGridLayer`, `GeoPointHeatMap`](./heat-maps.md) | `GeoMapGridLayer`, `GeoMapPointHeatMap` |

`minHeight` and `maxHeight` are translated to how far the map is zoomed. Give `minExtent` and `maxExtent` to set that
separately.

To mark something in scene coordinates, use `GeoMapScenePoints` and `GeoMapPolyline`:

```tsx
<GeoMapScenePoints points={[{ at: [0, 0], label: 'Platform' }]} />
```

### Pointer events

The layers for areas, lines, points and tubes take `onPointerEnter`, `onPointerLeave`, `onPointerMove`, `onPointerClick` and
`highlight`, as [in the scene](./layers.md#pointer-events). They need no `EventEmitter`. The event has the feature's
`instanceIndex` and the place as `lonLat`.

### Drawing your own

`GeoMapCanvasLayer` gives you a canvas to draw on each time the map changes:

```tsx
import { GeoMapCanvasLayer, type GeoMapCanvasDraw } from '@equinor/videx-3d';
import { mapViewToPixel } from '@equinor/videx-3d/sdk';

const draw: GeoMapCanvasDraw = (context, { view }) => {
  const [x, y] = mapViewToPixel(view, 0, 0); // the scene's origin, in pixels
  context.strokeStyle = '#ff5a36';
  context.beginPath();
  context.arc(x, y, 6, 0, Math.PI * 2);
  context.stroke();
};

export const Ring = () => <GeoMapCanvasLayer draw={draw} />;
```

Keep `draw` stable between renders. Leave out what is outside the map: drawing long lines far beyond its edge is slow.

## Good to know

- The map draws only when something changes, so it does not slow the 3D view down.
- It uses a graphics context of its own. A browser allows only a limited number of these, so do not show many maps at a time.
- A map shows only the layers you put in it. Nothing is copied from the scene by itself.

## See it

- [GeoMap](https://equinor.github.io/videx-3d/?path=/story/components-html-geomap--default) and
  [the world](https://equinor.github.io/videx-3d/?path=/story/components-html-geomap--world)
- [A map over the 3D view](https://equinor.github.io/videx-3d/?path=/story/components-html-overlay--default)
