# Companion

A companion worker runs work the main thread would otherwise do every frame — choosing the
relief's tiles, say — off the main thread, each owner with its own state there. It is the
counterpart of the [generators](../generators.md): a generator is called with arguments and
answers once; a companion task keeps state between runs and is sent one input at a time, as
often as there is something new.

The relief's tiles were its first user: orbiting fast, their choice, swaps and instances took
7–8 ms of every frame on the main thread, 1 ms with the companion. The relief's data tiles
choose what to load there (`dataTileFrameTask`, [tiles.md](./tiles.md#what-to-load-on-the-companion)).

## Setting it up

The host app makes the worker, from a file of its own:

```ts
// companion-worker.ts
import { exposeCompanion } from '@equinor/videx-3d/sdk';
import { LIBRARY_COMPANION_TASKS } from '@equinor/videx-3d/generators';

exposeCompanion(LIBRARY_COMPANION_TASKS);
```

and gives it to a `CompanionProvider` around the components that use it:

```tsx
const companionWorker = () =>
  new Worker(new URL('./companion-worker.ts', import.meta.url), {
    type: 'module',
  });

<CompanionProvider worker={companionWorker}>
  {/* a Scenery, say */}
</CompanionProvider>;
```

- `worker` is called when the provider mounts, and again should the worker fail: pass the same
  function every render. The provider stops the worker when it unmounts.
- One worker serves every task under the provider. Give it a worker of its own rather than
  one of the generators': its runs are short and wanted soon, and would otherwise wait behind
  tiles being built.
- Without a provider, or without a `worker`, the same tasks run on the main thread — still
  asynchronously, over a `MessageChannel`, so a component behaves the same either way. That
  costs the work itself plus a little for the messages (estimated at 0.1–0.3 ms a run, not
  measured), and a frame of latency.
- A host's own tasks are registered beside the library's: `exposeCompanion([...LIBRARY_COMPANION_TASKS, myTask])`,
  and the same list given to the provider's `tasks` for running without a worker.

## A task

```ts
const myTask: CompanionTask<Init, Input, Output, State> = {
  name: 'myTask',
  create: init => /* the state */,
  run: (state, input) => /* the output */,
  transfer: output => [output.positions.buffer], // moved, not copied
  dispose: state => {},
};
```

Its module must be free of React and the DOM: it runs in the worker. Inputs and outputs are
cloned across (the structured clone algorithm): plain data and typed arrays, no functions or
class instances. What a `transfer` lists is moved, and detached where it was.

## Owning an instance

```ts
const instance = useCompanionTask(myTask, init, () => buildInput());

useFrame(() => {
  if (somethingChanged) instance?.due();
  const result = instance?.take();
  if (result) apply(result.output);
});
```

- **Lifetime.** Opened when the component mounts, closed when it unmounts: its state is
  disposed in the worker. A new `init` (by identity — keep it the same object while it holds)
  starts it over (`reset`). Null until it is open.
- **Pull, not push.** `due()` says there is something new; the input is built (`build`) only
  when the instance has nothing in flight, from the owner's state as it is then. Any number of
  `due()` calls while a run is under way make one more run, with the latest. What an owner
  sends in pieces (what changed since the last input) it keeps until `build` takes it.
- **One at a time.** An instance has at most one run in flight; the worker serves instances in
  turn, so one does not starve another.
- **Results on frame boundaries.** A result is never applied as it arrives: `take()` hands
  over the newest not yet taken, in the owner's frame loop, so it lands between frames, the
  same for every draw. It tells when its input was built and when it came back (`sentAt`,
  `arrivedAt`) and how long it ran (`ms`).
- **Invalidation.** A reset starts a new epoch: whatever the old state answers is dropped, an
  output not yet taken too. A closed instance takes nothing. A run under way cannot be stopped
  (JavaScript has no preemption); what it answers is dropped if no longer wanted.
- **State made anew.** `generation` counts each time the state was made anew — a reset, or a
  new worker after one failed. An owner that sends its state in pieces sends all of it again
  when it changes (the relief sends every tile in, and its globe).
- **Errors.** An error in a task is told to its instance alone (`error`, `onError`); the others
  go on. Its state stays as it was; the next `due()` runs again.
- **A failed worker.** Its instances are opened anew on a new one, from their last `init`, and
  what was under way runs again. After `COMPANION_RESTARTS` failures the tasks run on the main
  thread, given `tasks`; without, each instance is told the error.

## What fits

Work that may land a frame or two later: the relief's tiles are chosen for a view wider than
the camera's, so the frames until the choice comes back are covered. Not what must land in the
frame it is for — labels placed against this frame's camera, say.

What a result refers to on the main thread may have changed by the time it is taken. The
relief's results name texture slots: a tile let go meanwhile may have handed its slot to
another, so the stage checks every slot a result draws from against the tile it expects, and
drops a result that fails (asking again at once). Check what a result refers to the same way.

Looked at and left on the main thread (2026-12-03, orbiting at 40°/s, 1860 × 1265): the sea's
wave tables (`SeaState.layerTables`, 0.4–0.8 ms a frame) are of the frame's own time and needed
in it — the phases are better turned on the GPU; a draped `GeoTileLayer`'s compose, 0.34 ms a
frame orbiting, none held still. The layer's own choice of its tiles, 1.2 ms orbiting, is the
next candidate.
