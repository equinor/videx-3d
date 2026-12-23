# Wellbore fence

A fence cuts a [zone stack](./zones.md) open along a wellbore. The cut follows the well and continues to the
edge of the block on both sides, so you see the well in the layers it passes through.

```tsx
<ZoneStack
  boundary={outline}
  surfaces={surfaces}
  carrier={{ below: 400 }}
  fence={{ wellbore: 'well-1', margin: 4 }}
>
  <Zone layers={layers} />
</ZoneStack>
```

The well's path is read from your [store](./data.md) (`position-logs`). Changing the wellbore, or turning the
fence on and off, does not build the zones again, so it suits a list the user picks from. The fence replaces a
[`section`](./zones.md#cutting-it-open) if both are set.

The fence does not draw the well. Add a [`Wellbore`](./wellbores.md) for that.

## Choosing what is removed

- **`side`**: `'left'` or `'right'` of the well, seen from above from the wellhead to the bottom. With `'auto'`
  (default) it is the side the camera is on, so the cut stays in view as you orbit.
- **`margin`**: the distance in metres between the well and the cut. Give it the radius of what you draw in the
  well, so that casings and tools are not half buried. Default 0.1.
- **`scope`**: `'touched'` cuts only the parts of the outline the well passes through, when the outline has
  several. By default all of them are cut.
- **`sea`** and **`carrier`**: cut the sea and the floor too. They are left whole by default.
- **`enabled`**: `false` hides the cut and keeps it ready.

A layer with `section: false` stays whole, as for a section.

### The shape of the cut

Where a well folds back or turns sharply, the cut is smoothed past it. `stiffness` sets how much: 1 by default,
and 0 for the tightest curve. `headBearing: 'free'` lets the cut leave the wellhead at another angle than
straight away from the well.

## Moving the camera to it

`onFence` is called with each finished fence, and with `null` when there is none. It holds the curve of the cut on
each side, which you can use to aim the camera. See [Camera navigation](./camera-navigation.md) for moving it.

## Seismic on the cut

Data can be drawn on the cut surface. `useFenceSeismicOverlay` does it for seismic:

```tsx
import {
  type FenceSideInfo,
  useFenceSeismicOverlay,
  Zone,
  type ZoneLayer,
  ZoneStack,
} from '@equinor/videx-3d';
import type { PlanarPolygonGeometry, SurfaceMeta } from '@equinor/videx-3d/sdk';
import { useMemo, useState } from 'react';

type SeismicFenceProps = {
  wellbore: string;
  outline: PlanarPolygonGeometry;
  surfaces: SurfaceMeta[];
  layers: ZoneLayer[];
};

export const SeismicFence = ({
  wellbore,
  outline,
  surfaces,
  layers,
}: SeismicFenceProps) => {
  const [side, setSide] = useState<FenceSideInfo | null>(null);
  const seismic = useFenceSeismicOverlay(side);
  const fence = useMemo(
    () => ({ wellbore, overlay: { ...seismic, mix: 0.7 } }),
    [wellbore, seismic],
  );

  return (
    <ZoneStack
      boundary={outline}
      surfaces={surfaces}
      fence={fence}
      onFenceSide={setSide}
    >
      <Zone layers={layers} />
    </ZoneStack>
  );
};
```

Your store answers `field-column-seismic-section` with the seismic along the path it is asked for, see
[Data](./data.md).

- **`mix`**: 0 shows only the layers' colours, 1 only the seismic.
- **`shading`**: `'lit'` (default) lights it like the rock; `'flat'` shows the colours as they are.
- **`gaps`**: also draw it across gaps between the layers.

For other data, build the texture yourself: `onFenceSide` tells where the cut runs, and `overlay` takes a texture
for each side, a colour palette and a value range.

## See it

- [Fence](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--fence)
- [A field model with a fence and seismic](https://equinor.github.io/videx-3d/?path=/story/examples-field-model--default)
