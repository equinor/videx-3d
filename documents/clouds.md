# Clouds

`<SceneryClouds>` adds 3D clouds to a [`<Scenery>`](./scenery.md). You can look up at them from the
sea, fly through them, and see them cover the Earth from space. They are lit by the scenery's sun or
moon, cast shadows on the sea and the land, dim the light in the scene, and are reflected in the
water.

```tsx
import {
  Scenery,
  SceneryClouds,
  ScenerySea,
  Weather,
} from '@equinor/videx-3d';
import { weatherPresetOf } from '@equinor/videx-3d/sdk';

const weather = weatherPresetOf('fair');

export const Sky = () => (
  <Weather weather={weather}>
    <Scenery>
      <ScenerySea />
      <SceneryClouds />
    </Scenery>
  </Weather>
);
```

What it draws comes from the enclosing [`<Weather>`](./weather.md): a local weather's cloud layers, or
a global weather's systems over the whole Earth. Without a `<Weather>` it draws a few thin clouds high
up, which hide little of the scene.

## Choosing the clouds

To set the clouds without a `<Weather>`, or to use others than the weather's, give `layers`:

```tsx
<SceneryClouds layers="scattered" />
<SceneryClouds layers="overcast stratus" />
<SceneryClouds layers={[{ type: 'cumulus', cover: 0.4, base: 1000, top: 2200 }]} />
```

It takes a [sky's name](./weather.md#skies-by-name), a cover with or without a cloud type (`'broken'`
is broken cumulus), or your own layers.

### Cloud types

| Height | Type | Looks like |
| --- | --- | --- |
| Low | `cumulus` | separate, heaped clouds with flat bases |
| | `stratocumulus` | a lumpy grey deck with gaps |
| | `stratus` | a low, even sheet |
| | `nimbostratus` | a deep, dark rain cloud |
| Middle | `altocumulus` | small puffs in rows |
| | `altostratus` | a thin grey sheet |
| High | `cirrus` | streaks of ice along the wind |
| | `cirrostratus` | a milky veil |

One layer is drawn at each of the three heights. Of two at the same height, the one covering more is
drawn.

### Changing how they look

- **`scale`**: the size of the clouds and of the gaps between them. 2 makes them twice as large.
- **`density`**: how dense they are. Lower lets more light through their edges.
- **`color`**: their colour in full light.
- **`dominance`**: how far the layer covering most thins out the others, 0 to 1.
- **`seed`**: another pattern of the same clouds.
- **`looks`**: the finer look of each type, over the defaults in `CLOUDS_LOOKS`.

## Quality and cost

Clouds are among the most expensive things in a scene, and what they cost depends on how much of the
view they fill.

- **`quality`**: `'low'`, `'medium'` (default), `'high'` or `'ultra'`. Use `'low'` for an integrated
  GPU, and `'high'` or `'ultra'` for a powerful one.
- **`resolution`**: the share of the screen's resolution they are drawn at, from 0.25 to 1, instead
  of the quality's own.
- **`levels`**: leave out a height of a global weather, `{ mid: false }`.
- **`shadows`**: their shadows on the sea and the land. On by default.
- **`enabled`**: `false` hides the clouds but keeps them ready, so showing them again is instant.
  Prefer it to removing the component when the user can switch clouds on and off.

A lighter sky costs less: fewer layers, less cover, or a lower `preset` of a global weather.

## Good to know

- Clouds are drawn over the scene where they are in front of it, so from above they can hide the
  data. Choose a light sky (`few-high`, `fair`) or switch them off when the data matters most.
- They move with the [weather's clock](./weather.md#time). Without a `<Weather>` they drift in real
  time.
- `<Scenery sky={false}>` leaves out the clouds along with the rest of the sky.

## See it

- [Local clouds](https://equinor.github.io/videx-3d/?path=/story/components-scenery-clouds--local)
- [Global clouds](https://equinor.github.io/videx-3d/?path=/story/components-scenery-clouds--global)
- [The Earth from space](https://equinor.github.io/videx-3d/?path=/story/components-scenery-clouds--from-space)
