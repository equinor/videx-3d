# Moving the camera from code

`CameraManager` moves the camera for you: to a point, around it, or to a view that shows a certain area. Any part of
your application can ask for a move by sending an event, so a label or a list outside the canvas does not need a
reference to the camera.

For keyboard and mouse navigation by the user, see [Camera navigation](./camera-navigation.md).

## Setting it up

It works with `CameraControls` from [drei](https://github.com/pmndrs/drei). Give it the controls when they are created:

```tsx
import { CameraManager } from '@equinor/videx-3d/sdk';
import { CameraControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { useEffect, useState } from 'react';

export const View = () => {
  const [manager] = useState(() => new CameraManager());
  useEffect(() => () => manager.dispose(), [manager]);

  return (
    <Canvas>
      <CameraControls ref={manager.setControls} makeDefault />
      {/* the scene */}
    </Canvas>
  );
};
```

## Asking for a move with an event

```ts
import { CameraFocusAtPointEvent } from '@equinor/videx-3d';

dispatchEvent(
  new CameraFocusAtPointEvent({ point: [1200, -300, 400], distance: 500 }),
);
```

| Event | What the camera does |
| --- | --- |
| `CameraFocusAtPointEvent` | flies closer to a point, looking the same way |
| `CameraLookAtEvent` | goes to a `position` and looks at a `target` |
| `CameraSetPositionEvent` | moves sideways so that a point is in the middle, at the same distance |
| `CameraFlyToEvent` | travels to a view, by way of a pull-back if you want |

All but `CameraSetPositionEvent` take a `callback` for when the camera has arrived. The first two take
`transition: false` to go there at once.

## Asking the manager

The same moves, and a few more, are methods:

- **`orbit({ azimuth, polar, distance, target })`** places the camera around a point, in degrees and metres. What you
  leave out stays as it is, so `orbit({ distance: 500 })` only moves closer.
- **`frame(box)`** shows a whole box, `{ min, max }`, whatever the shape of the window.
- **`lookAt({ position, target })`** sets both.
- **`pose()`** tells where the camera is, in the terms of `orbit`. Use it to save a view and return to it.
- **`flyTo(plan)`** is `CameraFlyToEvent`. **`cancel()`** stops it.

`azimuth` is measured from +X toward +Z, and `polar` from straight above, 0, to level with the target, 90.

## Flying between two close views

The straight line between two close views often goes through what you are looking at. `retreat` pulls the camera back
first:

```ts
import { CameraFlyToEvent } from '@equinor/videx-3d';

dispatchEvent(
  new CameraFlyToEvent({
    retreat: { factor: 3 },
    duration: 2,
    destination: {
      box: { min: [-500, -3000, -500], max: [500, -2500, 500] },
      azimuth: 45,
      polar: 70,
    },
  }),
);
```

`destination` can also be a function, which may take its time. It is called when the camera has pulled back, so you can
change the scene while it is far away, for example open a [fence](./fence.md) along another well, and answer where to go
when the new one is ready. Return `null` to stop there.

The user can always take over: moving the camera ends the flight.

## Where the camera is

`useCameraSite()` tells your components where the camera is in relation to the surroundings: its height over the sea,
whether it is in the water, and the height of the ground under it.

```tsx
import { useCameraSite } from '@equinor/videx-3d';
import { useFrame } from '@react-three/fiber';

export const Depth = ({ onDepth }: { onDepth: (metres: number) => void }) => {
  const site = useCameraSite();
  useFrame(({ camera }) => {
    const { altitude } = site.get(camera);
    if (altitude !== null && altitude < 0) onDepth(-altitude);
  });
  return null;
};
```

Values are `null` when nothing in the scene knows them: `altitude` comes from a [`Scenery`](./scenery.md), and `ground`
from a [relief](./relief.md). Read them inside the frame, and do not keep the object.

## See also

- [Annotations](./annotations.md#your-own-label), which can move the camera when clicked
- [Georeferencing](./georeferencing.md#far-from-the-field), for cameras far from the field
