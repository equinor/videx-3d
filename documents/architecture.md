# Architecture

A component in this library, such as a wellbore's casings, does not fetch its data or build its geometry itself. It asks for it, by
name. You decide where the data comes from and where the heavy work is done, which is usually in web workers, so that your user
interface stays responsive.

![Architecture](architecture.png)

Everything in the blue half of the diagram runs on the main thread. The rest can run in web workers. The library uses
[Comlink](https://github.com/GoogleChromeLabs/comlink) to talk to them.

## The parts

### The store: your data

You write a store with four methods. It is where you connect to your own API and turn the answers into the types the library knows:

```ts
type KeyType = string | number;

interface Store {
  get: <T>(dataType: string, key: KeyType, args?: any) => Promise<T | null>;
  set: <T>(dataType: string, key: KeyType, value: T) => Promise<boolean>;
  all: <T>(dataType: string) => Promise<T[] | null>;
  query: <T>(dataType: string, query: Partial<T>) => Promise<T[]>;
}
```

The library asks it for data sets by name. To draw a wellbore, for example, it asks for `position-logs` with the wellbore's id. See
[Data](./data.md) for the names and types.

### Generators: heavy work

A generator is a function that reads from the store and makes what a component needs, usually a geometry. The library has one for each
component that needs it. You put those you use in a registry, by name. See [Generators](./generators.md).

### Providers: connecting them

Two providers make the store and the generators available to the components inside them:

```tsx
import { DataProvider, GeneratorsProvider } from '@equinor/videx-3d';
import type { GeneratorRegistry, Store } from '@equinor/videx-3d/sdk';
import { Canvas } from '@react-three/fiber';
import type { ReactNode } from 'react';

type AppProps = {
  store: Store;
  registry: GeneratorRegistry;
  children: ReactNode;
};

export const App = ({ store, registry, children }: AppProps) => (
  <Canvas>
    <DataProvider store={store}>
      <GeneratorsProvider registry={registry}>{children}</GeneratorsProvider>
    </DataProvider>
  </Canvas>
);
```

A third, the [`CompanionProvider`](./companion.md), is optional. It moves work that is done while the camera moves off the main thread.

Many components need none of these: grids, the [`Scenery`](./scenery.md), [`Water`](./water.md), [labels](./labels.md) and the
components for [pointer events](./events.md).

## The packages

| Import from | Holds |
| --- | --- |
| `@equinor/videx-3d` | React components and hooks, the rendering pipeline, and the names of the generators |
| `@equinor/videx-3d/sdk` | functions, classes and types without React, which also work in a worker |
| `@equinor/videx-3d/generators` | the generators |

## Rendering

The library does not decide how your scene is drawn. It works with React Three Fiber's own render loop, with effect composers, and with
its own [rendering pipeline](./oit-guide.md), which you need for see-through objects to overlap correctly.

### Large and small at once

A field scene can reach from centimetres to thousands of kilometres. The standard depth buffer cannot tell things apart over such a
range, and surfaces then flicker through each other. Use a logarithmic one:

```tsx
<Canvas gl={{ logarithmicDepthBuffer: true }} camera={{ near: 0.1, far: 3000000 }}>
```

The components also work with the standard buffer, and with three.js's `reversedDepthBuffer`. Do not turn on both logarithmic and
reversed.

### Units and axes

One unit is one metre. X is east, Y is up and Z is south. Depths in data are positive downwards from mean sea level, and are drawn at
negative Y. See [Georeferencing](./georeferencing.md) for how coordinates are turned into positions.
