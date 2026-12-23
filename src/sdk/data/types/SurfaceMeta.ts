/**
 * A depth surface, from the `surface-meta` data set: its grid, and the range of its depths. The
 * depths themselves are in `surface-values`.
 *
 * @group Data
 */
export type SurfaceMeta = {
  /** Its id, which its values are read by. */
  id: string;
  /** A name to show for it. */
  name: string;
  /** A description to show for it. */
  description?: string;
  /** The map its coordinates are in. For information: it is placed by the `UtmArea` it is in. */
  projection: string;
  /** Its shallowest depth, in metres below mean sea level. */
  min: number;
  /**
   * Its deepest depth, in metres below mean sea level. Its values are stored as `max - depth`.
   */
  max: number;
  /** The depth at the start of the colour ramp, by default. */
  displayMin: number;
  /** The depth at the end of the colour ramp, by default. */
  displayMax: number;
  /** A colour for it. */
  color: string;
  /** How you want it shown. Not used by the library. */
  visualization: string;
  /**
   * Its grid, as an IRAP header describes it: the number of columns and rows (`nx`, `ny`), the
   * distance between them (`xinc`, `yinc`), the map coordinates of its corner (`xori`, `yori`)
   * and of the opposite one (`xmax`, `ymax`), and its rotation in degrees (`rot`).
   */
  header: {
    ny: number;
    xori: number;
    xmax: number;
    yori: number;
    ymax: number;
    xinc: number;
    yinc: number;
    nx: number;
    rot: number;
  };
};
