# Geographic layers

These layers draw your own data by longitude and latitude: licences and discoveries as areas, pipelines
as lines, facilities as points, their names, ships on the move, and a grid of latitude and longitude.

```tsx
import { GeoLabels, GeoPolygons, World } from '@equinor/videx-3d';
import type { GeoJsonFeatureCollection } from '@equinor/videx-3d/sdk';
import { geoFrameAt } from '@equinor/videx-3d/sdk';

const frame = geoFrameAt(1.89, 58.44);

type LicencesProps = { data: GeoJsonFeatureCollection<{ name: string }> };

export const Licences = ({ data }: LicencesProps) => (
  <World frame={frame}>
    <GeoPolygons data={data} style={{ fill: '#2fbf4a', fillOpacity: 0.3 }} />
    <GeoLabels data={data} text={licence => licence.properties.name} />
  </World>
);
```

They must be inside a [`<World>`](./georeferencing.md), which knows where on the Earth the scene is.
A [`Scenery`](./scenery.md) or a [relief](./relief.md) is optional.

| Component | Draws |
| --- | --- |
| [`GeoJsonLayer`](#areas-lines-and-points) | GeoJSON with any mix of areas, lines and points |
| [`GeoPolygons`](#areas-lines-and-points), `GeoLines`, `GeoPoints` | one kind each, sized in pixels |
| [`GeoTubes`](#pipelines-and-facilities-in-3d), `GeoSymbols` | lines and points as 3D objects, sized in metres |
| [`GeoLabels`](#names) | a name for each feature |
| [`GeoTracks`](#ships-and-other-moving-things) | things that move |
| [`GeoFlow`](#currents-and-other-flows) | an ocean current or another flow, as moving trails |
| [`GeoWind`](#wind) | the weather's wind, as the same trails |
| [`GeoGraticule`](#latitude-longitude-and-zones) | lines of latitude and longitude, UTM zones and time zones |
| [`GeoGridLayer`, `GeoPointHeatMap`](./heat-maps.md) | values as colours |

The data is GeoJSON in longitude and latitude (WGS84). Keep the object, and any function you pass,
stable between renders, since a new one starts the layer over.

## Areas, lines and points

`GeoJsonLayer` takes a whole file, with a style for each kind:

```tsx
<GeoJsonLayer
  data={collection}
  polygons={{ fill: '#2fbf4a', stroke: '#ffffff', strokeWidth: 1.5 }}
  lines={{ color: '#e5383b', width: 3, dash: [10, 6] }}
  points={{ shape: 'diamond', size: 5 }}
/>
```

A style can be an object, or a function of the feature. `false` leaves a kind out, and `filter` picks the
features to draw.

- **Areas**: `fill`, `fillOpacity`, `stroke`, `strokeWidth`, and a `pattern` (`'hatch'`, `'crosshatch'`,
  `'dots'`).
- **Lines**: `color`, `width`, `dash`, and a `casing`, which is a border on both sides.
- **Points**: `shape` (`'circle'`, `'square'`, `'diamond'`, `'triangle'`, `'cross'`), `color`, `size` and an
  `outline`.

Widths and sizes are in pixels, so they look the same from near and far. When there are too many points to see
apart, `pointSpacing` thins them out as you zoom away, and `pointPriority` decides which to keep.

With one kind of data, use `GeoPolygons`, `GeoLines` or `GeoPoints`. They take the same style as `style`.

Large collections are best prepared in a web worker: register the `vectorCells` [generator](./generators.md).

### Pointer events

Inside an [`<EventEmitter>`](./events.md) these four layers take pointer handlers. `instanceIndex` is the feature's
place in your collection, and `highlight` marks one:

```tsx
import { EventEmitter, GeoPolygons } from '@equinor/videx-3d';
import type { GeoJsonFeatureCollection } from '@equinor/videx-3d/sdk';
import { useState } from 'react';

export const Fields = ({ data }: { data: GeoJsonFeatureCollection }) => {
  const [hovered, setHovered] = useState<number | null>(null);
  return (
    <EventEmitter>
      <GeoPolygons
        data={data}
        highlight={hovered}
        onPointerEnter={event => setHovered(event.instanceIndex ?? null)}
        onPointerLeave={() => setHovered(null)}
        onPointerClick={event => console.log(data.features[event.instanceIndex!])}
      />
    </EventEmitter>
  );
};
```

## Pipelines and facilities in 3D

`GeoTubes` draws lines as pipes and `GeoSymbols` draws points as solid symbols. Their sizes are in metres. They
stand on the relief if there is one.

```tsx
<GeoTubes data={pipelines} style={{ color: '#e5383b', diameter: 1 }} exaggeration={20} />
<GeoSymbols data={facilities} style={{ color: '#ffd43b', size: 80 }} />
```

- **`exaggeration`**: draws them larger than they are. A pipeline is hard to see without it.
- **`minPixels`**: the smallest they get on the screen, so that they do not vanish from afar.
- **`span`**, on tubes: how wide a hollow a stiff pipe bridges, in metres.
- **`geometry`** and **`material`**, on symbols: your own shape and look.

For many lines, register the `geoTubeNodes` [generator](./generators.md).

## Names

`GeoLabels` writes a text for each feature, painted flat on the sea or the ground. In an area, the text is placed
where it fits best, and broken into lines if that helps.

```tsx
<GeoLabels data={licences} text={licence => licence.properties.name} size="small" />
```

`size` is `'fit'` (default, as large as fits in the area), a number of metres, or a size on the screen: `'xsmall'`,
`'small'`, `'medium'`, `'large'`, `'xlarge'`. All the other options of a [label](./labels.md) work too.

## Ships and other moving things

`GeoTracks` draws anything you like at its last reported position, and moves it on along its course until the next
report comes:

```tsx
import { GeoTracks } from '@equinor/videx-3d';
import type { Track } from '@equinor/videx-3d/sdk';

type Ship = Track & { name: string };

export const Ships = ({ ships }: { ships: Ship[] }) => (
  <GeoTracks tracks={ships}>
    {(ship, ref) => (
      <group ref={ref} name={ship.name}>
        <mesh position-y={10}>
          <boxGeometry args={[200, 20, 30]} />
          <meshStandardMaterial color="tomato" />
        </mesh>
      </group>
    )}
  </GeoTracks>
);
```

A track has an `id`, a `longitude` and `latitude`, a `speed` in m/s (`knots()` converts), a `course` in degrees from
north and the `time` it was reported. Pass a new array when reports come in; each ship eases into its new position.
`extrapolate={false}` keeps things where they were last seen. Your model must point along +X. For labels, `annotations`
connects the tracks to an [annotations layer](./annotations.md).

## Currents and other flows

`GeoFlow` draws a flow as short trails that run along it, coloured by its speed: an ocean current, drifting ice, or
the wind of a forecast. You give it the speeds toward the east and the north, on a grid of longitude and latitude:

```tsx
import { useMemo } from 'react';
import { GeoFlow } from '@equinor/videx-3d';
import type { GeoFlowGrid } from '@equinor/videx-3d/sdk';

type CurrentProps = { eastward: Float32Array; northward: Float32Array };

export const Current = ({ eastward, northward }: CurrentProps) => {
  const field = useMemo<GeoFlowGrid>(
    () => ({ west: 0, north: 60, cell: 0.1, nx: 41, ny: 31, eastward, northward }),
    [eastward, northward],
  );
  return <GeoFlow field={field} rampMax={0.8} />;
};
```

- **The grid** starts at its north-western corner (`west`, `north`), with `cell` degrees between the values. They go
  row by row from the north, each row from the west. A negative value runs to the west or the south.
- **No data** is `NaN`, on land for instance. No trail starts there, and those that reach it fade out.
- **`rampMax`** is the speed the colours end at, in the unit of your data. Left out, it is the greatest in the grid. Trails
  run at full pace at that speed, and slower where it is slower, so a slow current is as easy to follow as a storm.
  `speed` makes them all faster or slower.
- **`count`**, **`width`** and **`trail`** set how many trails there are, how wide, and how many seconds of their way they
  show. Fewer and thinner trails are cheaper to draw.

- **`height`** is where they lie, in metres over the sea, or under it when negative. `height={3000}` puts them all at
  3000 m. `height={[0, 3000]}` spreads them between two heights, each trail at one of its own. The flow is the same at
  every height, so this gives the layer depth, not more data. You can look at them from above, from below or from among
  them. The sea does not dim those under it.

`minHeight` and `maxHeight` are something else: the [camera heights](#where-a-layer-lies) the layer shows at.

It draws one grid at a time. For another hour of a forecast, pass a new one; the trails then start over.

## Wind

`GeoWind` draws the wind of the [`Weather`](./weather.md) around it in the same way:

```tsx
import { GeoWind, Scenery, SceneryClouds, ScenerySea, Weather, World } from '@equinor/videx-3d';
import type { GeoFrame, WeatherState } from '@equinor/videx-3d/sdk';

const weather: WeatherState = { windField: 'simulated', systems: { seed: 3 } };

export const Winds = ({ frame }: { frame: GeoFrame }) => (
  <World frame={frame}>
    <Weather weather={weather} timeScale={600}>
      <Scenery>
        <ScenerySea />
        <SceneryClouds />
      </Scenery>
      <GeoWind />
    </Weather>
  </World>
);
```

The weather's `windField` says where the wind comes from:

- **`'static'`**, the default: the weather's own `wind`, the same everywhere.
- **`'simulated'`**: the wind around the weather systems over the whole Earth, the ones a global weather's clouds are
  drawn from. It is made up, like the clouds, and is not a forecast.

Two speeds are yours to set. The weather's `timeScale` moves the systems and their clouds. **`speed`** on the layer sets
how fast the trails run: real wind would stand still seen from space, so they keep a pace that is easy to follow from any
height, and still run faster where it blows harder. The colours show the real speed, in m/s, from `rampMin` to `rampMax`.

`count`, `width` and `trail` are as for `GeoFlow`. The wind has no detail below some 80 km, and over land it is what it would be over
open sea.

## Latitude, longitude and zones

```tsx
<GeoGraticule utm={{ color: '#ffd23f' }} timeZones labels />
```

- **`latLon`**: latitude and longitude, on by default. The distance between the lines follows the zoom, unless you
  set an `interval` in degrees.
- **`utm`**: the UTM zones. **`timeZones`**: the nautical time zones.
- **`labels`**: names on the lines, for all or for some: `{ latLon: true }`.

For a grid in your field's own coordinates, see `UtmGrid` in
[Georeferencing](./georeferencing.md).

## Where a layer lies

- With a [relief](./relief.md) in the `World`, `drape` lays areas, lines, points and values on the land and the seabed.
  The graticule and the 3D layers do so by themselves.
- **`height`** puts a flat layer at another level than the sea, in metres.
- **`maxGround={0}`** keeps a draped layer off land.
- **`minHeight`** and **`maxHeight`** show a layer only while the camera is between two heights over the sea. It fades
  in and out, and outside them costs nothing.

### In a sea

Inside a `Scenery` with a sea, **`water`** decides how a layer below the surface is seen. `'fog'` shows it through the
water, dimmed like the seabed. `'clear'` draws it over the water, as on a map. Areas, lines and the graticule are
`'clear'` by default, tubes and symbols `'fog'`.

A layer in `'fog'` is hard to see from high up. **`reveal`** lifts it to the surface then:
`reveal={{ minHeight: 20000 }}` does so above 20 km.

## On a map

Each layer has a twin for a [`GeoMap`](./geo-map.md) or a [`Minimap`](./minimap.md), with `Map` in its name:
`GeoMapPolygons`, `GeoMapJsonLayer`, `GeoMapTubes`, `GeoMapLabels` and so on. They take the same props, so one object can
drive both:

```tsx
const licences = { data, style: { fill: '#2fbf4a' } };

<GeoPolygons {...licences} />        // in the scene
<GeoMapPolygons {...licences} />     // on the map
```

## Making your own

`GeoTileLayer` is what the area layers are built on. It splits the Earth into tiles, finer near the camera, and calls
your function to fill each with data and your shader to colour it. Use it for large raster data in a format of your own.
The [GeoTileLayer story](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geotilelayer--default)
has a working example.

## See it

- [Discoveries](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geolayers--discoveries) and
  [GeoJSON of many kinds](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geojsonlayer--sodir)
- [Pipelines on the seabed](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-pipelines--on-the-seabed)
- [Ships](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-tracks--ships)
- [A current](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geoflow--current), made up for the
  story, and [wind](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geowind--from-space)
- [Graticule](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-graticule--default)
