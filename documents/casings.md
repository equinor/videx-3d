# Casings

`<Casings>` draws the casing strings of a wellbore, one inside the other. You can cut them open to see what is inside, make them see-through, or show them as a clean
diagram.

They must be inside a [`Wellbore`](./wellbores.md), and need the `casings` [generator](./generators.md).

```tsx
<Wellbore id={wellbore.id}>
  <Casings sizeMultiplier={5} />
</Wellbore>
```

Real casings are thin seen in a whole well. `sizeMultiplier` draws them wider than they are.

## Cutting them open

| Prop | Meaning |
| -- | -- |
| `sliceAngle` | The size of the opening, in radians: `0` is closed, `Math.PI` is half. |
| `autoSlicePosition` | Keeps the opening turned to the camera. |
| `sliceOffset` | Turns the opening another way, in radians. |

Or set `opacity` below 1 to see through them. Use [order-independent transparency](./oit-guide.md) for that.

## Materials

Each casing has three kinds of faces, which you can colour separately:

- **`primary`**: the outside
- **`inner`**: the inside
- **`slice`**: the faces of the cut

`materialOptions` is a function that gets a casing and returns the options for its faces. They are the usual ones of a `MeshStandardMaterial`, such as `color`,
`roughness` and `metalness`, together with the [`effects`](#effects).

> Define the function outside your component, or with `useCallback`. If it is new on every render, all the materials are made again each time.

The default is exported as `defaultMaterialOptions`: dark outside, light blue inside.

## Effects

`effects` adds detail to the surface. Set it on the component, or on a face in `materialOptions`. An effect whose `strength` is 0 is off, and costs nothing.

| Effect | What it does | Key fields (defaults) |
| -- | -- | -- |
| `silhouette` | Darkens the outline, so that casings inside each other are easy to tell apart. | `strength` (0), `power` (3; higher is nearer the edge) |
| `edgeShading` | A dark band at the top and bottom of each casing. | `strength` (0), `width` (0.2 m) |
| `weathering` | Wear and rust. | `strength` (0), `scale` (1.5 per metre), `resistance` (1; how much of it a face takes) |
| `sectionVariation` | Makes casings look differently worn. | a number (0) |
| `granular` | Small bumps. | `strength` (0), `frequency` (2), `octaves` (3), `anisotropy` (0) |
| `brushed` | Fine lines in one direction, as on brushed metal. | `strength` (0), `frequency` (2), `octaves` (3), `angle` (0), `sharpness` (0.5), `uniformity` (0) |
| `scratches` | A few thin scratches that catch the light. | `strength` (0), `frequency` (10), `angle` (0), `density` (0.4), `length` (0.6), `wander` (1), `width` (0.15) |
| `detailQuality` | How much detail to calculate, from 0 to 1. Lower it for a slow GPU. | a number (0.6) |

The default, exported as `defaultCasingEffects`, has a little of the first four.

## As a diagram

`schematic` draws the casings in flat colours without light or texture, always cut in half toward the camera. It gives a clean drawing, and is the fastest way to draw
them. The `silhouette` effect and `opacity` still work.

## Labels

`<CasingAnnotations>`, beside the `Casings`, writes the name and size of each. See [Text on a wellbore](./wellbores.md#text-on-a-wellbore).

## See it

- [Casings](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-casings--default) and [with pointer events](https://equinor.github.io/videx-3d/?path=/story/components-wellbores-casings--with-pointer-events)
