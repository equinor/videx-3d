import { PerspectiveCamera, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  isControlTarget,
  matchCameraKey,
  parseCameraKey,
  resolveCameraBindings,
} from '../src/sdk/managers/camera-bindings';
import {
  CameraNavigator,
  type CameraNavigatorOptions,
} from '../src/sdk/managers/CameraNavigator';
import type { CameraView } from '../src/sdk/utils/camera';

// Controls that take a pose at once, as camera-controls do without a transition; whether one
// was asked for is kept. With `flies`, a transition waits for `land`.
class FakeControls {
  enabled = true;
  readonly position = new Vector3();
  readonly target = new Vector3();
  readonly endPosition = new Vector3();
  readonly endTarget = new Vector3();
  lastTransition = false;
  constructor(
    private readonly camera: PerspectiveCamera,
    private readonly flies = false,
  ) {}
  getPosition(out: Vector3, end = true) {
    return out.copy(end ? this.endPosition : this.position);
  }
  getTarget(out: Vector3, end = true) {
    return out.copy(end ? this.endTarget : this.target);
  }
  setLookAt(
    px: number,
    py: number,
    pz: number,
    tx: number,
    ty: number,
    tz: number,
    transition = false,
  ) {
    this.lastTransition = transition;
    this.endPosition.set(px, py, pz);
    this.endTarget.set(tx, ty, tz);
    if (!transition || !this.flies) this.land(1);
  }
  // `share` of the flight still to go gone, the camera looking at the target with its up.
  land(share: number) {
    this.position.lerp(this.endPosition, share);
    this.target.lerp(this.endTarget, share);
    this.camera.position.copy(this.position);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }
}

const press = (
  code: string,
  key = '',
  modifiers: Partial<
    Record<'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey', boolean>
  > = {},
) => ({
  code,
  key,
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...modifiers,
});

// A camera at the origin looking along -Z at a target 500 m away.
function setUp(options: CameraNavigatorOptions = {}, flies = false) {
  const camera = new PerspectiveCamera();
  const controls = new FakeControls(camera, flies);
  controls.setLookAt(0, 0, 0, 0, 0, -500);
  const navigator = new CameraNavigator(camera, controls, options);
  navigator.update(0);
  return { camera, controls, navigator };
}

// A vector's coordinates to `digits` places, for comparing (-0 as 0).
const xyz = (v: Vector3, digits = 6) =>
  v.toArray().map(c => Number(c.toFixed(digits)) + 0);
const at = (x: number, y: number, z: number, digits = 6) =>
  xyz(new Vector3(x, y, z), digits);

describe('camera bindings', () => {
  it('matches keys by code, character, modifiers and digit', () => {
    const save = parseCameraKey('Alt+Digit#');
    expect(matchCameraKey(save, press('Digit3', '3', { altKey: true }))).toBe(
      3,
    );
    expect(matchCameraKey(save, press('Digit3', '3'))).toBe(false);
    expect(matchCameraKey(parseCameraKey('Digit#'), press('Digit7', '7'))).toBe(
      7,
    );
    // A character, typed with Shift on most layouts, still matches.
    expect(
      matchCameraKey(
        parseCameraKey('?'),
        press('Slash', '?', { shiftKey: true }),
      ),
    ).toBe(true);
    expect(
      matchCameraKey(
        parseCameraKey('+'),
        press('Equal', '+', { shiftKey: true }),
      ),
    ).toBe(true);
    // Ctrl, Alt and Meta exactly as asked.
    expect(
      matchCameraKey(
        parseCameraKey('KeyL'),
        press('KeyL', 'l', { ctrlKey: true }),
      ),
    ).toBe(false);
    expect(
      matchCameraKey(
        parseCameraKey('Ctrl+KeyL'),
        press('KeyL', 'l', { ctrlKey: true }),
      ),
    ).toBe(true);
  });

  it('turns an action off with false, and keeps the others', () => {
    const bindings = resolveCameraBindings({
      north: false,
      up: 'KeyE',
      goThere: false,
    });
    expect(bindings.north).toEqual([]);
    expect(bindings.up).toEqual(['KeyE']);
    expect(bindings.goThere).toBeNull();
    expect(bindings.forward).toEqual(['KeyW']);
  });

  it('leaves keys to fields, buttons and focusable controls', () => {
    const element = (tagName: string, tabindex: string | null = null) => ({
      tagName,
      isContentEditable: false,
      getAttribute: () => tabindex,
    });
    expect(isControlTarget(element('INPUT') as unknown as EventTarget)).toBe(
      true,
    );
    expect(isControlTarget(element('BUTTON') as unknown as EventTarget)).toBe(
      true,
    );
    expect(isControlTarget(element('svg', '0') as unknown as EventTarget)).toBe(
      true,
    );
    expect(isControlTarget(element('BODY') as unknown as EventTarget)).toBe(
      false,
    );
    expect(
      isControlTarget(element('CANVAS', '0') as unknown as EventTarget),
    ).toBe(false);
  });
});

describe('CameraNavigator', () => {
  it('moves along the view at its speed, the target kept ahead', () => {
    const { controls, navigator } = setUp({ speed: 200 });
    navigator.keyDown(press('KeyW', 'w'));
    navigator.update(0.1);
    expect(xyz(controls.position)).toEqual(at(0, 0, -20));
    expect(xyz(controls.target)).toEqual(at(0, 0, -1020));
    // Shift held: four times faster; + doubles the speed.
    navigator.keyDown(press('ShiftLeft', 'Shift', { shiftKey: true }));
    navigator.keyDown(press('Equal', '+', { shiftKey: true }));
    navigator.update(0.1);
    expect(xyz(controls.position)).toEqual(at(0, 0, -180));
    navigator.keyUp(press('KeyW', 'w', { shiftKey: true }));
    navigator.update(0.1);
    expect(xyz(controls.position)).toEqual(at(0, 0, -180));
  });

  it('moves slower with Alt held, in target mode too, the other keys as without it', () => {
    const { controls, navigator } = setUp({ speed: 200 });
    const alt = { altKey: true };
    navigator.keyDown(press('AltLeft', 'Alt', alt));
    // Alt+W: taken, at a quarter of the speed.
    expect(navigator.keyDown(press('KeyW', 'w', alt))).toBe(true);
    navigator.update(0.1);
    navigator.keyUp(press('KeyW', 'w', alt));
    expect(xyz(controls.position)).toEqual(at(0, 0, -5));
    // Alt+D (the browser's address bar) taken too; Alt+T turns target mode on.
    expect(navigator.keyDown(press('KeyD', 'd', alt))).toBe(true);
    navigator.keyUp(press('KeyD', 'd', alt));
    navigator.keyDown(press('KeyT', 't', alt));
    expect(navigator.targeting).toBe(true);
    navigator.keyDown(press('KeyW', 'w', alt));
    navigator.update(0.1);
    expect(xyz(controls.target)).toEqual(at(0, 0, -1010));
  });

  it('goes back through the views it jumped from', () => {
    const { controls, navigator } = setUp();
    navigator.save(1);
    navigator.jump({ position: [100, 0, 0], target: [100, 0, -100] });
    navigator.jump({ position: [200, 0, 0], target: [200, 0, -100] });
    navigator.recall(1);
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
    navigator.previous();
    expect(xyz(controls.position)).toEqual(at(200, 0, 0));
    navigator.previous();
    expect(xyz(controls.position)).toEqual(at(100, 0, 0));
    // Home without a `home`: the view at the first frame, flown to; with Ctrl, at once.
    navigator.home();
    expect(xyz(controls.target)).toEqual(at(0, 0, -500));
    expect(controls.lastTransition).toBe(true);
    navigator.jump({ position: [100, 0, 0], target: [100, 0, -100] });
    // Its fields inherited, as a KeyboardEvent's are.
    navigator.keyDown(Object.create(press('Home', 'Home', { ctrlKey: true })));
    expect(xyz(controls.target)).toEqual(at(0, 0, -500));
    expect(controls.lastTransition).toBe(false);
  });

  it('keeps a view on Shift and a digit, and goes to it on the digit', () => {
    const { controls, navigator } = setUp();
    const shift = { shiftKey: true };
    navigator.keyDown(press('ShiftLeft', 'Shift', shift));
    navigator.keyDown(press('Digit3', '#', shift));
    navigator.keyUp(press('Digit3', '#', shift));
    navigator.keyUp(press('ShiftLeft', 'Shift'));
    navigator.jump({ position: [100, 0, 0], target: [100, 0, -100] });
    expect(xyz(controls.position)).toEqual(at(100, 0, 0));
    navigator.keyDown(press('Digit3', '3'));
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
  });

  it('turns the view where the camera is in fly mode', () => {
    const { controls, navigator } = setUp({
      lookSpeed: 0.15,
      lookSmoothing: 0,
    });
    navigator.setFlyMode(true);
    expect(controls.enabled).toBe(false);
    // 600 px right at 0.15°/px: 90° to the right, from -Z to +X.
    navigator.look(600, 0);
    navigator.update(0.016);
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
    expect(xyz(controls.target, 3)).toEqual(at(1000, 0, 0, 3));
    navigator.keyDown(press('Escape', 'Escape'));
    expect(navigator.flying).toBe(false);
    expect(controls.enabled).toBe(true);
  });

  it("eases the mouse's turn out over lookSmoothing, to all of it", () => {
    const { controls, navigator } = setUp({
      lookSpeed: 0.15,
      lookSmoothing: 0.05,
    });
    navigator.setFlyMode(true);
    // 600 px, 90° in all: after one time constant, 1 - 1/e of it.
    navigator.look(600, 0);
    navigator.update(0.05);
    const turned = (t: Vector3) => (Math.atan2(t.x, -t.z) * 180) / Math.PI;
    expect(turned(controls.target)).toBeCloseTo(90 * (1 - Math.exp(-1)), 3);
    for (let i = 0; i < 40; i++) navigator.update(0.05);
    expect(xyz(controls.target, 3)).toEqual(at(1000, 0, 0, 3));
  });

  // An element in an 1860 × 1265 view, its pointer events at hand and its locks recorded:
  // `raw` false refuses unadjusted movement, as a browser without it does.
  function lockable(raw = true) {
    const listeners = new Map<string, (event: unknown) => void>();
    const view = {
      innerWidth: 1860,
      innerHeight: 1265,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const document = {
      defaultView: view,
      pointerLockElement: null as unknown,
      addEventListener: () => {},
      removeEventListener: () => {},
      hasFocus: () => true,
      exitPointerLock: () => {},
    };
    const asked: unknown[] = [];
    const element = {
      ownerDocument: document,
      addEventListener: (type: string, fn: (event: unknown) => void) =>
        listeners.set(type, fn),
      removeEventListener: () => {},
      requestPointerLock: (options?: { unadjustedMovement?: boolean }) => {
        asked.push(options);
        if (options?.unadjustedMovement && !raw)
          return Promise.reject(new Error('NotSupportedError'));
        document.pointerLockElement = element;
        return Promise.resolve();
      },
    };
    const move = (movementX: number, movementY = 0) =>
      listeners.get('pointermove')!({ movementX, movementY });
    return { element: element as unknown as HTMLElement, asked, move };
  }

  it('asks for raw movement under the lock, and leaves out the cursor put back to the middle', () => {
    const { controls, navigator } = setUp({
      lookSpeed: 0.15,
      lookSmoothing: 0,
    });
    const { element, asked, move } = lockable();
    const release = navigator.attach(element);
    navigator.setFlyMode(true);
    expect(asked).toEqual([{ unadjustedMovement: true }]);
    // The cursor put back to the middle of the 1860 px view (930 px, Chrome on Windows): left
    // out; the mouse's own 600 px turn the view 90° to the right.
    move(930);
    move(0, -640);
    move(600);
    navigator.update(0.016);
    expect(xyz(controls.target, 3)).toEqual(at(1000, 0, 0, 3));
    release();
  });

  it('locks the pointer as it comes where raw movement is refused', async () => {
    const { navigator } = setUp();
    const { element, asked } = lockable(false);
    const release = navigator.attach(element);
    navigator.setFlyMode(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(asked).toEqual([{ unadjustedMovement: true }, undefined]);
    release();
  });

  it('moves the target itself in target mode, the camera staying put', () => {
    const { controls, navigator } = setUp({ speed: 200 });
    navigator.keyDown(press('KeyT', 't'));
    expect(navigator.targeting).toBe(true);
    expect(controls.enabled).toBe(true);
    // Put 1 km ahead, the view as it was.
    expect(xyz(controls.target)).toEqual(at(0, 0, -1000));
    // W moves the target farther, D to the right, the camera staying where it is.
    navigator.keyDown(press('KeyW', 'w'));
    navigator.update(0.1);
    navigator.keyUp(press('KeyW', 'w'));
    expect(xyz(controls.target)).toEqual(at(0, 0, -1020));
    navigator.keyDown(press('KeyD', 'd'));
    navigator.update(0.1);
    navigator.keyUp(press('KeyD', 'd'));
    expect(xyz(controls.target)).toEqual(at(20, 0, -1020));
    expect(xyz(navigator.marker)).toEqual(at(20, 0, -1020));
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
    // T again keeps it; Backspace goes back to the view before T.
    navigator.keyDown(press('KeyT', 't'));
    expect(navigator.targeting).toBe(false);
    expect(xyz(controls.target)).toEqual(at(20, 0, -1020));
    navigator.previous();
    expect(xyz(controls.target)).toEqual(at(0, 0, -500));
  });

  it('puts the target back on Esc, and keeps it ahead of the camera', () => {
    const { controls, navigator } = setUp({ speed: 20000 });
    navigator.keyDown(press('KeyT', 't'));
    // S for 2 km: no closer than 1 m in front.
    navigator.keyDown(press('KeyS', 's'));
    navigator.update(0.1);
    navigator.keyUp(press('KeyS', 's'));
    expect(xyz(controls.target)).toEqual(at(0, 0, -1));
    navigator.keyDown(press('Escape', 'Escape'));
    expect(navigator.targeting).toBe(false);
    expect(xyz(controls.target)).toEqual(at(0, 0, -500));
    expect(navigator.views).toHaveLength(0);
  });

  it('swings the target with the view in fly mode inside target mode', () => {
    const { controls, navigator } = setUp({
      speed: 200,
      lookSpeed: 0.15,
      lookSmoothing: 0,
    });
    navigator.keyDown(press('KeyT', 't'));
    navigator.keyDown(press('KeyW', 'w'));
    navigator.update(0.1);
    navigator.keyUp(press('KeyW', 'w'));
    navigator.keyDown(press('KeyF', 'f'));
    expect(navigator.flying).toBe(true);
    expect(controls.enabled).toBe(false);
    // Turned 90° to the right, from -Z to +X: the target with it, as far off as it was.
    navigator.look(600, 0);
    navigator.update(0.016);
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
    expect(xyz(controls.target, 3)).toEqual(at(1020, 0, 0, 3));
    // F again: the target kept, still in target mode.
    navigator.keyDown(press('KeyF', 'f'));
    expect(navigator.flying).toBe(false);
    expect(navigator.targeting).toBe(true);
    expect(controls.enabled).toBe(true);
    expect(xyz(controls.target, 3)).toEqual(at(1020, 0, 0, 3));
    // Esc with both on ends both, the target and the view as before T.
    navigator.keyDown(press('KeyF', 'f'));
    navigator.keyDown(press('Escape', 'Escape'));
    expect(navigator.flying).toBe(false);
    expect(navigator.targeting).toBe(false);
    expect(controls.enabled).toBe(true);
    expect(xyz(controls.target)).toEqual(at(0, 0, -500));
  });

  it('turns the up as a flight to another up goes, and lands with it', () => {
    const { camera, controls, navigator } = setUp({}, true);
    navigator.jump(
      { position: [0, 0, 1000], target: [0, 0, 0], up: [1, 0, 0] },
      true,
    );
    // At its start, the up as it was: no roll in the first frame.
    navigator.update(0);
    expect(xyz(camera.up)).toEqual(at(0, 1, 0));
    // Halfway, turned halfway.
    controls.land(0.5);
    navigator.update(0);
    expect(xyz(camera.up)).toEqual(at(Math.SQRT1_2, Math.SQRT1_2, 0));
    controls.land(1);
    navigator.update(0);
    expect(xyz(camera.up)).toEqual(at(1, 0, 0));
    // Backspace: at once, the up as it was.
    navigator.previous();
    expect(xyz(camera.up)).toEqual(at(0, 1, 0));
    expect(xyz(controls.position)).toEqual(at(0, 0, 0));
  });

  it('turns the up with the view in a flight, never along it', () => {
    // Out to space over a globe at 58° N: the view turns straight down within the first half of
    // the flight, the up from the ground's to the Earth's axis, 32° from it.
    const { camera, controls, navigator } = setUp({}, true);
    const lat = (58 * Math.PI) / 180;
    navigator.jump(
      {
        position: [0, 4e6, 0],
        target: [0, -6.371e6, 0],
        up: [0, Math.sin(lat), -Math.cos(lat)],
      },
      true,
    );
    controls.land(0.5);
    navigator.update(0);
    const view = controls.target.clone().sub(controls.position).normalize();
    expect(Math.abs(camera.up.clone().normalize().dot(view))).toBeLessThan(0.1);
    controls.land(1);
    navigator.update(0);
    expect(xyz(camera.up, 3)).toEqual(at(0, Math.sin(lat), -Math.cos(lat), 3));
  });

  it('flies where goThere finds, at once with Ctrl, and leaves the click where it finds nothing', () => {
    let found: CameraView | null = {
      position: [0, 100, 0],
      target: [0, 0, -100],
    };
    const { controls, navigator } = setUp({ goThere: () => found });
    const ray = new Ray(new Vector3(), new Vector3(0, 0, -1));
    navigator.keyDown(press('ShiftLeft', 'Shift', { shiftKey: true }));
    expect(navigator.goThereAlong(ray)).toBe(true);
    expect(controls.lastTransition).toBe(true);
    expect(xyz(controls.position)).toEqual(at(0, 100, 0));
    navigator.previous();
    navigator.keyDown(
      press('ControlLeft', 'Control', { shiftKey: true, ctrlKey: true }),
    );
    expect(navigator.goThereAlong(ray)).toBe(true);
    expect(controls.lastTransition).toBe(false);
    expect(xyz(controls.position)).toEqual(at(0, 100, 0));
    found = null;
    expect(navigator.goThereAlong(ray)).toBe(false);
  });

  it('levels the horizon and faces north about the up it is given', () => {
    // Z up, as over a globe where up is not the scene's.
    const up = new Vector3(0, 0, 1);
    const { camera, controls, navigator } = setUp({
      upAt: (_, out) => out.copy(up),
      northAt: (_, out) => out.set(0, 1, 0),
    });
    controls.setLookAt(0, 0, 0, 300, 0, 400);
    navigator.level();
    expect(xyz(controls.target)).toEqual(at(500, 0, 0));
    expect(xyz(camera.up)).toEqual(at(0, 0, 1));
    // 30° up, facing east: north keeps the 30°.
    controls.setLookAt(
      0,
      0,
      0,
      Math.cos(Math.PI / 6),
      0,
      Math.sin(Math.PI / 6),
    );
    navigator.faceNorth();
    expect(xyz(controls.target.clone().normalize())).toEqual(
      at(0, Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)),
    );
  });

  it("turns the camera's up to the globe's as it moves, and keeps its own with followUp off", () => {
    // The globe's up where it moves, 10° off the camera's.
    const tilted = new Vector3(0, Math.cos(0.17), Math.sin(0.17));
    const moved = (followUp?: boolean) => {
      const { camera, navigator } = setUp({
        speed: 200,
        followUp,
        upAt: (_, out) => out.copy(tilted),
      });
      navigator.keyDown(press('KeyW', 'w'));
      navigator.update(0.1);
      return xyz(camera.up);
    };
    expect(moved()).toEqual(xyz(tilted));
    expect(moved(false)).toEqual(at(0, 1, 0));
  });
});
