import { useThree } from '@react-three/fiber';
import { useCallback, useMemo } from 'react';
import { Color } from 'three';
import { useCameraSite } from '../../hooks/useCameraSite';
import { type FogMedium, useMediumFog } from '../../hooks/useMediumFog';
import { SCENE_FOG_PRIORITY } from '../../sdk/utils/scene-fog';
import { WATER_FADE, waterDeepColorInto } from '../../sdk/weather/water-optics';
import type { WaterMaterial } from './water-material';

/** {@link WaterFog} props. */
export type WaterFogProps = {
  /** the surface of the sea whose water it is, which reports where the camera is in it */
  surface: WaterMaterial;
  /** take the scene's background to the water's colour too (`MediumFogOptions.background`). Default true */
  background?: boolean;
  /** fog the scene: not where what lies in the water is tinted by itself (`tintBy` `'depth'`). Default true */
  fog?: boolean;
};

/**
 * @internal
 * The scene's fog standing for a sea's water while the camera is in it, for a sea whose `tintBy`
 * is `'surface'`: all of what lies as far off as its clarity hidden, in the water's own light at
 * the camera's depth, as seen the way it looks. A `Water`'s and a `ZoneStack`'s (a `Scenery` has
 * its own). With no `fog` it only turns the scene's background to the water, where nothing of the
 * sea's is drawn. ⚠️ Mount it with fog only while wanted: a scene's fog is compiled into every
 * material taking it.
 */
export const WaterFog = ({
  surface,
  background = true,
  fog = true,
}: WaterFogProps) => {
  const get = useThree(state => state.get);
  const cameraSite = useCameraSite();
  const kept = useMemo(
    () => ({ color: new Color(), density: 0, amount: 1 }) satisfies FogMedium,
    [],
  );
  const medium = useCallback((): FogMedium | null => {
    const { camera } = get();
    const at = cameraSite.get(camera).water;
    if (!at?.inside || at.owner !== surface) return null;
    const optics = surface.optics;
    const e = camera.matrixWorld.elements;
    waterDeepColorInto(
      kept.color,
      optics,
      at.depth,
      surface.water.daylight,
      surface.water.depth,
      -e[9],
    );
    // The fog hides all of what lies at √(ln 20) over its density (useMediumFog).
    kept.density = Math.sqrt(WATER_FADE) / Math.max(optics.clarity, 1e-3);
    return kept;
  }, [get, cameraSite, surface, kept]);
  useMediumFog({
    medium,
    background,
    fog,
    settle: 0,
    priority: SCENE_FOG_PRIORITY.water,
  });
  return null;
};
