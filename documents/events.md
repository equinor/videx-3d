# Pointer events and highlighting

`<EventEmitter>` tells you what the pointer is over in the scene, and when it is clicked. It asks the graphics card, so it
is fast with large meshes and thousands of instances, where testing on the processor would be slow. It also makes thin
things, such as wellbores, easy to hit.

```tsx
import {
  BasicTrajectory,
  EventEmitter,
  Highlighter,
  useHighlighter,
  Wellbore,
} from '@equinor/videx-3d';

const Well = ({ id, onSelect }: { id: string; onSelect: (id: string) => void }) => {
  const highlighter = useHighlighter();
  return (
    <Wellbore
      id={id}
      onPointerEnter={event => highlighter.highlight(event.target)}
      onPointerLeave={() => highlighter.removeAll()}
      onPointerClick={() => onSelect(id)}
    >
      <BasicTrajectory />
    </Wellbore>
  );
};

export const Wells = ({ ids }: { ids: string[] }) => (
  <EventEmitter>
    <Highlighter />
    {ids.map(id => (
      <Well key={id} id={id} onSelect={console.log} />
    ))}
  </EventEmitter>
);
```

Put one `EventEmitter` around everything that should react. It costs nothing until something inside it has a handler.

## Components that take events

These take `onPointerEnter`, `onPointerLeave`, `onPointerMove` and `onPointerClick`: `Wellbore`,
`WellboreSeismicSection`, [`Surface`](./surfaces.md), [`Zone`](./zones.md), and the
[geographic layers](./layers.md#pointer-events) for areas, lines and points.

[Maps](./geo-map.md#pointer-events) have the same handlers, and need no `EventEmitter`.

### What a handler gets

| | |
| --- | --- |
| `target` | the object that has the handler |
| `source` | the exact mesh or line that was hit |
| `ref` | what identifies it: a wellbore's or surface's `id`, or a layer's data |
| `instanceIndex` | which one, when one mesh draws many things |
| `position` | the point that was hit, in world coordinates |
| `keys` | whether Shift, Ctrl and Alt are held |
| `button` | which mouse button, for a click |
| `domElement` | the canvas, for example to change the cursor |

A click is a quick press and release in one place, so turning the view does not count as one.

## Your own objects

Register an object with `useEventEmitter`:

```tsx
import { useEventEmitter } from '@equinor/videx-3d';
import { useEffect, useRef } from 'react';
import type { Mesh } from 'three';

export const Box = ({ onClick }: { onClick: () => void }) => {
  const ref = useRef<Mesh>(null);
  const events = useEventEmitter();

  useEffect(() => {
    if (!events || !ref.current) return;
    return events.register({
      object: ref.current,
      handlers: { click: onClick },
    });
  }, [events, onClick]);

  return (
    <mesh ref={ref}>
      <boxGeometry />
      <meshStandardMaterial />
    </mesh>
  );
};
```

- **`handlers`**: any of `enter`, `leave`, `move` and `click`.
- **`ref`**: returned to you in each event.
- **`threshold`**: how many pixels beside a thin object still count as a hit.

`register` returns the function that removes it. Everything inside the object is included. If the scene changes while the
pointer is still, call `events.update()` to check again.

React Three Fiber's own events (`onClick`, `onPointerOver` and so on) still work beside it, and are fine for a few simple
meshes.

### What blocks the pointer

Only objects with handlers are tested, so something without handlers does not block what is behind it. To make an object
block the pointer, register it with an empty handler, `handlers: { move: () => {} }`.

## Highlighting

`<Highlighter>` draws a glowing copy over the objects you choose. Add it once, and control it with `useHighlighter()`:

- `highlight(object)` or `highlight(object, instanceIndex)`
- `removeHighlight(object)`
- `removeAll()`

`color`, `opacity` and `blending` set its look. The default brightens what is under it, which is hard to see on a light
background. Use `blending={NormalBlending}` with an `opacity` of about 0.5 there.

The objects must be registered with the `EventEmitter`, by themselves or as part of a component. Geographic layers have
[a `highlight` prop](./layers.md#pointer-events) instead.

## See it

- [EventEmitter](https://equinor.github.io/videx-3d/?path=/story/components-misc-eventemitter--default)
- [Highlighter](https://equinor.github.io/videx-3d/?path=/story/components-misc-highlighter--default)
- [Casings with pointer events](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-casings--with-pointer-events)
