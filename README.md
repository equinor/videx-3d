[![SCM Compliance](https://scm-compliance-api.radix.equinor.com/repos/equinor/videx-3d/badge)](https://scm-compliance-api.radix.equinor.com/repos/equinor/videx-3d/badge)
![](https://img.shields.io/npm/v/@equinor/videx-3d)
# videx-3d
React components for showing subsurface data in 3D in your web application: wellbores, surfaces and the ground between them, with the sea, the sky and the land around. It
builds on [Three.js](https://threejs.org/) and [React Three Fiber](https://r3f.docs.pmnd.rs/).

<img src="documents/videx-3d.png" alt="" width="800px">

- **Wellbores**: trajectories, casings, completion, perforations, formations and markers
- **Subsurface**: depth surfaces with colour ramps and contour lines, solid zones between them, and cuts through them along a plane or a well
- **Surroundings**: sky, weather, sea, and land and seabed from your own elevation data, in place on the Earth
- **Map data**: GeoJSON, heat maps, ship positions, and a 2D map
- **Interaction**: fast pointer events, highlighting, camera navigation, and panels over the view
- **Text**: annotations with your own content, and labels painted into the scene

[See it all in Storybook](https://equinor.github.io/videx-3d/)

## Install

```
npm install @equinor/videx-3d three @react-three/fiber @react-three/drei comlink its-fine
```

You need React 18 or later. With React 18, install version 8 of `@react-three/fiber` and version 9 of `@react-three/drei`.

Upgrading from version 3? See [Migrating to version 4](https://github.com/equinor/videx-3d/blob/main/documents/migration-v4.md).

## Use

Some components need nothing but a `Canvas`:

```tsx
import { BoxGrid } from '@equinor/videx-3d';
import { CameraControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';

export const App = () => (
  <Canvas camera={{ position: [30, 20, 30] }}>
    <CameraControls makeDefault />
    <ambientLight intensity={0.5} />
    <directionalLight position={[1, 2, 3]} />
    <BoxGrid autoSize>
      <mesh>
        <sphereGeometry args={[5]} />
        <meshStandardMaterial color="tomato" />
      </mesh>
    </BoxGrid>
  </Canvas>
);
```

Those that show your data get it through two providers. You write a **store**, which fetches your data, and choose the **generators**, which turn it into geometry:

```tsx
import {
  DataProvider,
  GeneratorsProvider,
  Trajectory,
  Wellbore,
} from '@equinor/videx-3d';
import type { GeneratorRegistry, Store } from '@equinor/videx-3d/sdk';

type Props = { store: Store; registry: GeneratorRegistry };

export const Scene = ({ store, registry }: Props) => (
  <DataProvider store={store}>
    <GeneratorsProvider registry={registry}>
      <Wellbore id="well-1">
        <Trajectory color="tomato" radius={1} />
      </Wellbore>
    </GeneratorsProvider>
  </DataProvider>
);
```

Both can run in web workers, so that your page stays responsive. [Getting started](https://github.com/equinor/videx-3d/blob/main/documents/getting-started.md) takes you through it.

The package has three parts:

- `@equinor/videx-3d`: components and hooks
- `@equinor/videx-3d/sdk`: functions, classes and types without React
- `@equinor/videx-3d/generators`: the generators the components use

## Documentation

- [Getting started](https://github.com/equinor/videx-3d/blob/main/documents/getting-started.md)
- [Tutorial: a field on the Earth](https://github.com/equinor/videx-3d/blob/main/documents/field-tutorial.md)
- [All guides](https://github.com/equinor/videx-3d/blob/main/documents/index.md)
- [Storybook](https://equinor.github.io/videx-3d/), with every component
- [API documentation](https://equinor.github.io/videx-3d/docs/)
