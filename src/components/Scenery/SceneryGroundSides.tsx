import { useThree } from '@react-three/fiber';
import { ReactNode, useLayoutEffect, useRef } from 'react';
import type { Group } from 'three';
import {
  sceneryGroundSides,
  type SceneryGroundSide,
} from './scenery-ground-sides';
import { useHiddenCompile } from './useHiddenCompile';

/**
 * SceneryBelowGround and SceneryAboveGround props
 * @expand
 */
export type SceneryGroundSideProps = {
  /** The content on that side of the ground. */
  children?: ReactNode;
};

const GroundSide = ({
  side,
  children,
}: SceneryGroundSideProps & { side: SceneryGroundSide }) => {
  const scene = useThree(state => state.scene);
  const group = useRef<Group>(null);

  useLayoutEffect(() => {
    const own = group.current;
    if (!own) return;
    const sides = sceneryGroundSides(scene);
    sides.set(own, side);
    return () => {
      sides.delete(own);
      own.visible = true;
    };
  }, [scene, side]);

  useHiddenCompile(group);

  return <group ref={group}>{children}</group>;
};

/**
 * Content that lies wholly below the ground a {@link Scenery} draws — under its sea's seabed,
 * or in rock under a relief: a `ZoneStack` built on the relief, a seismic cube, a reservoir
 * model. Hidden, and so not drawn at all, while the ground hides it from the camera: the
 * camera above the seabed, and the seabed drawn whole and opaque — the Scenery drawn and
 * ready, with a sea whose seabed is on at full opacity (`seabedOpacity`), and nothing opening
 * it: no `SceneryCutaway` taking it, no stage occupant's cut through it, no `debug.hide`.
 * Shown wherever it can be seen: from below the
 * seabed, near it, through any opening, and without a Scenery in the scene.
 *
 * Decided by the Scenery each frame, as it draws, for the camera it draws with. It can sit
 * anywhere in the scene, inside the Scenery or not. What it holds is compiled while hidden,
 * so it shows without a stall.
 *
 * ⚠️ For what lies wholly below the ground. A wellbore, which runs down from the surface through
 * the water, belongs to neither side: put it here only where its top may go too, seen from above.
 * A field's wells seen from afar are worth it: drawn no thinner than a pixel, and the sea holding
 * no depth to hide them by, they otherwise show from space as a dot, through the Earth as well.
 * A stage's own debug views that draw the ground see-through (a wireframe) are not seen.
 *
 * @group Components
 */
export const SceneryBelowGround = ({ children }: SceneryGroundSideProps) => (
  <GroundSide side="below">{children}</GroundSide>
);

/**
 * Content that lies wholly above the ground a {@link Scenery} draws — over its sea's seabed:
 * what stands on the seabed, floats on the sea or flies over it. Hidden, and so not drawn at
 * all, while the ground hides it from the camera: the camera below the seabed — in the subsurface,
 * in rock — with the seabed closed over it as for {@link SceneryBelowGround}. Shown wherever
 * it can be seen.
 *
 * @group Components
 */
export const SceneryAboveGround = ({ children }: SceneryGroundSideProps) => (
  <GroundSide side="above">{children}</GroundSide>
);
