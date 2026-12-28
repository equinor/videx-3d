# Water

`<Water>` draws a piece of sea with waves driven by the wind: the surface, and if you like the walls
and the seabed of a block of water. It keeps its detail from a metre above the waves to a whole field
seen from above.

```tsx
import { Water } from '@equinor/videx-3d';
import { createWaterPlane } from '@equinor/videx-3d/sdk';

const surface = createWaterPlane({ size: 20000 });

export const Sea = () => <Water geometry={surface} windSpeed={10} />;
```

The library draws water in three places, with the same waves and the same look:

- **`<Water>`**: a shape you choose, on its own.
- [**`<ScenerySea>`**](./scenery.md#the-sea): an endless sea with a sky.
- [**`<ZoneStack sea>`**](./zones.md#the-sea): the sea over a block of subsurface.

The props for wind, waves, foam and optics below work in all three.

## Wind and waves

`windSpeed`, in m/s, decides how rough the sea is: the height and length of the waves, and the
whitecaps. The default is 6.5, a moderate breeze with waves about a metre high. At 10 they are about
two metres.

```tsx
<Water
  geometry={surface}
  windSpeed={12}
  windDirection={[1, 0.3]}
  swells={[{ height: 1.5, period: 12, direction: [0, 1] }]}
/>
```

- **`windDirection`**: the way the wind blows, in world X/Z.
- **`swells`**: long waves from weather far away, each with a height in metres, a period in seconds and
  a direction. They run on in a calm.
- **`gusts`**: how much the wind varies over the sea.
- **`steepness`**: exaggerates or softens the waves for show. 1 is as measured at sea.
- **`foamAmount`**: whitecaps. 0.5, the default, is what the wind gives; 0 is none.

Inside a [`<Weather>`](./weather.md), the wind and swell you leave out come from there, and every sea in
it moves as one.

## The look of the water

`optics` is the colour of deep water and how far one sees through it:

```tsx
<Water geometry={surface} optics={{ clarity: 300 }} />
<Water geometry={surface} optics={{ color: '#0f3a3a', clarity: 25 }} />
```

- **`clarity`** is how far one sees, in metres. Nothing farther off through the water shows. The default is
  15, as in the North Sea. A few hundred metres lets you see the seabed, which is often better for data.
- **`color`** is the colour of water too deep to see through. What lies in the water fades toward it, red
  first and green last.

`opacity` fades all of it. The surface reflects the sky of a [`Scenery`](./scenery.md), or the scene's
`environment` map if you have one, and otherwise a simple gradient (`skyColor`, `horizonColor`). The
glitter follows the scene's sun, or the brightest directional light.

## Quality

`quality` sets how much of the sea is drawn:

| Quality | For |
| --- | --- |
| `basic` | no waves: a flat, reflecting surface |
| `low` | an integrated GPU, or water far away |
| `medium` | the default |
| `high` | close up: finer ripples, glitter and living foam |
| `ultra` | as `high`, with more waves, for powerful GPUs |

The waves fade to a flat mirror between the two distances of `detailFadeDistance`, 15 and 60 km by
default.

## Choosing a shape

The SDK has a builder for each shape:

| Builder | Makes |
| --- | --- |
| `createWaterPlane` | a flat surface |
| `createWaterBox` | a rectangular block, with walls and a seabed |
| `createWaterEllipseBox` | a round or oval block |
| `createWaterBoxFromPolygon` | a block shaped by an outline, for example a field's |
| `createWaterBoxFromSurface` | a block over a bathymetry surface of yours |

A block comes as three geometries. Pass each one you want to show:

```tsx
import { Water } from '@equinor/videx-3d';
import { createWaterBox } from '@equinor/videx-3d/sdk';

const { surface, body, bed } = createWaterBox({ size: 20000, waterDepth: 150 });

export const Block = () => (
  <Water
    geometry={surface}
    bodyGeometry={body}
    bedGeometry={bed}
    bedColor="#b8a06a"
    bedOpacity={0.6}
  />
);
```

A `bedOpacity` below 1 lets what is under the seabed show through. Water is see-through, so use
[order-independent transparency](./oit-guide.md) when other see-through objects are in or behind it.

### Shores

With a seabed that comes up to the surface (`createWaterBoxFromSurface`, or a relief under a
`ScenerySea`), the waves die out toward the shore. Add surf with `shoreFoam`, from 0 to 1. On a gentle
slope the real surf zone can be too narrow to see from afar; `surfScale` widens it.

## Floating objects

Place an object inside the water and use `useBuoyancy` to let it ride the waves. Give it a few points
of the hull at the waterline:

```tsx
import { useBuoyancy, useWaterContact } from '@equinor/videx-3d';
import { useRef } from 'react';
import type { Group } from 'three';

export const Buoy = () => {
  const ref = useRef<Group>(null);

  useBuoyancy(ref, {
    points: [
      [5, 5],
      [5, -5],
      [-5, 5],
      [-5, -5],
    ],
  });
  useWaterContact(() => ({
    x: 0,
    z: 0,
    heading: 0,
    halfLength: 5,
    halfWidth: 5,
    foamWidth: 3,
  }));

  return (
    <group ref={ref}>
      <mesh>
        <boxGeometry args={[10, 4, 10]} />
        <meshStandardMaterial color="tomato" />
      </mesh>
    </group>
  );
};
```

`useWaterContact` adds foam where the object meets the water. Both work inside a `<Water>`, a `<Scenery>`
with a sea and a `<ZoneStack>` with a sea, and do nothing elsewhere. `useWaterSampler` gives you the
height of the water at any point.

## Objects in the water

`tintBy` chooses what makes things in the water look as if they are in it. Every sea in the library takes it.

| | `tintBy="surface"` (default) | `tintBy="depth"` |
| --- | --- | --- |
| Seen from above | The sea's surface covers them with one tint, by how deep the seabed is there | Each object fades by how deep it lies |
| With the camera in the water | The scene's fog hides what is far off | Each object fades by how far off it is. The water is light near the surface and dark toward the seabed |
| Your own objects | Nothing to do | Put them in a [`SceneryInWater`](#your-own-meshes-in-the-water) |
| Cost | The least: no object is drawn differently | A little more for each object |

Keep `'surface'` unless you show equipment or data in the sea. The surface cannot know how deep each object
lies, so a tall structure has the same tint from top to bottom. Choose `'depth'` when that matters:

```tsx
<ScenerySea depth={110} tintBy="depth" optics={{ clarity: 60 }} />
```

- Give every sea in a scene the same `tintBy`.
- Changing it prepares the shaders again, so the picture stops for a moment.
- In a `Scenery`, add a [`SceneryStage`](./scenery.md#data-in-the-water). Without it the sea is drawn behind
  your data.

### Your own meshes in the water

With `tintBy="depth"`, the library's own components fade by themselves. Put yours in a `SceneryInWater`:

```tsx
import { SceneryInWater } from '@equinor/videx-3d';

export const Template = () => (
  <SceneryInWater>
    <mesh position={[0, -95, 0]}>
      <boxGeometry args={[20, 8, 20]} />
      <meshStandardMaterial color="#d9a441" />
    </mesh>
  </SceneryInWater>
);
```

It works with any sea, and with models that load later. With `tintBy="surface"` it leaves the materials alone, so
you can keep it in place whichever you choose. In a `Scenery` it also hides what lies under the sea outside the
`SceneryStage`, where it would otherwise show on top of the water. It hides all it holds at once, so give each
object, or each group of objects, its own.

- **For a single material**, use `useWaterTint(material)`, or `ref={useWaterTintRef()}` on a material in JSX.
- **Without React**, use `addInWater(scene, object)` for an object, or
  `applyWaterTint(material, sceneWaterBody(scene))` for a material.
- **A `ShaderMaterial` of your own** has to use three.js's shader chunks: see `applyWaterTint` in the API
  reference. One that does not is left as it is.
- **With `tintBy="surface"`**, a material fades in the water only while its `fog` is on. It is on by default, except in a
  `ShaderMaterial`.

## See it

- [Plane](https://equinor.github.io/videx-3d/?path=/story/components-water-water--plane),
  [box](https://equinor.github.io/videx-3d/?path=/story/components-water-water--box),
  [polygon](https://equinor.github.io/videx-3d/?path=/story/components-water-water--polygon) and
  [bathymetry](https://equinor.github.io/videx-3d/?path=/story/components-water-water--surface)
- [Buoyancy](https://equinor.github.io/videx-3d/?path=/story/components-water-water--buoyancy)
- [Objects in water](https://equinor.github.io/videx-3d/?path=/story/components-scenery-objects-in-water--default):
  the two ways to tint them, side by side with a switch
- [Your own meshes in the water](https://equinor.github.io/videx-3d/?path=/story/sdk-own-meshes-in-a-scenery--in-the-water)
