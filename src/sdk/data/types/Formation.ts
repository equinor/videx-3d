/**
 * Where a wellbore enters or leaves a formation.
 *
 * @group Data
 */
export type FormationBoundary = {
  /** Measured depth below mean sea level, in metres. */
  mdMsl: number;
  /** Vertical depth below mean sea level, in metres. */
  tvdMsl?: number;
  /** Anything else known of it. */
  properties?: Record<string, any>;
};

/**
 * A formation a wellbore passes through, from the `formations` data set.
 *
 * @group Data
 */
export type Formation = {
  /** The wellbore. */
  wellboreId: string;
  /** The stratigraphic column it is a unit of. */
  stratColumnId: string;
  /** Where the wellbore enters it. */
  entry: FormationBoundary;
  /** Where the wellbore leaves it. */
  exit: FormationBoundary;
  /** Its name. */
  name: string;
  /** What kind of unit it is: a group, a formation, a member. */
  type?: string;
  /** How deep in the column's hierarchy it is: the higher, the more detailed. */
  level: number;
  /** Its colour. */
  color: string;
  /** Anything else known of it. */
  properties?: Record<string, any>;
};

/**
 * A stretch of a wellbore in one formation, the most detailed there.
 *
 * @group Data
 */
export type MergedFormationInterval = {
  /** Where it begins: measured depth below mean sea level, in metres. */
  mdMslFrom: number;
  /** Where it ends: measured depth below mean sea level, in metres. */
  mdMslTo: number;
  /** The formation's name. */
  name: string;
  /** The formation's level in the column's hierarchy. */
  level: number;
  /** The formation's colour. */
  color: string;
  /** Anything else known of it. */
  properties?: Record<string, any>;
};

/**
 * The top or the base of a formation along a wellbore.
 *
 * @group Data
 */
export type FormationMarker = {
  /** The formation's name. */
  name: string;
  /** The formation's colour. */
  color: string;
  /** Measured depth below mean sea level, in metres. */
  mdMsl: number;
  /** Vertical depth below mean sea level, in metres. */
  tvdMsl?: number;
  /** Which it is. */
  type: 'top' | 'base';
  /** The formation's level in the column's hierarchy. */
  level: number;
};
