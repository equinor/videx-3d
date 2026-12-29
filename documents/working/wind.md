# Wind

A wind field the weather owns, for whatever needs wind: a geographic layer of particles, the sea,
the clouds. What is wanted, what there is, and the order it is built in.

> **Status (2026-12-29):** step 4, its first half: `WeatherState.windField` chooses between the static wind and
> the weather systems', `useWeatherWindField` answers for a place, a second wind map holds the
> wind at the surface in m/s, `<GeoWind>` draws it as trails, and the seas are raised by it, and a
> global weather's clouds carried by it, where the camera is. Left: the sea far off, rougher where it blows harder. The maps are not public.

- [What is wanted](#what-is-wanted)
- [What there is](#what-there-is)
- [The wind map](#the-wind-map)
- [Speeds](#speeds)
- [Who reads it](#who-reads-it)
- [The choice in the Weather](#the-choice-in-the-weather)
- [The layer](#the-layer)
- [The sea](#the-sea)
- [Checked](#checked)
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
| The wind maps | The simulated wind on the GPU, below: one for the clouds, one at the surface in m/s. |
| `SystemsWind` | The surface wind at a place on the CPU, by the same formula, over the sea. |
| `useWeatherWindField` | The weather's wind at a place, static or simulated. |
| `GeoWind` | The layer: trails along either, coloured by speed. |
| `GeoFlow` | The same trails along any flow, from a grid of one's own. |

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
- **Two kinds** (`WindMapKind`) of the same pressure, each with its own program and maps: `'clouds'`,
  what the clouds trace their air through, and `'surface'` (`WIND_MAP_SURFACE`). See below.

## Speeds

⚠️ **The clouds' map is not in metres a second, and one factor does not make it so.** It is in radians a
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
or uses real speeds has its own drawing of the same pressure, and the clouds keep theirs, or they
would change.

**The surface wind** (`'surface'`, `surfaceWind` in `wind-map.glsl`) has none of the clouds' limits:

- half the climate's share of the pressure, so the systems make the weather and not the belts;
- in the tropics 0.4 of the wind the pressure gives, all of it from 40° on. The same pressures
  drive a stronger wind the nearer the equator, which made the trades blow harder than the storms;
- trades of 5.5 m/s of their own;
- turned 20° toward the low, as friction does at the surface, and 15° more over land, where it also
  blows 0.35 slower, and along the ridges as the clouds' does.

Modelled over the whole Earth without a ground (weighed by area, three weathers):

| | mean | 95% under | most | |
|--|--|--|--|--|
| all | 7.3 m/s | 15.8 | 35 | |
| trades, 8–20° | 8.2 | 13.9 | | 97% from the east |
| storm tracks, 40–60° | 9.1 | 18.6 | 32 | 85% from the west |
| by the equator, under 4° | 2.3 | | | |

The formula is in two places, `wind-map.glsl` and `systems-wind.ts` (`SystemsWind`): change both. The
CPU's leaves out the ground, so over land it is the wind there would be over open sea.

## Who reads it

- **The clouds:** where the weather puts them, from the clouds' version of the map, as before. Which way they
  drift there, a global weather's: by the surface wind under the camera, as the sea
  ([clouds.md](./clouds.md), "Motion"). A local weather's by `weather.wind`.
- **`GeoWind`:** the whole map, on the GPU ([The layer](#the-layer)).
- **The sea:** the wind under the camera, on the CPU ([The sea](#the-sea)): by the same formula there
  (over the sea no ground steers it), rather than read back from the GPU.
- **Data** can be drawn now, by `GeoFlow`, but the weather does not have it: for the sea and `GeoWind` it would
  be a third `windField`, that answers for a place and a time on the CPU.

Within a single field the map is close to even, at 80 km a texel: the gusts are what varies there.

## The choice in the Weather

```tsx
<Weather weather={{ windField: 'simulated', systems: { seed: 3 } }}>…</Weather>

const field = useWeatherWindField(); // the same object for the Weather's life
field?.at(latitude, longitude, wind); // { speed, from } into `wind`, or null without one
```

- `weather.wind` stays as it is. `windField` beside it says `'static'` (default) or `'simulated'`.
- Simulated, the systems' `seed` is the global weather's, so the wind always goes with the clouds.
  Its time is the weather's clock, the systems placed anew every ten minutes of it.
- With a local weather too: its clouds under the whole Earth's wind.
- Gusts are not in it: they vary the speed about the mean, whichever wind that is.

## The layer

`<GeoWind>`: short trails that run along the wind, coloured by its speed. The trails are of any flow
(`GeoFlowTrails`, not public), which is read by a `FlowField`: its uniforms, and which of
`flow-trail.glsl`'s ways to read one. There are two, each with a layer:

- **`GeoWind`**: the weather's wind maps, or its static wind. It has what is the weather's: its clock, the maps drawn
  and compiled, 25 m/s at full pace.
- **`GeoFlow`**: a grid of longitude and latitude (`GeoFlowGrid`, `FlowGrid`), of a region or the whole Earth, in any
  unit. By true latitude (`globeGeographicAt`), not the conformal sphere's, up to 0.2° away: a coast's current
  must lie by the coast. A flow of three dimensions (tracers, a reservoir's) would be a layer of its own, in
  the field's coordinates and cells: not built until it is asked for. Where it has none, no trail starts (`FlowField.covers`) and those that come there
  fade. One grid at a time: two blended in time would be a second texture, as the maps have.

How the trails are drawn:

- **A trail's way is worked out, not simulated** (`flow-trail.glsl`): the vertex shader follows it
  from its start, in ten steps of a whole life, always the same ones, so a trail lies still as it
  grows. No state to carry over to WebGPU. It is followed as how far it is from its start, and drawn
  about the camera: a place from the Earth's centre in 32 bits is good to half a metre, and near the
  ground the trails kinked by it.
- **Where they start** is kept on the CPU (`FlowTrails`): a ring, each at a random pixel of the view,
  on the Earth there. The oldest start anew each frame, more of them as the view moves, and only
  those are sent. A formula alone would not do: they must be as dense on screen from any height, and
  yet stay on the Earth where they are as the camera moves. They fade by their place in the ring, so
  they are gone by the time they start anew, however fast it turns.
- **How fast they run** is set as each starts: 75 pixels a second at the top speed, three for each m/s of
  wind, times `speed`. The
  real wind would stand still from space. By wall time, not the weather's clock: they run on where the
  weather is held.
- **The map in time** (`WindMapSeries`): blended between two, half an hour of the weather's apart, the
  next drawn a face a frame. Further apart under a fast clock, so there is always time to draw it.
- **Over the clouds**, on `LAYERS.OVERLAY` as the other geographic layers seen `'clear'`: the wind is
  strongest where the clouds would hide it. So an `OITRenderPass` need not sort them.
- **At which height** differs between the two. `GeoWind`'s come down with the camera (`FlowTrails.lowers`), to a
  quarter of its height: over the clouds from afar, seen from above close by. `GeoFlow`'s lie at the height
  given, or each at its own between two, as data of a level must. So the camera may be under them, among
  them or in the water: they are placed where the view meets their height from either side, unless the
  Earth is in the way, and fade out before the camera is up to them.
- **How much of the view is new**, by which they start anew sooner, is judged at five points of it. At its
  middle alone it was none at all for a level view from among them, and after a jump they came in over
  their life, four seconds.
- **Not in it:** gusts, and the ground: the terrain's cube is the clouds' and the `Scenery`'s own.

## The sea

Under a simulated wind the scene's seas (`ScenerySea`, `Water`, a `ZoneStack`'s) are raised by the wind
where they are seen, `WeatherWindField.here`: their waves, their gusts' way and how rough they are, all
from the one value. Static, they take `weather.wind` as before; a sea's own wind props go first.

- **One wind for the whole sea.** It has one set of waves, which cannot run different ways in different
  places. Waves show for some kilometres about the camera, where the wind is one.
- **Where it is seen** (`seaSeen`, `useWeatherSeaWind`): under the camera, everywhere. For a day it was the
  field's within 100 km of it, so a field's sea would not hang on where one stands: not needed (the simulated
  wind is some 0.7 m/s off over that way, 4.6 at most), and wrong for data that has more detail. Without
  a `World`, `weather.wind`.
- **Eased toward or at once.** As the camera travels low over the sea the waves ease toward the wind there,
  as they do as the weather passes. They are set to it (`WeatherWindField.settled`) where the clock
  jumped, where the view cut to another place (half a degree or more in a frame), and as the camera comes down
  through 20 km. Higher up no waves are seen but how rough the sea is, which the short waves make: they ease
  in seconds, so its glint does not jump, and the long ones are done by the time they show.
- **As the weather passes** it is asked once a second, and taken only where it has changed by 0.25 m/s, or
  4%: at the demo field once in 0.6 to 1.6 hours of the weather's (ten days, five weathers). The waves
  ease toward it (`SeaState`), and are set to it where the clock jumped: they have had the time.
- **The seas draw it in two ways:** the shared waves (`WeatherSea`) read it as they are moved, and the
  seas' own settings as React renders them anew (`useSyncExternalStore`), only as it has changed.

**Far off** (not built): rougher where it blows harder, by the surface map as a factor on the wind, as the
gusts are. A read of a cube map more for each pixel of the sea, whose shader is heavy already. The sea
from space has to take the sea's own colour, foam and wind first, or it would not show there:
[Next: the sea from high up, and its colour](./water.md#next-the-sea-from-high-up-and-its-colour).

## Checked

- **The clouds as they were:** 108 of 108 faces of their wind, cover and type maps the same to the
  byte, six weathers with and without a ground.
- **GPU against CPU:** the surface map against `SystemsWind` at every texel, three weathers and times:
  0.003 m/s apart on average, 0.023 at most. Some 10 µs a place on the CPU.
- **The trails' ways**, 1024 of them over the whole Earth, against the same ways followed on
  `SystemsWind` in finer steps: 6.3° long on average, they end 0.08° off and point 0.6° off; the worst
  of them, in the eyes of small lows, well more. A static wind: 0.002° off.
- **The trails' cost**, RTX A1000, 1631 × 1264 at 1, 6000 of them: 0.24 ms from space, 0.5 to 1.1 ms
  where the Earth fills the view (the GPU's clock changes). Nearly all of it is the pixels they cover,
  not following the wind: with thin ones it is a fifth. On the CPU 0.05 ms, 0.1 ms with the camera
  moving. ⚠️ Not measured on an integrated GPU.
- **With an `OITRenderPass`** they change the picture some 15 to 25% less than without: thin lines
  blended in linear light, and softened by its smoothing. The correction the particles' dust has made
  it worse, so they have none.
- **Each new map** costs some 3.5 ms on the CPU to place the 64 systems (`weatherSystemCentresAt`), for
  the clouds' maps too: once in half an hour of the weather's, or twice a second at an hour a second.
  Not looked into.
- **The sea far off:** cut from space to 2 m over the Atlantic (21° N, 55° W), 24.3 m/s and 12.6 m of waves at
  once; cut home, 0.8 m/s and 0.01 m.
- **The sea's wind** is the field's at the demo field, at once and after each jump: 15.5 m/s and 5.1 m of
  waves, then 6.7 and 0.95 two days on, 2.4 and 0.12 after nine. Under a clock of an hour a second no
  step of more than 0.5 m in a frame. A static one's stories have the winds they had.
- **A wind taken by the sea** held one frame up by some 20 ms (`SeaState.setInput`, at `medium`), once a
  second at an hour a second. Now a layer of the waves takes it each frame, and the 256 a layer draws are
  found without sorting its 3000: a sixth of it at most in one. Over 24 s at an hour a second no frame over
  50 ms, 11 before, and the longest 45, not 190. The waves are the same to the bit.
- **Trails near the ground**, 45 m over them: a trail's points were up to 10 pixels off each other's line;
  now nothing to be measured.
- **A grid's place**: one that holds its own longitudes and latitudes is read within 0.0014° of them, near
  the scene and across the Earth: what half floats hold.
- **By eye:** `Components/Geo layers/GeoWind`: they wind into the lows with the clouds' spirals. And
  `Debug/Weather/Wind field`, its speeds as colours under the clouds: strong wind in a ring
  about the calm middle of the clouds' spirals, the calm belt by the equator, the systems moved on
  two days later; static, one colour.

## Order of work

| # | What | Ends with |
|--|--|--|
| 1 | The wind map out of the clouds | the clouds' maps the same to the byte |
| 2 | The choice in the `Weather`, and a map of surface wind in m/s | speeds near the real ones: mean, storms, trades |
| 3 | The wind layer: particles with short trails, coloured by speed | going with the clouds seen from space |
| 4a | The sea: raised by the wind where it is seen | its wind the field's there, static as it was |
| 4b | Its roughness far off, by the map | worth what it costs |

The layer before the sea: it shows the field, and so whatever is wrong with it.

## History

- **2026-12-30:** a global weather's clouds carried by the simulated wind: the user saw them go against the
  waves in a cyclone. They had drifted by `weather.wind`. And the sea's wind under the camera near the
  field too.
- **2026-12-29:** `GeoFlow`'s height made exact, or a range.
- **2026-12-29:** the trails made general, and `GeoFlow` for data of one's own: the user saw that the
  wind layer was one of any vector field. With it, the kinks near the ground and the sea's stutter gone.
- **2026-12-29:** the sea's wind under the camera, away from the field. At the field's everywhere, as step 4a
  had it, the user came down in the Atlantic to 18 m/s in the trails on 5 cm of waves.
- **2026-12-29:** step 4a. The wind at the scene and not at the camera: the user's choice.
- **2026-12-29:** step 3. First 3000 trails, too few and thin to read; then 10 000, 2.6 ms where they
  fill the view. Now 6000 with a second try for those that miss the Earth: as many from space, fewer
  close by.
- **2026-12-29:** step 2. The constants were settled on a model of the formula on the CPU, against the
  real Earth's mean speeds, before the shader was written.
- **2026-12-29:** step 1. Asked for by the user, after the particles, for a wind layer. The first
  thought of one factor to m/s (3185 s a step, from the trades' own term alone) did not hold: see
  [Speeds](#speeds).
