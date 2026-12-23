# Overlay: panels and buttons over the 3D view

`<Overlay>` places ordinary HTML over the 3D view: buttons, panels, maps. It keeps them in order, so that they never cover each
other, and what the user does in them does not move the camera.

```tsx
import {
  AltitudeControl,
  Minimap,
  Overlay,
  OverlayButton,
  OverlayItem,
  Panel,
} from '@equinor/videx-3d';

const layers = [{ id: 'world' }];

export const Tools = ({ onHome }: { onHome: () => void }) => (
  <Overlay>
    <Panel anchor="left" width={260} resizable closable>
      <h3>Wells</h3>
    </Panel>
    <OverlayItem anchor="top-right">
      <OverlayButton title="Home" onClick={onHome}>
        ⌂
      </OverlayButton>
    </OverlayItem>
    <AltitudeControl anchor="left-center" />
    <Minimap anchor="bottom-right" layers={layers} />
  </Overlay>
);
```

Put it inside your `<Canvas>`, and inside the [`<World>`](./georeferencing.md) if it holds maps. Its children can use everything a
3D component can: `useThree`, `useFrame`, the store and your own contexts.

## Where things go

Each item has an `anchor`:

```
┌───────┬─────────────────────────────────────────────┬───────┐
│       │ top-left        top-center        top-right │       │
│ left  │ left-center      (fill)        right-center │ right │
│       │ bottom-left    bottom-center   bottom-right │       │
└───────┴─────────────────────────────────────────────┴───────┘
```

- **`left`** and **`right`** are sidebars, as high as the view.
- The eight in the middle are the corners and the middles of the edges.
- **`fill`** is all the space between the sidebars, under the other items.

Items with the same anchor are stacked by their `order`, the lowest nearest the edge. `inset` and `gap` on the overlay set the
space around and between them.

To let users arrange the items, give each an `id`, and the overlay a `layout` that says where each one goes.

`Panel`, `Minimap` and `AltitudeControl` take `anchor`, `order` and `id` themselves. Put anything else in an `OverlayItem`.

## Panels

`<Panel>` is a box for your own content. In a sidebar it fills the height.

- **`width`** and **`height`**: the size it starts with. Without a height it fits its content.
- **`resizable`**: the user can drag its edges. Give limits with `{ minWidth, maxWidth, minHeight, maxHeight }`.
- **`closable`**: the user can close it to a button. Its content is then removed, unless you set `keepMounted`. `collapsed` sets the
  button's `icon` and `title`.
- **`open`**, **`size`** with `onOpenChange` and `onSizeChange`: to control them yourself.
- **`background`**, **`border`**, **`padding`**, **`fontSize`**: its look.

## Altitude control

`<AltitudeControl>` is a slider that raises and lowers the camera. Pull the knob up to climb and down to descend; the farther you
pull, the faster it goes. Let go, and the camera stays where it is.

- **`min`** and **`max`**: how low and high it goes, in metres. Default −5 000 and 50 000.
- **`maxSpeed`**: metres a second at the end of the slider. Held there, it goes faster and faster.
- **`marker="target"`**: moves the point the camera looks at instead.

It needs camera controls set as default (`makeDefault`), such as drei's `CameraControls`.

## Buttons

`<OverlayButton>` is a small button in the same look as those on the maps. `title` is shown on hover, and `active` marks a button that
is switched on.

## Your own layout

If you want another arrangement, use `<CanvasHtml>` in place of `<Overlay>`. It gives you an empty layer over the view, or puts its
content in an element elsewhere on your page:

```tsx
import { AltitudeControl, CanvasHtml, Minimap } from '@equinor/videx-3d';

const layers = [{ id: 'world' }];

export const Tools = () => (
  <CanvasHtml>
    <div
      style={{
        position: 'absolute',
        left: 10,
        bottom: 10,
        display: 'flex',
        gap: 8,
      }}
    >
      <Minimap inline origin="bottom-left" layers={layers} />
      <AltitudeControl />
    </div>
  </CanvasHtml>
);
```

- The empty parts let the pointer through to the scene. Set `pointer-events: auto` on elements of your own that should be clickable.
- `inline` on a `Minimap` or `Panel` places it where you put it in your layout.
- `container` takes an element on your page, such as a sidebar beside the canvas.

## See it

- [Overlay](https://equinor.github.io/videx-3d/?path=/story/components-html-overlay--default)
- [Your own layout](https://equinor.github.io/videx-3d/?path=/story/components-html-overlay--own-layout)
