import { SystemsWind } from '../../sdk/weather/systems-wind';
import {
  type WeatherState,
  weatherSystemsOf,
  type WeatherWind,
  type WeatherWindAt,
  type WeatherWindSource,
} from '../../sdk/weather/weather';
import type { WeatherClock } from '../../sdk/weather/weather-clock';

// How often, in milliseconds, the wind the scene's seas have is asked anew as the clock runs.
const ASKED_EVERY = 1000;
// How far it is to have changed, metres a second, for the scene's seas to be raised by it anew
// (their waves are worked out again, some milliseconds), and as a share of its speed.
const LEAST_CHANGE = 0.25;
const LEAST_SHARE = 0.04;

// A place this far, in degrees, from the last frame's was not travelled to: a cut to another view.
const CUT = 0.5;

const DEG = Math.PI / 180;

/** A place on the Earth: WGS84, degrees. */
type Place = { latitude: number; longitude: number };

// How far two places are apart, degrees, roughly: enough to tell a cut.
const placesApart = (a: Place, b: Place) =>
  Math.hypot(
    a.latitude - b.latitude,
    (((a.longitude - b.longitude + 540) % 360) - 180) *
      Math.cos(a.latitude * DEG),
  );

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
  // Where the scene's seas take their wind (as of the last frame), whether anything says, and
  // whether the camera is too high up to see waves; and the wind there as they have it.
  private readonly at_: Place = { latitude: 0, longitude: 0 };
  private located = false;
  private high = false;
  private current: Readonly<WeatherWindAt> | null = null;
  private settled_ = 0;
  // The clock's jumps as of the last frame, the wall time it was last asked at, and what was last
  // told of.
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
   * @internal The wind the scene's seas are raised by: a simulated one's where they are seen
   * ({@link follow}), changed only as it has changed enough to show, another object then. Null
   * where it is static, or nothing says where on the Earth the scene lies: it is the weather's
   * `wind` then.
   */
  get here(): Readonly<WeatherWindAt> | null {
    return this.current;
  }

  /**
   * @internal Counts the times a sea is to be as {@link here} has it at once, not ease toward it: the
   * clock jumped, or the view cut to another place, or came down from where no waves are seen.
   */
  get settled(): number {
    return this.settled_;
  }

  /**
   * @internal Keep {@link here} up with the clock and with `place`, where the scene's sea is seen
   * (null: nothing says), each frame: asked once a second, or at once where a sea is to
   * settle. `high`: from too high up to see waves. While rendering, `tell` false: what is subscribed
   * is told by the next frame's.
   */
  follow(place: Place | null, high = false, tell = true): void {
    const settles =
      this.clock.jumps !== this.jumps ||
      (this.high && !high) ||
      (!high && !!place && this.located && placesApart(place, this.at_) > CUT);
    this.jumps = this.clock.jumps;
    const due =
      settles ||
      this.located !== !!place ||
      performance.now() - this.asked >= ASKED_EVERY;
    this.located = !!place;
    this.high = high;
    if (place) {
      this.at_.latitude = place.latitude;
      this.at_.longitude = place.longitude;
    }
    if (due) this.ask();
    if (settles && this.current) this.settled_++;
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
    const { systems, now, current } = this;
    const { latitude, longitude } = this.at_;
    this.asked = performance.now();
    if (!systems || !this.located) {
      this.current = null;
      return;
    }
    systems.at(latitude, longitude, this.clock.time, now);
    if (
      current &&
      apart(current, now) < Math.max(LEAST_CHANGE, LEAST_SHARE * current.speed)
    )
      return;
    this.current = { speed: now.speed, from: now.from };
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
