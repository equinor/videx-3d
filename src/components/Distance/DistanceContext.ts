import { createContext } from 'react';

/**
 * The distance a `Bounds` or a `WellboreBounds` measures, for what is inside it.
 * @expand
 */
export type DistanceContextProps = {
  /**
   * The camera's distance, in world units, kept up to date each frame. Infinity where nothing
   * measures it.
   */
  current: number;
  /** How much `current` may exceed the true distance, when the provider knows. */
  tolerance?: number;
};

/**
 * A context for providing an object's distance to the camera. This will allow child
 * components to use the `Distance` component.
 *
 * @see {@link Distance}
 *
 * @group Contexts
 */
export const DistanceContext = createContext<DistanceContextProps>({
  current: Infinity,
});
