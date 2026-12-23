# Trajectory

`<Trajectory>` draws the path of a wellbore as a tube. Seen from afar it is a thin, clear line, and it gets its real thickness as you come closer. A whole field of
wells stays readable when you zoom out.

## Basic usage

`Trajectory` must be inside a [`Wellbore`](./wellbores.md). Put a [`WellboreBounds`](./distance.md#wellbore-bounds) around it, so that it is drawn with less detail
when it is far away (see [Level of detail](#level-of-detail)):

```tsx
import { Wellbore, WellboreBounds, Trajectory } from '@equinor/videx-3d'

<Wellbore id={wellboreId}>
  <WellboreBounds id={wellboreId}>
    <Trajectory color="red" radius={1} />
  </WellboreBounds>
</Wellbore>
```

It needs the `trajectory` [generator](./generators.md), and `WellboreBounds` needs `wellboreBounds`.

## Radius

| Prop | Meaning |
|--|--|
| `radius` | The radius in metres. |
| `minPixelRadius` | The smallest radius on the screen, in pixels, so that the tube stays visible from afar. `0` turns it off. |

Both can be changed at any time, at no cost.

## Level of detail

Far away the tube is drawn with fewer sides and a simpler path. You should not be able to see the difference.

| Prop | Default | Meaning |
|--|--|--|
| `lodPixelError` | `0.5` | How much the simpler tube may differ from the full one, in pixels on the screen. `0` always draws all of it. |
| `radialSegments` | `12` | The most sides, up close. |
| `lowRadialSegments` | `4` | The fewest sides, far away. |

The distance comes from the `WellboreBounds` around it. Without one, the tube is always drawn in full.

## See-through

Set `opacity` below 1. When several see-through objects overlap, use [order-independent transparency](./oit-guide.md).

```tsx
<Trajectory color="red" radius={1} opacity={0.5} />
```

## Shading

The edges of the tube are darkened, which makes it look round. The middle has exactly the `color` you give, so that you can use colour to show data:

| Prop | Default | Meaning |
|--|--|--|
| `shadingColor` | `#000000` | The colour at the edges. |
| `shadingStrength` | `0.6` | How dark the edges are. `0` is flat. |
| `shadingFalloff` | `2` | How far in the darkening reaches. Higher keeps it nearer the edges. |

## Texture map

`map` puts a texture on the tube. It is multiplied by `color`, so use white to see it as it is.

```tsx
<Trajectory color="white" radius={2} map={texture} mapUvUnits="world" />
```

`mapUvUnits` sets how it is laid out:

- `'normalized'` (default): once around and along the whole well.
- `'world'`: in metres, so that the pattern has the same size on every well. Set its size with `map.repeat`.

## Depth markers

Bands along the tube at every `depthInterval` metres of measured depth, counted from mean sea level:

| Prop | Default | Meaning |
|--|--|--|
| `depthMarkers` | `false` | Shows the bands. |
| `depthInterval` | `100` | Metres between them. |
| `depthMarkerWidth` | `1` | Their width, in metres. |
| `depthMarkerColorMode` | `ContourColorMode.darken` | How they change the colour: `darken`, `lighten` or `mixed`. |
| `depthMarkerColorModeFactor` | `0.5` | How much, from 0 to 1. |
| `depthMarkerColor` | `#000000` | The colour for `mixed`. |
| `depthMarkerOffset` | `0` | Moves where they are counted from, for example to the rotary table. |

For depths written as text, use [`DepthMarkers`](./wellbores.md#text-on-a-wellbore).

## Colour by interval

`colorIntervals` gives parts of the well another colour, for example to show data. `from` and `to` are measured depths in metres, from mean sea level:

```tsx
const intervals: TrajectoryColorInterval[] = [
  { from: 0, to: 1200, color: '#4e79a7' },
  { from: 1200, to: 2600, color: '#e15759' },
  { from: 2600, to: 4000, color: '#4e79a7' }, // colours may repeat
]

<Trajectory color="#888888" radius={1} colorIntervals={intervals} />
```

Outside the intervals the tube has its `color`. If intervals overlap, the first one wins. Keep the array the same between renders (`useMemo`), since a new one has to be
prepared again.

## Pointer events and highlighting

Handlers go on the `Wellbore`. See [Pointer events](./events.md).

```tsx
<Wellbore
  id={wellboreId}
  onPointerEnter={(e) => highlighter.highlight(e.target)}
  onPointerLeave={() => highlighter.removeAll()}
>
  <WellboreBounds id={wellboreId}>
    <Trajectory color="red" radius={1} />
  </WellboreBounds>
</Wellbore>
```

These props set how the highlight looks:

| Prop | Default | Meaning |
|--|--|--|
| `highlightColor` | `#ffffff` | Its colour. |
| `highlightOpacity` | `1` | Its opacity, from 0 to 1. |
| `highlightBlending` | `AdditiveBlending` | The default glows, and is hard to see on a light background. Use `NormalBlending` with a `highlightOpacity` of about 0.5 there. |

## Your own material

`customMaterial` replaces the material. Use `onMaterialPropertiesChange` to be told when the colour and the other props change.

## See also

- `BasicTrajectory` draws a plain thin line, for example inside [casings](./casings.md).
- [Migrating to Trajectory](./trajectory-migration.md), if you use `TubeTrajectory`
- [Trajectory story](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-trajectory--default)
