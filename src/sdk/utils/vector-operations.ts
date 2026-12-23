import { Vec2, Vec3 } from '../types/common';
import { clamp } from './numbers';
import { PI2 } from './trigonometry';

// Vec3
/**
 * A vector the other way.
 *
 * @group Utils
 */
export function negateVec3(vec: Vec3) {
  vec[0] = -vec[0];
  vec[1] = -vec[1];
  vec[2] = -vec[2];
  return vec;
}

/**
 * A vector from an array of numbers, by its place among the vectors.
 *
 * @group Utils
 */
export function getVec3(buffer: number[], id: number): Vec3 {
  return [buffer[id], buffer[id + 1], buffer[id + 2]];
}

/**
 * Write a vector into an array of numbers, by its place among the vectors.
 *
 * @group Utils
 */
export function setVec3(buffer: number[], id: number, value: Vec3): void {
  buffer[id] = value[0];
  buffer[id + 1] = value[1];
  buffer[id + 2] = value[2];
}

/**
 * The sum of two vectors.
 *
 * @group Utils
 */
export function addVec3(v1: Vec3, v2: Vec3): Vec3 {
  return [v1[0] + v2[0], v1[1] + v2[1], v1[2] + v2[2]];
}

/**
 * The first vector less the second.
 *
 * @group Utils
 */
export function subVec3(v1: Vec3, v2: Vec3): Vec3 {
  return [v1[0] - v2[0], v1[1] - v2[1], v1[2] - v2[2]];
}

/**
 * A vector times a number.
 *
 * @group Utils
 */
export function scaleVec3(vec: Vec3, factor: number): Vec3 {
  vec[0] = vec[0] * factor;
  vec[1] = vec[1] * factor;
  vec[2] = vec[2] * factor;
  return vec;
}

/**
 * A vector's length.
 *
 * @group Utils
 */
export function lengthVec3(vec: Vec3): number {
  const sqrDist = vec[0] ** 2 + vec[1] ** 2 + vec[2] ** 2;
  return sqrDist > 0 ? Math.sqrt(sqrDist) : 0;
}

/**
 * The cross product of two vectors: square to both.
 *
 * @group Utils
 */
export function crossVec3(v1: Vec3, v2: Vec3): Vec3 {
  return [
    v1[1] * v2[2] - v1[2] * v2[1],
    v1[2] * v2[0] - v1[0] * v2[2],
    v1[0] * v2[1] - v1[1] * v2[0],
  ];
}

/**
 * The dot product of two vectors.
 *
 * @group Utils
 */
export function dotVec3(v1: Vec3, v2: Vec3): number {
  return v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2];
}

/**
 * A vector the same way, of length 1.
 *
 * @group Utils
 */
export function normalizeVec3(v: Vec3): Vec3 {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (!l) return [0, 0, 0]; // throw instead?

  v[0] = v[0] / l;
  v[1] = v[1] / l;
  v[2] = v[2] / l;
  return v;
}

/**
 * The point a share `t` of the way between two.
 *
 * @group Utils
 */
export function mixVec3(v1: Vec3, v2: Vec3, t = 0.5): Vec3 {
  const t2 = 1 - t;
  return [
    v1[0] * t2 + v2[0] * t,
    v1[1] * t2 + v2[1] * t,
    v1[2] * t2 + v2[2] * t,
  ];
}

/**
 * A copy of a vector.
 *
 * @group Utils
 */
export function copyVec3(vec: Vec3): Vec3 {
  return [vec[0], vec[1], vec[2]];
}

/**
 * The angle between two vectors, in radians.
 *
 * @group Utils
 */
export function angleVec3(v1: Vec3, v2: Vec3): number {
  const denominator = Math.sqrt(
    (v1[0] ** 2 + v1[1] ** 2 + v1[2] ** 2) *
      (v2[0] ** 2 + v2[1] ** 2 + v2[2] ** 2),
  );
  if (denominator === 0) return PI2;

  const theta = dotVec3(v1, v2) / denominator;
  return Math.acos(clamp(theta, -1, 1));
}

/**
 * A vector turned about an axis by an angle in radians.
 *
 * @group Utils
 */
export function rotateVec3(
  vector: Vec3,
  axis: Vec3 = [0, 1, 0],
  angle = 0,
): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  const t = 1 - c;

  const vx = vector[0];
  const vy = vector[1];
  const vz = vector[2];

  const ax = axis[0];
  const ay = axis[1];
  const az = axis[2];

  const tx = t * ax,
    ty = t * ay;

  return [
    (tx * ax + c) * vx + (tx * ay - s * az) * vy + (tx * az + s * ay) * vz,
    (tx * ay + s * az) * vx + (ty * ay + c) * vy + (ty * az - s * ax) * vz,
    (tx * az - s * ay) * vx + (ty * az + s * ax) * vy + (t * az * az + c) * vz,
  ];
}

/**
 * The direction from one point to another, of length 1.
 *
 * @group Utils
 */
export function directionVec3(v1: Vec3, v2: Vec3): Vec3 {
  return normalizeVec3(subVec3(v2, v1));
}

/**
 * A bounds shape for distance-based level of detail: a bounding `sphere`, an
 * axis-aligned bounding `box` (as `[min, max]`) or a single `position`. Consumed by the
 * `Bounds` component and {@link distanceToBounds}.
 */
export type BoundsShape = {
  /** Bounding sphere. Highest precedence. */
  sphere?: { center: Vec3; radius: number };
  /** Axis-aligned bounding box as `[min, max]`. Used when `sphere` is unset. */
  box?: [Vec3, Vec3];
  /** A single point. Lowest precedence. */
  position?: Vec3;
};

/**
 * Non-negative distance from `point` to a {@link BoundsShape} — `0` when the point is
 * inside or on the shape. Precedence when several are set: `sphere` > `box` >
 * `position`; returns `Infinity` when none is provided. Pure math (no rendering
 * dependencies), so it can drive level-of-detail decisions and be unit tested directly.
 *
 * Mirrors three.js' `Sphere`/`Box3.distanceToPoint` (clamped to `0` on the inside).
 */
export function distanceToBounds(point: Vec3, bounds: BoundsShape): number {
  if (bounds.sphere) {
    const d =
      lengthVec3(subVec3(point, bounds.sphere.center)) - bounds.sphere.radius;
    return d > 0 ? d : 0;
  }
  if (bounds.box) {
    const [min, max] = bounds.box;
    // Component-wise gap to the box (0 on the inside of each axis), then its length.
    const dx =
      point[0] < min[0] ? min[0] - point[0] : Math.max(0, point[0] - max[0]);
    const dy =
      point[1] < min[1] ? min[1] - point[1] : Math.max(0, point[1] - max[1]);
    const dz =
      point[2] < min[2] ? min[2] - point[2] : Math.max(0, point[2] - max[2]);
    return lengthVec3([dx, dy, dz]);
  }
  if (bounds.position) {
    return lengthVec3(subVec3(point, bounds.position));
  }
  return Infinity;
}

/**
 * The distance between two points.
 *
 * @group Utils
 */
export function distanceVec3(v1: Vec3, v2: Vec3): number {
  return lengthVec3(subVec3(v2, v1));
}

/**
 * Which way is up and which way is north in a scene.
 */
export type CompassFrame = {
  /** Default `[0, 1, 0]` */
  up?: Vec3;
  /** Default `[0, 0, -1]` (see `CRS.utmToWorld`). Only its part perpendicular to `up` is used. */
  north?: Vec3;
};

/**
 * Orthonormal `up`, `north` and `east` vectors of a {@link CompassFrame}: north is
 * levelled perpendicular to up, and east completes a right-handed frame.
 */
export function compassBasis(frame: CompassFrame = {}) {
  const up = normalizeVec3(copyVec3(frame.up ?? [0, 1, 0]));
  const north = frame.north ?? [0, 0, -1];
  const level = normalizeVec3(
    subVec3(north, scaleVec3(copyVec3(up), dotVec3(north, up))),
  );
  return { up, north: level, east: crossVec3(level, up) };
}

/**
 * Unit direction for a compass bearing (clockwise from north, seen from above) and an
 * elevation above the horizon, both in degrees.
 */
export function directionFromCompass(
  azimuth: number,
  elevation: number,
  frame: CompassFrame = {},
  target: Vec3 = [0, 0, 0],
): Vec3 {
  const { up, north, east } = compassBasis(frame);

  const az = (azimuth * Math.PI) / 180;
  const el = (elevation * Math.PI) / 180;
  const n = Math.cos(az) * Math.cos(el);
  const e = Math.sin(az) * Math.cos(el);
  const u = Math.sin(el);
  for (let i = 0; i < 3; i++) {
    target[i] = north[i] * n + east[i] * e + up[i] * u;
  }
  return target;
}

// Vec2

/**
 * Resolve a `number | Vec2 | undefined` parameter into a concrete `Vec2`. A
 * single number is expanded to `[n, n]`; `undefined` falls back to
 * `[fallback, fallback]`. Useful for options that accept either a uniform value
 * or independent X/Z (or width/height) components.
 */
export function asVec2(
  value: number | Vec2 | undefined,
  fallback: number,
): Vec2 {
  if (value === undefined) return [fallback, fallback];
  return typeof value === 'number' ? [value, value] : value;
}

/**
 * A vector from an array of numbers, by its place among the vectors.
 *
 * @group Utils
 */
export function getVec2(buffer: number[], id: number): Vec2 {
  return [buffer[id], buffer[id + 1]];
}

/**
 * Write a vector into an array of numbers, by its place among the vectors.
 *
 * @group Utils
 */
export function setVec2(buffer: number[], id: number, value: Vec2): void {
  buffer[id] = value[0];
  buffer[id + 1] = value[1];
}

/**
 * A vector the same way, of length 1.
 *
 * @group Utils
 */
export function normalizeVec2(v: Vec2): Vec2 {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1]);
  if (!l) return [0, 0]; // throw error instead?
  v[0] = v[0] / l;
  v[1] = v[1] / l;
  return v;
}

/**
 * The sum of two vectors.
 *
 * @group Utils
 */
export function addVec2(v1: Vec2, v2: Vec2): Vec2 {
  return [v1[0] + v2[0], v1[1] + v2[1]];
}

/**
 * The first vector less the second.
 *
 * @group Utils
 */
export function subVec2(v1: Vec2, v2: Vec2): Vec2 {
  return [v1[0] - v2[0], v1[1] - v2[1]];
}

/**
 * The dot product of two vectors.
 *
 * @group Utils
 */
export function dotVec2(v1: Vec2, v2: Vec2): number {
  return v1[0] * v2[0] + v1[1] * v2[1];
}

/**
 * A vector the other way.
 *
 * @group Utils
 */
export function negateVec2(vec: Vec2) {
  vec[0] = -vec[0];
  vec[1] = -vec[1];

  return vec;
}

/**
 * A vector times a number.
 *
 * @group Utils
 */
export function scaleVec2(vec: Vec2, factor: number): Vec2 {
  vec[0] = vec[0] * factor;
  vec[1] = vec[1] * factor;
  return vec;
}

/**
 * A vector's length.
 *
 * @group Utils
 */
export function lengthVec2(vec: Vec2): number {
  const sqrDist = vec[0] ** 2 + vec[1] ** 2;
  return sqrDist > 0 ? Math.sqrt(sqrDist) : 0;
}

/**
 * The point a share `t` of the way between two.
 *
 * @group Utils
 */
export function mixVec2(v1: Vec2, v2: Vec2, t = 0.5): Vec2 {
  const t2 = 1 - t;
  return [v1[0] * t2 + v2[0] * t, v1[1] * t2 + v2[1] * t];
}

/**
 * The direction from one point to another, of length 1.
 *
 * @group Utils
 */
export function directionVec2(v1: Vec2, v2: Vec2): Vec2 {
  return normalizeVec2(subVec2(v2, v1));
}

/**
 * The distance between two points.
 *
 * @group Utils
 */
export function distanceVec2(v1: Vec2, v2: Vec2): number {
  return lengthVec2(subVec2(v2, v1));
}
