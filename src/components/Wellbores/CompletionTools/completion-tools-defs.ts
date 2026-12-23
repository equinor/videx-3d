import { PackedBufferGeometry } from '../../../sdk';

/**
 * The name of the generator for `CompletionTools`.
 *
 * @group Generators
 */
export const completionTools = 'completionTools';

/**
 * What the `completionTools` generator returns: one mesh, with a group for each category.
 *
 * @group Generators
 */
export type CompletionToolsGeneratorResponse = PackedBufferGeometry;

/**
 * Which of `CompletionTools`' materials each category of tool is drawn with.
 *
 * @group Generators
 */
export const completionToolsMaterialIndices: Record<string, number> = {
  'blank pipe': 0,
  tube: 1,
  packer: 2,
  gauge: 3,
  plug: 4,
  pbr: 5,
  'safety valve': 6,
  spm: 7,
  screen: 8,
  tracer: 9,
  unknown: 10,
};
