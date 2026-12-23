# Getting Started

## Creating a React app

You need a React application. The easiest way to make one is with Vite:

```
npm create vite@latest my-app --template react-ts
cd my-app
npm install
npm run dev
```

The library needs React 18 or later. The examples here use TypeScript.

## Installing peer dependencies

Besides React, install Three.js, React Three Fiber and the other packages the library builds on:

```
npm install three @react-three/fiber @react-three/drei comlink its-fine
```

With React 18, use version 8 of `@react-three/fiber` and version 9 of `@react-three/drei`:

```
npm install three @react-three/fiber@8 @react-three/drei@9 comlink its-fine
```

## Make a simple 3d scene

Before adding the `@equinor/videx-3d` components library we should create a basic 3d scene to make sure everything is working. Feel free to skip this section if you are already familiar with Three.js and React Three Fiber.

In this example, we will be using typescript. We start by creating a new file for a component named "Test.tsx":

```tsx
// Test.tsx
import { Canvas } from '@react-three/fiber'

export const Test = () => {
  return (
    <Canvas>
      <mesh>
        <boxGeometry />
        <meshBasicMaterial />
      </mesh>
    </Canvas>
  )
}
```

Then import this file and render the component in your app:

```tsx
// App.tsx
import { Test } from './Test'

export default function App() {
  return (
    <div style={{ width: `100vw`, height: `100vh` }}>
      <Test />
    </div>
  )
}
```

You should see the face of a white cube like this:

![Cube](cube.png)

Let's review what we just did. The `Canvas` component adds a HTML Canvas DOM element and connects it to Three.js. This includes adding the `Scene` and `WebGLRenderer` instances from `Three.js`.

**Important**: You can only add react three fiber child components to the `Canvas` component. Adding HTML components, such as `<div />` will generate an error.

Next, we add a `mesh` element. This maps to the `Mesh` class in Three.js, and defines a 3d object that will be added to the Three.js `Scene`. A Mesh consists of a geometry and a material. The geometry _describes_ the shape of the object, while the material determines the _look_ of the shape.

We added a `boxGeometry` to the mesh, which will create a simple cube geometry and a `meshBasicMaterial` which, by default, will color the object white.

Notice that the colour is the same across the entire shape, so there is no sense of depth yet. We will fix that shortly.

### Camera controls

First let's add a camera control, so we can interact with the 3d scene. You will find a number of camera controls and other useful components in [drei](https://github.com/pmndrs/drei), which you have already installed. Update the `Test.tsx` file and add the `CameraControls` component:

```diff
// Test.tsx

+import { CameraControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'

export const Test = () => {
  return (
    <Canvas>
+      <CameraControls />
      <mesh>
        <boxGeometry />
        <meshBasicMaterial />
      </mesh>
    </Canvas>
  )
}
```

You should now be able to control the rotation, position and zoom of the camera.

### Lights

We would like our cube to appear more _3d_. We can use a different material to achieve this:

```diff
  // Test.tsx

  <mesh>
    <boxGeometry />
-   <meshBasicMaterial />
+   <meshStandardMaterial />
  </mesh>
```

You might have noticed that our cube disappeared! This is because the `MeshStandardMaterial` requires light to determine how the object should be shaded - and since we have not added any light, our cube is in the dark! 

Let's add some basic light:

```diff
  // Test.tsx

  <Canvas>
+   <ambientLight intensity={0.2}/>
+   <directionalLight intensity={1.2} position={[1, 2, 3]}/>
    <CameraControls />
    <mesh>
      <boxGeometry />
      <meshStandardMaterial />
    </mesh>
  </Canvas>
```
The `ambientLight` is used to simulate basic light scattering, where light is cast from all directions with the same intensity. Alone, this would look similar to the `meshBasicMaterial`, so we also added a `directionalLight`, which will simulate a distant light source (such as the sun) with the direction derived from the position we give it. Note that moving this light further away will not have any effect other than the angle of the light changing. 

Our cube should now be illuminated and look something like this:

![Illuminated cube](illuminated-cube.png)

### Refactor
When working with React we create components, and thanks to react three fiber we are able to do this also for our 3d objects. Let's do some refactoring and changes to see how this works!

First, let's separate our cube into its own component by creating a new file `Cube.tsx`:

```tsx
// Cube.tsx

export const Cube = () => {
  return (
    <mesh>
      <boxGeometry />
      <meshStandardMaterial />
    </mesh>
  )
}
```

We then update the `Test.tsx` to include this component:

```diff
// Test.tsx

  <Canvas>
    <ambientLight intensity={0.2}/>
    <directionalLight intensity={1.2} position={[1, 2, 3]}/>
    <CameraControls />
-   <mesh>
-     <boxGeometry />
-     <meshStandardMaterial />
-   </mesh>
+   <Cube />
  </Canvas>
```

If we add multiple cubes, they will render on top of each other, so let's add some props to our component to allow some control:

```tsx
// Cube.tsx

type Props = {
  position?: [number, number, number]
  color?: string
}

export const Cube = ({ position = [0, 0, 0], color = 'white' }: Props) => {
  return (
    <mesh position={position}>
      <boxGeometry />
      <meshStandardMaterial color={color} />
    </mesh>
  )
}
```

We can now add multiple cubes by positioning them apart:

```diff
  // Test.tsx

  <Canvas>
    <ambientLight intensity={0.2}/>
    <directionalLight intensity={1.2} position={[1, 2, 3]}/>
    <CameraControls />
    <Cube />
+   <Cube position={[-2, 0, 0]} color="red" />
+   <Cube position={[2, 0, 0]} color="blue" />
  </Canvas>

```

Finally, let's try to make our cubes rotate. To do this we'll need to update the object's transformations on each frame. React Three Fiber provides the hook  `useFrame` for this purpose:

```diff
  // Cube.tsx

  export const Cube = ({ position = [0, 0, 0], color = 'white' }: Props) => {
+   const ref = useRef<Mesh>(null)

+   useFrame(() => {
+     if (ref.current) {
+       ref.current.rotateX(0.01)
+     }
+   })

    return (
-     <mesh position={position}> 
+     <mesh ref={ref} position={position}>
        <boxGeometry />
        <meshStandardMaterial color={color} />
      </mesh>
    )
}
```

This will rotate the cube 0.01 radians per frame along the x-axis. So the cubes will rotate twice as fast at 120 fps compared to 60 fps. This is typically not desired, so we should update the angle according to time instead. We can fix this by getting a reference to the delta time provided as the second argument in the `useFrame` callback function:

```diff
- useFrame(() => {
+ useFrame((_, delta) => {
    if (ref.current) {
-     ref.current.rotateX(0.01)
+     ref.current.rotateX(delta)
    }
  })

```

This was a really basic introduction to React Three Fiber and Three.js. There are tons of resources on both libraries scattered around the web, but start at the official documentation sites:
- https://r3f.docs.pmnd.rs/getting-started/introduction
- https://threejs.org/
- https://threejs.org/docs

## Add the videx-3d library
While Three.js and React Three Fiber provide all you need to create 3d content for the web with React, the `@equinor/videx-3d` library adds ready to use components and features for subsurface data.

Let's start by adding the package to our project:

```
  npm i @equinor/videx-3d
```

### Example using the tube geometry
We will start simple, and experiment with the `createTubeGeometry` function from the SDK. This is a very flexible procedure for generating tube shapes. It is based on the implementation of the `TubeGeometry` from Three.js, but heavily adapted to the needs of this library as you will see.

A tube is basically a curve with dimensions, and to define a smooth curve from a set of points we need to interpolate. The SDK (`@equinor/videx-3d/sdk`) includes a function `getSplineCurve`, which takes a set of 3d coordinates and returns an interpolator as defined by the `Curve3D` interface. Our implementation is using the [curve-interpolator](https://github.com/kjerandp/curve-interpolator) library, which is set up to interpolate a chordal cubic Hermite spline curve. You can use your own interpolation implementation as long as it implements the `Curve3D` interface.

In this example we will create a new component, which will generate a tube geometry and render it using the standard material from Three.js. Let's create a new file and component `Tube.tsx`:

```tsx
import { useMemo } from 'react'
import { createTubeGeometry, getSplineCurve, type Vec3 } from '@equinor/videx-3d/sdk'

type Props = {
  points: Vec3[]
}

export const Tube = ({ points }: Props) => {
  const curve = useMemo(() => getSplineCurve(points), [points])

  const tubeGeometry = useMemo(() => {
    if (curve) {
      const geometry = createTubeGeometry(curve)
      return geometry
    }
    return null
  }, [curve])

  if (!tubeGeometry) return null

  return (
    <mesh geometry={tubeGeometry}>
      <meshStandardMaterial />
    </mesh>
  )
}

```
As you can see, we use the standard way of creating React components, with the familiar hooks and conventions. We expect a set of 3d coordinates as an array of type `Vec3`, which is simply defined as `[number, number, number]`.

We pass those points to the `getSplineCurve` function to get our interpolator, which we then use to generate the tube geometry, using the `createTubeGeometry` function. Note that the `getSplineCurve` function may return `null` if the input is not valid.

We return a mesh element, this time passing the generated geometry as a prop to the mesh element instead of as a child component like we did with the cube example. This achieves the same thing, as React Three Fiber will _attach_ a geometry element to the mesh's geometry property if present. We could do the same thing for the material, if we created an instance of a material like we did with the tube geometry.

Let's replace the cubes from our earlier example with the new Tube component:

```tsx

// Test.tsx
import { CameraControls } from '@react-three/drei'
import { Canvas } from '@react-three/fiber'
import { Tube } from './Tube'

export const Test = () => {
  return (
    <Canvas>
      <ambientLight intensity={0.2}/>
      <directionalLight intensity={1.2} position={[1, 2, 3]}/>
      <CameraControls />
      <Tube points={[[-10.2, -3, -10], [-2, -5, -15], [10, -5, -14.5], [12, -5, -17.5]]}/>
    </Canvas>
  )
}

```
This will look a bit unexpected perhaps:

![tube](tube.png)

This is because we didn't pass any options to the `createTubeGeometry` function. The obvious problems we see are that the curve is not smooth at all, and that every side of the tube shows as a flat face. A mesh needs _normals_ to be shaded as a round shape, and our function doesn't compute these by default. Without them, Three.js shades each face as flat.

The smoothness issue can be resolved by specifying a number of segments we would like per unit, which is, by convention of this library, given in meters. 

So let's add the following:

```diff
  const geometry = createTubeGeometry(
    curve,
+   {
+     segmentsPerMeter: 20,
+     radialSegments: 60,
+     computeNormals: true
+   }
  )
```
I've also added a higher than default number of radial segments to make the tube appear more circular, and this is the result (from a slightly different angle though): 

![Smooth tube](smooth-tube.png)

Let's see what else we can do. One thing you might have noticed is the odd looking ends of the tube. It seems like something is missing, and indeed it is. We can fix this by adding _caps_:

```diff
  {
    segmentsPerMeter: 20,
    radialSegments: 60,
    computeNormals: true,
+   startCap: true,
+   endCap: true,
  }
```

And we get this:

![Tube with caps](tube-caps.png)

By default, the radius of the tube is 1. We can obviously change that, but we can also modulate the radius by using the `radiusModifier` option. This works by passing an object containing modulation steps as well as modulation type, where steps is an array of positions along the curve, __normalized__ (0..1), each with a radius:

```ts
{
  segmentsPerMeter: 20,
  radialSegments: 60,
  computeNormals: true,
  startCap: true,
  endCap: true,
  radiusModifier: {
    steps: [
      [0, 2],     // radius 2 at length 0 (start)
      [0.1, 2],   // radius 2 at length 0.1
      [0.2, 1],   // radius 1 at length 0.2
      [0.5, 1],   // radius 1 at length 0.5 (middle)
      [1, 2.5],   // radius 2.5 at length 1 (end)       
    ],
    type: 'linear'
  }
}
```

This will look something like this, where the radius is linear interpolated between the steps:

![Linear modulation of radius](tube-linear-radius-mod.png)

The radius can also be modulated without linear interpolation. You will then use the `stepped` type. The radius will then abruptly change at each step. Example:

```ts
  radiusModifier: {
    steps: [
      [0, 2],     // radius 2 at length 0 (start)
      [0.2, 1],   // radius 1 at length 0.2
      [0.5, 2],   // radius 2 at length 0.5 (middle)
      [0.9, 2.5], // radius 2.5 at length 0.9        
    ],
    type: 'stepped'
  }
```
Which looks like this:

![Stepped modulation of radius](tube-stepped-radius-mod.png)

Next, we can make the tube hollow and we have two options to do that; either by providing an inner radius, which will be the same throughout the curve, or by specifying a thickness.

With `innerRadius` set to 0.8:

![Tube inner radius](tube-inner-radius.png)

With `thickness` set to 0.3

![Tube thickness](tube-thickness.png)

There are many more features available. You can play around in [this storybook](https://equinor.github.io/videx-3d/?path=/story/sdk-tube-geometry--default) and [reference the docs](https://equinor.github.io/videx-3d/docs/functions/sdk.createTubeGeometry.html).

### Adding a BoxGrid
The grid components included in the `@equinor/videx-3d` library do not depend on data, so they should be easy to add to our test project. We'll have a look at the `BoxGrid` component, which will add 5 grid planes in a box configuration (imagine an open box with the top removed). This component is using the `Grid` component internally for the grid planes.

The `BoxGrid` component will only render the back sides of the grid planes. If the front face of a grid plane is in the camera's line of sight, it will be hidden, and not obstructing the view of objects inside the grid box. 

First import the component in the `Test.tsx` file:

```ts
  // Test.tsx
  import { BoxGrid } from '@equinor/videx-3d'
```

We can wrap our tube inside the box grid and set `autoSize` to true, which will adjust the grid to its content:

```tsx
  // Test.tsx

  export const Test = () => {
    return (
      <Canvas>
        <ambientLight intensity={0.1}/>
        <directionalLight intensity={1.2} position={[1, 2, 3]}/>
        <CameraControls />
        <BoxGrid autoSize>
          <Tube points={[
            [-10.2, -3, -10],
            [-2, -5, -15],
            [10, -5, -14.5],
            [12, -5, -17.5],
          ]}/>
        </BoxGrid>
      </Canvas>
    )
  }
```
We should now see a grid surrounding the tube:

![Box grid](box-grid.png)

Let's look at a few features of the `BoxGrid`. The auto size feature we just enabled uses the library's `ObservableGroup` component. This is a container (a `Group` in Three.js) that observes its children and calls a function when their bounds change position or size. The `BoxGrid` automatically adjusts its size and position to fit the child objects to the nearest grid unit, determined by the `cellSize` property (default 10). We can also add padding to this behaviour, using the `autoSizePadding` prop, which can either be a:
- `number`: uniform padding in all directions
- `Vec3`: uniform padding specified per axis
- `BoxPadding`: padding specified per direction (x0, x1, y0, y1, z0, z1)

Cross-referencing grid positions in 3d can be tricky using a perspective camera. The `Grid` component has the option to project objects onto the grid plane by adding the prop `enableProjection`, which is also available in the `BoxGrid`. This will draw a _shadow_ (customize the color using the `projectionColor` prop) of the tube on all the grid planes using an orthographic camera aligned with the grid plane normals:

![Grid projection](grid-projection.png)

## Show your own data
Components such as `Trajectory` and `Surface` get their data by themselves. You tell the library where to find it with a **store**, and which functions
turn it into geometry with **generators**.

This example draws one wellbore from a position log in memory. The log has four numbers for each station: distance east, vertical depth, distance north and
measured depth.

```tsx
// WellboreExample.tsx
import {
  BoxGrid,
  DataProvider,
  GeneratorsProvider,
  Trajectory,
  trajectory,
  Wellbore,
  WellboreBounds,
  wellboreBounds,
} from '@equinor/videx-3d';
import {
  calculateWellboreBounds,
  generateTrajectory,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry, type Store } from '@equinor/videx-3d/sdk';
import { CameraControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';

const log = new Float32Array([
  0, 0, 0, 0, 0, 1000, 0, 1000, 300, 1900, 200, 1975, 1200, 2500, 700, 3150,
]);

const store: Store = {
  async get<T>(dataType: string) {
    return dataType === 'position-logs' ? (log.slice() as T) : null;
  },
  async all() {
    return null;
  },
  async query() {
    return [];
  },
  async set() {
    return false;
  },
};

const registry = new GeneratorRegistry();
registry.add(trajectory, generateTrajectory);
registry.add(wellboreBounds, calculateWellboreBounds);

export const WellboreExample = () => (
  <Canvas camera={{ position: [3000, 1000, 3000], far: 20000 }}>
    <CameraControls makeDefault />
    <DataProvider store={store}>
      <GeneratorsProvider registry={registry}>
        <BoxGrid autoSize cellSize={500}>
          <Wellbore id="well-1">
            <WellboreBounds id="well-1">
              <Trajectory color="tomato" radius={10} />
            </WellboreBounds>
          </Wellbore>
        </BoxGrid>
      </GeneratorsProvider>
    </DataProvider>
  </Canvas>
);
```

[Data](./data.md) explains how to write a store for your own data, and [Generators](./generators.md) which generators each component needs.

### Use web workers

Fetching data and building geometry can take a while, and would make your page stop responding. Run the store and the generators in web workers instead. Each
gets a file of its own, which exposes it with [Comlink](https://github.com/GoogleChromeLabs/comlink):

```ts
// store-worker.ts
import { expose } from 'comlink';
import { FieldStore } from './field-store'; // your own

expose(new FieldStore());
```

```ts
// generators-worker.ts
import { trajectory, wellboreBounds } from '@equinor/videx-3d';
import {
  calculateWellboreBounds,
  generateTrajectory,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';
import { expose } from 'comlink';

const registry = new GeneratorRegistry();
registry.add(trajectory, generateTrajectory);
registry.add(wellboreBounds, calculateWellboreBounds);

expose(registry);
```

In your app, start the workers and give the providers what `wrap` returns. Everything else stays the same:

```ts
import type { GeneratorRegistry, Store } from '@equinor/videx-3d/sdk';
import { wrap } from 'comlink';

export const store = wrap<Store>(
  new Worker(new URL('./store-worker.ts', import.meta.url), { type: 'module' }),
);
export const registry = wrap<GeneratorRegistry>(
  new Worker(new URL('./generators-worker.ts', import.meta.url), {
    type: 'module',
  }),
);
```

## Where to go next
- [Tutorial: a field on the Earth](./field-tutorial.md) puts a well in its surroundings, with sea, land and a map.
- [Wellbores](./wellbores.md) and [Surfaces](./surfaces.md) explain the components you will probably need first.
- [All the documents](./index.md)
- [Storybook](https://equinor.github.io/videx-3d/) shows every component, and its [source code](https://github.com/equinor/videx-3d/tree/main/src/storybook) is a
  good place to look for examples.
