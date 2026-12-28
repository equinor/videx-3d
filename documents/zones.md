# Zones

A zone is the volume between two depth surfaces. `<ZoneStack>` and `<Zone>` turn a set of surfaces
into a solid block of subsurface, with coloured layers, walls and a floor. You can cut it open, put a
sea on top of it, and draw fluid contacts in it.

```tsx
import { UtmArea, Zone, ZoneStack } from '@equinor/videx-3d';
import type { PlanarPolygonGeometry, SurfaceMeta } from '@equinor/videx-3d/sdk';

type BlockProps = {
  outline: PlanarPolygonGeometry;
  surfaces: [top: SurfaceMeta, middle: SurfaceMeta, base: SurfaceMeta];
};

export const Block = ({ outline, surfaces }: BlockProps) => {
  const [top, middle, base] = surfaces;
  return (
    <UtmArea origin={[435000, 6478000]} utmZone="31N">
      <ZoneStack boundary={outline} surfaces={surfaces} carrier={{ below: 400 }}>
        <Zone
          layers={[
            { surface: top, material: '#4e79a7', fill: true },
            { surface: middle, material: '#f28e2c', fill: true },
            { surface: base, material: '#5a5a5a', fill: true },
          ]}
        />
      </ZoneStack>
    </UtmArea>
  );
};
```

- **`ZoneStack`** holds what the zones share: the outline, the full list of surfaces, the floor, the
  sea and the cut.
- **`Zone`** draws a run of those surfaces and the volumes between them. A stack can have several.

The surfaces are the same `SurfaceMeta` records a [`Surface`](./surfaces.md) uses, and their values are
read from your [store](./data.md).

## What you need

- A [`UtmArea`](./georeferencing.md) around the stack, since surfaces are placed by their coordinates.
- These [generators](./generators.md) in your registry. They do much work, so run them in a web worker.

```ts
import {
  stackRelease,
  stackSea,
  surfaceZone,
  wellboreOutline,
} from '@equinor/videx-3d';
import {
  generateStackSea,
  generateSurfaceZone,
  generateWellboreOutline,
  releaseStackResources,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';

export const registry = new GeneratorRegistry();
registry.add(surfaceZone, generateSurfaceZone);
registry.add(stackRelease, releaseStackResources);
registry.add(stackSea, generateStackSea); // for `sea`
registry.add(wellboreOutline, generateWellboreOutline); // for outlines made from wellbores
```

## Layers

Each layer is one surface, and says what is below it:

- **`surface`**: the surface.
- **`material`**: the colour of the surface itself, seen from above.
- **`fill`**: the colour of the volume down to the next layer. `true` uses the layer's own colour.
  Leave it out for a gap.

Gaps and thin sheets are therefore layers without a `fill`:

```tsx
<Zone
  layers={[
    { surface: a, fill: '#4e79a7' }, // a solid volume from a to b
    { surface: b }, // nothing between b and c
    { surface: c, fill: '#59a14f' }, // a solid volume from c to d
    { surface: d },
  ]}
/>
```

If your surfaces are already grouped, `layersFromGroups` makes the layers for you.

**List the surfaces from the shallowest to the deepest.** The order you give is taken as the order of the
rocks. Sort by geological age if you have it, not by `min` and `max` depth: those cover the surface's whole
extent and can give the wrong order. Where surfaces cross, the deeper one is cut by the one above, so a
wrong order still gives a tidy picture, but a wrong one.

A layer does not need a surface. Give `depth` for a flat layer at a depth, or `offset` for one that
follows the layer above at a distance.

### The floor

A `fill` on the last layer has nothing to end on. `carrier` on the stack gives it a flat floor:
`{ below: 400 }` puts it 400 metres under the deepest point, and `{ depth: 3000 }` at a fixed depth.
Anything deeper is cut off at the floor.

### Where data is missing

Where a surface has no values, the block is closed by estimating where it would be, and the estimated
part is marked with a hatch. Change the pattern with `inferredStyle` (`'none'`, `'hatched'`, `'checker'`,
`'zigzag'`). To leave the unknown part open instead, set `resolve={{ sealMode: 'void' }}` on the stack.

## The outline

`boundary` on the stack is a polygon in scene X/Z, shared by all its zones. A zone can have another by its
own `boundary`.

The outline can also be drawn around wellbores:

```tsx
<ZoneStack
  cutSource={{
    kind: 'wellbores',
    wellbores: ['well-1', 'well-2'],
    options: { mode: 'above', radius: 800 },
  }}
  surfaces={surfaces}
>
```

Each zone then gets its own shape. `mode` picks which part of the wells counts: `'window'` is where they
run through the zone, `'above'` from the wellhead down to its base, and `'below'` from its top to the end of
the well.

## Looks

These change at once, without building anything again:

- **`opacity`** and **`capOpacity`** on a layer, **`surfaceOpacity`** and **`wallOpacity`** on a zone.
  See-through zones need [order-independent transparency](./oit-guide.md).
- **`detail`** on a layer adds a fine texture close up, named for a rock: `'sand'`, `'shale'` and others.
- **`peel`** on a zone hides layers from the top, `peel={2}`, or shows only a few,
  `peel={{ from: 2, count: 1 }}`.

### Fluid contacts

`contacts` on the stack draws lines where a contact, such as oil/water, meets the block. A contact is a
depth surface like any other:

```tsx
<ZoneStack
  contacts={[{ id: 'owc', surface: oilWater, type: 'owc', width: 2 }]}
  /* … */
>
```

A contact is drawn on every layer it crosses. Use `contacts` on a layer to name those it may be drawn on, or
`false` for none.

## Cutting it open

`section` cuts the block with a plane and fills the cut, so it reads as a geological section.

```tsx
const plane = useMemo(() => new Plane(new Vector3(0, 0, 1), 0), []);

<ZoneStack section={{ plane }} /* … */ />;
```

The side the plane's normal points to is removed. Change the plane directly to move the cut: it is read every
frame, and needs no re-render. Or let the camera decide:

- `section={{ lockToTarget: true }}` keeps the cut through the point the camera orbits. Orbit to turn it.
- `section={{ cameraDistance: 2000 }}` keeps it 2 km in front of the camera. Move closer to cut deeper.

`section: false` on a layer keeps that layer whole, for example to let a reservoir stand out. The sea and the
floor are left whole unless you set `sea` and `carrier` in the section.

To cut along a wellbore instead, use a [fence](./fence.md).

A cut affects only what the stack draws. Wellbores and other objects stay whole.

## The sea

`sea` puts water over the block. Name the surface that is the seabed with `seabed`; it must also be a layer of
a zone.

```tsx
<ZoneStack
  boundary={outline}
  surfaces={[seabed, ...horizons]}
  seabed={seabed.id}
  sea={{ windSpeed: 8, optics: { clarity: 300 } }}
>
```

It takes the same wind, wave and look props as [`<Water>`](./water.md), and `depth` for a sea level other than
0\. Where the seabed is above the water, it comes up as land. Boats placed inside the stack
[float](./water.md#floating-objects), and `tintBy` chooses how [what lies in the water](./water.md#objects-in-the-water)
is tinted.

`interiorFog` adds fog while the camera is in the water or inside the rock, so that you can tell where you are.
With `tintBy: 'depth'` the water needs none, and it is for the rock only:

```tsx
<ZoneStack interiorFog={{ visibility: 400 }} /* … */ />
```

## Placing things on the block

`useSurfaceSampler()`, inside a stack, gives the height of the block's top as it is drawn, so an object can stand
on it. `<LevelledBase>` builds a flat platform on sloping ground and places its children on top.

```tsx
import { useSurfaceSampler } from '@equinor/videx-3d';

export const Marker = ({ x, z }: { x: number; z: number }) => {
  const sampler = useSurfaceSampler();
  const y = sampler?.getHeightAt(x, z);
  if (y === undefined || y === null) return null;
  return (
    <mesh position={[x, y, z]}>
      <sphereGeometry args={[20]} />
      <meshStandardMaterial color="gold" />
    </mesh>
  );
};
```

The sampler is `null` until the zones are built.

## A zone stack in a Scenery

A [`Scenery`](./scenery.md) draws its own sea and seabed. To avoid two of each over your block, let the
[`SceneryStage`](./scenery.md#data-in-the-water) and the stack share them: the stage tells the stack
what it draws, and the stack builds its top on the same [relief](./relief.md) as the seabed around it.

```tsx
import {
  GeoRelief,
  reliefSource,
  Scenery,
  SceneryBelowGround,
  ScenerySea,
  SceneryStage,
  type SceneryStageOccupant,
  type SceneryStageOccupantState,
  UtmArea,
  World,
  Zone,
  ZoneStack,
} from '@equinor/videx-3d';
import type {
  CRS,
  HeightFieldClip,
  PlanarPolygonGeometry,
  SurfaceMeta,
  SurfaceSampler,
} from '@equinor/videx-3d/sdk';
import { geoFrameFromCrs } from '@equinor/videx-3d/sdk';
import { useMemo, useState } from 'react';

const relief = [{ id: 'bathymetry' }];

type FieldProps = {
  crs: CRS;
  outline: PlanarPolygonGeometry;
  seabed: SurfaceMeta;
  horizon: SurfaceMeta;
};

export const Field = ({ crs, outline, seabed, horizon }: FieldProps) => {
  const frame = useMemo(() => geoFrameFromCrs(crs), [crs]);
  const surfaces = useMemo(() => [seabed, horizon], [seabed, horizon]);
  const source = useMemo(
    () => reliefSource({ frame, layers: relief }, { level: 0, depth: 90 }),
    [frame],
  );

  const [cut, setCut] = useState<SceneryStageOccupant['cut']>();
  const [ground, setGround] = useState<HeightFieldClip | null>(null);
  const [sampler, setSampler] = useState<SurfaceSampler | null>(null);
  const [stage, setStage] = useState<SceneryStageOccupantState>({
    seabed: false,
    seabedOpacity: 1,
    water: false,
  });

  return (
    <World frame={frame} boundary={outline}>
      <Scenery>
        <ScenerySea level={0} depth={90} />
        <SceneryStage
          occupants={[
            {
              outline,
              cut,
              onStage: setStage,
              onGround: setGround,
            },
          ]}
        />
      </Scenery>
      <GeoRelief layers={relief} onSampler={setSampler} />
      <UtmArea crsInstance={crs}>
        <SceneryBelowGround>
          <ZoneStack
            boundary={outline}
            surfaces={surfaces}
            seabed={seabed.id}
            carrier={{ below: 400 }}
            relief={source}
            clip={ground}
            reliefSampler={sampler}
            drawSea={!stage.water}
            onCut={next => setCut(next ?? undefined)}
          >
            <Zone
              layers={[
                {
                  surface: seabed,
                  material: '#c2b280',
                  fill: true,
                  drawCap: !stage.seabed,
                  capOpacity: stage.seabedOpacity < 1 ? stage.seabedOpacity : undefined,
                },
                { surface: horizon, material: '#4e79a7', fill: true },
              ]}
            />
          </ZoneStack>
        </SceneryBelowGround>
      </UtmArea>
    </World>
  );
};
```

| Goes from | To | So that |
| --- | --- | --- |
| the relief's layers, through `reliefSource` | `ZoneStack` `relief` | the top of the block is the seabed |
| the stage's `onStage` | `drawCap`, `capOpacity`, `drawSea` | only one of them draws the seabed and the water |
| the stage's `onGround` | `clip` | the walls end exactly at the seabed |
| the relief's `onSampler` | `reliefSampler` | objects stand on the seabed as drawn |
| the stack's `onCut` | the stage's `cut` | the seabed can follow the cut (`keepBed: false`) |

## While it builds

A coarse version of each zone is shown until the finished one arrives, in paler colours. Turn that off with
`preview={false}`. Report the progress with `onProgress` on the stack, see [Progress](./progress.md).

Changing surfaces, outline or floor builds the zones again. Colours, opacities, cuts and peeling do not. Keep
arrays and objects you pass stable (`useMemo`), so that nothing is built without need.

If a stack is slow or heavy:

- Pass only surfaces you draw.
- Prefer one `Zone` with many layers to many zones.
- Raise `maxError` for fewer triangles.
- Set `prepareCuts={false}` if the block is never cut or peeled.

## See it

- [Zone stack](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--default),
  [outline from wellbores](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--wellbore-boundary),
  [section](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--section),
  [sea](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--sea) and
  [fence](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--fence)
- [A pipeline on the block](https://equinor.github.io/videx-3d/?path=/story/components-zones-pipeline--default)
- [A complete field model](https://equinor.github.io/videx-3d/?path=/story/examples-field-model--default)
