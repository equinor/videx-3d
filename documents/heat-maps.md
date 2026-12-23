# Heat maps

Two layers show values over the Earth as colours, such as a sediment thickness or a heat flow:

- **`<GeoGridLayer>`** for values on a regular grid of longitude and latitude.
- **`<GeoPointHeatMap>`** for values measured at scattered points.

They lie on the [relief](./relief.md) if there is one, and on the sea otherwise. Like the other
[geographic layers](./layers.md), they must be inside a [`<World>`](./georeferencing.md).

## Values on a grid

```tsx
import { GeoGridLayer } from '@equinor/videx-3d';
import type { GeoGrid } from '@equinor/videx-3d/sdk';

export const Sediments = ({ grid }: { grid: GeoGrid }) => (
  <GeoGridLayer
    grid={grid}
    colorRamp="plasma"
    rampMin={0}
    rampMax={10000}
    opacity={0.8}
  />
);
```

A grid has the longitude and latitude of its north-western corner (`west`, `north`), the size of its cells in degrees (`cell`), its number of columns and rows (`nx`,
`ny`), and the `values` row by row from the north. Empty places are `NaN`. Values between the grid's nodes are interpolated; `interpolate={false}` shows them as
blocks.

## Values at points

```tsx
import { GeoPointHeatMap } from '@equinor/videx-3d';

const heatFlow = [
  { longitude: 2.1, latitude: 58.4, value: 64 },
  { longitude: 2.6, latitude: 58.7, value: 71 },
];

export const HeatFlow = () => (
  <GeoPointHeatMap points={heatFlow} radius={25000} rampMin={30} rampMax={110} />
);
```

Each place takes its value from the points around it:

- **`radius`**: how far a point counts, in metres. Default 20 000. Larger is smoother.
- **`aggregate`**: what a place shows of the points around it. `'mean'` (default) for a measured value, `'density'`
  for how close the points lie, `'sum'`, `'min'`, `'max'`, `'median'`, `'percentile'` or `'nearest'`.
- **`kernel`**: how a point's influence falls with distance: `'gaussian'` (default), `'epanechnikov'`,
  `'triangular'` or `'uniform'`.
- **`minWeight`**: how much data a place needs to be coloured. Raise it to show only places close to a point.

Many points are best calculated in a web worker. Register the `geoValuePoints`
[generator](./generators.md) for that; without it, the work is done on the main thread.

Keep `grid` and `points` stable between renders, since a new object starts the layer over.

## Colour and lines

- **`colorRamp`**, **`rampMin`**, **`rampMax`**, **`reverseRamp`**: the [colour ramp](./surfaces.md#colour) and
  the values at its ends. By default it covers the data's range.
- **`opacity`**: of the whole layer.
- **`contours`**: lines along equal values. `true` picks a suitable distance between them, and
  `{ interval: 10, labels: true }` sets it and writes the values on them.

All of these change at once.

## Where it lies

- **`maxGround={0}`** keeps the layer off land, for marine data that is coarser than the coast.
- **`drape={false}`** lays it flat at a `height`, instead of on the relief.
- **`minHeight`** and **`maxHeight`** show it only while the camera is between two heights.

These and the rest of the placement are shared with the other layers, see
[Geographic layers](./layers.md#where-a-layer-lies).

## On a map

`<GeoMapGridLayer>` and `<GeoMapPointHeatMap>` draw the same layers on a [`GeoMap`](./geo-map.md), and take the
same props, so that one object can drive both:

```tsx
const sediments = { grid, colorRamp: 'plasma', rampMax: 10000 };

<GeoGridLayer {...sediments} />      // in the scene
<GeoMapGridLayer {...sediments} />   // on the map
```

## See it

- [Sediment thickness](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geoheatmap--sediment-thickness),
  from a grid
- [Heat flow](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geoheatmap--heat-flow), from points
