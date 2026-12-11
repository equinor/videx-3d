# Camera navigation

`<CameraNavigation>` adds keyboard and mouse navigation on top of the camera's orbit controls:
move around with keys, look around with the mouse, place a new point to orbit about, jump home and
back, and keep views on number keys. Over a [`World`](./georeferencing.md), it also flies you to
the ground or the sea where you click, and Home shows the whole Earth.

It is optional, and it changes nothing until a key is pressed. Every key can be changed.

## Setting it up

It needs drei's `CameraControls` as the scene's default controls (`makeDefault`). With other
controls, or none, it does nothing.

```tsx
import { CameraControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { CameraNavigation } from '@equinor/videx-3d';

<Canvas>
  <CameraControls makeDefault />
  <CameraNavigation />
  {/* the scene */}
</Canvas>;
```

The keys reach it while nothing else on the page has the focus: not while typing in a field, nor
while a button or a control of its own (the `WellMap`'s depth cursor) has it. A click in the view
gives the keys back.

## Keys

| Key | What it does |
| --- | --- |
| W / S | move forward / back, along the view |
| A / D | move left / right |
| E / Q, ↑ / ↓ | move straight up / down |
| Shift (held) | move four times faster (`sprint`) |
| Alt (held) | move four times slower (`crawl`), for fine placement; the other keys work as without it |
| + / - | double / halve the speed (`speed` is metres a second at 1×) |
| F | fly mode: the mouse turns the view where the camera is. Esc or F leaves it |
| T | target mode: the same keys move the point the camera orbits about (see below) |
| Shift+click | fly to the ground or the sea where you click (over a `World`) |
| Shift+Ctrl+click | the same, there at once |
| Home | fly to the whole Earth over a curved globe; otherwise to the view it started in (`home`) |
| Ctrl+Home | the same, there at once |
| Backspace | back to the view before the last jump; again, further back |
| Shift+0–9 | keep the view on that number |
| 0–9 | go to the view kept on that number |
| L | level the horizon, keeping the heading |
| N | face north, keeping the angle to the horizon |
| ? | show or hide the keys over the view |

While you move, the point the camera orbits about is kept `distance` (1 km) ahead, so when you
stop, orbiting turns the view about what is in front of you.

### Fly mode

Press F, and the mouse turns the view without moving the camera: the controls pause, and the
pointer is captured where the browser allows it. The turn eases out over a moment
(`lookSmoothing`, 0.05 s), as the mouse's movement reaches the frames unevenly. The moving keys
still work, so this is the way to fly through a scene. Esc or F leaves fly mode, and orbiting goes
on about a point `distance` ahead. In target mode, it swings the target with the view (see
below).

### Target mode

Press T, and the point the camera orbits about (its target) moves `distance` ahead, shown by a
marker; the view stays as it was. While target mode is on, the moving keys move the target
itself instead of the camera: W farther along the view, S nearer (never closer than 1 m), A and D
to the sides, E and Q (↑, ↓) up and down, Shift faster, Alt slower. The camera stays where it is
and the view follows the target, and the mouse orbits, pans and zooms about it as usual, so you
can judge where it is from any side as you place it. With F on too, the mouse swings the target
about the camera, as far off as it is.

The marker's size is in metres (2% of `distance`), so it shrinks as it moves away and grows as it
comes near; far off, it keeps a few pixels across. Where something in front hides it, it shows
faintly through, so you can tell when the target has gone behind what you want to orbit about.
T again keeps the target and leaves target mode, and fly mode with it. Esc puts the target and
the view back as they were before T.

### Jumps and views

Home, Shift+click, a view kept on a number key, level, north and target mode are jumps: Backspace
goes back to the view before each, up to the last 50. Home and Shift+click fly there (with Ctrl,
at once), the camera's up turning as it goes where the globe's differs; the others, and
Backspace, go at once. The views on the number keys are kept while the component is mounted.
Ctrl+0–9 is not used, as browsers keep it for switching tabs.

## Over a World

Inside a [`World`](./georeferencing.md), up, down and north are the globe's where the camera is,
and the camera's up follows the globe as you move far, so the horizon stays level: each time it
has drifted 0.2° from the globe's up, it is set to it and the controls' orbit re-based on it.
`followUp={false}` keeps the camera's up while moving; L levels it.

- **Shift+click** follows the view down to the ground (the `GeoRelief`'s, as drawn) or the sea, and
  flies there; Shift+Ctrl+click goes there at once. The camera ends up `distance` from that
  point, about 30° above it, facing the way the click looks (looking steeply down, the way the
  top of the view faces, so the flight barely rolls), raised further where the ground in between
  would hide it. The globe, the sea and the relief far off are drawn in the background, so this
  follows the globe itself, wherever the click is. A Shift+click on an object the scene picks
  (one with a click handler, in an `EventEmitter`) is left to that object.
- **Home** over a curved globe (`globe` on) flies out to the whole Earth from 4000 km (Ctrl+Home
  goes at once), orbiting about its centre and its poles. Backspace brings you back.

`CameraNavigation` finds the `World` drawn in the same scene, so it can sit outside it, beside the
scene's content.

## Going to your own objects

To do the same on the objects you pick (a surface, a zone), give them a click handler that sends a
`CameraFocusAtPointEvent` to the [`CameraManager`](./camera.md), flying unless Ctrl is held:

```tsx
<Surface
  meta={meta}
  onPointerClick={(event: EventEmitterCallbackEvent) => {
    if (!event.position || !event.keys.shiftKey) return;
    dispatchEvent(
      new CameraFocusAtPointEvent({
        point: event.position,
        distance: 1000,
        transition: !event.keys.ctrlKey,
      }),
    );
  }}
/>
```

The stories do this on their surfaces.

## Changing the keys

`bindings` changes the default keys (`DEFAULT_CAMERA_BINDINGS`): give an action its keys, or
`false` to turn it off. Actions left out keep theirs.

```tsx
<CameraNavigation
  bindings={{
    forward: ['KeyW', 'ArrowUp'],
    backward: ['KeyS', 'ArrowDown'],
    up: 'KeyR',
    down: 'KeyC',
    north: false,
    goThere: 'Shift',
  }}
/>
```

A key is written as:

- a `KeyboardEvent.code` (`'KeyW'`, `'ArrowUp'`, `'PageUp'`, `'Home'`, `'Digit1'`): the key's
  place on the keyboard, the same on any layout;
- or one character, matched as typed (`'+'`, `'?'`): for keys whose place differs between layouts;
- after any modifiers it needs: `'Shift+Digit1'`, `'Ctrl+KeyL'`.

In `saveView` and `recallView`, `#` stands for any digit (`'Shift+Digit#'`). `boost`,
`precision`, `goThere` and `instant` are modifiers (`'Shift'`, `'Alt'`, `'Ctrl'`, `'Meta'`):
`boost` and `precision` held while moving, to move faster or slower, `goThere` while clicking,
and `instant` with it, or with Home, to go there at once rather than fly. With `precision`
held, the other keys do what they do without it. Ctrl is not a good choice for `boost` or
`precision`: the browser keeps some of its keys (Ctrl+W closes the tab), so moving stops while
Ctrl is held.

## Options

| Prop | Default | |
| --- | --- | --- |
| `bindings` | the keys above | changes to the keys |
| `speed` | 800 | metres a second at 1× |
| `sprint` | 4 | how many times faster with Shift |
| `crawl` | 4 | how many times slower with Alt |
| `distance` | 1000 | metres ahead the orbit point is kept while moving, and put by target mode |
| `lookSpeed` | 0.15 | degrees the view turns per pixel in fly mode |
| `lookSmoothing` | 0.05 | seconds the mouse's turn in fly mode eases out over; 0 turns at once |
| `followUp` | true | over a `World`, the camera's up follows the globe's as it moves |
| `home` | the starting view | where Home flies to without a curved globe (`{ position, target }`) |
| `enabled` | true | listen to the keys and the pointer |
| `help` | false | show the keys from the start |

## Without React

`CameraNavigator` (from the sdk) does the work, and works with any `CameraControls`:

```ts
import { CameraNavigator } from '@equinor/videx-3d/sdk';

const navigator = new CameraNavigator(camera, controls, { speed: 100 });
const detach = navigator.attach(renderer.domElement);
// each frame, before the controls update:
navigator.update(delta);
// when done:
detach();
```

Its methods (`home`, `previous`, `save`, `recall`, `level`, `faceNorth`, `jump`, `setFlyMode`,
`setTargetMode`, `cancel`) can be called from buttons of your own, and `flying` and `targeting`
tell which modes are on; a `jump` can be gone back from with Backspace like any other.
`setTargetMode(false)` keeps the target; `cancel()` puts it back.
