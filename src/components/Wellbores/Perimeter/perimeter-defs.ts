import { PackedBufferGeometry } from '../../../sdk';

/**
 * The name of the generator for `Perimeter`.
 *
 * @group Generators
 */
export const perimeterGeometry = 'perimeterGeometry';

/**
 * What the `perimeterGeometry` generator returns: the cylinder, packed for sending.
 *
 * @group Generators
 */
export type PerimeterGeneratorResponse = PackedBufferGeometry;
