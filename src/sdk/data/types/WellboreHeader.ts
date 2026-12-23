/**
 * A wellbore, from the `wellbore-headers` data set. Depths are in metres below mean sea level.
 *
 * @group Data
 */
export type WellboreHeader = {
  /** Its id. */
  id: string;
  /** Its name. */
  name: string;
  /** The name of the well it belongs to. */
  well: string;
  /** How far the rotary table is above mean sea level, in metres. */
  depthReferenceElevation: number;
  /** Where it leaves its parent, as measured depth; null for none. */
  kickoffDepthMsl: number | null;
  /** The name of the wellbore it leaves; null for none. */
  parent: string | null;
  /** When it was drilled; null if it is not. */
  drilled: Date | null;
  /** The wellhead's easting, in metres. */
  easting: number;
  /** The wellhead's northing, in metres. */
  northing: number;
  /** Its total length, as measured depth. */
  depthMdMsl: number;
  /** The depth of the water, in metres; null if it is not known. */
  waterDepth: number | null;
  /** Its status, such as `'operating'` or `'drilling'`. */
  status: string;
  /** Anything else known of it. */
  properties?: Record<string, any>;
};
