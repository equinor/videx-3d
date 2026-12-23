import { useMemo } from 'react';
import type {
  CoordinatesTransformFunction,
  PlanarPolygonGeometry,
} from '../../sdk/geometries/planar-geometry';
import { createWellboreOutline } from '../../sdk/geometries/wellbore-outline';
import { useWellborePaths } from './useWellborePaths';

export type FieldOutlineOptions = {
  /** buffer margin around every trajectory, scene units (default 1500) */
  radius?: number;
  /** restrict to these wellbores; default is every wellbore with a position log */
  wellboreIds?: string[];
  /**
   * Remap scene XZ to the frame the caller works in. Mirroring is safe: the
   * outline is contoured AFTER the transform, so ring winding comes out right.
   * Three.js shapes are authored in XY with north up, so they want
   * `([x, z]) => [x, -z]`.
   */
  transform?: CoordinatesTransformFunction;
};

/**
 * The demo field's footprint, **derived from the wells** rather than read from a
 * field-outline file — storybook only.
 *
 * ⭐ A checked-in outline is a CRS trap: its coordinates only mean anything against
 * one field's origin and UTM zone, so swapping the dataset silently puts it in the
 * wrong place. Buffering the trajectories instead makes the footprint a
 * consequence of the data, correct for whichever field is loaded.
 *
 * The work is {@link createWellboreOutline}'s: each trajectory is buffered by
 * `radius` into a distance field and contoured, so the result is concave, follows
 * the well corridors, and splits into several components (or grows holes) exactly
 * where the buffers fail to meet.
 *
 * @returns the outline, or `null` until the position logs have loaded
 */
export const useFieldOutline = (
  options: FieldOutlineOptions = {},
): PlanarPolygonGeometry | null => {
  const { radius = 1500, wellboreIds, transform } = options;
  const paths = useWellborePaths({ wellboreIds, transform });

  return useMemo(() => {
    if (paths.length === 0) return null;
    return createWellboreOutline(paths, {
      radius,
      feather: 1,
      smoothing: 2,
    });
  }, [paths, radius]);
};
