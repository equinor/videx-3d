# Annotations

Annotations are labels over the 3D view, each tied by a line to a point in the scene. They are ordinary React components,
so they can hold links, icons and buttons. When there are too many to fit, the most important stay.

```tsx
import {
  type AnnotationProps,
  Annotations,
  AnnotationsLayer,
  useAnnotations,
} from '@equinor/videx-3d';
import { useEffect } from 'react';

const platforms: AnnotationProps[] = [
  { id: 'a', name: 'Alpha', position: [0, 40, 0] },
  { id: 'b', name: 'Bravo', position: [900, 40, 300] },
];

const Platforms = () => {
  const { addAnnotations } = useAnnotations('platforms', 'demo');
  useEffect(() => addAnnotations(platforms), [addAnnotations]);
  return null;
};

export const PlatformNames = () => (
  <>
    <Annotations>
      <AnnotationsLayer id="platforms" name="Platforms" maxDistance={20000} />
    </Annotations>
    <Platforms />
  </>
);
```

There are three parts:

1. **`<Annotations>`**, once in your scene, places and draws them all.
2. **`<AnnotationsLayer>`**, one for each kind, sets how that kind looks and behaves.
3. **`useAnnotations(layer, scope)`** adds annotations to a layer from any component. The scope is a name for your
   component's own annotations, for example the wellbore's id, so that they can be removed together.

If you want to paint text onto surfaces and lines, or need thousands of texts, use [labels](./labels.md) instead.

## An annotation

- **`id`**: unique within its layer and scope.
- **`name`**: the text, in the default label.
- **`position`**: the point it belongs to, in world coordinates.
- **`matrixWorld`**: give the `matrixWorld` of an object to have `position` in that object's coordinates. The annotation
  then follows the object when it moves.
- **`priority`**: added to the layer's.
- **`direction`**: the way the object runs at the point, such as a wellbore. The label is then placed beside it.
- **`data`**: anything your label or click handler needs.

`addAnnotations` returns a function that removes them again. Return it from the effect, as above.

## A layer

- **`priority`**: which layer wins where labels meet. Higher stays.
- **`minDistance`** and **`maxDistance`**: how near and far from the camera they show. Default 10 and 5000.
- **`distanceFactor`**: how fast labels shrink with distance. Higher keeps them large farther away. Default 100.
- **`labelOffset`**: how far the label is from its point, in pixels. Default 100.
- **`anchorOcclusionRadius`**: how much of the area around the point must be hidden for the label to go away, in pixels.
- **`anchorSize`**, **`anchorColor`**, **`connectorWidth`**, **`connectorColor`**: the dot and the line.
- **`visible`**: shows or hides the layer.
- **`onClick`**: called with the annotation that was clicked.
- **`labelComponent`**: your own label.

## Your own label

A label is a component that gets the annotation as its props:

```tsx
import {
  type AnnotationComponentProps,
  Annotations,
  AnnotationsLayer,
  CameraFocusAtPointEvent,
} from '@equinor/videx-3d';

const PlatformLabel = ({ name, data }: AnnotationComponentProps) => (
  <div style={{ padding: '2px 6px', background: '#fff', color: '#222' }}>
    <strong>{name}</strong> {data?.status}
  </div>
);

export const PlatformLayer = () => (
  <Annotations>
    <AnnotationsLayer
      id="platforms"
      name="Platforms"
      labelComponent={PlatformLabel}
      onClick={({ position }) =>
        dispatchEvent(
          new CameraFocusAtPointEvent({ point: position, distance: 500 }),
        )
      }
    />
  </Annotations>
);
```

Define it outside your component, so that it stays the same between renders. The click handler here moves the camera,
which needs [`<CameraNavigation>`](./camera-navigation.md) or a listener of your own.

The library has labels for [wellbores, depths, formations and casings](./wellbores.md#text-on-a-wellbore).

## With your own rendering

`<Annotations>` takes over the drawing of the scene. If you have a
[rendering pipeline](./oit-guide.md) of your own, turn that off with `autoUpdate={false}` and add an `AnnotationsPass`
after the scene:

```tsx
import {
  Annotations,
  AnnotationsPass,
  OITRenderPass,
  OutputPass,
  RenderingPipeline,
} from '@equinor/videx-3d';
import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import type { PerspectiveCamera } from 'three';

export const Rendering = () => {
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const clock = useThree(state => state.clock);
  const pointer = useThree(state => state.pointer);
  const passes = useMemo(
    () => [
      new OITRenderPass(scene, camera),
      new AnnotationsPass(camera, clock, pointer),
      new OutputPass(),
    ],
    [scene, camera, clock, pointer],
  );
  return (
    <>
      <RenderingPipeline passes={passes} />
      <Annotations autoUpdate={false}>{/* layers */}</Annotations>
    </>
  );
};
```

Mount only one `<Annotations>` at a time.

`maxVisible` limits how many are considered at once, 100 by default. Raise it if labels are missing in a busy view. With your own pipeline it is the fourth argument of the
`AnnotationsPass`.

## See it

- [Annotations](https://equinor.github.io/videx-3d/?path=/story/components-misc-annotations--default)
- [A wellbore with labels](https://equinor.github.io/videx-3d/?path=/story/examples-wellbore--default)
