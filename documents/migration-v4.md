# Migrating to version 4

Most code written for version 3 works unchanged in version 4. This page lists what you have to change, what looks different, and what you
should change when you have time. For what is new, see [What's new](./whats-new.md).

## Checklist

1. [Install `its-fine`](#install-its-fine), a new peer dependency.
2. Fix [what has been removed](#removed). TypeScript points most of it out.
3. Compare your scene with before: [some defaults look different](#looks-or-behaves-differently).
4. Replace [deprecated names](#deprecated). They still work, and will be removed in a later version.

## Install its-fine

```
npm install its-fine
```

React Three Fiber 8 and 9 already bring it in, so it may be installed. It still has to be listed in your project.

## Removed

| Removed | Do this |
| --- | --- |
| `Trajectory` `lodDistance` | Remove it. The tube is simplified by how it looks on the screen. `lodPixelError` sets how closely, and 0 always draws all of it. |
| `WellboreBounds` `boundsSampleSize` | Remove it. Use `boundsTolerance` (metres) to change how exact the distance is. |
| `WellboreBoundsType.sampled` | Only if you read the generator's result: use `chain`, a simplified path. |
| `Surface` and `SurfaceMaterial` `debug` | Remove it. |
| `UtmGrid` `gridOrigin`, `originValue`, `gridScale` | Remove them. They had no effect, since the grid takes them from its `UtmArea`. |
| `createOceanBoxFromSurface` `rimSmoothing` | Remove it. |
| `SDFTest` | A test component, without a replacement. |

### If you extend the library's classes

| Changed | Do this |
| --- | --- |
| `PickingHelper.render` | Use `start`, and then `poll` each frame until it has a result. Or use the [`EventEmitter`](./events.md). |
| `AnnotationsPass` fields for reading back occlusion (`annotationsTexSize`, `annotationsRenderTarget`, `annotationsBuffer`, `annotationsMaterial`, `isBusy`) | They are internal now, in `occlusion`. |
| `isOceanMaterial`, `isOceanVolumeMaterial`, `isOceanBedMaterial` | Use `instanceof WaterMaterial`, `WaterVolumeMaterial` or `BedMaterial`. |
| `OceanVolumeMaterial.setWaveTables` | Remove the call. The waves are shared by the water's materials. |
| `UtmAreaContext` values you provide yourself | Add `frame` and `worldToArea`. |
| `OitUniforms` you create yourself | Add `oitFrontTolerance`, `oitMergeFront`, `oitTailSlices` and `oitTailSliceSpacing`. `makeOitCompatible` and `attachOitVariants` do it for you. |
| `colorRampTexture` | It is a `DataTexture`, not a `CanvasTexture`, and has more rows. If your shader counts rows, use `colorRampTexture.height`. |

## Looks or behaves differently

### Water

The `Ocean` component is now called [`Water`](./water.md), and draws its waves in a new way.

- **It is calmer.** The default `windSpeed` is 6.5 m/s, and was 10. Set `windSpeed={10}` for the same sea as before.
- **One prop sets its colour and clarity**, `optics`. The walls of a block of water look denser than before.
  `optics={{ clarity: 750 }}` is closest to the old look.
- `deepColor` and `waterOpacity` are used to choose the optics if you do not give any. `shallowColor` has no effect.
- `amplitude`, `waveCount`, `directionalSpread`, `detailStrength` and the `tonal…` props have no effect. The wind decides the waves.

```tsx
// before
<Ocean geometry={surface} windSpeed={10} deepColor="#0a2a3a" waterOpacity={0.6} />

// after
<Water geometry={surface} windSpeed={10} optics={{ color: '#0a2a3a', clarity: 25 }} />
```

### Surfaces

Holes and edges where a surface has no data are cut cleanly, where they were filled before. `cutHoles={false}` brings back the old
behaviour.

### Trajectories

Far away, a `Trajectory` is drawn with fewer triangles. It should look the same. It needs a [`WellboreBounds`](./distance.md#wellbore-bounds)
around it to do so.

### UTM zones

`getUtmZoneFromLatLng` now gives the correct zone in western Norway (32 instead of 31) and in Svalbard. Coordinates you have saved in the wrong zone
must be converted.

## Deprecated

These still work, and your editor will mark them. Each has a new name that works the same way, unless something else is noted.

### Ocean is now Water

| Old | New |
| --- | --- |
| `Ocean`, `OceanProps` | `Water`, `WaterProps` |
| `OceanMaterial`, `OceanVolumeMaterial`, `OceanBedMaterial` | `WaterMaterial`, `WaterVolumeMaterial`, `BedMaterial` |
| `useOceanSampler`, `createOceanSampler`, `OceanSampler` | `useWaterSampler`, `createWaterSampler`, `WaterSampler` |
| `useOceanContact`, `OceanContact` | `useWaterContact`, `WaterContact` |
| `createOceanPlane`, `createOceanBox`, `createOceanEllipseBox`, `createOceanBoxFromSurface`, `createOceanBoxFromPolygon` | the same with `Water` in place of `Ocean` |
| `seaBedColor`, `seaBedOpacity`, `seaBedDuneStrength` and the other `seaBed…` props | `bedColor`, `bedOpacity`, `bedDuneStrength` and so on |
| `seaBedWaterTint` | none: it has no effect |
| `bodyFogDensity` | `optics` with a `clarity` |

### Contour lines on a surface

Six props have become one, `contours`:

```tsx
// before
<Surface meta={meta} showContours contoursInterval={50} contoursThickness={1} />

// after
<Surface meta={meta} contours={{ interval: 50, thickness: 1, major: 0 }} />
```

| Old | In `contours` |
| --- | --- |
| `showContours` | `contours` itself |
| `contoursInterval`, `contoursThickness`, `contoursColor` | `interval`, `thickness`, `color` |
| `contoursColorMode`, `contoursColorModeFactor` | `colorMode`, `factor` |

`major: 0` keeps all the lines equally thick, as before.

### Colour ramps

| Old | New |
| --- | --- |
| `colorRamps`, `colorRampInterpolators` | `builtInColorRamps` |
| `createColorRamps`, `RampFunction` | a `ColorRamp` object, with `registerColorRamp` if you want to use it by name |

Numbers still work as `colorRamp` on a `Surface`, and mean the same ramps.

### Trajectories

`TubeTrajectory` is replaced by `Trajectory`. See [Migrating to Trajectory](./trajectory-migration.md).

### Helpers in the SDK

| Old | Use |
| --- | --- |
| `snapBoundaryToOutline` | `createClippedSurface` |
| `smoothBoundaryLoops` | `createSurfaceOutline` with `smoothing`, then `createClippedSurface` |
| `subdivideGeometry` | `refineInteriorEdges` |
| `triangulateGrid` | `triangulateGridDelaunay` |
| `elevationMapNormalsToRGBA`, `createNormalTexture` | `computeSurfaceNormalsRG`, `createPackedNormalTexture` |
| `readDepth`, `DepthReadMaterial` | the `position` in an [`EventEmitter`](./events.md) event |
| `uvMaterial` | none |

## Generators for new features

The generators you have registered keep working, under the same names. New components need new ones, which
[Generators](./generators.md#which-generators-you-need) lists.
