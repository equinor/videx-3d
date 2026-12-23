# Generators

A generator is a function that makes what a component needs to draw, usually a geometry, from data in your [store](./data.md). Components
ask for them by name. This lets the heavy work run in a web worker, and lets you replace how something is made without changing the
component.

## Using the library's generators

1. Make a registry, and add the generators for the components you use.
2. Give it to a `GeneratorsProvider`, inside the `DataProvider`.

```tsx
import {
  DataProvider,
  GeneratorsProvider,
  trajectory,
  wellboreBounds,
} from '@equinor/videx-3d';
import {
  calculateWellboreBounds,
  generateTrajectory,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry, type Store } from '@equinor/videx-3d/sdk';
import type { ReactNode } from 'react';

const registry = new GeneratorRegistry();
registry.add(trajectory, generateTrajectory);
registry.add(wellboreBounds, calculateWellboreBounds);

type Props = { store: Store; children: ReactNode };

export const Providers = ({ store, children }: Props) => (
  <DataProvider store={store}>
    <GeneratorsProvider registry={registry}>{children}</GeneratorsProvider>
  </DataProvider>
);
```

The names, such as `trajectory`, are exported from `@equinor/videx-3d`. If a component draws nothing, check first that its generator is
registered and that the store has its data.

## Which generators you need

### Wellbores

| Component | Name | Generator | Data |
| --- | --- | --- | --- |
| `Trajectory` | `trajectory` | `generateTrajectory` | position-logs |
| `BasicTrajectory` | `basicTrajectory` | `generateBasicTrajectory` | position-logs |
| `WellboreBounds` | `wellboreBounds` | `calculateWellboreBounds` | position-logs |
| `Casings` | `casings` | `generateCasings` | position-logs, casings |
| `CasingAnnotations` | `casingAnnotations` | `generateCasingAnnotations` | position-logs, casings |
| `Shoes` | `shoeSymbols` | `generateShoes` | position-logs, casings |
| `CompletionTools` | `completionTools` | `generateCompletionTools` | position-logs, completion-tools |
| `CompletionAnnotations` | `completionToolAnnotations` | `generateCompletionToolAnnotations` | position-logs, completion-tools |
| `Perforations` | `perforationSymbols` | `generatePerforations` | position-logs, perforations |
| `FormationMarkers` | `formationMarkerSymbols` | `generateFormationMarkers` | position-logs, formations |
| `WellboreFormationColumn` | `wellboreFormationColumn` | `generateWellboreFormationColumnGeometries` | position-logs, formations |
| `DepthMarkers` | `depthMarkers` | `generateDepthMarkers` | position-logs |
| `PositionMarkers` | `positionMarkers` | `generatePositionMarkers` | position-logs |
| `Perimeter` | `perimeterGeometry` | `generatePerimeterGeometry` | position-logs |
| `WellboreLabel` | `wellboreLabel` | `generateWellboreLabel` | position-logs, wellbore-headers |
| `WellboreSeismicSection` | `wellboreSeismicSection` | `generateWellboreSeismicSection` | wellbore-seismic-section |
| `TubeTrajectory` (deprecated) | `tubeTrajectory` | `generateTubeTrajectory` | position-logs |

### Surfaces and zones

| Component | Name | Generator | Data |
| --- | --- | --- | --- |
| `Surface` | `surfaceGeometry` | `generateSurfaceGeometry` | surface-meta, surface-values |
| `Surface` | `surfaceTextures` | `generateSurfaceTexturesData` | surface-meta, surface-values |
| `Zone` | `surfaceZone` | `generateSurfaceZone` | surface-values |
| `ZoneStack` | `stackRelease` | `releaseStackResources` | |
| `ZoneStack` with `sea` | `stackSea` | `generateStackSea` | surface-values |
| `ZoneStack` with `cutSource` | `wellboreOutline` | `generateWellboreOutline` | wellbore-headers, position-logs, surface-values |

A `ZoneStack` with `relief` also reads relief-meta and relief-values.

### Relief, maps and geographic layers

| Component | Name | Generator | Data |
| --- | --- | --- | --- |
| `GeoRelief`, `GeoMap`, `Minimap` | `dataTile` | `generateDataTile` | relief-meta, relief-values |
| `GeoRelief` | `dataTileMeshes` | `generateDataTileMeshes` | relief-meta, relief-values |
| `GeoPolygons`, `GeoLines`, `GeoPoints`, `GeoJsonLayer` | `vectorCells` | `generateVectorCells` | |
| `GeoPointHeatMap` | `geoValuePoints` | `generateGeoValuePoints` | |
| `GeoTubes` | `geoTubeNodes` | `generateGeoTubeNodes` | |

The last three are optional. Without them the work is done on the main thread.

## In a web worker

Make a file for the worker that fills a registry and exposes it with [Comlink](https://github.com/GoogleChromeLabs/comlink):

```ts
// generators-worker.ts
import { trajectory } from '@equinor/videx-3d';
import { generateTrajectory } from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';
import { expose } from 'comlink';

const registry = new GeneratorRegistry();
registry.add(trajectory, generateTrajectory);

expose(registry);
```

Start it, and give the provider a proxy of it:

```ts
import type { GeneratorRegistry } from '@equinor/videx-3d/sdk';
import { wrap } from 'comlink';

export const registry = wrap<GeneratorRegistry>(
  new Worker(new URL('./generators-worker.ts', import.meta.url), {
    type: 'module',
  }),
);
```

### Several workers

`registry` also takes an array of registries with the same generators. Each piece of work goes to the one that is least busy. This helps with
[relief](./relief.md) and [zones](./zones.md), which have much to do:

```ts
export const registries = Array.from({ length: 3 }, () =>
  wrap<GeneratorRegistry>(
    new Worker(new URL('./generators-worker.ts', import.meta.url), {
      type: 'module',
    }),
  ),
);
```

Keep the array outside your component. If a generator of your own remembers something between calls, name it in `affinity`,
`{ myGenerator: 'my-group' }`, so that its calls always go to the same worker. The library's own are taken care of.

Providers can also be nested. A component uses the nearest one, so you can give a relief its own worker and keep it from waiting for a zone
stack.

## Writing your own

A generator is an async function. Your store is `this`:

```ts
import {
  createTubeGeometry,
  getTrajectory,
  packBufferGeometry,
  type PositionLog,
  type ReadonlyStore,
} from '@equinor/videx-3d/sdk';
import { transfer } from 'comlink';

export async function generateSleeve(
  this: ReadonlyStore,
  id: string,
  radius: number,
) {
  const log = await this.get<PositionLog>('position-logs', id);
  const path = getTrajectory(id, log);
  if (!path) return null;

  const geometry = createTubeGeometry(path.curve, {
    radius,
    computeNormals: true,
  });
  if (!geometry) return null;
  const [packed, buffers] = packBufferGeometry(geometry);
  return transfer(packed, buffers);
}
```

- The result is sent from the worker, so it must be plain data and typed arrays. `packBufferGeometry` does that for a geometry.
- `transfer` moves the arrays instead of copying them, which is much faster for large ones.

Register it under a name of your own, `registry.add('sleeve', generateSleeve)`, and ask for it with `useGenerator`:

```tsx
import { useGenerator } from '@equinor/videx-3d';
import {
  type PackedBufferGeometry,
  unpackBufferGeometry,
} from '@equinor/videx-3d/sdk';
import { useEffect, useState } from 'react';
import type { BufferGeometry } from 'three';

export const Sleeve = ({ id, radius }: { id: string; radius: number }) => {
  const generate = useGenerator<PackedBufferGeometry | null>('sleeve');
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);

  useEffect(() => {
    let current = true;
    generate(id, radius).then(packed => {
      if (current) setGeometry(packed && unpackBufferGeometry(packed));
    });
    return () => {
      current = false;
    };
  }, [generate, id, radius]);

  useEffect(() => () => void geometry?.dispose(), [geometry]);

  if (!geometry) return null;
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color="gold" />
    </mesh>
  );
};
```

The second argument of `useGenerator` is a priority. Higher is done first when there is a queue.

For work that must be done again as the camera moves, see the [companion worker](./companion.md).
