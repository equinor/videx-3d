import { Vec2 } from '../types/common';

/**
 * Feet to metres.
 *
 * @group Utils
 */
export function feetToMeters(feet: number): number {
  return feet / 3.28084;
}

/**
 * Degrees to radians.
 *
 * @group Utils
 */
export function degreesToRadians(deg: number): number {
  return deg * (Math.PI / 180);
}

/**
 * A place on the screen, in pixels from the top left, to −1 to 1 each way with Y up, as
 * three.js wants the pointer.
 *
 * @group Utils
 */
export const screenToNormalizedDevice = (
  pos: Vec2,
  width = 1,
  height = 1,
): Vec2 => [(pos[0] / width) * 2 - 1, -(pos[1] / height) * 2 + 1];

/**
 * The other way: from −1 to 1 each way to pixels from the top left.
 *
 * @group Utils
 */
export const normalizedDeviceToScreen = (
  pos: Vec2,
  width = 1,
  height = 1,
): Vec2 => [((pos[0] + 1) / 2) * width, ((1 - pos[1]) / 2) * height];
