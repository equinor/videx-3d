# What's new in version 4

Version 3 drew wells and surfaces. Version 4 also draws what is around them: the ground between the surfaces, the sea and the sky above, and the land
beyond. This page introduces each part with a small example, and links to where you can read more.

If you are upgrading, read [Migrating to version 4](./migration-v4.md) first. To build a scene with most of this in it, follow the
[tutorial](./field-tutorial.md).

## The subsurface as a solid block

`ZoneStack` fills the volumes between your depth surfaces. You can cut the block open with a plane or along a wellbore, show fluid contacts and
seismic on it, and shape it around a set of wells.

```tsx
<ZoneStack boundary={outline} surfaces={surfaces} carrier={{ below: 400 }}>
  <Zone
    layers={[
      { surface: top, material: '#4e79a7', fill: true },
      { surface: base, material: '#f28e2c', fill: true },
    ]}
  />
</ZoneStack>
```

[Zones](./zones.md) · [Wellbore fence](./fence.md) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-zones-zonestack--default)

## Sky, sea and weather

`Scenery` adds a sky with a sun, a moon and stars, and lights your scene from them. Add a sea, clouds, and a look from under the seabed. A `Weather`
gives the wind, the waves and the clouds from one place.

```tsx
<Weather weather={weatherPresetOf('scattered')}>
  <Scenery observer={{ date, latitude: 58.44, longitude: 1.89 }}>
    <ScenerySea depth={90} />
    <SceneryClouds />
  </Scenery>
</Weather>
```

[Scenery](./scenery.md) · [Weather](./weather.md) · [Clouds](./clouds.md) · [Water](./water.md) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-scenery-scenery--stage)

## The field on the Earth

`World` says where on the Earth your scene lies. The sea and the land then follow the Earth's curve, all the way out to space, and several fields can be in the
same scene, each in its own UTM zone.

```tsx
<World frame={geoFrameFromCrs(crs)} boundary={[-8000, -8000, 8000, 8000]}>
  <UtmArea crsInstance={crs}>{/* your field */}</UtmArea>
</World>
```

[Georeferencing](./georeferencing.md) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-georeferencing-world--default)

## Land and seabed

`GeoRelief` draws terrain from your own elevation data, from the whole world to a local survey, and loads only what is needed for the view.

```tsx
<GeoRelief layers={[{ id: 'world' }, { id: 'my-survey', feather: 500 }]} contours />
```

[Relief](./relief.md) · [See it](https://equinor.github.io/videx-3d/?path=/story/components-scenery-relief--default)

## Data from maps

Draw GeoJSON on the sea and the ground: areas, lines, points and names. Show values as heat maps, follow ships as they move, and add lines of latitude and
longitude.

```tsx
<GeoPolygons data={licences} style={{ fill: '#2fbf4a' }} drape />
<GeoLabels data={licences} text={licence => licence.properties.name} />
```

[Geographic layers](./layers.md) · [Heat maps](./heat-maps.md) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-geo-layers-geolayers--discoveries)

## Maps and panels over the view

`Overlay` holds HTML over the 3D view: panels the user can resize and close, buttons, and a `Minimap` that follows the camera. `GeoMap` is the same map in full
size, which also works on a page without a 3D view.

```tsx
<Overlay>
  <Minimap anchor="bottom-right" layers={relief}>
    <GeoMapCameraMarker />
  </Minimap>
</Overlay>
```

[Overlay](./overlay.md) · [Minimap](./minimap.md) · [GeoMap](./geo-map.md) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-html-overlay--default)

## Moving around

`CameraNavigation` adds keys to fly through the scene, go to a point, keep views on number keys, and jump out to the whole Earth. `CameraManager` can now fly to a
view by pulling back first.

[Camera navigation](./camera-navigation.md) · [Moving the camera from code](./camera.md)

## Text in the scene

`LabelLayer` paints text onto surfaces and lines, thousands at a time. Contour lines can write their own depth along themselves.

```tsx
<Surface meta={meta} contours={{ interval: 25, labels: true }} />
```

[Labels](./labels.md) · [Surfaces](./surfaces.md#contour-lines) ·
[See it](https://equinor.github.io/videx-3d/?path=/story/components-labels-labels--default)

## Loading

`ProgressPopup` shows how far zones, sky and relief have come. A companion worker moves work that follows the camera away from the main thread, and generators can run in
several workers.

[Progress](./progress.md) · [Companion worker](./companion.md) · [Generators](./generators.md#several-workers)

## Better than before

- **Water** has waves from a real sea model, reflects the sky and dies out toward the shore. Equipment in it can be tinted by its own depth.
  [Water](./water.md)
- **See-through objects** are faster to draw, and can be more exact with many layers. [See-through objects](./oit-guide.md)
- **Pointer events** no longer hold up the picture, and tell which mouse button was used. [Pointer events](./events.md)
- **Trajectories** are much lighter in a view with many wells. [Trajectory](./trajectory.md)
- **Surfaces** have fine detail up close, and ramps made for heights. [Surfaces](./surfaces.md)
- **The SDK** has many more helpers, sorted by what you want to do in its
  [overview](https://equinor.github.io/videx-3d/?path=/docs/sdk-overview--docs).
