import { useMemo } from 'react';
import type { Vec2 } from '../../sdk/types/common';
import type { SeaSwell } from '../../sdk/weather/sea-spectrum';
import { weatherSeaSwells, windToward } from '../../sdk/weather/weather';
import type { WeatherGusts } from '../../sdk/weather/wind-field';
import { useWeatherSeaWind } from './useWeatherSeaWind';
import { useWeather } from './weather-context';

/**
 * The wind a sea is drawn with: `windSpeed`, `windDirection`, `gusts` and `swells` where
 * given, the enclosing `Weather`'s for what is left out (as `weatherWind`, in the default
 * compass frame: world X/Z, or a `Scenery`'s wave plane, east and south). Under a simulated wind
 * (`WeatherState.windField`) the speed and direction are those where the sea is seen, inside a `World`
 * (`useWeatherSeaWind`). The direction and the swells are kept from render to render while the
 * weather's hold.
 */
export function useWeatherWind(
  windSpeed: number | undefined,
  windDirection: Vec2 | undefined,
  gusts?: WeatherGusts,
  swells?: SeaSwell[],
): {
  windSpeed?: number;
  windDirection?: Vec2;
  gusts?: WeatherGusts;
  swells?: SeaSwell[];
} {
  const weather = useWeather();
  const here = useWeatherSeaWind();
  const wind = here ?? weather?.wind;
  const from = wind?.from;
  const toward = useMemo(
    () => (from === undefined ? undefined : windToward({ speed: 0, from })),
    [from],
  );
  const swellKey = weather?.swell ? JSON.stringify(weather.swell) : '';
  const weatherSwells = useMemo(
    () => (swellKey ? weatherSeaSwells(JSON.parse(swellKey)) : undefined),
    [swellKey],
  );
  return {
    windSpeed: windSpeed ?? wind?.speed,
    windDirection: windDirection ?? toward,
    gusts: gusts ?? weather?.wind?.gusts,
    swells: swells ?? weatherSwells,
  };
}
