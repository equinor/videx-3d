/**
 * `value`, but no less than `min` and no more than `max`. By default between 0 and 1.
 *
 * @group Utils
 */
export function clamp(value: number, min = 0, max = 1): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * The value a share `t` of the way between two, `t` held between 0 and 1.
 *
 * @group Utils
 */
export function lerp(from: number, to: number, t: number) {
  t = clamp(t, 0, 1);
  return (1 - t) * from + t * to;
}

/**
 * How far `v` is from `minValue` to `maxValue`: 0 at the first, 1 at the second.
 *
 * @group Utils
 */
export function inverseLerp(v: number, minValue: number, maxValue: number) {
  return (v - minValue) / (maxValue - minValue);
}

/**
 * A value from one range to another. What is outside the first is held at the ends of the
 * second.
 *
 * @group Utils
 */
export function remap(
  v: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
) {
  const t = inverseLerp(v, inMin, inMax);
  return lerp(outMin, outMax, t);
}

/**
 * A number from 0 to 16777.215 as three bytes, to keep it to a thousandth in a colour.
 *
 * @group Utils
 */
export const toRGB = (v: number) => {
  if (v < 0) return [0, 0, 0];
  if (v > 16777.215) throw Error('Value out of range!');
  const m = Math.round(v * 1000);
  const r = Math.floor(m / 65536);
  const g = Math.floor(m / 256) - r * 256;
  const b = Math.floor(m) - r * 65536 - g * 256;
  return [r, g, b];
};
