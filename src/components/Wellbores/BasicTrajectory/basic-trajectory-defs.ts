import { PackedBufferGeometry } from '../../../sdk';

/**
 * The name of the generator for `BasicTrajectory`.
 *
 * @group Generators
 */
export const basicTrajectory = 'basicTrajectory';

/**
 * What the `basicTrajectory` generator returns: the line, packed for sending.
 *
 * @group Generators
 */
export type BasicTrajectoryGeneratorResponse = PackedBufferGeometry;
