# Wind

A wind field the weather owns, for whatever needs wind: a geographic layer of particles, the sea,
the clouds. What is wanted, what there is, and the order it is built in.

> **Status (2026-12-29):** step 1 of 4: the weather systems' wind taken out of the clouds into a map
> of its own (`sdk/weather/wind-map.ts`), the clouds drawn from it as before. Not public, and no
> choice in the `Weather` yet.

- [What is wanted](#what-is-wanted)
- [What there is](#what-there-is)
- [The wind map](#the-wind-map)
- [Speeds](#speeds)
- [Who reads it](#who-reads-it)
- [The choice in the Weather](#the-choice-in-the-weather)
- [Order of work](#order-of-work)
- [History](#history)

---

## What is wanted

One wind field, the weather's, which its readers take without knowing where it comes from:

- **static**: one speed and one bearing everywhere, with gusts, as the user sets it. As today, and
  the default;
- **simulated**: the wind about the weather systems over the whole Earth, which the clouds of a
  global weather are drawn from;
- **data**, later: a forecast's wind. The structure should be there for it, nothing more for now.

## What there is

| | |
|--|--|
| `WeatherWind` (`weather.wind`) | A speed, a bearing and gusts. The seas take their waves from it, the clouds their streets and a local weather's drift. |
| `weatherWindAt`, `weather-wind.glsl` | The gusts: how strong the wind is at a place over the mean, in patches of up to 3 km. Never its direction. |
| The wind map | The simulated wind, below. Read by the clouds' map alone. |

A global weather's clouds and its sea do not agree today: the clouds follow the systems' wind, the
sea `weather.wind`.

## The wind map

A cube map of the whole Earth, 128² a face (some 80 km a texel), half floats, in the frame fixed on
the Earth: the wind (xyz) and the pressure (w). Drawn by `wind-map.glsl` from 64 lows and highs
(`weatherSystemCentresAt`: they travel, deepen and fill with the weather's time) over the climate's
pressure by latitude; the wind blows along the isobars, the trades from the east by the equator, and
over a relief it is slower on land and turned along the ridges.

- **Shared** per renderer by its seed, its time and its ground (`acquireWindMap`,
  `releaseWindMap`), and drawn a face at a time by whoever needs it first (`bakeWindMap`). The
  clouds' maps of one weather with another cover or other decks share one; until 2026-12-29 each
  drew its own.
- **What cube maps of the Earth are drawn with** is shared with the clouds' and the ground's maps:
  `earth-map.ts` (the pass, its scene and camera) and `earth-map.glsl` (a texel's place, and noise
  by integers, the same on every GPU).
- `Weather` draws nothing and has no renderer: the map is made by its first reader.

## Speeds

⚠️ **The map is not in metres a second, and one factor does not make it so.** It is in radians a
trace step, scaled so that the clouds' air winds round a low about once, and limited for that: 0.02 a
step at most, and near a low's centre no faster than a solid body turns.

Measured over the whole Earth without a ground (weighed by area, seed 0 at time 0; two other weathers
within some 10% of it), at 3185 s a step, by which the limit is 40 m/s:

| | mean | median | 95% under |
|--|--|--|--|
| all | 22.6 m/s | 22.3 | 40 (the limit) |
| trades, 8–20° | 27.9 | 29.8 | 40 (the limit) |
| storm tracks, 40–60° | 22.1 | 21.9 | 38.5 |
| by the equator, under 4° | 8.6 | 7.6 | 19.9 |

Over the real sea the mean is about 7 m/s. Scaled to that, the limit would be some 13 m/s, and no storm
stronger than a fresh breeze; and the trades would blow harder than the storm tracks. So what shows
or uses real speeds needs its own drawing of the same pressure, before the clouds' limits: scaled to
m/s, the trades weighed down, and turned some 20° toward the lows, as friction does at the surface
(more over land). The pass is small, so a second map costs little. The clouds keep theirs, or they
would change.

## Who reads it

- **The clouds:** as before, on the clouds' version.
- **A geographic layer of particles:** the whole map, on the GPU. Each particle has a short life and
  is followed along the field from where it starts, in the vertex shader; its trail a ribbon the
  same way ([particles.md](./particles.md#not-built)).
- **The sea** has one set of waves, with one wind: it takes the field where the scene lies, and eases
  toward it as the weather moves on (`SeaState` does already). Waves cannot run different ways in
  different places. Far off, the field can make it rougher where it blows harder, by the factor the
  gusts use. The value is needed on the CPU: by the same formula there (over the sea no ground
  steers it), rather than read back from the GPU.
- **Data** would fill the same map, and answer for a place and a time on the CPU.

Within a single field the map is close to even, at 80 km a texel: the gusts are what varies there.

## The choice in the Weather

To be settled in step 2; as it stands:

- `weather.wind` stays as it is. A setting beside it says `'static'` (default) or `'simulated'`.
- Simulated, the systems' `seed` is the global weather's, so the wind always goes with the clouds.
- With a local weather too: its clouds under the whole Earth's wind.

## Order of work

| # | What | Ends with |
|--|--|--|
| 1 | The wind map out of the clouds | the clouds' maps the same to the byte |
| 2 | The choice in the `Weather`, and a map of surface wind in m/s | speeds near the real ones: mean, storms, trades |
| 3 | The wind layer: particles with short trails, coloured by speed | going with the clouds seen from space |
| 4 | The sea: the wind where the scene lies, then its roughness far off | — |

The layer before the sea: it shows the field, and so whatever is wrong with it.

## History

- **2026-12-29:** step 1. Asked for by the user, after the particles, for a wind layer. The first
  thought of one factor to m/s (3185 s a step, from the trades' own term alone) did not hold: see
  [Speeds](#speeds).
