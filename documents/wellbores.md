# Wellbores

A wellbore is put together from small components. `<Wellbore>` says which one it is, and the components inside it each
draw a part: the path, the casings, the completion, the markers. This page shows how they fit together.

```tsx
import {
  Trajectory,
  UtmArea,
  UtmPosition,
  Wellbore,
  WellboreBounds,
} from '@equinor/videx-3d';

export const Well = () => (
  <UtmArea origin={[435000, 6478000]} utmZone="31N">
    <UtmPosition easting={435050} northing={6478550}>
      <Wellbore id="well-1">
        <WellboreBounds id="well-1">
          <Trajectory color="tomato" radius={1} />
        </WellboreBounds>
      </Wellbore>
    </UtmPosition>
  </UtmArea>
);
```

- [`UtmArea` and `UtmPosition`](./georeferencing.md) place the wellhead by its coordinates.
- `Wellbore` holds the `id` and settings that everything inside it uses. It draws nothing itself.
- `WellboreBounds` measures how far the camera is from the well, so that [detail can depend on it](#detail-by-distance).
- `Trajectory` draws the path.

The data is read from your [store](./data.md) by `id`, and each component needs its own
[generator](./generators.md).

## The parts

| Component | Draws |
| --- | --- |
| [`Trajectory`](./trajectory.md) | the path, as a tube that never gets thinner than a pixel |
| `BasicTrajectory` | the path, as a thin line |
| [`Casings`](./casings.md) | the casing strings, which can be cut open |
| `CompletionTools` | tubing, packers, screens, valves and other tools |
| `Perforations` | perforated intervals |
| `Shoes` | casing shoes |
| `FormationMarkers` | where the well enters each formation |
| `WellboreFormationColumn` | a coloured tube for the formations along the well |
| `Perimeter` | a cylinder around a part of the well, such as a safety distance |
| `WellboreSeismicSection` | seismic on a curtain along the well |
| `WellboreRibbon` | strips along the well, always turned to the camera (experimental) |

All but `WellboreSeismicSection` must be inside a `Wellbore`.

Real wells are thin. `sizeMultiplier` on casings, tools, shoes and perforations draws them wider than they are.

### Text on a wellbore

These add [annotations](./annotations.md), which need an `<Annotations>` in the scene with a layer of the given `id`:

| Component | Layer `id` | Label to use |
| --- | --- | --- |
| `WellboreLabel` | `wellbore-labels` | `WellboreAnnotationLabel` |
| `DepthMarkers` | `depth-markers` | `DepthMarkerLabel` |
| `FormationMarkers` | `formation-markers` | `FormationMarkerLabel` |
| `Shoes` | `shoes` | |
| `CasingAnnotations` | `casings` | `CasingLabel` |
| `CompletionAnnotations` | `completion` | |

## Settings on the wellbore

- **`fromMsl`**: the depth to draw from, in metres measured depth below sea level. Use it for a sidetrack, so that the
  part it shares with the main wellbore is drawn once.
- **`segmentsPerMeter`**: how finely the path is divided. Default 0.1, one every ten metres.
- **`simplificationThreshold`**: above 0, leaves out points where the path is nearly straight.
- **`onPointerClick`**, **`onPointerEnter`** and so on: [pointer events](./events.md) for everything in it.

## Many wellbores

`<Wells>` goes through a list of wellbores and works out where each should start, so that sidetracks share the path they
have in common:

```tsx
import {
  Trajectory,
  UtmPosition,
  Wellbore,
  WellboreBounds,
  Wells,
} from '@equinor/videx-3d';
import type { WellboreHeader } from '@equinor/videx-3d/sdk';

type FieldWellsProps = { headers: WellboreHeader[]; selected?: string };

export const FieldWells = ({ headers, selected }: FieldWellsProps) => (
  <Wells
    wellbores={headers}
    selected={selected}
    renderWellbore={(wellbore, fromMsl, isSelected) => (
      <UtmPosition easting={wellbore.easting} northing={wellbore.northing}>
        <Wellbore id={wellbore.id} fromMsl={fromMsl}>
          <WellboreBounds id={wellbore.id} fromMsl={fromMsl}>
            <Trajectory color={isSelected ? 'tomato' : 'white'} radius={1} />
          </WellboreBounds>
        </Wellbore>
      </UtmPosition>
    )}
  />
);
```

`selected` is the wellbore drawn in full, from the top. `included` limits which are drawn.

## Detail by distance

A field can have hundreds of wells, and casings are only visible up close. Put the detail in a
[`Distance`](./distance.md), so that it is loaded and drawn only when the camera is near:

```tsx
<Wellbore id={id}>
  <WellboreBounds id={id}>
    <Distance min={10} max={Infinity}>
      <Trajectory radius={1} />
    </Distance>
    <Distance min={0} max={500} onDemand>
      <BasicTrajectory />
      <Casings sizeMultiplier={5} />
      <CompletionTools sizeMultiplier={5} />
    </Distance>
  </WellboreBounds>
</Wellbore>
```

The `Trajectory` also uses the distance to draw fewer triangles far away. Without `WellboreBounds` it draws full detail
always.

## Making your own part

Inside a `Wellbore`, `useWellboreContext()` gives the `id` and settings, and [`useData`](./data.md) or
[`useGenerator`](./generators.md) gets the data. `getTrajectory` from the SDK turns a position log into a curve you can
place things along:

```tsx
import { useData, useWellboreContext } from '@equinor/videx-3d';
import {
  getTrajectory,
  type PositionLog,
  type Trajectory as WellPath,
} from '@equinor/videx-3d/sdk';
import { useEffect, useState } from 'react';

export const DepthDot = ({ depth }: { depth: number }) => {
  const { id } = useWellboreContext();
  const store = useData();
  const [path, setPath] = useState<WellPath | null>(null);

  useEffect(() => {
    store
      ?.get<PositionLog>('position-logs', id)
      .then(log => setPath(getTrajectory(id, log)));
  }, [store, id]);

  const point = path?.getPointAtDepth(depth, true);
  if (!point) return null;
  return (
    <mesh position={point}>
      <sphereGeometry args={[10]} />
      <meshStandardMaterial color="gold" />
    </mesh>
  );
};
```

## See also

- [Wellbore fence](./fence.md): open the subsurface along a well.
- [Zones](./zones.md#the-outline): shape a block around a set of wells.

## See it

- [A wellbore](https://equinor.github.io/videx-3d/?path=/story/examples-wellbore--default) and
  [a field of wells](https://equinor.github.io/videx-3d/?path=/story/examples-wells--default)
- [Trajectory](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-trajectory--default),
  [Casings](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-casings--default),
  [Perimeter](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-perimeter--default),
  [Formation column](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-wellboreformationcolumn--default) and
  [Seismic section](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-seismicsection--default)
