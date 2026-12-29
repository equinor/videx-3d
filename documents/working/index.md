# Working documents

Notes for those who work on the library itself: how the larger parts are built and why, what was
measured, and designs not built yet. They are written as the work was done, so they hold dates,
rejected ideas and names that have changed since. To use the library, read the
[guides](../index.md) instead.

The guides never link here.

## How it is built

The technical reference behind a guide of the same name:

- [Scenery](./scenery.md)
- [Clouds and weather](./clouds.md)
- [Water](./water.md) and [the sea's waves](./water-waves.md)
- [Relief](./relief.md)
- [Geographic layers](./layers.md) and [heat maps](./heat-maps.md)
- [Labels](./labels.md)
- [GeoMap](./geo-map.md)
- [Camera](./camera.md), with the camera site and its probes
- [Progress](./progress.md) and [the companion worker](./companion.md)

The rest:

- [The zone stack](./zone-stack/index.md): the current description, in nine parts, with
  [a naming review](./zone-stack/naming-review.md) and
  [open performance work](./zone-stack/performance-pass.md)
- [Tiles](./tiles.md): the relief's data tiles, and what reads them
- [World](./world.md): the globe, frames, and more than one field
- [Wellbore fence](./fence-curves.md): how the fence's curve is worked out
- [Order-independent transparency](./oit-report.md): the technique, and
  [which components use it](./oit-component-status.md), and
  [a reference with what was measured](./oit-reference.md)
- [Depth buffers](./depth-buffers.md): code that works with depth by hand
- [Procedural normals](./procedural-normal.md): the shader library behind fine surface detail
- [Particles](./particles.md): dust in the subsurface, and the field behind it
- [Wind](./wind.md): a wind field the weather owns, being built

## Design logs

- [Zones](./zones.md): decisions in the order they were taken, some since replaced
- [Tiles redesign](./tiles-redesign.md)
- [Polyline artifacts](./polyline-artifacts.md): a catalogue of defects in lines

## Open problems

- [How objects look in the water](./water-objects.md): what is wanted, and how it works today

## Not built

- [A simple Earth instead of the Scenery](./basic-globe-outline.md)
- [Subsurface data and models on the Earth](./geo-subsurface.md)
- [Seamless zoom between a GeoMap and the 3D view](./map-3d-handoff.md)
- [Carving solids out of a zone stack](./column-carving.md)

## Conventions

- [Linting](../linting.md): the rules in use, and the reason for each exception
