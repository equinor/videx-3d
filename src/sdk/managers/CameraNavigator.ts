import { Camera, Quaternion, Ray, Raycaster, Vector2, Vector3 } from 'three';
import { applyCameraUp, type CameraView } from '../utils/camera';
import {
  CAMERA_MODIFIER_ACTIONS,
  type CameraKeyPress,
  type CameraModifier,
  type CameraModifiers,
  type CameraNavigationBindings,
  type CameraNavigationBindingsInput,
  type CameraNavigationKeyAction,
  heldCameraKey,
  isControlTarget,
  matchCameraKey,
  type ParsedCameraKey,
  parseCameraKey,
  resolveCameraBindings,
} from './camera-bindings';

/**
 * The camera controls a {@link CameraNavigator} drives: drei's `CameraControls`
 * (camera-controls) have all of it.
 *
 * @group Managers
 */
export type NavigableControls = {
  /** Whether they take the user's input. */
  enabled: boolean;
  /** Where the camera is, or with `receiveEndValue` where it is going. */
  getPosition(out: Vector3, receiveEndValue?: boolean): Vector3;
  /** What the camera looks at, or with `receiveEndValue` what it will. */
  getTarget(out: Vector3, receiveEndValue?: boolean): Vector3;
  /** Move the camera and what it looks at. */
  setLookAt(
    positionX: number,
    positionY: number,
    positionZ: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    enableTransition?: boolean,
  ): unknown;
  /** after a flight is set, turns it the short way round (camera-controls have it) */
  normalizeRotations?(): unknown;
};

/**
 * The controls as {@link NavigableControls}, or null when they cannot be driven that way
 * (three's `OrbitControls`, or none).
 *
 * @group Managers
 */
export function navigableControls(controls: unknown): NavigableControls | null {
  const c = controls as Partial<NavigableControls> | null;
  return c &&
    typeof c.getPosition === 'function' &&
    typeof c.getTarget === 'function' &&
    typeof c.setLookAt === 'function' &&
    typeof c.enabled === 'boolean'
    ? (c as NavigableControls)
    : null;
}

/**
 * What a {@link CameraNavigator} tells its host, for what it shows (`onChange`).
 *
 * @group Managers
 */
export type CameraNavigatorState = {
  /** fly mode: the mouse turns the view */
  fly: boolean;
  /** target mode: a marker is being placed */
  target: boolean;
  /** the speed, as a factor of `speed` (1, 2, 4 … or ½, ¼ …) */
  speed: number;
  /** the keys are to be shown */
  help: boolean;
  /** a short notice ("View 3 saved"), or null */
  message: string | null;
  /** counts the notices, so the same one twice is told twice */
  messageCount: number;
};

/**
 * Options of a {@link CameraNavigator}.
 *
 * @group Managers
 */
export type CameraNavigatorOptions = {
  /** changes to the default keys (`DEFAULT_CAMERA_BINDINGS`) */
  bindings?: CameraNavigationBindingsInput;
  /** metres a second, at speed 1. Default 800 */
  speed?: number;
  /** how many times faster while `boost` (Shift) is held. Default 4 */
  sprint?: number;
  /** how many times slower while `precision` (Alt) is held. Default 4 */
  crawl?: number;
  /** metres ahead the target is kept while moving, and placed at in target mode. Default 1000 */
  distance?: number;
  /** degrees the view turns per pixel the mouse moves in fly mode. Default 0.15 */
  lookSpeed?: number;
  /** seconds the mouse's turn in fly mode eases out over (a time constant); 0 turns at once. Default 0.05 */
  lookSmoothing?: number;
  /** up at a point: the scene's +Y without it */
  upAt?: (point: Vector3, out: Vector3) => Vector3;
  /**
   * with `upAt`, turn the camera's up to the one where it has moved, as it moves (re-basing the
   * controls' orbit on it once it has drifted 0.2°); false keeps its up while moving, levelled
   * only by `level` (L). Default true
   */
  followUp?: boolean;
  /** north, level, at a point: the scene's −Z without it */
  northAt?: (point: Vector3, out: Vector3) => Vector3;
  /** the view `home` flies to; null for the view at the first frame */
  home?: () => CameraView | null;
  /** where `goThere` (Shift+click) takes the camera, for a view along `ray`; null to leave the click alone */
  goThere?: (ray: Ray) => CameraView | null;
  /** told whenever its state changes */
  onChange?: (state: CameraNavigatorState) => void;
};

/** Notices are kept this long, in seconds, by a host that shows them. */
export const CAMERA_NAVIGATOR_NOTICE = 1.5;

const HISTORY = 50;
const SPEED_LEVELS = [-12, 16] as const;
const STEEPEST = (89 * Math.PI) / 180;
const UP_DRIFT = Math.cos((0.2 * Math.PI) / 180);
// Metres the target is kept ahead of the camera in target mode.
const MIN_REACH = 1;
// A flight whose view turns less than this (radians) turns its up as the flight goes instead.
const MIN_SWEEP = (5 * Math.PI) / 180;

/**
 * Whether a locked pointer's movement (`dx`, `dy`, pixels) is the browser putting the hidden
 * cursor back, not the mouse: Chrome on Windows reports the jump to the middle of the view as
 * movement, about half its `width` or `height` (910–953 px in an 1860 px view, 2026-12-15). A
 * third of the view in one event is past any hand: left out.
 */
export function pointerLockWarp(
  dx: number,
  dy: number,
  width: number,
  height: number,
): boolean {
  return Math.abs(dx) > width / 3 || Math.abs(dy) > height / 3;
}

const HELD_ACTIONS = [
  'forward',
  'backward',
  'left',
  'right',
  'up',
  'down',
] as const;

// A flight to a view with another up. The camera's up on screen turns from the start's to the
// landing view's as far as the view's direction has turned (or, turning little, as the flight
// goes): so it never comes near the direction looked in, where a roll has no meaning.
type UpTurn = {
  // the view's up, the controls' once landed
  to: Vector3;
  // the camera's up on screen at the start, and its turn to the landing view's
  from: Vector3;
  rotation: Quaternion;
  startDirection: Vector3;
  // radians the view's direction turns in the flight
  sweep: number;
  progress: number;
  startPosition: Vector3;
  startTarget: Vector3;
  endPosition: Vector3;
  endTarget: Vector3;
};

const position = new Vector3();
const target = new Vector3();
const forward = new Vector3();
const right = new Vector3();
const up = new Vector3();
const move = new Vector3();
const heading = new Vector3();
const scratch = new Vector3();
const turnPosition = new Vector3();
const turnTarget = new Vector3();
const turnDirection = new Vector3();
const settledUp = new Vector3();
const upTurned = new Quaternion();
const ndc = new Vector2();
const raycaster = new Raycaster();

/**
 * Keyboard and mouse navigation for a camera with orbit controls (drei's `CameraControls`):
 * move with keys, turn the view with the mouse (fly mode), place a new target, jump home and
 * back, keep views on number keys, and go where you click over a globe. Every key can be
 * changed (`bindings`; the defaults in `DEFAULT_CAMERA_BINDINGS`). The `CameraNavigation`
 * component sets one up in a React Three Fiber scene; elsewhere, {@link attach} it to the
 * canvas and call {@link update} each frame.
 *
 * Moving keeps the target `distance` ahead, so the view orbits a point in front of the camera
 * once you stop. In target mode the same keys move the target itself, the camera staying
 * where it is and the view following it, while the controls orbit about it; in fly mode there,
 * the mouse swings it about the camera. A flight to a view with another up (Home over a globe)
 * turns the camera's up as it goes. Over a globe, give it `upAt` and `northAt`: up and down,
 * level and north are then the globe's where the camera is, and the camera's up follows it
 * as it moves (`followUp`).
 *
 * @see [Camera navigation](/videx-3d/docs/documents/camera-navigation.html)
 *
 * @group Managers
 */
export class CameraNavigator {
  private bindings: CameraNavigationBindings;
  private keys: Record<CameraNavigationKeyAction, ParsedCameraKey[]>;
  // A key or a click with Alt is bound: Alt then kept from the browser's menu.
  private usesAlt: boolean;
  private options: CameraNavigatorOptions;
  private readonly held = new Map<string, string>();
  private readonly modifiers: CameraModifiers = {
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  };
  private speedLevel = 0;
  private flyOn = false;
  private targetOn = false;
  // The view before target mode, for `cancel` to put back.
  private targetFrom: CameraView | null = null;
  private upTurn: UpTurn | null = null;
  private readonly history: CameraView[] = [];
  private readonly slots = new Map<number, CameraView>();
  private moving = false;
  private lookX = 0;
  private lookY = 0;
  private controlsEnabled = true;
  private helpShown = false;
  private message: string | null = null;
  private messageCount = 0;
  private start: CameraView | null = null;
  private element: HTMLElement | null = null;
  /** Where the target is in target mode, for a marker; read only. */
  readonly marker = new Vector3();

  constructor(
    /** The camera it moves. */
    readonly camera: Camera,
    /** The controls it moves it with. */
    readonly controls: NavigableControls,
    options: CameraNavigatorOptions = {},
  ) {
    this.options = options;
    this.bindings = resolveCameraBindings(options.bindings);
    this.keys = parseBindings(this.bindings);
    this.usesAlt = usesAlt(this.bindings, this.keys);
  }

  /** Change its options; the keys only when `bindings` is given. */
  setOptions(options: CameraNavigatorOptions) {
    const rebind = options.bindings !== this.options.bindings;
    this.options = options;
    if (rebind) {
      this.bindings = resolveCameraBindings(options.bindings);
      this.keys = parseBindings(this.bindings);
      this.usesAlt = usesAlt(this.bindings, this.keys);
    }
  }

  /** the keys in use */
  get keyBindings(): Readonly<CameraNavigationBindings> {
    return this.bindings;
  }

  /** fly mode is on: the mouse turns the view */
  get flying(): boolean {
    return this.flyOn;
  }

  /** target mode is on: the moving keys move the target */
  get targeting(): boolean {
    return this.targetOn;
  }

  /** the speed, as a factor of `speed` */
  get speed(): number {
    return 2 ** this.speedLevel;
  }

  /** the keys are shown */
  get help(): boolean {
    return this.helpShown;
  }

  /** the views gone back from with {@link previous}, last first; read only */
  get views(): readonly CameraView[] {
    return this.history;
  }

  /**
   * Listen to the keys (on `element`'s window) and the pointer (on `element`, the canvas):
   * the keys only while nothing else has the focus (a field, a button, a focusable control of
   * its own). Returns the release.
   */
  attach(element: HTMLElement): () => void {
    this.element = element;
    const view = element.ownerDocument.defaultView ?? window;
    const document = element.ownerDocument;
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isControlTarget(event.target)) return;
      if (this.keyDown(event, event.repeat)) event.preventDefault();
    };
    const keyUp = (event: KeyboardEvent) => {
      this.keyUp(event);
      // Alt pressed and let go alone takes the focus to the browser's menu (Windows).
      if (this.usesAlt && event.key === 'Alt' && !isControlTarget(event.target))
        event.preventDefault();
    };
    const blur = () => this.release();
    // Before the controls' and the scene's own listeners on the canvas: a click this takes is
    // not also a start of an orbit, or a pick.
    const pointerDown = (event: PointerEvent) => {
      this.setModifiers(event);
      if (event.button !== 0) return;
      if (this.pointerDown(event.clientX, event.clientY)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const pointerMove = (event: PointerEvent) => {
      if (!this.flyOn) return;
      // Under a lock, the hidden cursor put back to the middle comes as movement (Chrome on
      // Windows): left out, or the view snaps round (2026-12-15).
      if (
        document.pointerLockElement === element &&
        pointerLockWarp(
          event.movementX,
          event.movementY,
          view.innerWidth,
          view.innerHeight,
        )
      )
        return;
      this.look(event.movementX, event.movementY);
    };
    // The pointer let go of while flying: by the browser, for Esc, as Esc; with the window's
    // focus gone (another window), only fly mode ends, so a target being placed is kept.
    const lockChange = () => {
      if (!this.flyOn || document.pointerLockElement === element) return;
      if (document.hasFocus()) this.cancel();
      else this.setFlyMode(false);
    };
    view.addEventListener('keydown', keyDown);
    view.addEventListener('keyup', keyUp);
    view.addEventListener('blur', blur);
    element.addEventListener('pointerdown', pointerDown, { capture: true });
    element.addEventListener('pointermove', pointerMove);
    document.addEventListener('pointerlockchange', lockChange);
    return () => {
      view.removeEventListener('keydown', keyDown);
      view.removeEventListener('keyup', keyUp);
      view.removeEventListener('blur', blur);
      element.removeEventListener('pointerdown', pointerDown, {
        capture: true,
      });
      element.removeEventListener('pointermove', pointerMove);
      document.removeEventListener('pointerlockchange', lockChange);
      this.release();
      this.settleUp(false);
      this.setFlyMode(false);
      this.setTargetMode(false);
      this.element = null;
    };
  }

  /**
   * A key pressed (for a host that routes keys itself; {@link attach} does it for a canvas).
   *
   * @returns whether it was taken: the host should then keep the browser from acting on it
   */
  keyDown(press: CameraKeyPress, repeat = false): boolean {
    this.setModifiers(press);
    if (!repeat) this.held.set(press.code, press.key);
    // With `precision` held (to move slower), the keys do what they do without it, and are
    // taken: so the browser does not act on Alt+D (its address bar), Alt+F (its menu) and such.
    const precision = this.bindings.precision;
    const relaxed =
      precision && this.isHeld(precision) ? without(press, precision) : null;
    const matches = (key: ParsedCameraKey) => {
      const match = matchCameraKey(key, press);
      return match !== false || !relaxed ? match : matchCameraKey(key, relaxed);
    };
    const action = (name: CameraNavigationKeyAction) =>
      this.keys[name].some(key => matches(key) !== false);
    const digit = (name: CameraNavigationKeyAction) => {
      for (const key of this.keys[name]) {
        const match = matches(key);
        if (typeof match === 'number') return match;
      }
      return null;
    };
    // Moving keys are taken, so the page does not scroll by them.
    const heldKey = HELD_ACTIONS.some(name => action(name));
    if (repeat) return heldKey || action('faster') || action('slower');

    // Target mode again: done, the target kept.
    if (this.targetOn && action('targetMode')) {
      this.setFlyMode(false);
      this.setTargetMode(false);
      return true;
    }
    if ((this.flyOn || this.targetOn) && action('cancel')) {
      this.cancel();
      return true;
    }
    const saved = digit('saveView');
    if (saved !== null) {
      this.save(saved);
      return true;
    }
    const recalled = digit('recallView');
    if (recalled !== null) {
      this.recall(recalled);
      return true;
    }
    // Home with `instant` held goes there at once: its keys as they would match without it.
    const instant = this.bindings.instant;
    const plain =
      instant && this.isHeld(instant) ? without(press, instant) : null;
    if (
      plain &&
      this.keys.home.some(key => matchCameraKey(key, plain) !== false)
    )
      this.home(false);
    else if (action('home')) this.home();
    else if (action('previous')) this.previous();
    else if (action('faster')) this.changeSpeed(1);
    else if (action('slower')) this.changeSpeed(-1);
    else if (action('flyMode')) this.setFlyMode(!this.flyOn);
    else if (action('targetMode')) this.setTargetMode(true);
    else if (action('level')) this.level();
    else if (action('north')) this.faceNorth();
    else if (action('help')) this.toggleHelp();
    else return heldKey || (this.usesAlt && press.key === 'Alt');
    return true;
  }

  /** A key let go (see {@link keyDown}). */
  keyUp(press: CameraKeyPress) {
    this.setModifiers(press);
    this.held.delete(press.code);
  }

  /** Let go of every key, as when the window loses the focus. */
  release() {
    this.held.clear();
    this.modifiers.shiftKey = false;
    this.modifiers.altKey = false;
    this.modifiers.ctrlKey = false;
    this.modifiers.metaKey = false;
  }

  /**
   * The main button pressed on the canvas at `clientX`, `clientY`: with `goThere` (Shift)
   * held, goes there (see {@link goThereAlong}).
   *
   * @returns whether it was taken: the host should then keep the controls and the scene from it
   */
  pointerDown(clientX: number, clientY: number): boolean {
    const element = this.element;
    if (!element || !this.isHeld(this.bindings.goThere)) return false;
    const rect = element.getBoundingClientRect();
    ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(ndc, this.camera);
    return this.goThereAlong(raycaster.ray);
  }

  /**
   * Go where the view along `ray` meets what `goThere` finds: a flight there, or at once with
   * `instant` (Ctrl) held.
   *
   * @returns whether it went: false where `goThere` found nothing, or leaves the click alone
   */
  goThereAlong(ray: Ray): boolean {
    const view = this.options.goThere?.(ray);
    if (!view) return false;
    this.jump(view, !this.isHeld(this.bindings.instant));
    return true;
  }

  /** Turn the view in fly mode, by the mouse's movement in pixels: eased out over `lookSmoothing`. */
  look(dx: number, dy: number) {
    this.lookX += dx;
    this.lookY += dy;
  }

  /** One frame, `delta` seconds after the last: move by the keys held. */
  update(delta: number) {
    this.turnUp();
    this.step(Math.min(Math.max(delta, 0), 0.1));
    if (this.targetOn) this.controls.getTarget(this.marker, false);
  }

  private step(dt: number) {
    this.controls.getPosition(position);
    this.controls.getTarget(target);
    if (!this.start) this.start = this.view();
    this.frame(position, target, forward, right, up);

    if (this.flyOn && (this.lookX !== 0 || this.lookY !== 0)) {
      // The mouse's movement spent over time, easing out: its samples reach the frames unevenly
      // (2, 3, 2 … a frame), and turned at once, the view judders whatever the frame rate.
      const smoothing = this.options.lookSmoothing ?? 0.05;
      const share = smoothing > 0 ? 1 - Math.exp(-dt / smoothing) : 1;
      let dx = this.lookX * share;
      let dy = this.lookY * share;
      // The last hundredth of a pixel at once, so it comes to rest.
      if (
        Math.abs(this.lookX - dx) < 0.01 &&
        Math.abs(this.lookY - dy) < 0.01
      ) {
        dx = this.lookX;
        dy = this.lookY;
      }
      this.lookX -= dx;
      this.lookY -= dy;
      // In target mode the target swings with the view, as far off as it is.
      const reach = this.targetOn ? position.distanceTo(target) : this.distance;
      this.turnView(forward, up, dx, dy);
      target.copy(position).addScaledVector(forward, reach);
      this.place(position, target);
      this.frame(position, target, forward, right, up);
    }

    move.set(0, 0, 0);
    if (this.isDown('forward')) move.add(forward);
    if (this.isDown('backward')) move.sub(forward);
    if (this.isDown('right')) move.add(right);
    if (this.isDown('left')) move.sub(right);
    if (this.isDown('up')) move.add(up);
    if (this.isDown('down')) move.sub(up);
    if (
      move.lengthSq() === 0 ||
      this.modifiers.ctrlKey ||
      this.modifiers.metaKey
    ) {
      this.moving = false;
      return;
    }
    const speed =
      ((this.options.speed ?? 800) *
        this.speed *
        (this.isHeld(this.bindings.boost) ? (this.options.sprint ?? 4) : 1)) /
      (this.isHeld(this.bindings.precision) ? (this.options.crawl ?? 4) : 1);
    move.normalize().multiplyScalar(speed * dt);

    // In target mode the keys move the target itself, the camera staying where it is.
    if (this.targetOn) {
      this.moveTarget(move);
      this.moving = false;
      return;
    }
    if (!this.moving) {
      // The target `distance` ahead while moving, so the view turns about it once stopped.
      target.copy(position).addScaledVector(forward, this.distance);
      this.moving = true;
    }
    position.add(move);
    target.add(move);
    this.place(position, target);
    this.followUp(position);
  }

  // The target moved by `by`, the view turning to it: kept `MIN_REACH` ahead of the camera and
  // short of straight up or down, so the view never turns over. Uses the frame of `step`.
  private moveTarget(by: Vector3) {
    heading.subVectors(target, position).add(by);
    const ahead = heading.dot(forward);
    if (ahead < MIN_REACH) heading.addScaledVector(forward, MIN_REACH - ahead);
    const reach = heading.length();
    const pitch = Math.asin(Math.min(Math.max(heading.dot(up) / reach, -1), 1));
    if (Math.abs(pitch) > STEEPEST) {
      const steepest = Math.sign(pitch) * STEEPEST;
      scratch.copy(heading).addScaledVector(up, -heading.dot(up));
      if (scratch.lengthSq() < 1e-12) scratch.crossVectors(up, right);
      scratch.normalize();
      heading
        .copy(scratch)
        .multiplyScalar(Math.cos(steepest) * reach)
        .addScaledVector(up, Math.sin(steepest) * reach);
    }
    this.place(position, target.copy(position).add(heading));
  }

  /**
   * Go to `view`, remembering where it was for {@link previous}: at once, or a flight there
   * with `smooth`. Ends target mode.
   */
  jump(view: CameraView, smooth = false) {
    this.remember();
    if (this.targetOn) this.setTargetMode(false);
    this.apply(view, smooth);
    this.moving = false;
  }

  /** Back to the view before the last jump; again, further back. */
  previous() {
    const view = this.history.pop();
    if (!view) {
      this.notify('No earlier view');
      return;
    }
    if (this.targetOn) this.setTargetMode(false);
    this.apply(view, false);
    this.moving = false;
  }

  /**
   * Home: the `home` view, or the view at the first frame. A flight there, or at once without
   * `smooth` (the Home key with `instant`, Ctrl, held).
   */
  home(smooth = true) {
    const view = this.options.home?.() ?? this.start;
    if (view) this.jump(view, smooth);
  }

  /** Keep the view now on `slot` (0–9), while this navigator lives. */
  save(slot: number) {
    this.slots.set(slot, this.view());
    this.notify(`View ${slot} saved`);
  }

  /** Go to the view kept on `slot`. */
  recall(slot: number) {
    const view = this.slots.get(slot);
    if (!view) {
      this.notify(`No view on ${slot}`);
      return;
    }
    this.jump(view);
    this.notify(`View ${slot}`);
  }

  /** Level the view: the same heading, the horizon straight ahead. */
  level() {
    this.controls.getPosition(position);
    this.controls.getTarget(target);
    this.frame(position, target, forward, right, up);
    heading.copy(forward).addScaledVector(up, -forward.dot(up));
    // Looking straight down or up: the way the top of the view faces.
    if (heading.lengthSq() < 1e-8) heading.copy(up).cross(right);
    const reach = Math.max(position.distanceTo(target), 1);
    this.jump({
      position: position.toArray(),
      target: target
        .copy(position)
        .addScaledVector(heading.normalize(), reach)
        .toArray(),
      up: up.toArray(),
    });
  }

  /** Face north: the same angle above or below the horizon. */
  faceNorth() {
    this.controls.getPosition(position);
    this.controls.getTarget(target);
    this.frame(position, target, forward, right, up);
    const pitch = Math.asin(Math.min(Math.max(forward.dot(up), -1), 1));
    if (this.options.northAt) this.options.northAt(position, heading);
    else heading.set(0, 0, -1);
    heading.addScaledVector(up, -heading.dot(up)).normalize();
    const reach = Math.max(position.distanceTo(target), 1);
    forward
      .copy(heading)
      .multiplyScalar(Math.cos(pitch))
      .addScaledVector(up, Math.sin(pitch));
    this.jump({
      position: position.toArray(),
      target: target.copy(position).addScaledVector(forward, reach).toArray(),
      up: up.toArray(),
    });
  }

  /**
   * Fly mode on or off: the controls pause, and the mouse turns the view where the camera is
   * (the pointer captured where the browser allows it, else as it moves over the canvas). In
   * target mode, the target swings with the view.
   */
  setFlyMode(on: boolean) {
    if (on === this.flyOn) return;
    const document = this.element?.ownerDocument;
    if (!on) {
      this.flyOn = false;
      this.controls.enabled = this.controlsEnabled;
      if (document?.pointerLockElement === this.element)
        document?.exitPointerLock?.();
      this.changed();
      return;
    }
    this.controlsEnabled = this.controls.enabled;
    this.controls.enabled = false;
    this.flyOn = true;
    this.lookX = 0;
    this.lookY = 0;
    // The target ahead, so the view turns about the camera; in target mode, where it is.
    if (!this.targetOn) {
      this.controls.getPosition(position);
      this.controls.getTarget(target);
      this.frame(position, target, forward, right, up);
      this.place(
        position,
        target.copy(position).addScaledVector(forward, this.distance),
      );
    }
    const element = this.element as
      | (HTMLElement & {
          requestPointerLock?: (options?: {
            unadjustedMovement?: boolean;
          }) => unknown;
        })
      | null;
    // Raw movement where the browser has it: no acceleration, and no cursor put back to the
    // middle as movement. Refused (not supported), the lock as it comes; refused too, the mouse
    // turns the view as it moves over the canvas instead.
    const plain = () => {
      try {
        const request = element?.requestPointerLock?.();
        if (request instanceof Promise) request.catch(() => {});
      } catch {
        // No lock at all.
      }
    };
    try {
      const request = element?.requestPointerLock?.({
        unadjustedMovement: true,
      });
      if (request instanceof Promise) request.catch(plain);
    } catch {
      plain();
    }
    this.changed();
  }

  /**
   * Target mode on or off. On, the target is put `distance` ahead, the view as it was, and the
   * moving keys move it, the view following it (Backspace goes back to the view before, as one
   * step). Off, the target is kept; {@link cancel} puts it back instead.
   */
  setTargetMode(on: boolean) {
    if (on === this.targetOn) return;
    if (on) {
      this.remember();
      this.targetFrom = this.history[this.history.length - 1];
      this.controls.getPosition(position);
      this.controls.getTarget(target);
      this.frame(position, target, forward, right, up);
      this.place(
        position,
        target.copy(position).addScaledVector(forward, this.distance),
      );
      this.marker.copy(target);
      this.moving = false;
    } else this.targetFrom = null;
    this.targetOn = on;
    this.changed();
  }

  /**
   * End fly mode and target mode; from target mode, the target and the view put back at once as
   * they were before it.
   */
  cancel() {
    const from = this.targetOn ? this.targetFrom : null;
    this.setFlyMode(false);
    this.setTargetMode(false);
    if (!from) return;
    if (this.history[this.history.length - 1] === from) this.history.pop();
    this.apply(from, false);
    this.moving = false;
  }

  /** Show or hide the keys. */
  toggleHelp() {
    this.helpShown = !this.helpShown;
    this.changed();
  }

  /** The view now: where a flight lands, while one is under way. */
  view(): CameraView {
    this.controls.getPosition(scratch);
    const view: CameraView = {
      position: scratch.toArray(),
      target: this.controls.getTarget(scratch).toArray(),
      up: (this.upTurn?.to ?? this.camera.up).toArray(),
    };
    return view;
  }

  private get distance() {
    return this.options.distance ?? 1000;
  }

  private isHeld(modifier: CameraModifier | null) {
    if (!modifier) return false;
    if (modifier === 'Shift') return this.modifiers.shiftKey;
    if (modifier === 'Alt') return this.modifiers.altKey;
    if (modifier === 'Ctrl') return this.modifiers.ctrlKey;
    return this.modifiers.metaKey;
  }

  private isDown(action: (typeof HELD_ACTIONS)[number]) {
    return heldCameraKey(this.keys[action], this.held);
  }

  private setModifiers(state: CameraModifiers) {
    this.modifiers.shiftKey = state.shiftKey;
    this.modifiers.altKey = state.altKey;
    this.modifiers.ctrlKey = state.ctrlKey;
    this.modifiers.metaKey = state.metaKey;
  }

  // The view's frame at `p` looking at `t`: forward, right and up there (the globe's).
  private frame(
    p: Vector3,
    t: Vector3,
    outForward: Vector3,
    outRight: Vector3,
    outUp: Vector3,
  ) {
    if (this.options.upAt) this.options.upAt(p, outUp).normalize();
    else outUp.set(0, 1, 0);
    outForward.subVectors(t, p);
    if (outForward.lengthSq() < 1e-12)
      this.camera.getWorldDirection(outForward);
    outForward.normalize();
    outRight.crossVectors(outForward, outUp);
    if (outRight.lengthSq() < 1e-10)
      outRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    outRight.normalize();
  }

  // Turn `dir` by `dx`, `dy` pixels of the mouse's movement: about up, and toward or away from it.
  private turnView(dir: Vector3, upward: Vector3, dx: number, dy: number) {
    const rate = ((this.options.lookSpeed ?? 0.15) * Math.PI) / 180;
    const pitch = Math.asin(Math.min(Math.max(dir.dot(upward), -1), 1));
    heading.copy(dir).addScaledVector(upward, -dir.dot(upward));
    if (heading.lengthSq() < 1e-10)
      heading.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    heading.addScaledVector(upward, -heading.dot(upward)).normalize();
    heading.applyAxisAngle(upward, -dx * rate);
    const turned = Math.min(Math.max(pitch - dy * rate, -STEEPEST), STEEPEST);
    dir
      .copy(heading)
      .multiplyScalar(Math.cos(turned))
      .addScaledVector(upward, Math.sin(turned));
  }

  private place(p: Vector3, t: Vector3) {
    void this.controls.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, false);
  }

  // Over a globe, the camera's up turned to the globe's where it has moved to (`followUp`).
  private followUp(p: Vector3) {
    if (!this.options.upAt || this.options.followUp === false) return;
    this.options.upAt(p, up).normalize();
    if (this.camera.up.dot(up) < UP_DRIFT)
      applyCameraUp(this.camera, this.controls, up);
  }

  // The view: its up, then the move, at once or a flight (`smooth`). A flight to another up
  // turns the camera's as it goes (`turnUp`): set at once, the view would roll in the first
  // frame (35° flying out to the Earth from Volve, 165° flying back down).
  private apply(view: CameraView, smooth: boolean) {
    this.settleUp(false);
    const to = view.up ? new Vector3(...view.up).normalize() : null;
    const turning = !!to && smooth && this.camera.up.dot(to) < UP_DRIFT;
    if (to && !turning) applyCameraUp(this.camera, this.controls, to);
    const startPosition = this.controls.getPosition(new Vector3(), false);
    const startTarget = this.controls.getTarget(new Vector3(), false);
    void this.controls.setLookAt(...view.position, ...view.target, smooth);
    if (smooth) this.controls.normalizeRotations?.();
    if (!to || !turning) return;
    const endPosition = this.controls.getPosition(new Vector3(), true);
    const endTarget = this.controls.getTarget(new Vector3(), true);
    const startDirection = startTarget.clone().sub(startPosition).normalize();
    const endDirection = endTarget.clone().sub(endPosition).normalize();
    // The ups on screen: the camera's now, and the landing view's.
    const from = new Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const landing = to
      .clone()
      .addScaledVector(endDirection, -to.dot(endDirection));
    if (landing.lengthSq() < 1e-8) landing.copy(from);
    this.upTurn = {
      to,
      from,
      rotation: new Quaternion().setFromUnitVectors(from, landing.normalize()),
      startDirection,
      sweep: startDirection.angleTo(endDirection),
      progress: 0,
      startPosition,
      startTarget,
      endPosition,
      endTarget,
    };
  }

  // In a flight to another up: the camera's up on screen turned as far as the view has, which the
  // controls draw the view with. Landed, the view's up is the controls' own; taken over by another
  // move (a drag, the keys), it is too, the camera held where it is.
  private turnUp() {
    const turn = this.upTurn;
    if (!turn) return;
    this.controls.getPosition(turnPosition, true);
    this.controls.getTarget(turnTarget, true);
    if (
      turnPosition.distanceToSquared(turn.endPosition) > 1e-6 ||
      turnTarget.distanceToSquared(turn.endTarget) > 1e-6
    ) {
      this.settleUp(false);
      return;
    }
    this.controls.getPosition(turnPosition, false);
    this.controls.getTarget(turnTarget, false);
    const left = Math.max(
      remaining(turnPosition, turn.startPosition, turn.endPosition),
      remaining(turnTarget, turn.startTarget, turn.endTarget),
    );
    if (left === 0) {
      this.settleUp(true);
      return;
    }
    let progress = 1 - left;
    if (turn.sweep > MIN_SWEEP) {
      turnDirection.subVectors(turnTarget, turnPosition).normalize();
      progress = Math.min(
        turnDirection.angleTo(turn.startDirection) / turn.sweep,
        1,
      );
    }
    turn.progress = Math.max(turn.progress, progress);
    upTurned.identity().slerp(turn.rotation, turn.progress);
    this.camera.up.copy(turn.from).applyQuaternion(upTurned);
  }

  // The flight's up, the view's, handed to the controls; not landed, the camera held where it is.
  private settleUp(landed: boolean) {
    const turn = this.upTurn;
    if (!turn) return;
    this.upTurn = null;
    if (!landed) {
      this.controls.getPosition(turnPosition, false);
      this.controls.getTarget(turnTarget, false);
      this.place(turnPosition, turnTarget);
    }
    applyCameraUp(this.camera, this.controls, settledUp.copy(turn.to));
  }
  private remember() {
    this.history.push(this.view());
    if (this.history.length > HISTORY) this.history.shift();
  }

  private changeSpeed(by: number) {
    this.speedLevel = Math.min(
      Math.max(this.speedLevel + by, SPEED_LEVELS[0]),
      SPEED_LEVELS[1],
    );
    const factor = this.speed;
    this.notify(
      `Speed ${factor >= 1 ? factor : `1/${Math.round(1 / factor)}`}×`,
    );
  }

  private notify(message: string) {
    this.message = message;
    this.messageCount++;
    this.changed();
  }

  private changed() {
    this.options.onChange?.({
      fly: this.flyOn,
      target: this.targetOn,
      speed: this.speed,
      help: this.helpShown,
      message: this.message,
      messageCount: this.messageCount,
    });
  }
}

// The share of the way from `start` to `end` still to go at `now`: 0 there.
function remaining(now: Vector3, start: Vector3, end: Vector3): number {
  const left = now.distanceTo(end);
  if (left < 1e-6) return 0;
  const whole = start.distanceTo(end);
  return whole > 0 ? Math.min(left / whole, 1) : 0;
}

function parseBindings(
  bindings: CameraNavigationBindings,
): Record<CameraNavigationKeyAction, ParsedCameraKey[]> {
  const parsed = {} as Record<CameraNavigationKeyAction, ParsedCameraKey[]>;
  for (const [action, keys] of Object.entries(bindings)) {
    if (CAMERA_MODIFIER_ACTIONS.has(action)) continue;
    parsed[action as CameraNavigationKeyAction] = (keys as string[]).map(
      parseCameraKey,
    );
  }
  return parsed;
}

// `press` as it would be without `modifier` held. Its fields copied one by one: a
// `KeyboardEvent`'s are getters on its prototype, which a spread leaves out.
function without(
  press: CameraKeyPress,
  modifier: CameraModifier,
): CameraKeyPress {
  return {
    code: press.code,
    key: press.key,
    shiftKey: press.shiftKey && modifier !== 'Shift',
    altKey: press.altKey && modifier !== 'Alt',
    ctrlKey: press.ctrlKey && modifier !== 'Ctrl',
    metaKey: press.metaKey && modifier !== 'Meta',
  };
}

function usesAlt(
  bindings: CameraNavigationBindings,
  keys: Record<CameraNavigationKeyAction, ParsedCameraKey[]>,
): boolean {
  return (
    [
      bindings.boost,
      bindings.precision,
      bindings.goThere,
      bindings.instant,
    ].includes('Alt') ||
    Object.values(keys).some(list => list.some(key => key.alt))
  );
}
