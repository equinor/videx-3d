import { describe, expect, it } from 'vitest';
import { WeatherWindField } from '../src/components/Weather/weather-wind-field';
import { SystemsWind } from '../src/sdk/weather/systems-wind';
import { WeatherClock } from '../src/sdk/weather/weather-clock';
import { weatherSystemCentresAt } from '../src/sdk/weather/weather-systems';

const DEG = Math.PI / 180;
const wind = () => ({ speed: 0, from: 0 });

/** Where the wind goes at a place: metres a second east and north. */
function toward(field: SystemsWind, latitude: number, longitude: number) {
  const { speed, from } = field.at(latitude, longitude, 0, wind());
  return [-speed * Math.sin(from * DEG), -speed * Math.cos(from * DEG)];
}

/** The place `km` from another, along a bearing from north (flat: for a few hundred km). */
function beside(
  { latitude, longitude }: { latitude: number; longitude: number },
  km: number,
  bearing: number,
): [number, number] {
  const degrees = km / 111.2;
  return [
    latitude + degrees * Math.cos(bearing * DEG),
    longitude + (degrees * Math.sin(bearing * DEG)) / Math.cos(latitude * DEG),
  ];
}

describe('SystemsWind', () => {
  it('blows round the lows, and in toward them: anticlockwise in the north, clockwise in the south', () => {
    let judged = 0;
    const wrong: string[] = [];
    for (const seed of [0, 1, 2]) {
      const field = new SystemsWind(seed);
      for (const low of weatherSystemCentresAt(seed, 0)) {
        const away = Math.abs(low.latitude);
        if (low.pressure > -0.8 || away < 40 || away > 65) continue;
        // About it as a whole: beside it the climate's own wind adds to one side and takes from
        // the other.
        let round = 0;
        let inward = 0;
        for (let bearing = 0; bearing < 360; bearing += 30) {
          const [u, v] = toward(
            field,
            ...beside(low, 0.6 * low.radius, bearing),
          );
          const sin = Math.sin(bearing * DEG);
          const cos = Math.cos(bearing * DEG);
          round += (v * sin - u * cos) / 12;
          inward -= (u * sin + v * cos) / 12;
        }
        judged++;
        if (round * Math.sign(low.latitude) < 2 || inward < 0.5)
          wrong.push(
            `seed ${seed}, ${low.latitude.toFixed(0)}: round ${round.toFixed(1)}, in ${inward.toFixed(1)}`,
          );
      }
    }
    expect(judged).toBeGreaterThan(15);
    expect(wrong).toEqual([]);
  });

  it('is as strong as over the real Earth, in the trades and the storm tracks too', () => {
    const all: number[] = [];
    const trades: number[] = [];
    const storms: number[] = [];
    let easterly = 0;
    let westerly = 0;
    for (const seed of [0, 3, 7]) {
      const field = new SystemsWind(seed);
      // Places spread evenly over the sphere.
      for (let i = 0; i < 1200; i++) {
        const latitude = Math.asin(1 - (2 * (i + 0.5)) / 1200) / DEG;
        const longitude = ((i * 137.50776) % 360) - 180;
        const [u, v] = toward(field, latitude, longitude);
        const speed = Math.hypot(u, v);
        const away = Math.abs(latitude);
        all.push(speed);
        if (away > 8 && away < 20) {
          trades.push(speed);
          if (u < 0) easterly++;
        }
        if (away > 40 && away < 60) {
          storms.push(speed);
          if (u > 0) westerly++;
        }
      }
    }
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    expect(mean(all)).toBeGreaterThan(6);
    expect(mean(all)).toBeLessThan(8.5);
    expect(mean(trades)).toBeGreaterThan(6.5);
    expect(mean(trades)).toBeLessThan(9.5);
    expect(mean(storms)).toBeGreaterThan(mean(trades));
    expect(mean(storms)).toBeLessThan(12);
    expect(Math.max(...all)).toBeGreaterThan(20);
    expect(Math.max(...all)).toBeLessThan(45);
    expect(easterly / trades.length).toBeGreaterThan(0.9);
    expect(westerly / storms.length).toBeGreaterThan(0.75);
  });

  it('is the same for the same seed and time, whichever was asked before', () => {
    const a = new SystemsWind(4);
    const b = new SystemsWind(4);
    b.at(10, 20, 900000, wind());
    expect(b.at(55, 3, 5000, wind())).toEqual(a.at(55, 3, 5000, wind()));
    expect(new SystemsWind(5).at(55, 3, 5000, wind())).not.toEqual(
      a.at(55, 3, 5000, wind()),
    );
  });

  it('holds at the poles and across the date line', () => {
    const field = new SystemsWind(0);
    for (const latitude of [90, -90])
      expect(field.at(latitude, 0, 0, wind()).speed).toBeLessThan(45);
    const west = field.at(30, -180, 0, wind());
    const east = field.at(30, 180, 0, wind());
    expect(east.speed).toBeCloseTo(west.speed, 6);
    expect(east.from).toBeCloseTo(west.from, 6);
  });
});

describe('WeatherWindField', () => {
  const field = () => new WeatherWindField(new WeatherClock({ time: 7200 }));

  it('is the weather’s own wind everywhere unless it says otherwise', () => {
    const own = field();
    own.setWeather({ wind: { speed: 9, from: 200 }, systems: { seed: 3 } });
    expect(own.source).toBe('static');
    expect(own.at(60, 2, wind())).toEqual({ speed: 9, from: 200 });
    expect(own.at(-40, 170, wind())).toEqual({ speed: 9, from: 200 });
    own.setWeather({});
    expect(own.at(60, 2, wind())).toBeNull();
  });

  it('is the wind of the weather’s systems where simulated, at its clock’s time', () => {
    const own = field();
    own.setWeather({ windField: 'simulated', systems: { seed: 3 }, local: {} });
    expect(own.source).toBe('simulated');
    const expected = new SystemsWind(3).at(60, 2, 7200, wind());
    const got = own.at(60, 2, wind())!;
    // The clock runs on between the two: within the ten minutes the systems are held.
    expect(got).toEqual(expected);
  });
});
