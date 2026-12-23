/**
 * The numbers with their signs turned.
 *
 * @group Utils
 */
export function negate(numArray: number[]) {
  return numArray.map(v => -v);
}

/**
 * The numbers times a factor.
 *
 * @group Utils
 */
export function multiply(numArray: number[], factor: number) {
  return numArray.map(v => v * factor);
}
