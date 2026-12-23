# Georeferencing

Your wells and surfaces are given in map coordinates, such as UTM. Maps from others are in longitude and latitude. A 3D scene has its own
coordinates, x, y and z. This page explains how the library connects them.

If you want to follow an example from start to end, go to the [tutorial](./field-tutorial.md).

## Three kinds of coordinates

| | In | Used by |
| --- | --- | --- |
| **Map coordinates** | easting and northing, in metres | wellbores, surfaces, seismic |
| **Longitude and latitude** | degrees (WGS84) | GeoJSON, elevation data, ship positions |
| **Scene coordinates** | metres: X east, Y up, Z south | what is drawn, and the camera |

Scene coordinates are map coordinates measured from a point you choose, the **origin**. Choose one in the middle of your field. Graphics
cards are not precise with large numbers, and an easting of 435 000 is too large.

## Field data: `UtmArea`

`<UtmArea>` holds your field's data. `<UtmPosition>` inside it places something by easting and northing:

```tsx
import { UtmArea, UtmPosition } from '@equinor/videx-3d';

export const Field = () => (
  <UtmArea origin={[435050, 6478550]} utmZone="31N">
    <UtmPosition easting={435200} northing={6478900}>
      <mesh>
        <sphereGeometry args={[50]} />
        <meshStandardMaterial color="tomato" />
      </mesh>
    </UtmPosition>
  </UtmArea>
);
```

`<Wgs84Position long={1.89} lat={58.44}>` does the same by longitude and latitude. Both take an `altitude`, in metres over the sea.

This is enough for a scene with only field data.

### The datum

The same coordinates mean different places in different datums, some 200 metres apart in the North Sea. `UtmArea` assumes **ED50**, which much
of the older data there is in. Say so if yours is not:

```tsx
<UtmArea origin={[435050, 6478550]} utmZone="31N" datum="WGS84">
```

`datum` is `'ED50'`, `'WGS84'`, `'ETRS89'`, or the parameters of a shift of your own. For another map projection than UTM, give its
proj4 definition as `utmProjectionDef`.

### Converting coordinates

Inside a `UtmArea`, `useContext(UtmAreaContext)` has functions such as `utmToArea`, `areaToUtm` and `worldToUtm`. Outside React, use a `CRS`:

```ts
import { CRS, getProjectionDefFromUtmZone } from '@equinor/videx-3d/sdk';

export const crs = new CRS(
  getProjectionDefFromUtmZone('31N', 'ED50'),
  [435050, 6478550],
  'utm',
);

export const platform = crs.utmToWorld(435200, 6478900, 0); // scene coordinates
export const where = crs.worldToWgs84(1000, 0, -500); // longitude and latitude
```

Give the same one to the area, `<UtmArea crsInstance={crs}>`, so that they always agree.

## The surroundings: `World`

To put your field on the Earth, with sky, sea, land and maps around it, wrap everything in a `<World>`. It takes a **frame**, which says where
the scene lies:

```tsx
import { UtmArea, World } from '@equinor/videx-3d';
import {
  CRS,
  geoFrameFromCrs,
  getProjectionDefFromUtmZone,
} from '@equinor/videx-3d/sdk';
import type { ReactNode } from 'react';

const crs = new CRS(
  getProjectionDefFromUtmZone('31N'),
  [435050, 6478550],
  'utm',
);
const frame = geoFrameFromCrs(crs);

export const Place = ({ children }: { children: ReactNode }) => (
  <World frame={frame} boundary={[-8000, -8000, 8000, 8000]}>
    <UtmArea crsInstance={crs}>{children}</UtmArea>
  </World>
);
```

If you have no map coordinates, `geoFrameAt(longitude, latitude)` makes a frame around a place.

Everything inside reads the frame from the `World`:

- the [`Scenery`](./scenery.md) knows where the sun is
- the [relief](./relief.md) knows which land and seabed to draw
- the [geographic layers](./layers.md) and the [maps](./minimap.md) know where they are

`boundary` is the area of your field, in scene X and Z: a box, a turned box, a circle or a polygon, as for a
[`SceneryStage`](./scenery.md#data-in-the-water).

### Flat field, round Earth

Over the `boundary` the world is flat, and your data stays exactly where it is. Outside it the sea and the land follow the curve of the Earth, so
that coasts and mountains are where they should be on the horizon. `globe={false}` makes it all flat.

### Placing things outside the field

In the `World` itself, outside any `UtmArea`, `Wgs84Position` stands its children upright on the globe, at any distance. `UtmPosition` does too, if you
give it a `projection`:

```tsx
<World frame={frame}>
  <Wgs84Position long={2.53} lat={58.62}>
    <Platform />
  </Wgs84Position>
</World>
```

Inside a `UtmArea` the same components are flat, as the field is. That is right within the field, but 200 km away they would be 3 km above the
sea.

## Several fields

Give each field its own `UtmArea` with its own `crsInstance` or `frame`, and a `boundary`. They can be in different UTM zones; each is placed where it
belongs.

One of them is the one the scene is built around: the one whose `frame` you give the `World`. Data is most exact there. To let that follow the camera,
use `useTargetAnchor`:

```tsx
import { useTargetAnchor, UtmArea, World } from '@equinor/videx-3d';
import type { Boundary, GeoFrame } from '@equinor/videx-3d/sdk';
import type { ReactNode } from 'react';

type FieldInfo = {
  id: string;
  frame: GeoFrame;
  boundary: Boundary;
  content: ReactNode;
};

export const Fields = ({ fields }: { fields: FieldInfo[] }) => {
  const anchor = useTargetAnchor({ fields, initial: fields[0].id });
  return (
    <World
      frame={anchor.frame}
      boundary={anchor.boundary}
      onFrameChange={anchor.onFrameChange}
    >
      {fields.map(field => (
        <UtmArea
          key={field.id}
          id={field.id}
          frame={field.frame}
          boundary={field.boundary}
        >
          {field.content}
        </UtmArea>
      ))}
    </World>
  );
};
```

It changes field when the camera comes to rest over another one, without anything moving on the screen. To change it yourself, give the `World` another
`frame`, and move the camera along in `onFrameChange` with `carryCamera`.

## Far from the field

- **Height is not Y.** The sea curves away, so 200 km out sea level is at about Y = −3000. `useWorld()` gives you the `globe`:
  `globe.altitude(point)` is the height over the sea, and `globe.place(x, z, height, target)` finds a point at a height.
- **The far plane** of the camera must reach what you want to see. Use a logarithmic depth buffer, see
  [Architecture](./architecture.md#large-and-small-at-once).
- **The horizon** tilts, since "up" is another direction there. `useLevelHorizon()` keeps it level.
- **Orbit controls** turn around a point. When you zoom far out, that point can end up deep in the Earth, and the camera feels stuck. Limit how far the
  user can zoom out (`maxDistance`), or use [Camera navigation](./camera-navigation.md), which has keys for going to the whole Earth and back.
- Something long, such as a pipeline mesh of your own, can be bent to the globe with `applyGlobe`. The
  [own meshes story](https://equinor.github.io/videx-3d/?path=/story/sdk-own-meshes-in-a-scenery--long-route) shows it.

## Common mistakes

- **Everything is 200 metres off**: the wrong [datum](#the-datum).
- **The relief and the field do not match**: the `World` and the `UtmArea` have different origins. Make the frame from the same `CRS`.
- **A platform hovers over the sea far away**: it is inside the `UtmArea`. Move it out into the `World`.
- **Points flicker or shake**: the coordinates are too large. Choose an origin near your data.
- **A field in another UTM zone is a little turned**: do not convert its coordinates to your zone. Give it a `UtmArea` of its own.

## See it

- [World](https://equinor.github.io/videx-3d/?path=/story/components-georeferencing-world--default) and
  [several fields](https://equinor.github.io/videx-3d/?path=/story/components-georeferencing-world--fields)
- [UtmArea](https://equinor.github.io/videx-3d/?path=/story/components-georeferencing-utmarea--default)
