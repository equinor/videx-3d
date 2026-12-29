import { useFrame, useThree } from '@react-three/fiber';
import { useState, useSyncExternalStore } from 'react';
import { type Camera, Vector3 } from 'three';
import type { Globe } from '../../sdk/projection/globe';
import type { WeatherWindAt } from '../../sdk/weather/weather';
import { useWorld } from '../World/world-context';
import { useWeatherWindField } from './weather-context';

// The camera this high over the sea, metres, sees its roughness but no waves.
const HIGH = 20e3;

const never = () => () => {};
const none = () => null;
const eye = new Vector3();
const place = { latitude: 0, longitude: 0 };

/** Where {@link seaSeen} finds the sea seen. */
export const seaPlace: Readonly<typeof place> = place;

/**
 * @internal
 * Where the sea under `camera` lies, into {@link seaPlace}. Whether it sees it from too high up for
 * waves; null where nothing says where on the Earth that is.
 */
export function seaSeen(
  globe: Globe | undefined,
  camera: Camera,
): boolean | null {
  if (!globe?.location) return null;
  eye.setFromMatrixPosition(camera.matrixWorld);
  globe.geographic(eye, place);
  return globe.altitude(eye) > HIGH;
}

/**
 * @internal
 * The wind of the enclosing `Weather`'s field where the scene's sea is seen, for that sea to be raised by
 * (`WeatherWindField.here`): under the camera. Another as the camera travels and the weather systems pass. Null under a static one, with
 * no `World`, or without a `Weather`. Renders its component only as it has changed enough to show, at
 * most once a second.
 */
export function useWeatherSeaWind(): Readonly<WeatherWindAt> | null {
  const field = useWeatherWindField();
  const globe = useWorld()?.globe;
  const camera = useThree(state => state.camera);
  // In render as well, the first time, so a sea is drawn with it from its first frame.
  useState(() => {
    const high = seaSeen(globe, camera);
    field?.follow(high === null ? null : place, high ?? false, false);
  });
  const read = field ? () => field.here : none;
  const here = useSyncExternalStore(field?.subscribe ?? never, read, read);
  useFrame(state => {
    if (!field) return;
    const high = seaSeen(globe, state.camera);
    field.follow(high === null ? null : place, high ?? false);
  });
  return here;
}
