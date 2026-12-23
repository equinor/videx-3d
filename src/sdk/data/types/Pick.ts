/**
 * Where a wellbore meets a stratigraphic boundary, from the `picks` data set.
 *
 * @group Data
 */
export type Pick = {
  /** Its id. */
  id: string;
  /** The wellbore. */
  wellboreId: string;
  /** The boundary: the `top` or `base` of a unit in the stratigraphic column. */
  pickIdentifier: string;
  /** Measured depth below mean sea level, in metres. */
  mdMsl: number;
  /** Vertical depth below mean sea level, in metres. */
  tvdMsl?: number;
  /** Anything else known of it. */
  properties?: Record<string, any>;
};
