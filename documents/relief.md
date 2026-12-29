# Relief: land and seabed

`<GeoRelief>` draws land and seabed from your own elevation data. It merges several data sets, from a
grid of the whole world to a detailed survey, and loads only what the camera needs: coarse far away,
as fine as the data close up.

```tsx
import { GeoRelief, World } from '@equinor/videx-3d';
import { geoFrameAt } from '@equinor/videx-3d/sdk';

const frame = geoFrameAt(1.89, 58.44);
const layers = [{ id: 'world' }, { id: 'my-survey', feather: 500 }];

export const Terrain = () => (
  <World frame={frame}>
    <ambientLight intensity={0.5} />
    <directionalLight position={[-1, 2, -3]} />
    <GeoRelief
      layers={layers}
      color={{ ramp: 'terrain', seabed: { ramp: 'bathymetry' } }}
    />
  </World>
);
```

It must be inside a [`<World>`](./georeferencing.md), which knows where on the Earth the scene lies.
There can be one relief in a `World`. It works with or without a [`<Scenery>`](./scenery.md):

- **With a `Scenery`** it is the seabed under the sea, seen through the water, and land lit by the sky.
  It then reaches all the way to the horizon.
- **Without one** it is lit by your own lights, and drawn as far as the camera's far plane.

With no `layers` it is a flat seabed at `depth`.

## Setting it up

The relief is built from your data by two [generators](./generators.md). Give them a web worker, and
several workers if you can, since there are many small pieces to build:

```ts
import { dataTile, dataTileMeshes } from '@equinor/videx-3d';
import {
  generateDataTile,
  generateDataTileMeshes,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';

export const registry = new GeneratorRegistry();
registry.add(dataTile, generateDataTile);
registry.add(dataTileMeshes, generateDataTileMeshes);
```

A [companion worker](./companion.md) is optional, and takes the choice of what to load off the main
thread.

## Your elevation data

Each layer's `id` is a relief in your [store](./data.md), which answers two requests:

- **`relief-meta`**: a `ReliefMeta`, describing the grid and the map it is laid out in.
- **`relief-values`**: the heights for a part of the grid, in metres above sea level. The seabed is
  negative, and `NaN` means no data.

If you hold a grid in memory, `gridToRelief` makes a relief of it, and `reliefWindow` answers the
requests:

```ts
import {
  gridToRelief,
  type ReliefWindow,
  reliefWindow,
} from '@equinor/videx-3d/sdk';

const [nx, ny] = [3601, 1801];
const values = new Float32Array(nx * ny); // your heights

const world = gridToRelief(
  {
    values,
    size: [nx, ny],
    origin: [-180, -90],
    cell: [0.1, 0.1],
    crs: 'EPSG:4326',
    rows: 'south',
  },
  { id: 'world', name: 'World', noData: -99999 },
);

// in your store:
export const reliefMeta = () => world.meta;
export const reliefValues = (args: ReliefWindow) => reliefWindow(world, args);
```

`irapbinToRelief` does the same for an IRAP binary grid, `surfaceToRelief` for a
[`Surface`](./surfaces.md) in your store, and `functionRelief` for heights you calculate. The
[Relief sources story](https://equinor.github.io/videx-3d/?path=/story/sdk-relief-sources--default) shows
them.

Large data is best served in parts: `relief-values` asks for a small block at one level of detail at a
time, so nothing has to be loaded whole.

A grid can be in any map projection. One that is not in longitude and latitude is converted when it is
first used, which holds it in memory. Convert a large one beforehand, with `reprojectRelief`.

### Several layers

Where layers overlap, the finest wins. `feather` fades a layer in from its edge, in metres, so there is
no step between a survey and the coarser data around it. `priority` puts a layer over the others
whatever its detail.

### Seen from closer than the data

Data for a large area is coarse: a value every few hundred metres is common. Seen from closer than that, the
relief has to fill in the ground between the values, and `interpolation` says how:

- **`'smooth'`** (default) draws soft curves through the values. The relief keeps every value, and never rises above
  or falls below the four around it, so it shows no islands that are not in the data.
- **`'linear'`** draws straight lines between them. Coasts, shallows, colour ramps and contour lines then show the
  data's cells as blocks.

```tsx
<GeoRelief layers={layers} interpolation="linear" />
```

Neither adds detail: a small island of one or two values is a rounded or an angular blob, not its true shape. In tests
that left out every other value, `'smooth'` came closer to the ones left out. It takes a little longer to
load and draws more triangles on rough ground. Give a [`GeoMap`](./geo-map.md) the same `interpolation`
as the relief, so that they can share what is loaded.

## Colour

- **One colour**: `color="#4b5a4a"` for the land. The seabed has its own, `seabed={{ color: '#8c8573' }}`.
- **By height**: `color={{ ramp: 'terrain' }}`. Add `seabed: { ramp: 'bathymetry' }` for the seabed, or
  `seabed: 'ramp'` to run one ramp through both. `min` and `max` set the heights at its ends.

There are ramps made for heights: `terrain`, `atlas`, `terrain-nordic` and `bathymetry`. The other
[colour ramps](./surfaces.md#colour), and your own, work too.

`layerLooks` gives a layer a look of its own, for example a survey in strong colours on a quiet
background:

```tsx
<GeoRelief
  layers={layers}
  color="#4b5a4a"
  layerLooks={{
    'my-survey': { color: { ramp: 'rainbow', min: -130, max: -60 } },
  }}
/>
```

## Contour lines

```tsx
<GeoRelief contours={{ interval: 50, major: 5, labels: true }} /* … */ />
```

- **`interval`**: metres between the lines. Default 100.
- **`major`**: every how many a heavier line. Default 5.
- **`labels`**: the heights written along the lines.
- **`seabed`**: `false` for lines on land only.

Lines and labels fade out where they would be too close to read. `waterline` draws a line along the coast.

## Seeing through it

`fieldOpacity` makes the relief see-through over your field, so that the data below the seabed is seen from
above, while the land and sea around stay solid. Your field is the `World`'s `boundary`, and the boundary of
each `UtmArea` in it. Without a `Scenery`, `opacity` does the same for the whole relief.

See-through surfaces look right with [order-independent transparency](./oit-guide.md).

## Placing things on it

To stand on the ground, ask the relief how high it is. `onSampler` gives you a sampler, and `getHeightAt(x, z)` the height at a place in the scene:

```tsx
import { GeoRelief } from '@equinor/videx-3d';
import type { SurfaceSampler } from '@equinor/videx-3d/sdk';
import { useState } from 'react';

const layers = [{ id: 'world' }];

export const GroundWithMarker = () => {
  const [ground, setGround] = useState<SurfaceSampler | null>(null);
  const height = ground?.getHeightAt(1200, -400) ?? 0;
  return (
    <>
      <GeoRelief layers={layers} onSampler={setGround} />
      <mesh position={[1200, height, -400]}>
        <sphereGeometry args={[30]} />
        <meshStandardMaterial color="gold" />
      </mesh>
    </>
  );
};
```

You get a new sampler when finer ground has loaded, so the marker follows the ground.

Maps, areas, lines and points can be laid on the relief with the [geographic layers](./layers.md), and values with
[heat maps](./heat-maps.md).

## Detail, memory and loading

The defaults suit most uses. These trade sharpness for speed:

- **`pixelError`**: how far the ground may be from the data, in pixels on the screen. Default 2; higher is faster.
- **`cellPixels`**: how large the data's cells may get on the screen. Higher is faster and less sharp.
- **`loads`**: how many pieces are loaded at a time. Default 4.
- **`World`'s `tileBudget`**: the most memory to use, 512 MB by default.

`onProgress` reports the loading, see [Progress](./progress.md). `visible={false}` hides the relief and stops it
from loading, but keeps what it has, so it is back at once.

## See it

- [Relief](https://equinor.github.io/videx-3d/?path=/story/components-scenery-relief--default) and
  [the whole Earth](https://equinor.github.io/videx-3d/?path=/story/components-scenery-relief--earth)
- [Relief sources](https://equinor.github.io/videx-3d/?path=/story/sdk-relief-sources--default)
