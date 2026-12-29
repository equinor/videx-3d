import { useFrame } from '@react-three/fiber';
import { useSyncExternalStore } from 'react';
import type { WeatherWindAt } from '../../sdk/weather/weather';
import { useWorld } from '../World/world-context';
import { useWeatherWindField } from './weather-context';

const never = () => () => {};
const none = () => null;

/**
 * @internal
 * The wind of the enclosing `Weather`'s field where the scene lies, the enclosing `World`'s
 * origin, for a sea to be raised by (`WeatherWindField.here`): another as the weather systems pass.
 * Null under a static one, with no `World`, or without a `Weather`. Renders its component only as it
 * has changed enough to show, at most once a second.
 */
export function useWeatherSeaWind(): Readonly<WeatherWindAt> | null {
  const field = useWeatherWindField();
  const place = useWorld()?.globe.location ?? null;
  // In render as well, so a sea is drawn with it from its first frame.
  field?.follow(place, false);
  const read = field ? () => field.here : none;
  const here = useSyncExternalStore(field?.subscribe ?? never, read, read);
  useFrame(() => field?.follow(place));
  return here;
}
