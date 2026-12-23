/**
 * A casing of a wellbore, from the `casings` data set. Lengths are in metres.
 *
 * @group Data
 */
export type CasingItem = {
  /** Its top: measured depth below mean sea level. */
  mdTopMsl: number;
  /** Its bottom: measured depth below mean sea level. */
  mdBottomMsl: number;
  /** Its outer diameter. */
  outerDiameter: number;
  /** Its inner diameter. 0: 5 % less than the outer. */
  innerDiameter: number;
  /** Its type. */
  type: string;
  /** Whether it is the shoe at the foot of a casing. */
  isShoe?: boolean;
  /** Anything else known of it. `Diameter` and `Type` are written on its label. */
  properties: Record<string, string>;
};
