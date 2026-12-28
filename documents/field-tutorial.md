# Tutorial: a field on the Earth

In this tutorial you build a scene with a wellbore, the sea and the sky around it, land and seabed from elevation data, areas from a GeoJSON file,
and a minimap. Each step adds one thing, and you can stop at any of them. The [finished code](#the-finished-scene) is at the end.

You need a React app with a `<Canvas>`. If you do not have one, begin with [Getting started](./getting-started.md).

## 1. The data

The scene asks for its data through a store. This one has a wellbore, and a small piece of made-up land and seabed in memory. Yours will fetch real
data; see [Data](./data.md).

```ts
// store.ts
import {
  functionRelief,
  type Store,
} from '@equinor/videx-3d/sdk';

// East, depth, north and measured depth for each station.
const path = new Float32Array([
  0, -30, 0, -30, 0, 1000, 0, 1000, 300, 2000, 200, 2070, 1200, 2700, 700, 3300,
]);

// Heights in metres: a seabed that rises to land in the east.
const world = functionRelief(
  {
    id: 'world',
    name: 'Made-up coast',
    crs: 'EPSG:4326',
    grid: { origin: [1, 58], cell: [0.01, 0.01], size: [301, 151] },
  },
  (longitude, latitude) =>
    -150 + 75 * (longitude - 1) + 20 * Math.sin(latitude * 20),
);

export const store: Store = {
  async get<T>(dataType: string, key: string | number, args?: any) {
    if (dataType === 'position-logs') return path.slice() as T;
    if (key === world.meta.id && dataType === 'relief-meta')
      return world.meta as T;
    if (key === world.meta.id && dataType === 'relief-values')
      return world.window(args) as T;
    return null;
  },
  async all() {
    return null;
  },
  async query() {
    return [];
  },
  async set() {
    return false;
  },
};
```

## 2. The generators

Generators turn the data into something that can be drawn. Add those for the components in this scene:

```ts
// registry.ts
import {
  dataTile,
  dataTileMeshes,
  trajectory,
  vectorCells,
  wellboreBounds,
} from '@equinor/videx-3d';
import {
  calculateWellboreBounds,
  generateDataTile,
  generateDataTileMeshes,
  generateTrajectory,
  generateVectorCells,
} from '@equinor/videx-3d/generators';
import { GeneratorRegistry } from '@equinor/videx-3d/sdk';

export const registry = new GeneratorRegistry();
registry.add(trajectory, generateTrajectory);
registry.add(wellboreBounds, calculateWellboreBounds);
registry.add(dataTile, generateDataTile);
registry.add(dataTileMeshes, generateDataTileMeshes);
registry.add(vectorCells, generateVectorCells);
```

Here they run on the main thread. In a real application, run them [in a web worker](./generators.md#in-a-web-worker).

## 3. A wellbore

The field's map is UTM zone 31N, and the scene's origin a point in the middle of the field. The `UtmArea` places the wellbore by its wellhead.

```tsx
<Canvas
  gl={{ logarithmicDepthBuffer: true }}
  camera={{ position: [6000, 2500, 6000], near: 0.1, far: 3000000 }}
>
  <CameraControls makeDefault />
  <DataProvider store={store}>
    <GeneratorsProvider registry={registry}>
      <UtmArea crsInstance={crs}>
        <UtmPosition easting={435050} northing={6478550}>
          <Wellbore id="well-1">
            <WellboreBounds id="well-1">
              <Trajectory color="tomato" radius={5} />
            </WellboreBounds>
          </Wellbore>
        </UtmPosition>
      </UtmArea>
    </GeneratorsProvider>
  </DataProvider>
</Canvas>
```

You should see a red line. The camera reaches far, and the depth buffer is logarithmic, since the scene will soon be large.

Read more: [Wellbores](./wellbores.md), [Georeferencing](./georeferencing.md).

## 4. Sky and sea

Wrap the scene in a `World`, which says where on the Earth it is. Then add a `Scenery` with a sea:

```tsx
<World frame={frame} boundary={[-5000, -5000, 5000, 5000]}>
  <Scenery observer={{ date: new Date('2024-06-10T10:00:00Z') }}>
    <ScenerySea depth={100} optics={{ clarity: 300 }} />
    <SceneryStage />
  </Scenery>
  <UtmArea crsInstance={crs}>{/* the wellbore */}</UtmArea>
</World>
```

- `observer` puts the sun where it was at that time.
- `SceneryStage` makes the water lie in front of what is below it.
- `clarity` is how far one sees through the water, in metres. The default is the North Sea's 15, which hides most of what is below it.
- It can take 10 to 20 seconds before the sky appears. [Progress](./progress.md) shows how far the loading has come.

Read more: [Scenery](./scenery.md), [Water](./water.md).

## 5. Land and seabed

Add a `GeoRelief` in the `World`, beside the `Scenery`:

```tsx
<GeoRelief
  layers={relief}
  color={{ ramp: 'terrain', seabed: { ramp: 'bathymetry' } }}
  fieldOpacity={0.5}
/>
```

`fieldOpacity` makes the seabed see-through over your field. With the clear water above it, the wellbore shows. Zoom out to see the coast in the east.

Read more: [Relief](./relief.md).

## 6. Areas from GeoJSON

Any GeoJSON in longitude and latitude can be drawn on top:

```tsx
<GeoPolygons data={areas} style={{ fill: '#2fbf4a', fillOpacity: 0.3 }} />
<GeoLabels data={areas} text={area => area.properties.name} />
```

Read more: [Geographic layers](./layers.md).

## 7. A minimap

An `Overlay` holds HTML over the 3D view. Put a minimap in its corner, with the same areas on it:

```tsx
<Overlay>
  <Minimap anchor="bottom-right" layers={relief}>
    <GeoMapPolygons data={areas} style={{ fill: '#2fbf4a', fillOpacity: 0.3 }} />
    <GeoMapCameraMarker />
  </Minimap>
</Overlay>
```

Drag the arrow on the map to move the camera.

Read more: [Minimap](./minimap.md), [Overlay](./overlay.md).

## 8. See-through objects in the right order

The seabed and the water are both see-through. For them to overlap correctly, draw the scene with an `OITRenderPass`, as in
[See-through objects](./oit-guide.md#turning-it-on). Add its `<Pipeline />` at the end of the `Canvas`.

## The finished scene

```tsx
// FieldView.tsx
import {
  DataProvider,
  GeneratorsProvider,
  GeoLabels,
  GeoMapCameraMarker,
  GeoMapPolygons,
  GeoPolygons,
  GeoRelief,
  Minimap,
  OITRenderPass,
  OutputPass,
  Overlay,
  RenderingPipeline,
  Scenery,
  ScenerySea,
  SceneryStage,
  Trajectory,
  UtmArea,
  UtmPosition,
  Wellbore,
  WellboreBounds,
  World,
} from '@equinor/videx-3d';
import {
  CRS,
  type GeoJsonFeatureCollection,
  geoFrameFromCrs,
  getProjectionDefFromUtmZone,
} from '@equinor/videx-3d/sdk';
import { CameraControls } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import type { PerspectiveCamera } from 'three';
import { registry } from './registry';
import { store } from './store';

const crs = new CRS(
  getProjectionDefFromUtmZone('31N'),
  [435050, 6478550],
  'utm',
);
const frame = geoFrameFromCrs(crs);
const observer = { date: new Date('2024-06-10T10:00:00Z') };
const relief = [{ id: 'world' }];
const areaStyle = { fill: '#2fbf4a', fillOpacity: 0.3 };

const areas: GeoJsonFeatureCollection<{ name: string }> = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'My licence' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [1.95, 58.4],
            [2.15, 58.4],
            [2.15, 58.5],
            [1.95, 58.5],
            [1.95, 58.4],
          ],
        ],
      },
    },
  ],
};

const Pipeline = () => {
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const passes = useMemo(
    () => [new OITRenderPass(scene, camera), new OutputPass()],
    [scene, camera],
  );
  return <RenderingPipeline passes={passes} />;
};

export const FieldView = () => (
  <div style={{ position: 'relative', width: '100vw', height: '100vh' }}>
    <Canvas
      gl={{ logarithmicDepthBuffer: true }}
      camera={{ position: [6000, 2500, 6000], near: 0.1, far: 3000000 }}
    >
      <CameraControls makeDefault />
      <DataProvider store={store}>
        <GeneratorsProvider registry={registry}>
          <World frame={frame} boundary={[-5000, -5000, 5000, 5000]}>
            <Scenery observer={observer}>
              <ScenerySea depth={100} optics={{ clarity: 300 }} />
              <SceneryStage />
            </Scenery>
            <GeoRelief
              layers={relief}
              color={{ ramp: 'terrain', seabed: { ramp: 'bathymetry' } }}
              fieldOpacity={0.5}
            />
            <UtmArea crsInstance={crs}>
              <UtmPosition easting={435050} northing={6478550}>
                <Wellbore id="well-1">
                  <WellboreBounds id="well-1">
                    <Trajectory color="tomato" radius={5} />
                  </WellboreBounds>
                </Wellbore>
              </UtmPosition>
            </UtmArea>
            <GeoPolygons data={areas} style={areaStyle} />
            <GeoLabels data={areas} text={area => area.properties.name} />
            <Overlay>
              <Minimap anchor="bottom-right" layers={relief}>
                <GeoMapPolygons data={areas} style={areaStyle} />
                <GeoMapCameraMarker />
              </Minimap>
            </Overlay>
          </World>
        </GeneratorsProvider>
      </DataProvider>
      <Pipeline />
    </Canvas>
  </div>
);
```

## Where to go next

- Show how loading goes: [Progress](./progress.md)
- Fill the volume between your surfaces: [Zones](./zones.md)
- React to the pointer: [Pointer events](./events.md)
- Clouds and wind: [Weather](./weather.md)
- Move the camera with keys: [Camera navigation](./camera-navigation.md)
- A complete example: [Field model with Scenery](https://equinor.github.io/videx-3d/?path=/story/examples-field-model--with-scenery)
