# Weather

`<Weather>` describes the wind, the swell, the air and the clouds in one place. Whatever is inside it
and reacts to the weather reads it from there: the sea's waves, the haze in the air and the 3D
clouds. They then agree with each other, and move on one clock.

```tsx
import {
  Scenery,
  SceneryClouds,
  ScenerySea,
  Weather,
} from '@equinor/videx-3d';
import { weatherPresetOf } from '@equinor/videx-3d/sdk';

const weather = weatherPresetOf('scattered');

export const Sky = () => (
  <Weather weather={weather}>
    <Scenery>
      <ScenerySea />
      <SceneryClouds />
    </Scenery>
  </Weather>
);
```

`<Weather>` draws nothing itself, and nothing requires it. Without one, every component uses its own
props and defaults. With one, a component's own props still win, and the weather only fills in what
they leave out.

| Reads the weather | Takes from it |
| --- | --- |
| [`<Water>`](./water.md), [`<ScenerySea>`](./scenery.md#the-sea) and a [`<ZoneStack>`'s sea](./zones.md#the-sea) | wind, gusts and swell |
| [`<Scenery>`](./scenery.md#the-air) | visibility and haze |
| [`<SceneryClouds>`](./clouds.md) | the clouds, and the wind they drift with |
| [`<GeoWind>`](./layers.md#wind) | the wind, drawn as moving trails |

Keep the `weather` object stable between renders (a constant, or `useMemo`): a new object is a new
weather.

## Skies by name

`weatherPresetOf(name)` gives a complete local weather, clouds and wind together:

| Name | Sky | Wind |
| --- | --- | --- |
| `clear` | no clouds | 4 m/s |
| `fair` | a few small, flat cumulus | 5 m/s |
| `few-high` | thin high clouds, nothing low | 6 m/s |
| `scattered` | scattered cumulus with a few cirrus | 6 m/s |
| `streets` | cumulus lined up along a fresh wind | 13 m/s |
| `marine-sc` | a broken, low deck over the sea | 7 m/s |
| `low-stratus` | low, grey overcast | 6 m/s |
| `warm-front-approach` | a thickening veil high up | 9 m/s |
| `warm-front-rain` | deep, dark rain clouds | 12 m/s |
| `showers` | towering cumulus and strong wind | 14 m/s |
| `mackerel` | rows of small clouds at middle height | 8 m/s |
| `high-overcast` | a milky veil alone | 8 m/s |
| `unsettled` | clouds at every height | 9 m/s |

`weatherPreset(cover, type, wind)` makes one from the words of a weather report: a cover (`clear`,
`few`, `scattered`, `broken`, `overcast`), a cloud type and, if you like, a wind.

```ts
import { weatherPreset } from '@equinor/videx-3d/sdk';

const overcast = weatherPreset('overcast', 'stratus', { speed: 12, from: 270 });
```

## Your own weather

A weather is plain data, a `WeatherState`, so it can come from a forecast or a form. Every part is
optional, and what is left out stays with the component that would have read it.

```ts
import type { WeatherState } from '@equinor/videx-3d/sdk';

const weather: WeatherState = {
  wind: { speed: 11, from: 240 },
  swell: [{ height: 1.8, period: 13, from: 300 }],
  air: { visibility: 30000, haze: 0.8, hazeHeight: 1000 },
  clouds: [{ type: 'cumulus', cover: 0.35, base: 1200, top: 2400 }],
  local: {},
};
```

- **`wind`**: `speed` in m/s, ten metres over the sea, and the compass bearing it blows `from`, as
  weather reports give it. `gusts` sets how much it varies over the sea: gusts that darken the water
  as they pass, and slicks, the calm streaks seen in light winds. Left out, they follow the wind's
  speed; `{ strength: 0, slicks: 0 }` turns them off.
- **`swell`**: waves from weather far away, each with a significant `height` in metres, a peak
  `period` in seconds and the bearing it comes `from`. Swell runs on in a calm.
- **`air`**: how far one sees (`visibility`, metres), how much of the air is low haze (`haze`, 0 to
  1) and how high the haze reaches (`hazeHeight`, metres).
- **`clouds`**: one or more layers, each a `type`, a `cover` from 0 to 1, and its `base` and `top` in
  metres over the sea. See [Clouds](./clouds.md#cloud-types) for the types.

### Local or global

A weather with `local` is about one place: its cloud layers reach `radius` metres (100 km by default)
from a `latitude` and `longitude`, and there are no clouds beyond. Without coordinates it lies about
the origin of the enclosing [`<World>`](./georeferencing.md).

A weather without `local` covers the whole Earth. Its clouds come from weather systems, fronts,
cyclones and clear highs, rather than from `clouds`:

```ts
const global: WeatherState = {
  wind: { speed: 8, from: 230 },
  systems: { seed: 4, preset: 'medium' },
};
```

`seed` picks another arrangement of systems, and `preset` (`'low'`, `'medium'`, `'high'`) how much of
the Earth they cover.

### Wind from the weather systems

The `wind` you give is the same everywhere and never changes. With `windField: 'simulated'` it comes from
the weather systems instead, the ones a global weather's clouds are drawn from: it blows around the lows
and highs, and changes as they pass.

```ts
const passing: WeatherState = {
  windField: 'simulated',
  systems: { seed: 5 },
};
```

- **The sea** takes the wind below the camera, inside a `<World>`. The waves grow and die down as the
  weather passes and as you travel, and jump with the clock when you set its `time`.
- **The clouds** of a global weather drift with that wind too, turned and stronger higher up. All those in
  view drift one way, so they do not circle a cyclone seen from afar. The clouds of a `local` weather
  still drift with `wind`.
- **`wind`** is not needed. If you give one, its `gusts` are used for the sea, it sets how ragged the clouds
  are, and all of it is used outside a `<World>`.
- **A sea with a wind of its own** (`windSpeed`, `windDirection`) keeps it, as always.

The weather systems are made up from the `seed`, and are not a forecast. In your own components,
`useWeatherWindField()` gives the wind at any latitude and longitude, wherever it comes from.

## Time

The weather has a clock, which moves the clouds and the waves. It follows real time unless you say
otherwise:

```tsx
<Weather weather={weather} timeScale={600} paused={paused}>
  {children}
</Weather>
```

- **`timeScale`**: seconds of weather for each second; 3600 runs an hour a second.
- **`paused`**: holds the clouds and the waves still.
- **`time`**: sets the clock, in seconds. It jumps there and runs on.

The clock moves the weather only. The sun follows the [`Scenery`'s `observer`](./scenery.md#a-real-sky)
or `sun`, so a timelapse of a whole day drives both from the same value.

## Reading it in your own components

```tsx
import { useFrame } from '@react-three/fiber';
import { useWeather, useWeatherClock } from '@equinor/videx-3d';

export const Windsock = () => {
  const weather = useWeather();
  const clock = useWeatherClock();

  useFrame(() => {
    const seconds = clock?.time ?? 0;
    // turn the sock by weather?.wind?.from, and flap it by `seconds`
  });

  return null;
};
```

Both hooks return `null` outside a `<Weather>`, so always have a fallback.

## See it

- [Clouds](https://equinor.github.io/videx-3d/?path=/story/components-scenery-clouds--local), local,
  and [global](https://equinor.github.io/videx-3d/?path=/story/components-scenery-clouds--global)
- [A timelapse](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenery--timelapse)
