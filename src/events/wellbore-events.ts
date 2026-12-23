import { Object3D } from 'three';
import { Vec3 } from '../sdk';

/**
 * The name of the `WellboreSelectedEvent`.
 */
export const wellboreSelectedEventType = 'wellbore-selected' as const;
/**
 * The name of the `WellboreAddedEvent`.
 */
export const wellboreAddedEventType = 'wellbore-added' as const;
/**
 * The name of the `WellboreRemovedEvent`.
 */
export const wellboreRemovedEventType = 'wellbore-removed' as const;

/**
 * What a `WellboreAddedEvent` tells.
 */
export interface WellboreAddedEventDetails {
  /** The wellbore's id. */
  id: string;
  /** Its three.js object. */
  object: Object3D;
}

/**
 * What a `WellboreRemovedEvent` tells.
 */
export interface WellboreRemovedEventDetails {
  /** The wellbore's id. */
  id: string;
}

/**
 * What a `WellboreSelectedEvent` tells.
 */
export interface WellboreSelectedEventDetails {
  /** The wellbore's id. */
  id: string;
  /** The point selected, in the world. */
  position?: Vec3;
  /** The depth selected, in metres. */
  depth?: number;
  /** Whether the camera should go there. */
  flyTo?: boolean;
}

/**
 * Wellbore selected event
 * @event
 */
export class WellboreSelectedEvent extends CustomEvent<WellboreSelectedEventDetails> {
  constructor(detail: WellboreSelectedEventDetails) {
    super(wellboreSelectedEventType, { detail });
  }
}

/**
 * Wellbore added event
 * @event
 */
export class WellboreAddedEvent extends CustomEvent<WellboreAddedEventDetails> {
  constructor(detail: WellboreAddedEventDetails) {
    super(wellboreAddedEventType, { detail });
  }
}

/**
 * Wellbore removed event
 * @event
 */
export class WellboreRemovedEvent extends CustomEvent<WellboreRemovedEventDetails> {
  constructor(detail: WellboreRemovedEventDetails) {
    super(wellboreRemovedEventType, { detail });
  }
}

declare global {
  interface WindowEventMap {
    [wellboreSelectedEventType]: WellboreSelectedEvent;
    [wellboreAddedEventType]: WellboreAddedEvent;
    [wellboreRemovedEventType]: WellboreRemovedEvent;
  }
}
