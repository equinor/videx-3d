/**
 * A perforated stretch of a wellbore, from the `perforations` data set.
 *
 * @group Data
 */
export type PerforationInterval = {
  /** Its type. */
  type: string;
  /** Whether it is open. Only open ones are drawn. */
  status: 'Open' | 'Closed';
  /** How closely it is perforated, in shots per foot. */
  density?: number;
  /** The angle between one shot and the next, in degrees. */
  phase?: number;
  /** A remark. */
  comment: string;
  /** Its top: measured depth below mean sea level, in metres. */
  mdTopMsl: number;
  /** Its bottom: measured depth below mean sea level, in metres. */
  mdBottomMsl: number;
};
