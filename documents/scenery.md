# Scenery

`<Scenery>` surrounds your data with a sky, a sun, a moon and stars, and lights the scene from them.
Add components inside it for clouds, a sea, land and seabed, and what lies under the ground. Use it
to show a field where it really lies, or just to give a model natural light and a horizon.

```tsx
import { Scenery, SceneryClouds, ScenerySea } from '@equinor/videx-3d';

export const Surroundings = () => (
  <Scenery sun={{ azimuth: 200, elevation: 35 }}>
    <ScenerySea level={0} depth={120} />
    <SceneryClouds />
  </Scenery>
);
```

Nothing else in the library needs a `Scenery`. Your data can be inside it or beside it.

| Component | Adds |
| --- | --- |
| `<Scenery>` | sky, sun, moon and stars, and the light in the scene |
| [`<SceneryClouds>`](./clouds.md) | 3D clouds |
| [`<ScenerySea>`](#the-sea) | an endless sea over a seabed |
| [`<SceneryStage>`](#data-in-the-water) | water in front of your data, around the field |
| [`<ScenerySubsurface>`](#under-the-ground) | the look and light below the seabed |
| [`<SceneryCutaway>`](#cutting-the-sea-open) | an opening in the sea and seabed in front of the camera |

Land and seabed from your own elevation data is a [`<GeoRelief>`](./relief.md), and the wind and the
clouds can come from a shared [`<Weather>`](./weather.md).

## The sun, the moon and the stars

`sun` places the sun by compass bearing and height:

```tsx
<Scenery sun={{ azimuth: 270, elevation: 8, rays: 0.4 }} />
```

- **`azimuth`**: degrees from north, so 90 is east. Default 200.
- **`elevation`**: degrees above the horizon. Below 0 is night. Default 35.
- **`intensity`**: the strength of the sunlight in the scene. Default 1.5.
- **`glow`**, **`glare`**, **`rays`**, **`twilight`**: the look of the sun and of the sunset.

The sky's colours, the light and the stars follow the sun. At night a full moon lights the scene, and
the stars come out. Turn them off with `moon={false}` and `stars={false}`, or pass an object to adjust
them. The sun and the moon have their real size, which a wide camera shows small: `discScale={3}`
draws them three times larger.

### A real sky

Give a moment and a place, and the sun, the moon with its phase, the planets and the brightest stars
are where they were seen from there. `sun`'s `azimuth` and `elevation` are then ignored.

```tsx
<Scenery
  observer={{
    date: new Date('2024-09-10T12:00:00Z'),
    latitude: 58.44,
    longitude: 1.89,
  }}
/>
```

Inside a [`<World>`](./georeferencing.md) the date is enough: the place is the world's. To place a sun
of your own from a date, use `solarPosition(date, latitude, longitude)` from the SDK.

## Light

A `Scenery` replaces the lights you would otherwise add yourself:

- a directional light from the sun, or from the moon at night (`sunLight`)
- an environment map of the sky, for `MeshStandardMaterial` and `MeshPhysicalMaterial`
  (`environment`)
- a light probe of the sky, for every lit material (`lightProbe`)

All are on by default, and each can be turned off. Standard and physical materials receive light from
both the environment and the probe. If they look too bright, turn one off, or lower
`environment={{ intensity: 0.5 }}`. `intensity` scales the whole sky and its light.

The light follows the sky with a short delay while the sky changes, since preparing it takes time.
`capture` sets how often it is updated.

## The air

Distance fades into haze, and the sky deepens as the camera climbs, until it is black in space.

```tsx
<Scenery air={{ visibility: 40000, haze: 0.8 }} />
```

- **`visibility`**: how far one sees at sea level, in metres. Default 60 000; 0 for no haze.
- **`haze`** and **`hazeHeight`**: how much of the haze lies low, and how high it reaches.
- **`scaleHeight`**: how fast the air thins with height.

From space the Earth has a day side and a night side. `hideNightSideFromSpace` lights it all round, so
data on the dark side can still be read.

## The sea

`<ScenerySea>` is a sea without an end, seen from above, from in the water, and from below the seabed.

```tsx
<Scenery>
  <ScenerySea level={0} depth={100} windSpeed={10} optics={{ clarity: 300 }} />
</Scenery>
```

- **`level`**: the height of the surface. Default 0.
- **`depth`**: the depth of the seabed where no relief says otherwise. Default 100.
- **`water`**: `false` drains it and leaves the seabed dry.

The waves and the look of the water use the same props as `<Water>`: `windSpeed`, `optics`, `quality`
and the rest. They are described in [Water](./water.md), and inside a [`<Weather>`](./weather.md) the
wind and the swell come from there. Floating objects placed inside the `Scenery` ride the waves, see
[Floating objects](./water.md#floating-objects), and `tintBy` chooses how what lies in it is tinted, see
[Objects in the water](./water.md#objects-in-the-water).

The seabed is drawn by a [`<GeoRelief>`](./relief.md). Without elevation data, `<GeoRelief />` alone
gives a flat seabed at the sea's `depth`.

## Data in the water

The sky and its sea are a background: they are drawn behind everything in the scene. For the water to
be in front of what stands in it, and for the seabed to hide what lies below, add a `SceneryStage`.
It puts the sea and the seabed near your data on real geometry.

```tsx
import {
  GeoRelief,
  Scenery,
  ScenerySea,
  SceneryStage,
  World,
} from '@equinor/videx-3d';
import { geoFrameAt } from '@equinor/videx-3d/sdk';

const frame = geoFrameAt(1.89, 58.44);

export const Field = () => (
  <World frame={frame} boundary={[-8000, -8000, 8000, 8000]}>
    <Scenery>
      <ScenerySea level={0} depth={90} />
      <SceneryStage />
    </Scenery>
    <GeoRelief fieldOpacity={0.6} />
  </World>
);
```

The stage needs a `ScenerySea`, and an area that holds your data: its own `boundary`, or the
`World`'s. An area is one of:

- a box, `[minX, minZ, maxX, maxZ]`
- a turned box, `{ box: [minX, minZ, maxX, maxZ], rotation }`, with the rotation in radians
- a circle, `{ centre: [x, z], radius }`
- a polygon, as a ring of `[x, z]` points or a `PlanarPolygonGeometry`

`fieldOpacity` on the relief makes the seabed see-through over the area, so you see your data below
it. A see-through seabed or water in front of other see-through objects looks right only with
[order-independent transparency](./oit-guide.md).

A [`ZoneStack`](./zones.md) can be joined to the stage, so that the seabed and the top of the block are
one: see [A zone stack in a Scenery](./zones.md#a-zone-stack-in-a-scenery).

## Under the ground

Below the seabed the sky makes no sense, so a `Scenery` with a sea has a dark underside there, and a
steady light that does not change with the time of day. Use `<ScenerySubsurface>` to adjust it, or to
have it without a sea:

```tsx
<Scenery>
  <ScenerySubsurface light={{ followSun: true }} fog={{ start: 20000, end: 60000 }} />
</Scenery>
```

- **`lid`**: the colour of the underside, and how far it is lit.
- **`light`** and **`environment`**: the light below the seabed.
- **`fog`** and **`adaptation`**: fog over what is far away, and the eyes getting used to the dark.

### Hiding what cannot be seen

Wrap data that lies wholly below the seabed in `<SceneryBelowGround>`, and what lies wholly above it in
`<SceneryAboveGround>`. Each is left out while an opaque seabed hides it, which saves drawing time.
Nothing changes in what you see. Do not wrap a wellbore that runs through the seabed.

```tsx
<SceneryBelowGround>
  <ZoneStack /* … */ />
</SceneryBelowGround>
```

## Cutting the sea open

`<SceneryCutaway>` removes the water and the seabed in front of the camera, as in an illustration, so
that you can look down at what is under them. The cut follows the camera and never touches your data.

```tsx
<Scenery>
  <ScenerySea />
  <SceneryCutaway handle rim={{ width: 3 }} />
</Scenery>
```

- **`water`**: how much of the water to remove, 0 to 1. **`seabed`**: `false` keeps the seabed.
- **`reach`** and **`offset`**: where the edge lies in the view.
- **`handle`**: shows a grip on the edge, for the user to drag. A double click puts it back.

## Data only: no sky

`sky={false}` keeps the sea, the seabed and the stage but draws no sky, clouds or haze. The light no
longer follows the time of day. Whatever the scene has as its background shows instead, for example a
`<BackgroundGradient>`:

```tsx
<Scenery sky={false}>
  <ScenerySea level={0} depth={100} />
  <BackgroundGradient top="#202428" />
</Scenery>
```

`background={false}` hides everything the `Scenery` draws behind your data, and keeps the light. Both
switch at once, so they suit a button in your user interface.

## The Earth's curve

The sea, the sky and the clouds follow the curve of the Earth, so the horizon is where it should be at
every height and you can zoom out until you see the whole globe. It is flat over your field. Turn the
curve off with `globe={false}`, on the `World` if you have one.

Far from the field, "up" is another direction. `useLevelHorizon()` keeps the horizon level there, and
`<SceneryAnchor>` places a flat object of yours on the globe. To place things by their coordinates,
see [Georeferencing](./georeferencing.md).

## In your own components

- `useScenery()` gives the direction and colour of the sun and the moon, and how much daylight there
  is, so your own effects can follow them.
- `useScenerySea()` gives the sea's level and depth.
- `<SceneryInWater>` makes your own objects look right in the sea: see
  [Your own meshes in the water](./water.md#your-own-meshes-in-the-water).

The first two return `null` without a `Scenery`, so have a fallback.

## Getting it to load and run well

- **The first time takes a while.** The shaders are large, and are prepared in the background. The sky
  appears when they are ready. Show how far it has come with `onProgress`, see
  [Progress](./progress.md).
- **Use a logarithmic depth buffer** when the scene reaches far:
  `<Canvas gl={{ logarithmicDepthBuffer: true }}>`. If single pixels of your data then show through the
  sea or the seabed, see [below](#data-showing-through-the-seabed).
- **On a slower GPU**, lower `quality` on `<SceneryClouds>` first, then on `<ScenerySea>`.
- **Without tone mapping**, the sky's colours are exactly those you give. With it, the sun can be
  brighter than white. If a post-processing pass does the tone mapping, set `hdr`.
- **Hide rather than remove.** Props such as `sky`, `background` and `SceneryClouds`' `enabled` switch
  at once. Adding a component for the first time has to prepare its shaders.
- An opaque material of yours with `depthWrite: false` is drawn over by the sky. Set `transparent` too.

### Data showing through the seabed

With a logarithmic depth buffer, a few pixels of what lies under the sea or the seabed can show through it, along the
edges of your objects. You see it most from far away, where a wellbore is only a few pixels wide.

It comes from how three.js works out the depth at the edge of a triangle when the canvas is antialiased, which it is by default in
React Three Fiber. It happens with any material, not only with those of this library. `applyCentroidLogDepth` corrects it. Call it once
in the file that starts your app, before any materials are made:

```tsx
import { createRoot } from 'react-dom/client';
import { applyCentroidLogDepth } from '@equinor/videx-3d/sdk';
import { App } from './App';

applyCentroidLogDepth();

createRoot(document.getElementById('root')!).render(<App />);
```

It changes three.js's own shader code for everything in your app, so the library never does it for you. If you have a shader
that declares `vFragDepth` itself, check that it still works. The function returns `false`, and changes nothing, if your version
of three.js is not one it knows how to change.

## See it

- [Sky](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenery--default),
  [with a stage](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenery--stage) and
  [a timelapse](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenery--timelapse)
- [Subsurface](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenerysubsurface--default)
  and [cutaway](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenerycutaway--default)
- [A field model in a Scenery](https://equinor.github.io/videx-3d/?path=/story/examples-field-model--with-scenery)
- [Your own meshes in a Scenery](https://equinor.github.io/videx-3d/?path=/story/sdk-own-meshes-in-a-scenery--long-route)
