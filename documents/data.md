# Data

The library reads your data through a **store** that you write. Components and [generators](./generators.md) ask it for data sets
by name, and you turn the answers from your own API into the types listed here.

## The store

A store has four methods. Most of the library uses only `get`, which asks for one record of a data set by its key:

```ts
import { reliefWindow, type ReliefData, type Store } from '@equinor/videx-3d/sdk';

const api = 'https://example.com/api';
const reliefs = new Map<string, ReliefData>();

export class FieldStore implements Store {
  async get<T>(dataType: string, key: string | number, args?: any) {
    switch (dataType) {
      case 'wellbore-headers':
        return (await this.json(`${api}/wellbores/${key}`)) as T;
      case 'position-logs': {
        const stations: number[] = await this.json(`${api}/wellbores/${key}/path`);
        return new Float32Array(stations) as T;
      }
      case 'relief-meta':
        return (reliefs.get(String(key))?.meta ?? null) as T | null;
      case 'relief-values': {
        const relief = reliefs.get(String(key));
        return (relief ? reliefWindow(relief, args) : null) as T | null;
      }
      default:
        return null;
    }
  }

  async all<T>(dataType: string) {
    return dataType === 'wellbore-headers'
      ? ((await this.json(`${api}/wellbores`)) as T[])
      : null;
  }

  async query<T>() {
    return [] as T[];
  }

  async set() {
    return false;
  }

  private async json(url: string) {
    const response = await fetch(url);
    return response.ok ? response.json() : null;
  }
}
```

- Return `null` for data you do not have. The component then draws nothing.
- Several components often ask for the same record. Keep what you have fetched, or use `DataLoader` from the SDK, which fetches each
  record once.
- Return a **copy** of a `Float32Array` you keep. Arrays are moved to the web worker that asked, and yours would become empty.

## Making it available

Give the store to a `DataProvider`, around everything that needs data:

```tsx
import { DataProvider } from '@equinor/videx-3d';
import type { Store } from '@equinor/videx-3d/sdk';
import type { ReactNode } from 'react';

type Props = { store: Store; children: ReactNode };

export const Data = ({ store, children }: Props) => (
  <DataProvider store={store}>{children}</DataProvider>
);
```

Create the store once, outside your component or with `useMemo`. It can also run in a web worker of its own: see
[Getting started](./getting-started.md#use-web-workers).

## Reading it in your own components

`useData()` gives you the store:

```tsx
import { useData } from '@equinor/videx-3d';
import type { WellboreHeader } from '@equinor/videx-3d/sdk';
import { useEffect, useState } from 'react';

export const useHeaders = () => {
  const store = useData();
  const [headers, setHeaders] = useState<WellboreHeader[]>([]);

  useEffect(() => {
    store
      ?.all<WellboreHeader>('wellbore-headers')
      .then(found => setHeaders(found ?? []));
  }, [store]);

  return headers;
};
```

## Conventions

- Lengths and depths are in **metres**.
- Depths are positive downwards from **mean sea level** (MSL). `md` is measured depth along the wellbore, and `tvd` is vertical depth.
- Eastings and northings are in the coordinate system of your [`UtmArea`](./georeferencing.md).

## Data sets

You only need those the components you use ask for. The [generators page](./generators.md#which-generators-you-need) lists them for each
component. All types are exported from `@equinor/videx-3d/sdk`.

### Wellbores

The key is the wellbore's id.

| Name | Type | Contents |
| --- | --- | --- |
| `wellbore-headers` | `WellboreHeader` | name, wellhead position, depths, parent and well |
| `position-logs` | `PositionLog` | the path, see below |
| `casings` | `CasingItem[]` | top, bottom and diameters of each casing |
| `completion-tools` | `CompletionTool[]` | position, diameters and category of each tool |
| `perforations` | `PerforationInterval[]` | perforated intervals |
| `picks` | `Pick[]` | where the wellbore meets a stratigraphic boundary |
| `formations` | `Formation[]` | the interval of each formation along the wellbore |
| `wellbore-seismic-section` | `VerticalSlice` | seismic along the wellbore |
| `field-column-seismic-section` | `FieldColumnSeismicSection` | seismic along any line, for a [fence](./fence.md#seismic-on-the-cut); the line and the depths come as arguments |

A **position log** is a `Float32Array` with four numbers for each station: distance east of the wellhead, vertical depth, distance north of
the wellhead, and measured depth.

`[east0, tvd0, north0, md0, east1, tvd1, north1, md1, …]`

### Stratigraphy

| Name | Type | Contents |
| --- | --- | --- |
| `strat-columns` | `StratColumn` | a stratigraphic column: its units, with their ages, levels and colours |

### Surfaces

The key is the surface's id.

| Name | Type | Contents |
| --- | --- | --- |
| `surface-meta` | `SurfaceMeta` | name, depth range, and the grid's position and size |
| `surface-values` | `Float32Array` | the depths |

**The depths are stored upside down**: each value is `max - depth`, where `max` is the deepest depth in the `SurfaceMeta`. The deepest point is
then 0, and shallower points are positive. **−1 means no data.** The values are listed row by row, `nx * ny` in all, as in an IRAP grid.
`parseIrapbin` from the SDK reads an IRAP binary file.

Send surfaces from your server as binary data. Reading a large grid from JSON is slow.

### Relief

Elevation for a [`GeoRelief`](./relief.md) and for the [maps](./geo-map.md). The key is the id you give in `layers`.

| Name | Type | Contents |
| --- | --- | --- |
| `relief-meta` | `ReliefMeta` | the grid's position, size and map projection |
| `relief-values` | `Float32Array` | heights for a part of the grid, given by a `ReliefWindow` as arguments |

Unlike surfaces, these are ordinary heights: metres above sea level, negative for the seabed, and `NaN` for no data. The rows go from north to
south. The [relief guide](./relief.md#your-elevation-data) shows how to make them from what you have.
