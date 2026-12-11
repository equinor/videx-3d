import { useSceneryFeature } from './scenery-registry';
import type { ScenerySubsurfaceProps } from './scenery-model';

/**
 * The subsurface under a {@link Scenery}'s sky, below a level (with a `ScenerySea`, below its
 * seabed), and the light there. From under the seabed, its underside (the lid) is the inside of
 * a gigantic hollow sphere all round the camera: rough rock near, lit near the camera and falling
 * to black far off (`lid`), with fog and eye adaptation for what lies in it. On a flat world the
 * same lid lies level, black below the horizon. Where nothing at the seabed's level hides it from
 * above (the cutaway, a stage occupant's cut) it is seen through. Below the seabed, and wherever
 * the background is not drawn, the scene is lit by its `environment` and `light`; with the sky
 * off, by its `environment` everywhere (`SceneryProps.sky`). A layer of its
 * own, compiled on its own; nothing it changes re-bakes but its `environment`. Anywhere under
 * the `Scenery`; without one, the defaults.
 *
 * @example
 * <Scenery>
 *   <ScenerySea />
 *   <ScenerySubsurface lid={{ reach: 5000000, falloff: 'smooth' }} />
 * </Scenery>
 *
 * @group Components
 */
export const ScenerySubsurface = (props: ScenerySubsurfaceProps) => {
  useSceneryFeature('void', props);
  return null;
};
