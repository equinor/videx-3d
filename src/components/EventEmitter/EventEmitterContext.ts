import { createContext, useContext } from 'react';
import { Camera, Material, Object3D } from 'three';
import { Vec2, Vec3 } from '../../sdk';

/**
 * Which modifier keys are held.
 */
export type KeysPressed = {
  /** Alt is held. */
  altKey: boolean;
  /** Ctrl is held. */
  ctrlKey: boolean;
  /** Shift is held. */
  shiftKey: boolean;
};

/**
 * What a handler of an `EventEmitter`'s events is given.
 */
export type EventEmitterCallbackEvent = {
  /** The object that was registered. */
  target: Object3D;
  /** The mesh, line or points hit: the object registered, or something in it. */
  source: Object3D;
  /** Which one was hit, where one mesh draws many. */
  instanceIndex?: number;
  /** The point hit, in the world. */
  position?: Vec3;
  /** Where the pointer is in the view, from −1 to 1 each way. */
  pointer: Vec2;
  /** The camera the view is drawn with. */
  camera: Camera;
  /** The canvas. */
  domElement: HTMLElement;
  /** The modifier keys held. */
  keys: KeysPressed;
  /**
   * Which mouse button started the click (`0` left, `1` middle, `2` right), as
   * `PointerEvent.button`. Set on `click` only — the other handlers fire while no
   * button is down.
   */
  button?: number;
  /** What was given as `ref` when the object was registered: a wellbore's id, say. */
  ref: any;
};

/**
 * A handler of an `EventEmitter`'s events.
 */
export type EventEmitterCallback = (event: EventEmitterCallbackEvent) => void;

/**
 * An object to register with the `EventEmitter`, and what to call.
 */
export type Listener = {
  /** The object: everything in it is picked with it. */
  object: Object3D;
  /**
   * More objects picked as this listener's (each with what lies under it), wherever they are:
   * in the scene, or outside it, drawn there by a pass of their own (a draped layer's draws in
   * the relief's overlay), which a pick draws after the scene into the same patch. The events'
   * `target` is still `object`.
   */
  objects?: Object3D[];
  /** Handed on with every event, to tell what was hit. */
  ref?: any;
  /** How far beside it still counts as a hit, in pixels. For thin or small objects. */
  threshold?: number;
  /** What to call: `enter`, `leave`, `move` and `click`. */
  handlers: Record<string, EventEmitterCallback>;
  /** A material to pick it with, instead of the emitter's own. */
  customMaterial?: Material;
};

/**
 * A mesh, line or points of a registered object, as the picking knows it.
 */
export type Emitter = {
  /** The three.js object. */
  source: Object3D;
  /** How deep it lies in the registered object. */
  depth: number;
  /** The id of the object it was registered by. */
  listener: number;
  /** Whether it draws many instances. */
  instanced: boolean;
  /** How many. */
  instanceCount: number;
  /** How far beside it still counts as a hit, in pixels. */
  threshold: number;
  /** the traversal that last saw this object (see `PickingHelper.updateListeners`) */
  generation?: number;
};

/**
 * What an id in the picking buffer stands for.
 */
export type ObjectMapEntry = {
  /** The emitter. */
  emitter: number;
  /** The instance. */
  index: number;
};

/**
 * What `useEventEmitter` gives.
 * @expand
 */
export type EventEmitterContextProps = {
  /** Register an object and its handlers. Returns a function that removes it. */
  register: (listener: Listener) => () => void;
  /** Pick again, though the pointer has not moved: when something has changed under it. */
  update: () => void;
};

/**
 * Context for registering event handlers to the `EventEmitter`
 *
 * @see {@link EventEmitter}
 *
 * @group Contexts
 */
export const EventEmitterContext = createContext<EventEmitterContextProps>(
  null!,
);

/**
 * Used to register event handlers for renderable components.
 *
 * @example
 * const eventHandler = useEventEmitter()
 *
 * @remarks
 * Nothing is picked while no listener is registered, so an `EventEmitter` costs
 * nothing until one is. Call `update()` when what is under a still pointer
 * changes on its own (the emitter otherwise picks again only when the pointer, the
 * camera or the listeners change).
 *
 * An optional `threshold` may be given with the listener. This is used
 * to weight the distance when performing GPU picking, making objects with a
 * higher threshold more likely to be hit. This is usually used for thin/small objects,
 * which may otherwise be hard to hit.
 *
 * An object drawing many things from one mesh (features worked out per pixel by its shader)
 * may claim a range of ids: `userData.emitterIds = n`, its picking material writing
 * `emitterId + i` for the thing `i` under each pixel (0 to n − 1), which the events report
 * as `instanceIndex`, as an instance's (enter and leave as it changes).
 * @example
 *
 * useEffect(() => {
 *   if (!eventHandler || !ref.current) return
 *   const handlers: Record<string, EventEmitterCallback> = {}
 *
 *   if (onPointerClick) handlers.click = onPointerClick
 *   if (onPointerEnter) handlers.enter = onPointerEnter
 *   if (onPointerLeave) handlers.leave = onPointerLeave
 *   if (onPointerMove) handlers.move = onPointerMove
 *
 *   if (Object.keys(handlers).length === 0) return
 *   // returns the unregister function, which the effect cleanup calls
 *   return eventHandler.register({ object: ref.current, handlers, ref: id })
 * }, [eventHandler, onPointerClick, onPointerEnter, onPointerLeave, onPointerMove])
 *
 * @see {@link EventEmitter}
 *
 * @group Hooks
 */
export const useEventEmitter = () => useContext(EventEmitterContext);
