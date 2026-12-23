# Minimap

`<Minimap>` is a small map in a corner of the 3D view. It follows the camera and shows where you are and which way you
look. The user can zoom it, look around in it, resize it, close it, and move the camera by dragging its marker.

```tsx
import {
  GeoMapCameraMarker,
  GeoMapScenePoints,
  Minimap,
  Overlay,
} from '@equinor/videx-3d';

const layers = [{ id: 'world' }];

export const Map = () => (
  <Overlay>
    <Minimap anchor="bottom-right" layers={layers}>
      <GeoMapScenePoints points={[{ at: [0, 0], label: 'Platform' }]} />
      <GeoMapCameraMarker />
    </Minimap>
  </Overlay>
);
```

It must be inside your `<Canvas>` and [`<World>`](./georeferencing.md), in an [`<Overlay>`](./overlay.md) or a
[`<CanvasHtml>`](./overlay.md#your-own-layout), since it is HTML and not part of the 3D scene.

`layers` are the same elevation data as for a [`GeoRelief`](./relief.md#your-elevation-data). If the scene has a relief
with the same layers, the map uses what it has loaded. It needs the `dataTile` [generator](./generators.md).

## What it shows

A `Minimap` is a [`GeoMap`](./geo-map.md) in a panel, so it takes the same props for its look and its projection, and the same
layers as children. The [geographic layers](./layers.md#on-a-map) of your scene have a twin you can put here.

- `GeoMapCameraMarker` is the camera, with a cone for what it sees. `GeoMapTargetMarker` is what it looks at.
- **`center`**: `'camera'` (default) or `'target'`.
- **`orientation`**: `'north-up'` (default), or `'heading-up'` to turn the map with the camera. A click on the compass
  switches.

## Zoom

By default the map zooms with the height of the camera. The user can also step through fixed levels, with the buttons or the
wheel, and return with the A button.

- **`zooms`**: the levels, in metres across the map. Default 1, 5, 25, 100 and 1000 km.
- **`zoom`**: `'auto'`, or a place in `zooms`. Use `onZoomChange` with it to control the zoom yourself.
- **`autoZoomFactor`**: how much of the map is shown for each metre of height. Default 4.

To zoom out to the whole Earth, add larger levels, such as 5 000 000.

## Moving the camera with it

Drag the camera's marker to another place and the camera flies there. Drag the target's marker to look at something else. A
double click on the centre button flies back to where you started, or to `home`.

`dragControls={false}` turns this off, and `onMarkerDrop` lets you decide what a drop does.

Dragging the map itself only looks around. It returns when you let go.

## Size and buttons

- **`width`** and **`height`**: the size it starts with. Default 220 pixels.
- **`resizable`** and **`closable`**: on by default. Closed, it becomes a small button and uses no resources.
- **`controls`**: which buttons to show, for example `['zoom-in', 'zoom-out', 'zoom-auto']`.
- **`layout`**: where the compass, buttons and labels sit.

`size`, `open`, `zoom`, `center` and `orientation` each have a matching `on…Change`, so that you can keep the user's choices.

## See it

- [Minimap](https://equinor.github.io/videx-3d/?path=/story/components-html-minimap--default)
