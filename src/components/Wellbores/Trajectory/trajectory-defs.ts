import { Vec3 } from '../../../sdk';

/**
 * The name of the generator for `Trajectory`.
 *
 * @group Generators
 */
export const trajectory = 'trajectory';

/**
 * Per-wellbore instanced-tube segment data produced by the {@link trajectory}
 * generator. Radius is intentionally NOT part of this payload — it is applied as a
 * shader uniform so thickness can change without regenerating the geometry.
 *
 * The `attributesBuffer` is an interleaved buffer with a stride of 10 floats per
 * curve position: `position(3), tangent(3), normal(3), curvePosition(1)` where
 * `normal` is the stable (rotation-minimizing) frame normal used as the ring base
 * direction, and `curvePosition` is the global curve position in the range 0..1.
 *
 * `measuredLength` is the full measured length of the wellbore in metres, used to
 * scale world-unit map UVs (metres) from the normalized global curve position.
 * `measuredTop` is the measured depth (MSL) at the top of the trajectory in metres,
 * used as the datum for depth-marker bands.
 */
export type TrajectorySegmentsType = {
  /** The points along the path, for the shader. */
  attributesBuffer: Float32Array;
  /** How many segments the full path has. */
  segments: number;
  /** The path's length, in metres. */
  measuredLength: number;
  /** The measured depth the path begins at, in metres. */
  measuredTop: number;
  /** A sphere around the path. */
  boundingSphere: {
    center: Vec3;
    radius: number;
  };
  /** coarser copies for far views, by ascending `tolerance` */
  levels?: TrajectoryLevel[];
};

/**
 * A coarser copy of a trajectory's segment data: a subset of its curve positions, with
 * their rows copied unchanged, whose chords stay within `tolerance` metres of it. Same
 * layout as {@link TrajectorySegmentsType.attributesBuffer}; the first and last
 * positions are always kept.
 */
export type TrajectoryLevel = {
  /** How far it may stray from the full path, in metres. */
  tolerance: number;
  /** The points along it, for the shader. */
  attributesBuffer: Float32Array;
  /** How many segments it has. */
  segments: number;
};

/**
 * What the `trajectory` generator returns: the path, at several levels of detail.
 *
 * @group Generators
 */
export type TrajectoryGeneratorResponse = TrajectorySegmentsType | null;

/**
 * A depth interval used to colour a {@link Trajectory} by data instead of a single
 * diffuse colour. `from`/`to` are MEASURED depth referenced to mean sea level (MSL) in
 * metres (the same datum as the depth-marker bands). Where a point on the tube falls
 * inside an interval, its colour is replaced by the interval `color`; points outside
 * every interval keep the trajectory's base `color`.
 *
 * Intervals are expected to be non-overlapping; if they overlap, the first match in
 * array order wins. Colours are de-duplicated into a small palette internally, so many
 * intervals may share a colour cheaply.
 */
export type TrajectoryColorInterval = {
  /** Start measured depth (MSL) in metres. */
  from: number;
  /** End measured depth (MSL) in metres. */
  to: number;
  /** Interval colour (any CSS colour string). */
  color: string;
};
