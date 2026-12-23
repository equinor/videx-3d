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
<Water geometry={surface} optics="clear" />
<Water geometry={surface} optics={{ color: '#0f3a3a', clarity: 25 }} />
```

- `'realistic'` (default) is the North Sea, where one sees about 15 metres.
- `'clear'` lets you see the seabed under deep water, which is often better for data.
- `clarity` is about how far one sees, in metres: the larger, the clearer. Colours fade with distance as in
  real water, red first and blue last, so blue reaches well beyond it.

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

## Your own meshes in the water

The seabed, [zones](./zones.md) and [geographic layers](./layers.md) fade with depth and distance in the
water by themselves. Wellbores, casings and `Surface` do not, nor does a standard three.js material: with
the camera in the water they look unnaturally clear. `applyWaterFog` fixes that for your own materials:

```tsx
import { applyWaterFog, sceneWaterBody } from '@equinor/videx-3d/sdk';
import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import { MeshStandardMaterial } from 'three';

export const useSubseaMaterial = () => {
  const scene = useThree(state => state.scene);
  return useMemo(
    () =>
      applyWaterFog(
        new MeshStandardMaterial({ color: '#d9a441' }),
        sceneWaterBody(scene),
      ),
    [scene],
  );
};
```

Do it once, where you create the material. It works with whichever sea is in the scene.

## See it

- [Plane](https://equinor.github.io/videx-3d/?path=/story/components-water-water--plane),
  [box](https://equinor.github.io/videx-3d/?path=/story/components-water-water--box),
  [polygon](https://equinor.github.io/videx-3d/?path=/story/components-water-water--polygon) and
  [bathymetry](https://equinor.github.io/videx-3d/?path=/story/components-water-water--surface)
- [Buoyancy](https://equinor.github.io/videx-3d/?path=/story/components-water-water--buoyancy)
- [Your own meshes in the water](https://equinor.github.io/videx-3d/?path=/story/sdk-own-meshes-in-a-scenery--in-the-water)
