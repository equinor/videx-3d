import { useThree } from '@react-three/fiber';
import { forwardRef, useCallback, useMemo } from 'react';
import type { Camera, Mesh } from 'three';
import { useCameraSite } from '../../hooks/useCameraSite';
import { sceneWaterBody } from '../../sdk/materials/water-body';
import type {
  ParticleDensity,
  ParticleField,
} from '../../sdk/particles/particle-field';
import type { ParticleMantle } from './dust-material';
import { Particles, type ParticlesProps } from './Particles';

/**
 * SubsurfaceParticles props
 * @expand
 */
export type SubsurfaceParticlesProps = Omit<
  ParticlesProps,
  'density' | 'extent' | 'mantle'
> & {
  /**
   * How many show by how deep they are: few where the wells are, more from there on, so that a
   * view full of them is one that has gone too deep. Its `top` is the seabed by default (a
   * `Scenery`'s sea's `depth`), or 0 without a sea.
   */
  density?: ParticleDensity;
  /**
   * Deep down they take on the glow of the Earth's mantle, from 25 km on and as much more for each
   * doubling of the depth: how deep one has gone. False for none. Default true.
   */
  mantle?: boolean | ParticleMantle;
  /**
   * Show them wherever the camera is. Default false: inside a scene with a `Scenery`, only while
   * the camera is in the subsurface.
   */
  everywhere?: boolean;
};

const NO_DENSITY: ParticleDensity = {};
// Seconds they take to come and go as the camera enters the subsurface and leaves it (to 1 / e).
const ENTER = 0.25;
// A water body with no seabed has it out of reach (WaterBody.depth).
const NO_SEABED = 1e29;

/**
 * Faint ash-like dust in the subsurface, to find one's way by: it rises slowly toward the surface,
 * so it tells up from down where the seabed and the sky are out of sight. There is little of it
 * down to 5 km, and it grows denser below: dust thickening means one is leaving the field, and the
 * way it drifts is the way back. From 25 km down it begins to glow, as the mantle, the more the
 * deeper.
 *
 * Seen at any scale, in one draw call (see {@link Particles}). Put it anywhere in the scene,
 * inside the `World` where there is one. With a `Scenery` it shows only while the camera is below
 * the seabed; without one, always.
 *
 * @example
 * <World frame={frame}>
 *   <Scenery>
 *     <ScenerySea depth={90} />
 *   </Scenery>
 *   <SubsurfaceParticles />
 * </World>
 *
 * @example
 * // Denser from 3 km down
 * <SubsurfaceParticles density={{ from: 3000, to: 10000 }} />
 *
 * @see {@link Particles}
 *
 * @group Components
 */
export const SubsurfaceParticles = forwardRef<Mesh, SubsurfaceParticlesProps>(
  (
    {
      density = NO_DENSITY,
      mantle = true,
      everywhere = false,
      onFrame,
      ...props
    },
    ref,
  ) => {
    const scene = useThree(state => state.scene);
    const cameraSite = useCameraSite();
    const givenTop = density.top;
    // How much they show, eased: its own for each field drawn.
    const shown = useMemo(() => ({ share: -1 }), []);

    const update = useCallback(
      (field: ParticleField, camera: Camera, delta: number) => {
        const site = cameraSite.get(camera);
        const water = sceneWaterBody(scene);
        const seabed =
          water.owner !== null && water.depth < NO_SEABED ? -water.depth : 0;
        const top = givenTop ?? seabed;
        if (field.density) field.density.top = top;

        // A Scenery alone tells how high the camera is; the seabed's lid is over it below ground.
        const inside =
          everywhere ||
          site.altitude === null ||
          (!site.trench && (site.lid !== null || site.altitude < top));
        const goal = inside ? 1 : 0;
        if (shown.share < 0) shown.share = goal;
        shown.share += (goal - shown.share) * (1 - Math.exp(-delta / ENTER));
        if (Math.abs(goal - shown.share) < 0.005) shown.share = goal;
        field.presence = shown.share;
        onFrame?.(field, camera, delta);
      },
      [scene, cameraSite, givenTop, everywhere, shown, onFrame],
    );

    return (
      <Particles
        ref={ref}
        {...props}
        density={density}
        mantle={mantle}
        onFrame={update}
      />
    );
  },
);
