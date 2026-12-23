# Documentation

videx-3d is a library of React components for showing subsurface data in 3D: wellbores, surfaces, and the ground, sea and land around them.

[Storybook](https://equinor.github.io/videx-3d/) shows every component, and the [API documentation](https://equinor.github.io/videx-3d/docs/)
lists every option. The pages here explain how to use them.

## Start here

- [Getting started](./getting-started.md): set up a project and draw something
- [Tutorial: a field on the Earth](./field-tutorial.md): a scene with a well, sea, land and a map, step by step
- [Architecture](./architecture.md): how the parts fit together
- [Data](./data.md): connect your own data
- [Generators](./generators.md): the functions that build what is drawn, and how to run them in web workers

### Upgrading from version 3

- [What's new in version 4](./whats-new.md)
- [Migrating to version 4](./migration-v4.md)
- [Migrating to `Trajectory`](./trajectory-migration.md)

## Wellbores and the subsurface

- [Wellbores](./wellbores.md): put a wellbore together from its parts
- [Trajectory](./trajectory.md): the path of a well
- [Casings](./casings.md): casings that can be cut open
- [Surfaces](./surfaces.md): depth surfaces, colour ramps and contour lines
- [Zones](./zones.md): solid volumes between surfaces, sections and contacts
- [Wellbore fence](./fence.md): cut the subsurface open along a well

## The surroundings

- [Georeferencing](./georeferencing.md): place your data on the Earth
- [Scenery](./scenery.md): sky, sun, light, and an endless sea
- [Weather](./weather.md): wind, swell, haze and clouds from one place
- [Clouds](./clouds.md): 3D clouds
- [Water](./water.md): waves, the look of water, and floating objects
- [Relief](./relief.md): land and seabed from elevation data

## Data from maps

- [Geographic layers](./layers.md): areas, lines, points, names and ships
- [Heat maps](./heat-maps.md): values as colours
- [GeoMap](./geo-map.md): a 2D map
- [Minimap](./minimap.md): a small map that follows the camera

## Text

- [Annotations](./annotations.md): labels with your own content, tied to a point
- [Labels](./labels.md): text painted into the scene

## Interaction and user interface

- [Camera navigation](./camera-navigation.md): keys and mouse
- [Moving the camera from code](./camera.md)
- [Pointer events and highlighting](./events.md)
- [Overlay](./overlay.md): panels and buttons over the 3D view
- [Progress](./progress.md): show how loading goes

## Performance and rendering

- [Detail by distance](./distance.md): show details only up close
- [See-through objects](./oit-guide.md): a rendering pipeline that gets the order right
- [Companion worker](./companion.md): keep the main thread free while the camera moves
