import { PerspectiveCamera } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WaterMaterial } from '../src/components/Water/water-material';
import { seaPlace, seaSeen } from '../src/components/Weather/useWeatherSeaWind';
import { WeatherSea } from '../src/components/Weather/weather-sea';
import { geoFrameAt } from '../src/sdk/projection/geo-frame';
import { Globe } from '../src/sdk/projection/globe';
import { WeatherWindField } from '../src/components/Weather/weather-wind-field';
import { SystemsWind } from '../src/sdk/weather/systems-wind';
import { WeatherClock } from '../src/sdk/weather/weather-clock';
import type { WeatherState } from '../src/sdk/weather/weather';

// A clock that stands still unless set: the tests move it.
const clockAt = (time = 0) => new WeatherClock({ time, paused: true });

const WEATHER: WeatherState = { wind: { speed: 10, from: 270 } };

describe('WeatherSea', () => {
  it("holds one sea state a quality, from the weather's wind, and none without one", () => {
    const sea = new WeatherSea(clockAt());
    sea.setWeather({});
    expect(sea.active).toBe(false);
    expect(sea.state('medium')).toBeNull();

    sea.setWeather(WEATHER);
    expect(sea.active).toBe(true);
    const medium = sea.state('medium');
    expect(medium).not.toBeNull();
    expect(sea.state('medium')).toBe(medium);
    expect(sea.state('low')).not.toBe(medium);
  });

  it('takes a new input only as the wind or swells change', () => {
    const sea = new WeatherSea(clockAt());
    sea.setWeather(WEATHER);
    const revision = sea.revision;
    // A new object with the same values, and the clouds the sea does not read.
    sea.setWeather({ ...WEATHER, clouds: [] });
    expect(sea.revision).toBe(revision);

    const calm = sea.state('medium')!.stats().targetHeight;
    sea.setWeather({
      ...WEATHER,
      swell: [{ height: 3, period: 14, from: 200 }],
    });
    expect(sea.revision).toBe(revision + 1);
    expect(sea.state('medium')!.stats().targetHeight).toBeGreaterThan(calm);
  });

  it('runs every sea state on the clock once a time, however many ask, and jumps as one', () => {
    const clock = clockAt(100);
    const sea = new WeatherSea(clock);
    sea.setWeather(WEATHER);
    const state = sea.state('medium')!;
    const update = vi.spyOn(state, 'update');

    sea.advance();
    expect(state.time).toBe(100);
    expect(update).not.toHaveBeenCalled();

    clock.setTime(100.5);
    sea.advance();
    sea.advance();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(0.5);
    expect(state.time).toBeCloseTo(100.5, 9);

    // Back, or on by hours: set there, not run.
    clock.setTime(5);
    sea.advance();
    expect(update).toHaveBeenCalledTimes(1);
    expect(state.time).toBe(5);
  });
});

describe('WeatherSea under a wind field', () => {
  const PLACE = { latitude: 58.44, longitude: 1.89 };
  const HOUR = 3600;
  const SIMULATED: WeatherState = {
    ...WEATHER,
    windField: 'simulated',
    systems: { seed: 5 },
  };
  // As a `Weather` holds them.
  const under = (weather: WeatherState, clock = clockAt()) => {
    const field = new WeatherWindField(clock);
    const sea = new WeatherSea(clock, field);
    field.setWeather(weather);
    sea.setWeather(weather);
    return { clock, field, sea };
  };
  const heights = (sea: WeatherSea) => {
    const state = sea.state('low')!;
    return [0, 1, 2, 3].map(i => state.heightAt(37 * i, -11 * i));
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is the sea it was under a static one, wherever the scene lies', () => {
    const { field, sea } = under(WEATHER);
    field.follow(PLACE);
    expect(field.here).toBeNull();
    const alone = new WeatherSea(clockAt());
    alone.setWeather(WEATHER);
    expect(heights(sea)).toEqual(heights(alone));
    expect(sea.revision).toBe(alone.revision);
  });

  it('is raised by a simulated one where the scene lies, from the first', () => {
    const { field, sea } = under(SIMULATED);
    // Nothing says where: the weather's own wind.
    expect(field.here).toBeNull();
    field.follow(PLACE, false, false);
    const wind = { speed: 0, from: 0 };
    new SystemsWind(5).at(PLACE.latitude, PLACE.longitude, 0, wind);
    expect(field.here).toEqual(wind);
    const same = new WeatherSea(clockAt());
    same.setWeather({ wind });
    expect(heights(sea)).toEqual(heights(same));
    // Without a wind of the weather's own too.
    const bare = under({ windField: 'simulated', systems: { seed: 5 } });
    expect(bare.sea.active).toBe(false);
    bare.field.follow(PLACE);
    expect(bare.sea.active).toBe(true);
  });

  it('is raised anew only as the wind has changed enough, and tells of it once', () => {
    const { clock, field, sea } = under(SIMULATED);
    const told = vi.fn<() => void>();
    const end = field.subscribe(told);
    field.follow(PLACE);
    sea.advance();
    expect(told).toHaveBeenCalledTimes(1);
    const { revision } = sea;
    const first = field.here;
    // Half a day in twelve minutes, a frame a second (the clock takes a longer one as 0.1 s).
    const winds = [first!];
    clock.paused = false;
    clock.timeScale = 300;
    for (let i = 0; i < 12 * 60; i++) {
      vi.advanceTimersByTime(100);
      void clock.time;
      vi.advanceTimersByTime(900);
      field.follow(PLACE);
      sea.advance();
      if (field.here !== winds[winds.length - 1]) winds.push(field.here!);
    }
    const changes = winds.length - 1;
    expect(changes).toBeGreaterThan(0);
    expect(changes).toBeLessThan(40);
    expect(told).toHaveBeenCalledTimes(1 + changes);
    expect(sea.revision).toBe(revision + changes);
    end();
  });

  it('has the wind where it is seen: eased toward on the way, at once by a cut or from high up', () => {
    const { field, sea } = under(SIMULATED);
    const state = sea.state('low')!;
    const height = () => state.stats().significantHeight;
    const target = () => state.stats().targetHeight;
    const go = (longitude: number, high = false) => {
      vi.advanceTimersByTime(1000);
      field.follow({ latitude: PLACE.latitude, longitude }, high);
      sea.advance();
    };
    go(PLACE.longitude);
    const start = height();
    // Travelled a third of a degree at a time, the clock held: the waves asked for change, those there
    // do not yet.
    for (let i = 1; i <= 90; i++) go(PLACE.longitude - i / 3);
    const { settled } = field;
    expect(Math.abs(target() - start)).toBeGreaterThan(1);
    expect(height()).toBeCloseTo(start, 9);
    // Back in one go: at once.
    go(PLACE.longitude);
    expect(field.settled).toBe(settled + 1);
    expect(height()).toBeCloseTo(start, 1);
    // Far off again, high up: eased toward too, for what shows from there, and at once coming down.
    go(PLACE.longitude, true);
    go(PLACE.longitude - 30, true);
    expect(field.settled).toBe(settled + 1);
    expect(height()).toBeCloseTo(start, 1);
    go(PLACE.longitude - 30);
    expect(field.settled).toBe(settled + 2);
    const there = new WeatherSea(clockAt());
    there.setWeather({ wind: { ...field.here! } });
    expect(height()).toBeCloseTo(
      there.state('low')!.stats().significantHeight,
      9,
    );
  });

  it('is seen at the scene’s origin near it, and under the camera far off', () => {
    const globe = new Globe();
    globe.setFrame(geoFrameAt(2, 58));
    const camera = new PerspectiveCamera();
    const at = (latitude: number, longitude: number, height: number) => {
      globe.geodetic(latitude, longitude, height, camera.position);
      camera.updateMatrixWorld();
      return seaSeen(globe, camera);
    };
    expect(at(58.5, 2.5, 300)).toBe(false);
    expect(seaPlace.latitude).toBeCloseTo(58, 6);
    expect(seaPlace.longitude).toBeCloseTo(2, 6);
    expect(at(58, 2, 5e6)).toBe(true);
    expect(seaPlace.latitude).toBeCloseTo(58, 6);
    expect(at(21, -55.5, 2)).toBe(false);
    expect(seaPlace.latitude).toBeCloseTo(21, 4);
    expect(seaPlace.longitude).toBeCloseTo(-55.5, 4);
    expect(at(21, -55.5, 30000)).toBe(true);
    expect(seaSeen(undefined, camera)).toBeNull();
    expect(seaSeen(new Globe(), camera)).toBeNull();
  });

  it('eases toward a wind that has changed, and is set to it where the clock jumped', () => {
    const { clock, field, sea } = under(SIMULATED);
    field.follow(PLACE);
    const state = sea.state('low')!;
    sea.advance();
    const before = state.stats().significantHeight;
    // Nine days on it blows far less: at once by a jump.
    clock.setTime(216 * HOUR);
    field.follow(PLACE);
    sea.advance();
    const { significantHeight } = state.stats();
    const calm = new WeatherSea(clockAt());
    calm.setWeather({ wind: { ...field.here! } });
    expect(significantHeight).toBeCloseTo(
      calm.state('low')!.stats().significantHeight,
      9,
    );
    expect(significantHeight).toBeLessThan(0.5 * before);
    // Another weather's wind, the clock as it is: eased toward.
    const other = { ...SIMULATED, systems: { seed: 1 } };
    field.setWeather(other);
    sea.setWeather(other);
    sea.advance();
    expect(state.stats().significantHeight).toBeCloseTo(significantHeight, 9);
    expect(state.stats().targetHeight).toBeGreaterThan(significantHeight);
  });
});

describe("WaterMaterial on the weather's sea", () => {
  it("draws the weather's sea state while given one, and its own again after", () => {
    const clock = clockAt(42);
    const sea = new WeatherSea(clock);
    sea.setWeather(WEATHER);
    const a = new WaterMaterial();
    const b = new WaterMaterial();
    const own = a.seaState;

    a.sea = sea;
    b.sea = sea;
    expect(a.seaState).toBe(sea.state('medium'));
    expect(b.seaState).toBe(a.seaState);
    // One sea, so floating objects on either ride the same waves.
    a.step(0.016);
    b.step(0.016);
    // The waves on the weather's clock; the material's own time small, for the shaders.
    expect(a.seaState.time).toBe(42);
    expect(a.time).toBeCloseTo(0.016, 9);
    expect(a.seaState.heightAt(30, -70)).toBe(b.seaState.heightAt(30, -70));

    a.sea = null;
    expect(a.seaState).toBe(own);
    a.dispose();
    b.dispose();
    sea.dispose();
  });

  it('keeps its own sea state under a weather without a wind', () => {
    const sea = new WeatherSea(clockAt());
    sea.setWeather({});
    const m = new WaterMaterial();
    const own = m.seaState;
    m.sea = sea;
    expect(m.seaState).toBe(own);
    m.step(0.5);
    expect(m.time).toBeCloseTo(0.5, 9);
    m.dispose();
  });
});
