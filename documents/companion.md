# Companion worker

Some work has to be done again and again as the camera moves, such as choosing which parts of a [relief](./relief.md) to load. A
companion worker does it beside the main thread, so that the view stays smooth.

It is optional. Without one, the same work is done on the main thread.

It differs from [generators](./generators.md), which are asked once and answer once. A companion task keeps what it knows between
runs, and is sent only what is new.

## Setting it up

Make a worker file:

```ts
// companion-worker.ts
import { LIBRARY_COMPANION_TASKS } from '@equinor/videx-3d/generators';
import { exposeCompanion } from '@equinor/videx-3d/sdk';

exposeCompanion(LIBRARY_COMPANION_TASKS);
```

Give it to a `CompanionProvider` around your scene:

```tsx
import { CompanionProvider } from '@equinor/videx-3d';
import type { ReactNode } from 'react';

const createWorker = () =>
  new Worker(new URL('./companion-worker.ts', import.meta.url), {
    type: 'module',
  });

export const Providers = ({ children }: { children: ReactNode }) => (
  <CompanionProvider worker={createWorker}>{children}</CompanionProvider>
);
```

Define `createWorker` outside the component, so that it stays the same. Do not share the worker with your generators: their work takes
long, and the companion's is needed soon.

## Your own tasks

A task has a name, a function that makes its state, and one that runs with new input:

```ts
import type { CompanionTask } from '@equinor/videx-3d/sdk';

type Point = [number, number, number];

export const nearestTask: CompanionTask<
  { points: Point[] },
  { camera: Point },
  { nearest: number },
  { points: Point[] }
> = {
  name: 'nearest',
  create: init => ({ points: init.points }),
  run: (state, { camera }) => {
    let nearest = -1;
    let least = Infinity;
    state.points.forEach(([x, y, z], i) => {
      const distance = Math.hypot(x - camera[0], y - camera[1], z - camera[2]);
      if (distance < least) {
        least = distance;
        nearest = i;
      }
    });
    return { nearest };
  },
};
```

Add it in the worker file: `exposeCompanion([...LIBRARY_COMPANION_TASKS, nearestTask])`. The file must not use React or the page.

Use it from a component with `useCompanionTask`:

```tsx
import { useCompanionTask } from '@equinor/videx-3d';
import { useFrame, useThree } from '@react-three/fiber';
import { nearestTask } from './nearest-task';

type Point = [number, number, number];

export const Nearest = ({ init }: { init: { points: Point[] } }) => {
  const camera = useThree(state => state.camera);
  const instance = useCompanionTask(nearestTask, init, () => ({
    camera: camera.position.toArray(),
  }));

  useFrame(() => {
    instance?.due();
    const result = instance?.take();
    if (result) console.log(result.output.nearest);
  });

  return null;
};
```

- **`due()`** says there is something new. The input is made when the task is free to take it, so calling it often is fine.
- **`take()`** gives the newest result once, or nothing.
- A new `init` object starts the task over. Keep it the same while it holds.

The result comes a frame or two later, so use this only for work that can wait that long. List large arrays in the task's `transfer`, so
that they are moved and not copied.
