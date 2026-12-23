# Detail by distance

An oil field is tens of kilometres wide, and a casing less than a metre. To keep such a scene fast, show the details only
when the camera is close. `<Distance>` does that: it draws its children only while the camera is within a certain distance.

```tsx
import { Bounds, Distance } from '@equinor/videx-3d';

export const Platform = () => (
  <Bounds sphere={{ center: [0, 0, 0], radius: 60 }}>
    <Distance min={0} max={2000}>
      <mesh>
        <sphereGeometry args={[60, 64, 32]} />
        <meshStandardMaterial color="tomato" />
      </mesh>
    </Distance>
    <Distance min={2000} max={Infinity}>
      <mesh>
        <boxGeometry args={[100, 100, 100]} />
        <meshStandardMaterial color="tomato" />
      </mesh>
    </Distance>
  </Bounds>
);
```

There are two parts:

- **`<Bounds>`**, or `<WellboreBounds>`, measures the distance from the camera to something.
- **`<Distance>`**, inside it, shows its children within `min` and `max` metres.

A `Distance` without bounds around it never shows anything with a finite `max`.

Let one range begin where the other ends, as above, so that there is always exactly one to see.

## Loading on demand

By default the children are only hidden when out of range. With `onDemand` they are removed, and so use no memory and load
no data until the camera comes close:

```tsx
<Distance min={0} max={500} onDemand>
  <Casings />
</Distance>
```

Use it for heavy content. Leave it off for light content that comes and goes often.

## Bounds

`<Bounds>` takes one shape, in its own coordinates:

- **`sphere`**: `{ center, radius }`
- **`box`**: `[min, max]`
- **`position`**: a single point

The distance is to the outside of the shape, and is 0 inside it.

## Wellbore bounds

A wellbore is long and thin, so a sphere around it says little about how close you are. `<WellboreBounds>` measures the
distance to the path itself:

```tsx
<Wellbore id="well-1">
  <WellboreBounds id="well-1">
    <Trajectory radius={1} />
    <Distance min={0} max={500} onDemand>
      <Casings />
    </Distance>
  </WellboreBounds>
</Wellbore>
```

It needs the `wellboreBounds` [generator](./generators.md). A [`Trajectory`](./trajectory.md) inside it also draws
fewer triangles far away.

- **`exactWithin`**: the distance is exact below this, 3000 metres by default. Keep it at least as large as the largest `max`
  you use.
- **`boundsTolerance`**: how exact, in metres. Default 100.

## See it

- [Distance](https://equinor.github.io/videx-3d/?path=/story/components-misc-distance--default),
  [several ranges](https://equinor.github.io/videx-3d/?path=/story/components-misc-distance--multiple-bands) and
  [a tanker](https://equinor.github.io/videx-3d/?path=/story/components-misc-distance--tanker-lod)
- [Wellbore bounds](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-wellborebounds--default)
