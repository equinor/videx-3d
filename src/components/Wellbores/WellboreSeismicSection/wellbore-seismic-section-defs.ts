import { PackedBufferGeometry } from '../../../sdk';

/**
 * The name of the generator for `WellboreSeismicSection`.
 *
 * @group Generators
 */
export const wellboreSeismicSection = 'wellboreSeismicSection';

/**
 * What the `wellboreSeismicSection` generator returns: the curtain, and the seismic to draw on
 * it.
 *
 * @group Generators
 */
export type WellboreSeismicSectionGeneratorResponse = {
  /** The curtain. */
  geometry: PackedBufferGeometry;
  /** The seismic, and the range of its values. */
  data: {
    array: Float32Array;
    width: number;
    height: number;
    min: number;
    max: number;
  };
};
