# Surfaces

`<Surface>` draws a depth surface, or horizon, from a grid of depths. You can colour it by depth, draw
contour lines on it, and make it see-through.

```tsx
import { Surface, UtmArea, UtmPosition } from '@equinor/videx-3d';
import type { SurfaceMeta } from '@equinor/videx-3d/sdk';

export const Horizon = ({ meta }: { meta: SurfaceMeta }) => (
  <UtmArea origin={[435000, 6478000]} utmZone="31N">
    <UtmPosition easting={meta.header.xori} northing={meta.header.yori}>
      <Surface meta={meta} />
    </UtmPosition>
  </UtmArea>
);
```

`meta` describes the grid: its size, its position and its depth range. The depths are read from your
[store](./data.md) by its `id`.

Place a surface with a `UtmPosition` at the corner of its grid, as above, inside a
[`UtmArea`](./georeferencing.md). It then lies at its true depth, below sea level.

## What you need

Two [generators](./generators.md): one builds the mesh, the other prepares the depths for colouring.

```ts
import { surfaceGeometry, surfaceTextures } from '@equinor/videx-3d';
import {
  generateSurfaceGeometry,
  generateSurfaceTexturesData,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';

export const registry = new GeneratorRegistry();
registry.add(surfaceGeometry, generateSurfaceGeometry);
registry.add(surfaceTextures, generateSurfaceTexturesData);
```

## Colour

By default a surface is coloured by depth through a colour ramp:

```tsx
<Surface meta={meta} colorRamp="terrain" reverseRamp rampMin={2000} rampMax={3200} />
```

- **`colorRamp`**: the name of a ramp, or one of your own.
- **`rampMin`** and **`rampMax`**: the depths at its ends. Default `displayMin` and `displayMax` of the `meta`.
- **`reverseRamp`**: turns it round.
- **`useColorRamp={false}`**: one `color` instead.

Built-in ramps:

- for any value: `rainbow` (default), `jet`, `portland`, `earth`, `plasma`, `salinity`, `seismic`,
  `seismic2`, `spectrum`, `gray`
- for heights of land and seabed: `terrain`, `atlas`, `terrain-nordic`, `bathymetry`

Make your own from colours along a line, from 0 to 1 or in your own units with a `domain`:

```ts
import { registerColorRamp } from '@equinor/videx-3d';

registerColorRamp({
  name: 'reservoir',
  domain: [2700, 3100],
  stops: [
    { at: 2700, color: '#f7e8a4' },
    { at: 2900, color: '#d9772b' },
    { at: 3100, color: '#5b1a18' },
  ],
});
```

After that, `colorRamp="reservoir"` works wherever a ramp is taken: here, on a [relief](./relief.md) and in
a [heat map](./heat-maps.md). You can also pass the ramp object itself.

## Contour lines

```tsx
<Surface meta={meta} contours={{ interval: 25, major: 4, labels: true }} />
```

- **`interval`**: metres between the lines. Default 100.
- **`major`**: every how many a heavier line. Default 5; 0 for none.
- **`labels`**: writes each line's depth along it. Give an object to change their look or to label all lines
  (`{ lines: 'all' }`).
- **`thickness`**, **`colorMode`**, **`factor`**, **`color`**: how the lines look.

`contours` alone gives the defaults. The lines are exact, however coarse the mesh is.

## Detail and cost

- **`maxError`**: how far the mesh may be from the data, in metres. Default 5. Higher is lighter.
- **`detail`**: a fine texture that shows close up, named for a rock: `'sand'`, `'silt'`, `'shale'`,
  `'carbonate'`, `'salt'`, `'coal'`, `'basement'` or `'seabed'`.
- **`cutHoles`**: where there is no data, there is a hole with a clean edge. `false` fills it.
  `edgeSmoothing` rounds the edge.
- **`opacity`**: below 1 it is see-through. With other see-through objects in the scene, use
  [order-independent transparency](./oit-guide.md), and consider `precomputeNormals`, which makes it faster.

Surfaces take [pointer events](./events.md).

## Cutting a surface to a shape

`createClippedSurface` makes a mesh of the part of a surface that lies inside a polygon, with an exact edge:

```ts
import {
  type CRS,
  createClippedSurface,
  type PlanarPolygonGeometry,
  type SurfaceMeta,
} from '@equinor/videx-3d/sdk';

export function clipSurface(
  values: Float32Array,
  meta: SurfaceMeta,
  outline: PlanarPolygonGeometry,
  crs: CRS,
) {
  const corner = crs.utmToWorld(meta.header.xori, meta.header.yori, 0);
  return createClippedSurface(values, meta.header, {
    polygon: outline,
    referenceDepth: meta.max,
    worldPosition: [corner.x, corner.z],
  });
}
```

Place the mesh with the same `UtmPosition` as the surface. The result is a normal three.js geometry, so you choose
the material. Dispose of it when you no longer need it.

To fill the volume between surfaces instead, see [Zones](./zones.md).

## Other uses of a surface

- As land or seabed around the field: `surfaceToRelief`, see [Relief](./relief.md#your-elevation-data).
- As the seabed of a piece of water: `createWaterBoxFromSurface`, see [Water](./water.md#choosing-a-shape).

## See it

- [Surface](https://equinor.github.io/videx-3d/?path=/story/components-surfaces-surface--default)
- [Clipped surface](https://equinor.github.io/videx-3d/?path=/story/components-surfaces-surface--clipped)
