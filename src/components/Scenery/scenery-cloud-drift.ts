import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import {
  type CloudLevel,
  cloudWindAt,
  type WeatherWindAt,
} from '../../sdk/weather/weather';

// The wind over the sea, m/s, up to which it is as many times stronger at a level as `cloudWindAt`
// has it; above that, as much stronger as there: a storm's wind reaches up about as strong, and
// three times a gale over the sea would be no wind of the Earth's.
const ALOFT_IN_PROPORTION = 10;

/**
 * @internal
 * The wind at `level`'s clouds from the one over the sea about the weather systems, `wind`, at
 * `latitude` (degrees): as `cloudWindAt` for light winds, and never more above it than in a fresh
 * breeze.
 */
export function cloudWindAloft(
  wind: Readonly<WeatherWindAt>,
  level: CloudLevel,
  latitude: number,
): WeatherWindAt {
  const light = Math.min(wind.speed, ALOFT_IN_PROPORTION);
  const aloft = cloudWindAt(
    { speed: light, from: wind.from },
    level,
    latitude,
  )!;
  return { speed: aloft.speed + wind.speed - light, from: aloft.from };
}

/** What carries a level's clouds for a step, and how they change meanwhile. */
export type CloudDriftLevel = {
  wind: Readonly<WeatherWindAt>;
  /** how fast the pattern is read on through as they form and fade, and their lumps, m/s */
  pace: number;
  rise: number;
};

// Where a level's clouds are. Its pattern is read at a place `p` (fixed on the Earth, metres from its
// centre) at `turn · p + formed`, its lumps at `turn · p + risen`.
class CarriedLevel {
  readonly turn = new Matrix3();
  readonly formed = new Vector3();
  readonly risen = new Vector3();
  /** the way they go now, unit, fixed on the Earth, and how fast, m/s */
  readonly way = new Vector3(1, 0, 0);
  speed = 0;
  /** the way the pattern is stretched, in it: the wind's as they began */
  readonly stretch = new Vector3(1, 0, 0);
  /** @internal `turn` as it is kept */
  readonly turned = new Quaternion();
}

const DEG = Math.PI / 180;
const east = new Vector3();
const north = new Vector3();
const axis = new Vector3();
const upIn = new Vector3();
const step = new Quaternion();
const matrix = new Matrix4();

/**
 * @internal
 * Where the winds of a changing weather have carried each level's clouds, and how far these have formed
 * and faded: added up step by step, so another wind sends them another way from where they are. (A wind
 * that never changes needs none of it: it is a formula of the time.)
 *
 * Each level is carried whole, turned about the Earth's centre along the wind at one place, the
 * camera's: about there they go with it, and across the Earth some other way.
 */
export class CloudDrift {
  readonly levels: readonly CarriedLevel[];
  /** how far the lowest level has gone in all, metres, fixed on the Earth */
  readonly swept = new Vector3();
  private time = 0;
  private begun = false;

  constructor(count: number) {
    this.levels = Array.from({ length: count }, () => new CarriedLevel());
  }

  /** Forget where they are: the next {@link step} begins at the clock's 0, as a wind that never changed. */
  reset(): void {
    this.begun = false;
    this.time = 0;
    this.swept.set(0, 0, 0);
    for (const level of this.levels) {
      level.turned.identity();
      level.formed.set(0, 0, 0);
      level.risen.set(0, 0, 0);
    }
  }

  /**
   * On to the weather's `time` (seconds), each level carried by its wind at the place whose up is `up`
   * (unit, fixed on the Earth), on an Earth of `radius` metres; null: flat.
   */
  step(
    time: number,
    up: Vector3,
    radius: number | null,
    levels: readonly CloudDriftLevel[],
  ): void {
    const seconds = time - this.time;
    this.time = time;
    // Due east and north there; any way at a pole.
    east.set(-up.y, up.x, 0);
    if (east.lengthSq() < 1e-12) east.set(0, 1, 0);
    east.normalize();
    north.crossVectors(up, east);
    const count = Math.min(levels.length, this.levels.length);
    for (let k = 0; k < count; k++) {
      const { wind, pace, rise } = levels[k];
      const level = this.levels[k];
      const { turned, turn, way } = level;
      const toward = (wind.from + 180) * DEG;
      way
        .copy(east)
        .multiplyScalar(Math.sin(toward))
        .addScaledVector(north, Math.cos(toward));
      level.speed = wind.speed;
      const gone = wind.speed * seconds;
      if (radius !== null)
        turned
          .multiply(
            step.setFromAxisAngle(axis.crossVectors(up, way), -gone / radius),
          )
          .normalize();
      else {
        level.formed.addScaledVector(way, -gone);
        level.risen.addScaledVector(way, -gone);
      }
      turn.setFromMatrix4(matrix.makeRotationFromQuaternion(turned));
      upIn.copy(up).applyMatrix3(turn);
      level.formed.addScaledVector(upIn, -pace * seconds);
      level.risen.addScaledVector(upIn, -rise * seconds);
      if (!this.begun) level.stretch.copy(way).applyMatrix3(turn);
      if (k === 0) this.swept.addScaledVector(way, gone);
    }
    this.begun = true;
  }
}
