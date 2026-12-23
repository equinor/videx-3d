/**
 * A tool of a wellbore's completion, from the `completion-tools` data set. Lengths are in
 * metres.
 *
 * @group Data
 */
export type CompletionTool = {
  /** Its name, as its label shows. */
  name: string;
  /** Its top: measured depth below mean sea level. */
  mdTopMsl: number;
  /** Its bottom: measured depth below mean sea level. */
  mdBottomMsl: number;
  /** Its length. */
  length: number;
  /** Its diameter at the top. */
  diameterTop: number;
  /** Its diameter at the bottom. */
  diameterBottom: number;
  /** Its greatest diameter. */
  diameterMax: number;
  /** The diameter that passes through it. */
  diameterDrift: number;
  /**
   * What kind of tool it is, which decides how it is drawn: see
   * `completionToolsMaterialIndices`.
   */
  category: string;
};
