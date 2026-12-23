# Migrating to `Trajectory`

[`Trajectory`](./trajectory.md) replaces `TubeTrajectory`, and the combination of `BasicTrajectory` and `TubeTrajectory` that was often used to draw a wellbore. This guide
shows how to change your code.

| Component | Do this |
|--|--|
| `TubeTrajectory` | It is deprecated. Use `Trajectory`. |
| `BasicTrajectory` | Keep it where you want a thin line at any distance. |

If you use `Trajectory` already, all you may have to do is to remove `lodDistance`: see [Migrating to version 4](./migration-v4.md#removed).

## The common pattern

The old approach composed **two** components manually — a `BasicTrajectory` (always
drawn, ~1 px) plus a `TubeTrajectory` gated by `Distance` for the near field:

```tsx
// BEFORE
<WellboreBounds id={wellbore.id} fromMsl={fromMsl}>
  <BasicTrajectory color={color} priority={9} />
  <Distance min={0} max={2000}>
    <TubeTrajectory radius={2} color={color} radialSegments={16} priority={8} />
  </Distance>
</WellboreBounds>
```

Collapse it into a **single** `Trajectory`. The screen-space `minPixelRadius` floor
replaces the always-on `BasicTrajectory` line, so no separate line or `Distance` gate is
needed:

```tsx
// AFTER
<WellboreBounds id={wellbore.id} fromMsl={fromMsl}>
  <Trajectory radius={2} color={color} radialSegments={16} priority={8} />
</WellboreBounds>
```

Keep the `WellboreBounds`. `Trajectory` uses it to draw less detail far away.

### Prop mapping

| Old | New |
|--|--|
| `TubeTrajectory radius` | `Trajectory radius`. Changing it is free. |
| `TubeTrajectory radialSegments` | `Trajectory radialSegments` (up close) and `lowRadialSegments` (far away). |
| `BasicTrajectory` (always-on 1 px line) | `Trajectory minPixelRadius` (default `1`). |
| the `tubeTrajectory` generator | the `trajectory` generator. Keep `basicTrajectory` if you still use `BasicTrajectory`. |

## It is not always a straight swap

The upgrade depends on how the two components were composed. Watch for these cases.

### 1. Overlap with casings / completion

When casings and completion strings are drawn in the near field, you usually do **not**
want the trajectory tube drawn inside them. Gate the trajectory with a `Distance` whose
`min` starts where the casings take over, and let it run to `Infinity` so the ~1 px floor
still shows the whole path at distance:

```tsx
<WellboreBounds id={wellbore.id} fromMsl={fromMsl}>
  <Distance min={showCasingAndCompletion ? 10 : 0} max={Infinity}>
    <Trajectory color={color} radius={1 * sizeMultiplier} radialSegments={8} priority={8} />
  </Distance>
  {/* casings / completion in their own near-field Distance */}
</WellboreBounds>
```

### 2. Showing the path alongside casings / completion

Because the trajectory tube is gated out of the near field (`min` 10, above), draw a
`BasicTrajectory` **always** in the casings/completion block so the path stays visible as
a thin line among them:

```tsx
{showCasingAndCompletion && (
  <Distance min={0} max={10} onDemand>
    <BasicTrajectory color={color} priority={8} />
    <Casings ... />
    <CompletionTools ... />
  </Distance>
)}
```

Draw it **always** — do not rely on the `CompletionTools` `fallback`, which only renders
where completion data is missing (so the path would disappear wherever completion data
exists). 
### 3. Shared `Distance` blocks

If a single `Distance` wrapped both the tube and other near-field components (e.g.
`Shoes`), give the trajectory its own `Distance` (usually `max={Infinity}`) and keep the
others in their existing range:

```tsx
<Distance min={0} max={Infinity}>
  <Trajectory ... />
</Distance>
{showShoes && (
  <Distance min={0} max={2000}>
    <Shoes ... />
  </Distance>
)}
```

## See also

- [Trajectory guide](./trajectory.md)
- [Generators](./generators.md)
