import { useFrame, useThree } from '@react-three/fiber';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import type { Group } from 'three';
import { addInWater, type InWater } from './scenery-in-water';
import { useHiddenCompile } from './useHiddenCompile';

/**
 * SceneryInWater props
 * @expand
 */
export type SceneryInWaterProps = {
  /** What lies in the water, or partly in it. */
  children?: ReactNode;
};

// How often, in frames, what it holds is looked through for what came in or moved.
const UPDATE_FRAMES = 20;

/**
 * Content of your own that lies in a sea, or partly in it: a jacket, a template, a moored vessel.
 * The library's components need none of it.
 *
 * - While the sea leaves its tint to what lies in it (its `tintBy` `'depth'`), every material in it
 *   tints what it draws by its own depth, as the seabed under it (`applyWaterTint`). With `'surface'`
 *   (the default) the sea does, and no material is touched.
 * - Under a {@link Scenery} it is hidden where the sea would lie over it but cannot hide it: wholly
 *   under the sea, or past the horizon, outside a {@link SceneryStage}. The sea there is a
 *   background, drawn behind everything, so it would show on top of the water.
 *
 * It can sit anywhere in the scene, and works with any sea: a `Scenery`'s, a `Water`'s, a
 * `ZoneStack`'s. Hidden or shown whole: give each thing, or each cluster of them, its own.
 * `addInWater` does the same without React.
 *
 * ⚠️ To hide what lies above the seabed from a camera under it, put it in a
 * {@link SceneryAboveGround} too.
 *
 * @example
 * <SceneryInWater>
 *   <Jacket />
 * </SceneryInWater>
 *
 * @group Components
 */
export const SceneryInWater = ({ children }: SceneryInWaterProps) => {
  const scene = useThree(state => state.scene);
  const group = useRef<Group>(null);
  const held = useRef<InWater | null>(null);
  const frames = useRef(0);

  // As its children are in place, before the first frame draws them.
  useLayoutEffect(() => {
    if (!group.current) return;
    const own = addInWater(scene, group.current);
    held.current = own;
    return () => {
      own.release();
      held.current = null;
    };
  }, [scene]);
  useLayoutEffect(() => held.current?.update());

  // What comes in later, a model as it loads, and what moves.
  useFrame(() => {
    if (++frames.current % UPDATE_FRAMES === 0) held.current?.update();
  });
  useHiddenCompile(group);

  return <group ref={group}>{children}</group>;
};
