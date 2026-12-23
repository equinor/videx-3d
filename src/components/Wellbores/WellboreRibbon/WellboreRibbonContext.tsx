import { createContext } from 'react';
import { InstancedBufferGeometry } from 'three';
import { Trajectory, Vec3 } from '../../../sdk';

/**
 * WellboreRibbonContext props
 * @expand
 */
export type WellboreRibbonContextProps = {
  /** The wellbore's path. */
  trajectory: Trajectory;
  /** The strip's shape, for the stripes to draw on. */
  geometry: InstancedBufferGeometry;
  /** The way the strip is turned: toward the camera. */
  direction: Vec3;
};

/**
 * WellboreRibbon context
 * @group Contexts
 */
export const WellboreRibbonContext =
  createContext<WellboreRibbonContextProps | null>(null);
