import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  CloudDrift,
  cloudWindAloft,
  type CloudDriftLevel,
} from '../src/components/Scenery/scenery-cloud-drift';
import { cloudWindAt } from '../src/sdk/weather/weather';

const R = 6371000;
const DEG = Math.PI / 180;

/** Up at a place, and due east and north there, fixed on the Earth. */
function placeAt(latitude: number, longitude: number) {
  const [a, o] = [latitude * DEG, longitude * DEG];
  const up = new Vector3(
    Math.cos(a) * Math.cos(o),
    Math.cos(a) * Math.sin(o),
    Math.sin(a),
  );
  const east = new Vector3(-Math.sin(o), Math.cos(o), 0);
  return { up, east, north: new Vector3().crossVectors(up, east) };
}

const level = (
  speed: number,
  from: number,
  pace = 0,
  rise = 0,
): CloudDriftLevel => ({ wind: { speed, from }, pace, rise });

/** Where in its pattern the level is read at `p`. */
const readAt = (drift: CloudDrift, p: Vector3, k = 0) =>
  p.clone().applyMatrix3(drift.levels[k].turn).add(drift.levels[k].formed);

/** Where the cloud read at `q` lies now. */
const lies = (drift: CloudDrift, q: Vector3) =>
  q
    .clone()
    .sub(drift.levels[0].formed)
    .applyMatrix3(drift.levels[0].turn.clone().transpose());

describe('CloudDrift', () => {
  it('carries the clouds where the camera is with the wind there', () => {
    for (const [latitude, longitude] of [
      [58, 2],
      [23, -54.5],
      [-40, 170],
    ]) {
      const { up, east, north } = placeAt(latitude, longitude);
      const drift = new CloudDrift(1);
      drift.step(5000, up, R, [level(24, 70)]);
      const at = up.clone().multiplyScalar(R);
      const cloud = readAt(drift, at);
      drift.step(5600, up, R, [level(24, 70)]);
      const gone = lies(drift, cloud).sub(at);
      // From 70°: toward the west-southwest.
      expect(gone.dot(east)).toBeCloseTo(-24 * 600 * Math.sin(70 * DEG), -1);
      expect(gone.dot(north)).toBeCloseTo(-24 * 600 * Math.cos(70 * DEG), -1);
    }
  });

  it('is what a wind that never changes gives by the time alone, in one step or many', () => {
    const { up, east, north } = placeAt(58, 2);
    const way = east
      .clone()
      .multiplyScalar(Math.sin(60 * DEG))
      .addScaledVector(north, Math.cos(60 * DEG));
    const byTime = new Matrix4().makeRotationAxis(
      new Vector3().crossVectors(up, way).normalize(),
      (-15 * 86400) / R,
    );
    const once = new CloudDrift(1);
    once.step(86400, up, R, [level(15, 240)]);
    const many = new CloudDrift(1);
    for (let i = 1; i <= 1000; i++)
      many.step((86400 * i) / 1000, up, R, [level(15, 240)]);
    const p = up.clone().multiplyScalar(R).addScaledVector(east, 30000);
    const expected = p.clone().applyMatrix4(byTime);
    expect(readAt(once, p).distanceTo(expected)).toBeLessThan(0.01);
    // A wind blowing one way over the place, not round a great circle: some way off after a day.
    expect(readAt(many, p).distanceTo(expected)).toBeLessThan(
      0.05 * 15 * 86400,
    );
  });

  it('sends the clouds another way from where they are as the wind turns or the camera travels: none jumps', () => {
    const drift = new CloudDrift(1);
    let worst = 0;
    let time = 2e6;
    drift.step(time, placeAt(58, 2).up, R, [level(15, 240, 1.2, 0.8)]);
    for (let i = 0; i < 2000; i++) {
      // A third of the way round the Earth, the wind boxing the compass.
      const { up, east } = placeAt(58 - i / 25, 2 - i / 20);
      const at = up
        .clone()
        .multiplyScalar(R + 1500)
        .addScaledVector(east, 5e4);
      const before = readAt(drift, at);
      time += 1;
      drift.step(time, up, R, [level(10 + (i % 40), i * 7, 1.2, 0.8)]);
      worst = Math.max(worst, readAt(drift, at).distanceTo(before));
    }
    // A second's wind at 49 m/s, and a second's change.
    expect(worst).toBeLessThan(52);
  });

  it('forms and fades them at their pace, along the up where the camera is, moving none', () => {
    const { up } = placeAt(23, -54.5);
    const drift = new CloudDrift(1);
    drift.step(1000, up, R, [level(0, 0, 1.25, 2)]);
    const { formed, risen } = drift.levels[0];
    expect(formed.distanceTo(up.clone().multiplyScalar(-1250))).toBeLessThan(
      1e-6,
    );
    expect(risen.distanceTo(up.clone().multiplyScalar(-2000))).toBeLessThan(
      1e-6,
    );
    expect(drift.swept.length()).toBe(0);
  });

  it('carries them along the plane on a flat Earth, and begins anew after a reset', () => {
    const { up, east } = placeAt(0, 0);
    const drift = new CloudDrift(2);
    const winds = [level(10, 270), level(20, 270)];
    drift.step(100, up, null, winds);
    const p = new Vector3(0, 500, 200);
    expect(
      readAt(drift, p).distanceTo(p.clone().addScaledVector(east, -1000)),
    ).toBeLessThan(1e-9);
    expect(
      readAt(drift, p, 1).distanceTo(p.clone().addScaledVector(east, -2000)),
    ).toBeLessThan(1e-9);
    expect(
      drift.swept.distanceTo(east.clone().multiplyScalar(1000)),
    ).toBeLessThan(1e-9);
    drift.reset();
    drift.step(0, up, null, winds);
    expect(readAt(drift, p).distanceTo(p)).toBe(0);
  });
});

describe('cloudWindAloft', () => {
  it('is as cloudWindAt up to a fresh breeze, and no more above the sea’s wind in a storm', () => {
    for (const at of ['low', 'mid', 'high'] as const) {
      const breeze = { speed: 8, from: 55 };
      expect(cloudWindAloft(breeze, at, 23)).toEqual(
        cloudWindAt(breeze, at, 23),
      );
      const storm = cloudWindAloft({ speed: 24, from: 55 }, at, 23);
      const fresh = cloudWindAt({ speed: 10, from: 55 }, at, 23)!;
      expect(storm.speed - 24).toBeCloseTo(fresh.speed - 10, 9);
      expect(storm.from).toBeCloseTo(fresh.from, 9);
    }
    expect(cloudWindAloft({ speed: 24, from: 55 }, 'high', 23).speed).toBe(44);
  });
});
