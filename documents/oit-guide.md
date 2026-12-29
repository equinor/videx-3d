# See-through objects

When several see-through objects overlap, a 3D engine normally draws them from back to front, one object at a time. That
fails when they cross or enclose each other: a surface disappears behind another, or a casing hides the well inside it.

The library can instead work out the order for every pixel. This is called order-independent transparency, or OIT. Use it
when you have see-through [surfaces](./surfaces.md), [zones](./zones.md), [water](./water.md) or
[casings](./casings.md) together. Without it everything still works, with the usual limits.

## Turning it on

Draw the scene with a rendering pipeline that starts with an `OITRenderPass`:

```tsx
import {
  OITRenderPass,
  OutputPass,
  RenderingPipeline,
} from '@equinor/videx-3d';
import { useThree } from '@react-three/fiber';
import { useMemo } from 'react';
import type { PerspectiveCamera } from 'three';

export const Pipeline = () => {
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const passes = useMemo(
    () => [new OITRenderPass(scene, camera), new OutputPass()],
    [scene, camera],
  );
  return <RenderingPipeline passes={passes} />;
};
```

Put `<Pipeline />` inside your `<Canvas>`. It takes over the drawing of the scene. Passes run in the order you give them:

1. `OITRenderPass` draws the scene.
2. Passes of your own, or an [`AnnotationsPass`](./annotations.md#with-your-own-rendering).
3. `OutputPass` puts the result on the screen, with tone mapping.

If all you have is opaque, use `RenderPass` in place of `OITRenderPass`.

## Which components take part

| | |
| --- | --- |
| Drawn in the right order | `Surface`, `Zone`, `Water`, the sea of a `Scenery`, `Trajectory`, `BasicTrajectory`, `Casings`, `CompletionTools`, `WellboreFormationColumn`, `WellboreSeismicSection`, `Perimeter`, `Grid`, `BoxGrid`, `Particles`, `SubsurfaceParticles` |
| Glow, drawn before the see-through objects | `Perforations`, `Highlighter` |
| Drawn on top | `CameraTargetMarker`, and [geographic layers](./layers.md#in-a-sea) with `water="clear"` |
| Not prepared | `PositionMarkers`, `WellboreRibbon` |

## Your own materials

A see-through material must be prepared. **If it is not, it is drawn as if it were solid, and hides the see-through objects
behind it.**

```tsx
import { makeOitCompatible } from '@equinor/videx-3d';
import { useMemo } from 'react';
import { MeshStandardMaterial } from 'three';

export const Glass = () => {
  const material = useMemo(
    () =>
      makeOitCompatible(
        new MeshStandardMaterial({
          color: '#6aa9ff',
          transparent: true,
          opacity: 0.4,
        }),
        { syncProperties: ['color'] },
      ),
    [],
  );
  return (
    <mesh material={material}>
      <sphereGeometry args={[100]} />
    </mesh>
  );
};
```

It works for the materials of three.js and for your own `ShaderMaterial`. For a material written in JSX, put
`<OitMaterial />` beside it:

```tsx
<mesh>
  <boxGeometry />
  <meshStandardMaterial transparent opacity={0.5} />
  <OitMaterial />
</mesh>
```

### Changing a material later

- **Three.js materials**: changes to `opacity` always show. List other values you change in `syncProperties`, such as
  `['color', 'metalness']`. Textures cannot be listed.
- **`ShaderMaterial`**: everything you change through its uniforms shows. Name the uniform for its opacity `opacity`, or
  keep `material.opacity` equal to it, since that is how the pass knows the material is see-through.

### Dust, haze and other faint things

The nearest see-through object in each pixel is drawn exactly, and those behind it are blended together. A faint speck
in front of a surface would take that place, and the surface would change look around it. Give such a material
`blendOnly`:

```ts
makeOitCompatible(material, { blendOnly: true });
```

It never counts as the nearest then, and is cheaper to draw. `Particles` and `SubsurfaceParticles` do this themselves.

### Deciding how an object is drawn

Put an object on one of these layers, together with layer 0:

```tsx
import { createLayers, LAYERS } from '@equinor/videx-3d';

const onTop = createLayers(0, LAYERS.OVERLAY);

<mesh layers={onTop}>{/* … */}</mesh>;
```

| Layer | Effect |
| --- | --- |
| `LAYERS.OVERLAY` | on top of everything |
| `LAYERS.EMISSIVE` | as a glow, behind the see-through objects in front of it |
| `LAYERS.FORCE_OPAQUE` | as a solid object |
| `LAYERS.OIT_EXCLUDED` | with the solid objects, its material unchanged |

## Smooth edges

The pass smooths edges itself. Set `antialias` on it:

```ts
const pass = new OITRenderPass(scene, camera);
pass.antialias = 'temporal-smaa';
```

| Mode | |
| --- | --- |
| `'taa'` | the default: smooth while the view is still and while it moves |
| `'temporal'` | very smooth while the view is still, not smoothed while it moves |
| `'smaa'` | smooths every frame by itself; thin lines may break up |
| `'temporal-smaa'` | `'temporal'` while still, `'smaa'` while moving |
| `'fxaa'` | the cheapest, and softer |
| `'none'` | off |

Do not use multisampling (`samples` on the pipeline) with an `OITRenderPass`. It leaves a coloured line along the edges
behind see-through objects. For the best quality at a high cost, use `supersample={2}` on the pipeline.

For a pipeline with a plain `RenderPass`, add an `FXAAPass` before the `OutputPass`.

## Colours

Tone mapping is applied once, by the `OutputPass`, to the whole picture. Set it as usual on the renderer. Set
`toneMapped={false}` on standard materials of your own, or they are tone mapped twice and look dull.

## Fine-tuning

All are fields on the pass. The defaults are right for most scenes.

- **`tailSlices`**: 2 or 3 gives better colours when many see-through layers are behind each other, at some cost.
- **`occlusionDepthStamp`**: lets nearly solid see-through surfaces hide the [annotations](./annotations.md) behind them.
- **`emitterDepthStamp`**: keeps perforation jets clear in front of see-through surfaces.
- **`stats`**: how many objects were drawn as solid and as see-through. Check it if something looks wrong.
- **`profile`**: measures the time on the GPU, in `timings`.

## If something looks wrong

- **An object hides what is behind it**: its material is not prepared, see [Your own materials](#your-own-materials).
- **An opaque child of a see-through mesh is missing**: place it beside the mesh instead of inside it.
- **It is slow**: every see-through object is drawn twice. Make objects solid (`opacity={1}`) where you can, and draw fewer
  triangles, for example with a higher `maxError` on surfaces.
- **The nearest see-through object looks right, those behind look blended together**: only the nearest is exact. Try
  `tailSlices`.

## See it

- [The pipeline with see-through objects](https://equinor.github.io/videx-3d/?path=/story/examples-oit-rendering-pipeline--default)
