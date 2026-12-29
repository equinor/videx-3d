import type { WeatherWindAt } from './weather';
import { weatherSystemCentresAt } from './weather-systems';

// The wind of wind-map.glsl with WIND_MAP_SURFACE, over the sea: its twin, name for name. Change
// both. Checked against each other on the GPU (documents/working/wind.md, "Speeds").
const SURFACE_SCALE = 1.6;
const SURFACE_CLIMATE = 0.5;
const SURFACE_EQUATOR = 0.25;
const SURFACE_TROPICS_SHARE = 0.4;
const SURFACE_TROPICS = [15, 40] as const;
const SURFACE_TRADES = 5.5;
const SURFACE_TURN = 0.349;
// Half the way the pressure's gradient is taken over (radians).
const STEP = 0.004;
// How long the systems are taken as they are (weather seconds): they travel some 7 km in it.
const SYSTEMS_HELD = 600;

const DEG = Math.PI / 180;
const EARTH_KM = 6371;
// earth-map.glsl's MAP_FBM_DEVIATION.
const FBM_DEVIATION = 0.16;

const square = (x: number) => x * x;
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// earth-map.glsl's mapHash, in 32-bit integers.
function hash(x: number, y: number, z: number, salt: number) {
  let h =
    Math.imul(x, 0x8da6b343) ^
    Math.imul(y, 0xd8163841) ^
    Math.imul(z, 0xcb1ab31f) ^
    Math.imul(salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}

// mapNoise: gradient noise at a place, about [-1, 1]. `salt` with the seed's in it.
function noise(x: number, y: number, z: number, salt: number) {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  const cz = Math.floor(z);
  const fx = x - cx;
  const fy = y - cy;
  const fz = z - cz;
  const corner = (ox: number, oy: number, oz: number) => {
    const h = hash(cx + ox, cy + oy, cz + oz, salt);
    return (
      ((h & 1023) / 512 - 1) * (fx - ox) +
      (((h >>> 10) & 1023) / 512 - 1) * (fy - oy) +
      (((h >>> 20) & 1023) / 512 - 1) * (fz - oz)
    );
  };
  const ux = fade(fx);
  const uy = fade(fy);
  return (
    1.6 *
    mix(
      mix(
        mix(corner(0, 0, 0), corner(1, 0, 0), ux),
        mix(corner(0, 1, 0), corner(1, 1, 0), ux),
        uy,
      ),
      mix(
        mix(corner(0, 0, 1), corner(1, 0, 1), ux),
        mix(corner(0, 1, 1), corner(1, 1, 1), ux),
        uy,
      ),
      fade(fz),
    )
  );
}

// mapFbm of three octaves with salt 30, as the pressure's meanders take it.
function meanders(x: number, y: number, z: number, seed: number) {
  const seedSalt = Math.imul(Math.trunc(seed), 0x9e3779b9);
  let sum = 0;
  let amplitude = 0.5;
  let total = 0;
  for (let o = 0; o < 3; o++) {
    sum += amplitude * noise(x, y, z, (30 + o * 101 + seedSalt) | 0);
    total += amplitude;
    amplitude *= 0.5;
    x = x * 2.03 + 1.7;
    y = y * 2.03 + 9.2;
    z = z * 2.03 + 3.1;
  }
  return sum / total / FBM_DEVIATION;
}

// flowClimate: the climate's pressure at a latitude (degrees).
function climate(latitude: number) {
  const away = Math.abs(latitude);
  return (
    0.6 * Math.exp(-square((away - 30) / 9)) -
    0.7 * Math.exp(-square((away - 60) / 10)) -
    0.45 * Math.exp(-square((latitude - 6) / 6)) +
    0.35 * smoothstep(70, 88, away)
  );
}

/**
 * The wind near the surface about the weather systems of a seed, at any place and time, on the CPU:
 * what a `'surface'` wind map (`wind-map.ts`) holds over the sea. The ground, which slows and
 * turns it on land, is left out: there it is the wind there would be over open sea.
 */
export class SystemsWind {
  // Per system: its centre (unit), its radius (radians) and its pressure.
  private systems = new Float64Array(0);
  private heldFrom = Number.NaN;

  constructor(readonly seed: number) {}

  /**
   * Into `target`: the wind at `latitude` and `longitude` (degrees) at the weather's `time`
   * (seconds). Some 10 µs; the systems are placed anew every ten minutes of the weather's.
   */
  at(
    latitude: number,
    longitude: number,
    time: number,
    target: WeatherWindAt,
  ): WeatherWindAt {
    this.place(time);
    const sinLat = Math.sin(latitude * DEG);
    const cosLat = Math.cos(latitude * DEG);
    const sinLon = Math.sin(longitude * DEG);
    const cosLon = Math.cos(longitude * DEG);
    const x = cosLat * cosLon;
    const y = cosLat * sinLon;
    const z = sinLat;
    // Due east is (-sinLon, cosLon, 0), due north (-sinLat·cosLon, -sinLat·sinLon, cosLat).
    const east =
      (this.pressure(x - sinLon * STEP, y + cosLon * STEP, z) -
        this.pressure(x + sinLon * STEP, y - cosLon * STEP, z)) /
      (2 * STEP);
    const nx = -sinLat * cosLon * STEP;
    const ny = -sinLat * sinLon * STEP;
    const nz = cosLat * STEP;
    const north =
      (this.pressure(x + nx, y + ny, z + nz) -
        this.pressure(x - nx, y - ny, z - nz)) /
      (2 * STEP);

    const share = mix(
      SURFACE_TROPICS_SHARE,
      1,
      smoothstep(SURFACE_TROPICS[0], SURFACE_TROPICS[1], Math.abs(latitude)),
    );
    const scale =
      (SURFACE_SCALE * share * sinLat) /
      (sinLat * sinLat + SURFACE_EQUATOR * SURFACE_EQUATOR);
    // Along the isobars, low pressure on the left in the north, then turned toward it.
    const alongEast = -north * scale;
    const alongNorth = east * scale;
    const turn = Math.sign(latitude) * SURFACE_TURN;
    const cos = Math.cos(turn);
    const sin = Math.sin(turn);
    const trades = Math.exp(-square((Math.abs(latitude) - 13) / 9));
    const inward =
      Math.min(Math.max((latitude - 6) / 3, -1), 1) *
      Math.exp(-square((Math.abs(latitude - 6) - 7) / 6));
    const u = alongEast * cos - alongNorth * sin - SURFACE_TRADES * trades;
    const v =
      alongNorth * cos + alongEast * sin - SURFACE_TRADES * 0.35 * inward;
    target.speed = Math.hypot(u, v);
    target.from = (Math.atan2(-u, -v) / DEG + 360) % 360;
    return target;
  }

  // Where the systems lie at `time`, kept while it stays within SYSTEMS_HELD.
  private place(time: number) {
    const from = Math.floor(time / SYSTEMS_HELD) * SYSTEMS_HELD;
    if (from === this.heldFrom) return;
    this.heldFrom = from;
    const centres = weatherSystemCentresAt(this.seed, from);
    if (this.systems.length !== centres.length * 5)
      this.systems = new Float64Array(centres.length * 5);
    centres.forEach(({ latitude, longitude, pressure, radius }, i) => {
      const cos = Math.cos(latitude * DEG);
      this.systems[i * 5] = cos * Math.cos(longitude * DEG);
      this.systems[i * 5 + 1] = cos * Math.sin(longitude * DEG);
      this.systems[i * 5 + 2] = Math.sin(latitude * DEG);
      this.systems[i * 5 + 3] = radius / EARTH_KM;
      this.systems[i * 5 + 4] = pressure;
    });
  }

  // flowPressure, of the direction (x, y, z), any length.
  private pressure(x: number, y: number, z: number) {
    const length = Math.hypot(x, y, z);
    x /= length;
    y /= length;
    z /= length;
    let p =
      SURFACE_CLIMATE * climate(Math.asin(z) / DEG) +
      0.12 * meanders(x * 2.2, y * 2.2, z * 2.2, this.seed);
    const s = this.systems;
    for (let i = 0; i < s.length; i += 5) {
      const away =
        (square(x - s[i]) + square(y - s[i + 1]) + square(z - s[i + 2])) /
        square(s[i + 3]);
      if (away < 3.5 * 3.5) p += s[i + 4] * Math.exp(-away);
    }
    return p;
  }
}
