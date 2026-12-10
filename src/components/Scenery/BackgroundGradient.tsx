import { useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { Color } from 'three';
import {
  BACKGROUND_GRADIENT_DEFAULTS,
  createBackgroundGradientTexture,
  type BackgroundGradientColors,
} from '../../sdk/materials/background-gradient';

/**
 * BackgroundGradient props
 * @expand
 */
export type BackgroundGradientProps = BackgroundGradientColors & {
  /** scales the background (`scene.backgroundIntensity`). Default 1 */
  intensity?: number;
};

const scratch = new Color();
const toHex = (value: NonNullable<BackgroundGradientColors['top']>) =>
  scratch.set(value).getHex();

/**
 * A gradient all round ({@link BackgroundGradientColors}) as the scene's background
 * (`scene.background`), while mounted; the background before it is put back after. Behind a
 * {@link Scenery} with `sky={false}` it is what shows in the sky's place, and while a
 * `Scenery`'s sky compiles; it works without one too.
 *
 * @example
 * <Scenery sky={false}>
 *   <BackgroundGradient />
 * </Scenery>
 *
 * @group Components
 */
export const BackgroundGradient = ({
  top = BACKGROUND_GRADIENT_DEFAULTS.top,
  horizon = BACKGROUND_GRADIENT_DEFAULTS.horizon,
  bottom = BACKGROUND_GRADIENT_DEFAULTS.bottom,
  falloff = BACKGROUND_GRADIENT_DEFAULTS.falloff,
  intensity = 1,
}: BackgroundGradientProps) => {
  const scene = useThree(state => state.scene);
  // By value, as colours may be given as new objects each render.
  const topHex = toHex(top);
  const horizonHex = toHex(horizon);
  const bottomHex = toHex(bottom);
  const texture = useMemo(
    () =>
      createBackgroundGradientTexture({
        top: topHex,
        horizon: horizonHex,
        bottom: bottomHex,
        falloff,
      }),
    [topHex, horizonHex, bottomHex, falloff],
  );
  useEffect(() => () => texture.dispose(), [texture]);

  useLayoutEffect(() => {
    const previous = scene.background;
    scene.background = texture;
    return () => {
      if (scene.background === texture) scene.background = previous;
    };
  }, [scene, texture]);

  useLayoutEffect(() => {
    const previous = scene.backgroundIntensity;
    scene.backgroundIntensity = intensity;
    return () => {
      scene.backgroundIntensity = previous;
    };
  }, [scene, intensity]);

  return null;
};
