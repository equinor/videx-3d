import { DepthReferencePoint } from '../sdk';

/**
 * DepthChangedEvent name
 */
export const depthChangedType = 'depth-changed' as const;

/**
 * What a `DepthChangedEvent` tells.
 */
export interface DepthChangedEventDetails {
  /** The depth, in metres. */
  depth: number;
  /** What it is counted from. */
  referencePoint: DepthReferencePoint;
  /** Who changed it. */
  source: string;
}

/**
 * Depth changed
 * @event
 */
export class DepthChangedEvent extends CustomEvent<DepthChangedEventDetails> {
  constructor(detail: DepthChangedEventDetails) {
    super(depthChangedType, { detail });
  }
}
declare global {
  interface WindowEventMap {
    [depthChangedType]: DepthChangedEvent;
  }
}
