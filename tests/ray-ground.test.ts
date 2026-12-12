import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { rayGroundDistance } from '../src/sdk/utils/ray-ground';

describe('rayGroundDistance', () => {
  // Ground 40 m up, the gap a point's height over it.
  const gap = (at: Vector3) => at.y - 40;

  it('finds where a ray meets the ground, from above and from below', () => {
    const slant = new Vector3(3, -4, 0).normalize();
    const down = rayGroundDistance(new Vector3(0, 240, 0), slant, 1e4, gap);
    // 200 m above it, 4 down in 5 along.
    expect(down).toBeCloseTo(250, 3);
    const up = rayGroundDistance(
      new Vector3(0, -60, 0),
      new Vector3(0, 1, 0),
      1e4,
      gap,
    );
    expect(up).toBeCloseTo(100, 3);
  });

  it('is null where the ray never meets it, or only past its reach', () => {
    const level = new Vector3(1, 0, 0);
    expect(rayGroundDistance(new Vector3(0, 240, 0), level, 1e5, gap)).toBe(
      null,
    );
    const down = new Vector3(0, -1, 0);
    expect(rayGroundDistance(new Vector3(0, 240, 0), down, 150, gap)).toBe(
      null,
    );
  });
});
