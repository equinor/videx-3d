import { PackedBufferGeometry } from '../../../sdk';

/**
 * The name of the generator for `TubeTrajectory`.
 *
 * @group Generators
 */
export const tubeTrajectory = 'tubeTrajectory';

/**
 * What the `tubeTrajectory` generator returns: the tube, packed for sending.
 *
 * @group Generators
 */
export type tubeTrajectoryGeneratorResponse = PackedBufferGeometry;
