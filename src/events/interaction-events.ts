import { EventEmitterCallback } from '../components/EventEmitter/EventEmitterContext';

/**
 * The pointer handlers a component takes. They need an `EventEmitter` around it.
 */
export type PointerEvents = {
  /** Called when the pointer comes over it. Needs an `EventEmitter`. */
  onPointerEnter?: EventEmitterCallback;
  /** Called when the pointer leaves it. */
  onPointerLeave?: EventEmitterCallback;
  /** Called as the pointer moves over it. */
  onPointerMove?: EventEmitterCallback;
  /** Called when it is clicked. */
  onPointerClick?: EventEmitterCallback;
};
