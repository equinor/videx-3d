# Labels

`<LabelLayer>` paints text into the scene: on a contour line, along a grid, on a map. The text lies where you put
it, like paint on a surface, and thousands of labels cost little.

```tsx
import { LabelLayer, Labels } from '@equinor/videx-3d';

const names = [
  { text: 'Alpha', position: [0, 0, 0] as [number, number, number] },
  { text: 'Bravo', position: [500, 0, 200] as [number, number, number], priority: 1 },
];

export const Names = () => (
  <Labels>
    <LabelLayer labels={names} size={60} color="#ffd23f" />
  </Labels>
);
```

## Labels or annotations?

| Use labels for | Use [annotations](./annotations.md) for |
| --- | --- |
| text that belongs to a surface or a line | information about an object |
| hundreds or thousands of texts | tens of texts |
| plain text | any HTML or React component, with links and buttons |
| | text that always faces the user, with a line to its point |

To name features of your GeoJSON, use [`GeoLabels`](./layers.md#names). Contour lines on a
[surface](./surfaces.md#contour-lines) or a [relief](./relief.md#contour-lines) can label themselves. Both are made of
these labels, and take the same style.

## A label

- **`text`**: with `\n` for a new line.
- **`position`**: in the coordinates of the layer's parent.
- **`normal`**: the side it is read from. By default it lies flat and is read from above.
- **`direction`**: the way it reads, for example along a line.
- **`priority`**: which to keep where labels meet.
- **`size`**: larger or smaller than the rest of the layer.
- **`bounds`**: the room it has, `[width, height]`. The text is then broken into lines to fit.

If the labels depend on the view, give a `provider` instead of `labels`: a function that is called when the camera
moves, and returns the labels to show. Return the same array while nothing changes.

## Size

`size` is in world units by default, so the text grows as you come closer. For a size on the screen, use one of the
presets `'xsmall'`, `'small'`, `'medium'`, `'large'` or `'xlarge'`, or a number of pixels with `sizing="screen"`.

`sizing="auto"` is in between: a fixed size near the camera, smaller far away. `distanceFactor` sets where it starts to
shrink. `maxPixels` stops a text in world units from filling the screen.

## Look

- **`color`**, **`haloColor`**, **`haloWidth`**: the text and the outline that makes it readable over anything.
- **`fontFamily`**, **`fontWeight`**, **`fontStyle`**, **`letterSpacing`**: the font. The page must have loaded it.
- **`align`**, **`baseline`**, **`offset`**: where the text lies about its position.
- **`flip`**: turns the text so that it is never upside down. On by default.

## When a label shows

A label fades out when it becomes too small to read, is seen from the edge, or is farther away than `maxDistance`.
It is hidden behind other objects, unless `depthTest={false}`.

Labels that would overlap on the screen are not all shown: the one with the highest `priority` stays. This holds
for all layers in the same `<Labels>`, and for all layers in the scene that are in none. `overlap` on a layer lets its
labels overlap.

If a label sinks into the surface it lies on, raise `lift`.

## See it

- [Labels](https://equinor.github.io/videx-3d/?path=/story/components-labels-labels--default)
- [Names of discoveries](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geolayers--discoveries)
