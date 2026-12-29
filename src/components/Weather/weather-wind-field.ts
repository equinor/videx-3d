import { SystemsWind } from '../../sdk/weather/systems-wind';
import {
  type WeatherState,
  weatherSystemsOf,
  type WeatherWind,
  type WeatherWindAt,
  type WeatherWindSource,
} from '../../sdk/weather/weather';
import type { WeatherClock } from '../../sdk/weather/weather-clock';

// How often, in milliseconds, the wind where the scene lies is asked anew as the clock runs.
const ASKED_EVERY = 1000;
// How far it is to have changed, metres a second, for the scene's seas to be raised by it anew
// (their waves are worked out again, some milliseconds), and as a share of its speed.
const LEAST_CHANGE = 0.25;
const LEAST_SHARE = 0.04;

const DEG = Math.PI / 180;

/** A place on the Earth: WGS84, degrees. */
type Place = { latitude: number; longitude: number };

// How far two winds are apart, metres a second.
const apart = (a: WeatherWindAt, b: WeatherWindAt) =>
  Math.hypot(
    a.speed * Math.sin(a.from * DEG) - b.speed * Math.sin(b.from * DEG),
    a.speed * Math.cos(a.from * DEG) - b.speed * Math.cos(b.from * DEG),
  );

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
  // Where the scene lies, the wind there as its seas have it, and whether a jump of the clock
  // brought it.
  private place: Place | null = null;
  private current: Readonly<WeatherWindAt> | null = null;
  private jumped = false;
  // The clock's jumps and the wall time as it was last asked, and what was last told of.
  private jumps = 0;
  private asked = 0;
  private told: Readonly<WeatherWindAt> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly now: WeatherWindAt = { speed: 0, from: 0 };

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
      if (this.systems?.seed !== seed) {
        this.systems = new SystemsWind(seed);
        this.current = null;
      }
    }
    this.ask();
  }

  /**
   * @internal The wind the scene's seas are raised by: a simulated one's where the scene lies
   * ({@link follow}), changed only as it has changed enough to show, another object then. Null
   * where it is static, or nothing says where the scene lies: it is the weather's `wind` then.
   */
  get here(): Readonly<WeatherWindAt> | null {
    return this.current;
  }

  /** @internal Whether a jump of the clock brought {@link here}: the sea has had the time to answer it. */
  get hereJumped(): boolean {
    return this.jumped;
  }

  /**
   * @internal Keep {@link here} up with the clock, for the scene at `place` (null: nothing says):
   * each frame, asked once a second or as the clock jumps. While rendering, `tell` false: what is
   * subscribed is told by the next frame's.
   */
  follow(place: Place | null, tell = true): void {
    const moved =
      place?.latitude !== this.place?.latitude ||
      place?.longitude !== this.place?.longitude;
    if (moved)
      this.place = place && {
        latitude: place.latitude,
        longitude: place.longitude,
      };
    if (
      moved ||
      this.clock.jumps !== this.jumps ||
      performance.now() - this.asked >= ASKED_EVERY
    )
      this.ask();
    if (!tell || this.told === this.current) return;
    this.told = this.current;
    for (const listener of this.listeners) listener();
  }

  /** @internal Be told as {@link here} changes. Returns what ends it. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private ask() {
    const { systems, place, now, current } = this;
    const jumped = this.clock.jumps !== this.jumps;
    this.jumps = this.clock.jumps;
    this.asked = performance.now();
    if (!systems || !place) {
      this.current = null;
      return;
    }
    systems.at(place.latitude, place.longitude, this.clock.time, now);
    if (
      current &&
      apart(current, now) < Math.max(LEAST_CHANGE, LEAST_SHARE * current.speed)
    )
      return;
    this.current = { speed: now.speed, from: now.from };
    this.jumped = jumped;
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
