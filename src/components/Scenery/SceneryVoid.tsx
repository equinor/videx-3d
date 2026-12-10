import { useSceneryFeature } from './scenery-registry';
import type { SceneryVoidProps } from './scenery-model';

/**
 * The void under a {@link Scenery}'s sky, below a level (with a `ScenerySea`, below its
 * seabed). From under the seabed, its underside (the lid) is the inside of a gigantic hollow
 * sphere all round the camera: rough rock near, lit near the camera and falling to black far off
 * (`reach`), with fog and eye adaptation for what lies in it. On a flat world the same lid lies
 * level, black below the horizon. Where nothing at the seabed's level hides it from above (no
 * seabed, the cutaway, a stage occupant's cut) the void shows from outside. A layer of its own,
 * compiled on its own; nothing it changes re-bakes. Anywhere under the `Scenery`.
 *
 * @example
 * <Scenery>
 *   <ScenerySea />
 *   <SceneryVoid reach={5000000} lightShape="smooth" />
 * </Scenery>
 *
 * @group Components
 */
export const SceneryVoid = (props: SceneryVoidProps) => {
  useSceneryFeature('void', props);
  return null;
};
