# Progress

Some components take time to get ready: a [zone stack](./zones.md) builds its model, a [Scenery](./scenery.md) prepares its shaders, a
[relief](./relief.md) loads its ground. They can report how far they have come, and the library has components to show it anywhere on
your page.

```tsx
import {
  createProgressStore,
  ProgressPopup,
  Scenery,
} from '@equinor/videx-3d';
import { Canvas } from '@react-three/fiber';
import { useState } from 'react';

export const View = () => {
  const [progress] = useState(createProgressStore);
  return (
    <div style={{ position: 'relative', height: '100vh' }}>
      <Canvas>
        <Scenery onProgress={progress.source('sky', { title: 'Loading sky' })} />
      </Canvas>
      <ProgressPopup store={progress} position="top" delay={300} />
    </div>
  );
};
```

1. A **store** holds the progress. Only what shows it is rendered again as it changes, never the canvas.
2. **`store.source(key)`** gives a function for a component to report to. Use one key for each.
3. A **display** reads the store.

## What reports

| Component | How |
| --- | --- |
| [`Scenery`](./scenery.md), [`GeoRelief`](./relief.md) | `onProgress={store.source('sky')}` |
| [`ZoneStack`](./zones.md) | `onProgress`, turned into a report with `zoneProgressReport` |

```tsx
const report = progress.source('model', { title: 'Building the model' });

<ZoneStack onProgress={state => report(zoneProgressReport(state))}>
  {/* … */}
</ZoneStack>;
```

Your own loading can report too. Send everything it is doing each time something changes:

```ts
const report = progress.source('wells', { title: 'Loading wells' });

report({
  items: wells.map(well => ({
    id: well.id,
    name: well.name,
    state: well.loaded ? 'ready' : 'working',
    estimate: well.loaded ? 1 : 0,
  })),
});
```

A report without items removes the source.

## Showing it

- **`<ProgressPopup>`** appears over the view while something is loading, and goes away when it is done. `split="source"` shows one for
  each source. `delay` keeps it from flashing for short waits, and `dismissible` lets the user close it.
- **`<Progress>`** shows the same in a place of your own.
- **`useProgress(store)`** with **`describeProgress`** gives you the texts and numbers, to build your own.

`details` and `expandable` add a list of what is being done. `labels` replaces the texts, for example to translate them.

### Styling

The displays are plain HTML without any CSS. Style them by their class names:

```css
.videx-progress {
  padding: 12px;
  color: white;
  background: rgb(0 0 0 / 70%);
}
.videx-progress__bar {
  height: 4px;
  background: rgb(255 255 255 / 20%);
}
.videx-progress__fill {
  height: 100%;
  background: #4cc3ff;
}
```

The parts are `__header`, `__title`, `__percent`, `__bar`, `__fill`, `__details`, `__rows`, `__row`, `__footer`, `__toggle` and
`__dismiss`. The attribute `data-state` tells whether it is building, done or closing, for transitions.

## See it

- [Progress](https://equinor.github.io/videx-3d/?path=/story/components-html-progress--default) and
  [inline](https://equinor.github.io/videx-3d/?path=/story/components-html-progress--inline)
