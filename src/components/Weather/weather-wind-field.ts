import { SystemsWind } from '../../sdk/weather/systems-wind';
import {
  type WeatherState,
  weatherSystemsOf,
  type WeatherWind,
  type WeatherWindAt,
  type WeatherWindSource,
} from '../../sdk/weather/weather';
import type { WeatherClock } from '../../sdk/weather/weather-clock';

/**
 * The wind of a `Weather`, at any place on the Earth, wherever it comes from
 * (`WeatherState.windField`): the same everywhere, or about the weather systems, moving with them on
 * the weather's clock. Over land a simulated wind is the one there would be over open sea.
 *
 * @group Components
 */
export class WeatherWindField {
  private wind: WeatherWind | null = null;
  private systems: SystemsWind | null = null;

  constructor(readonly clock: WeatherClock) {}

  /** Where it comes from. */
  get source(): WeatherWindSource {
    return this.systems ? 'simulated' : 'static';
  }

  /** @internal Which weather systems a simulated wind is of; null where it is static. */
  get seed(): number | null {
    return this.systems?.seed ?? null;
  }

  /** @internal Take the weather's wind, or its systems'. */
  setWeather(weather: WeatherState): void {
    this.wind = weather.wind ?? null;
    if (weather.windField !== 'simulated') this.systems = null;
    else {
      const { seed } = weatherSystemsOf(weather);
      if (this.systems?.seed !== seed) this.systems = new SystemsWind(seed);
    }
  }

  /**
   * Into `target`: the wind now at `latitude` and `longitude` (WGS84, degrees). Null where the
   * weather has none, a static one with no `wind`. Allocates nothing but as the weather systems
   * move on, every ten minutes of the weather's. Simulated, some 10 µs a place: for a few each frame.
   */
  at(
    latitude: number,
    longitude: number,
    target: WeatherWindAt,
  ): WeatherWindAt | null {
    if (this.systems)
      return this.systems.at(latitude, longitude, this.clock.time, target);
    if (!this.wind) return null;
    target.speed = this.wind.speed;
    target.from = this.wind.from;
    return target;
  }
}
