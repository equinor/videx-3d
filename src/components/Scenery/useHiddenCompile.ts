import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useRef } from 'react';
import type { Group, Material, Object3D } from 'three';
import { precompile, PRECOMPILE_PRIORITY } from '../../rendering/precompile';

// How often, in frames, hidden content is looked through for programs not compiled yet.
const COMPILE_CHECK_FRAMES = 30;

/**
 * @internal
 * Compile what `group` holds while it is hidden, in the background, once: hidden, three compiles
 * nothing of it, and it would stall as it shows.
 */
export function useHiddenCompile(group: RefObject<Group | null>): void {
  const scene = useThree(state => state.scene);
  const gl = useThree(state => state.gl);
  const queued = useRef(new WeakSet<Object3D>());
  const frames = useRef(0);
  useFrame(({ camera }) => {
    const own = group.current;
    if (!own || own.visible) return;
    if (frames.current++ % COMPILE_CHECK_FRAMES !== 0) return;
    own.traverse(object => {
      const material = (
        object as Object3D & { material?: Material | Material[] }
      ).material;
      if (!material || queued.current.has(object)) return;
      const compiled = [material]
        .flat()
        .every(
          m =>
            !!(gl.properties.get(m) as { currentProgram?: unknown })
              .currentProgram,
        );
      if (compiled) return;
      // Its descendants with it: `precompile` takes all it holds.
      object.traverse(o => queued.current.add(o));
      void precompile(gl, object, camera, scene, 'scene', {
        priority: PRECOMPILE_PRIORITY.background,
      });
    });
  });
}
