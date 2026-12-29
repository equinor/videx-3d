import { useFrame, useThree } from '@react-three/fiber';
import { useState, useSyncExternalStore } from 'react';
import { type Camera, Vector3 } from 'three';
import type { Globe } from '../../sdk/projection/globe';
import type { WeatherWindAt } from '../../sdk/weather/weather';
import { useWorld } from '../World/world-context';
import { useWeatherWindField } from './weather-context';

// Within this of the scene's origin, metres, a sea has the wind there, however the camera moves
// about it: a simulated wind has no more detail than that.
const AT_ORIGIN = 100e3;
// The camera this high over the sea, metres, sees its roughness but no waves.
const HIGH = 20e3;

const never = () => () => {};
const none = () => null;
const eye = new Vector3();
const origin = new Vector3();
const place = { latitude: 0, longitude: 0 };

/** Where {@link seaSeen} finds the sea seen. */
export const seaPlace: Readonly<typeof place> = place;

/**
 * @internal
 * Where the sea `camera` sees lies, into {@link seaPlace}: under it, or the scene's origin close
 * by. Whether it sees it from too high up for waves; null where nothing says where on the Earth that is.
 */
export function seaSeen(
  globe: Globe | undefined,
  camera: Camera,
): boolean | null {
  const { location } = globe ?? {};
  if (!globe || !location) return null;
  eye.setFromMatrixPosition(camera.matrixWorld);
  const altitude = globe.altitude(eye);
  globe.upAt(eye, eye);
  globe.upAt(globe.discCentre, origin);
  if (eye.angleTo(origin) * globe.radius > AT_ORIGIN)
    globe.geographic(origin.setFromMatrixPosition(camera.matrixWorld), place);
  else {
    place.latitude = location.latitude;
    place.longitude = location.longitude;
  }
  return altitude > HIGH;
}

/**
 * @internal
 * The wind of the enclosing `Weather`'s field where the scene's sea is seen, for that sea to be raised by
 * (`WeatherWindField.here`): under the camera, or at the origin of the enclosing `World` within 100 km
 * of it. Another as the camera travels and the weather systems pass. Null under a static one, with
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
