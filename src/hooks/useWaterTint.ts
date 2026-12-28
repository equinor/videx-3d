import { useThree } from '@react-three/fiber';
import { useCallback } from 'react';
import type { Material } from 'three';
import { applyWaterTint, sceneWaterBody } from '../sdk/materials/water-body';

type MaybeMaterial = Material | null | undefined;

/**
 * Have a component's own `materials` (one, or several) tint what they draw by the scene's water, by
 * its own depth in it, while the sea drawn there leaves that to what lies in it (its `tintBy`
 * `'depth'`): `applyWaterTint` with `sceneWaterBody`. While it does not, they are as they were.
 * Returns them. The library's own components do it with theirs; what a host draws is given it by
 * this, by `applyWaterTint`, or by `SceneryInWater` around it.
 *
 * @example
 * const material = useMemo(() => new MeshStandardMaterial(), []);
 * useWaterTint(material);
 */
export function useWaterTint<
  M extends MaybeMaterial | readonly MaybeMaterial[],
>(materials: M): M {
  const body = sceneWaterBody(useThree(state => state.scene));
  // In render, once for each: before its first draw compiles it.
  if (Array.isArray(materials))
    for (const material of materials as readonly MaybeMaterial[]) {
      if (material) applyWaterTint(material, body);
    }
  else if (materials) applyWaterTint(materials as Material, body);
  return materials;
}

/**
 * {@link useWaterTint} for a material made in JSX, as its `ref`: given it before its first draw.
 *
 * @example
 * <meshStandardMaterial ref={useWaterTintRef()} />
 */
export function useWaterTintRef(): (material: Material | null) => void {
  const body = sceneWaterBody(useThree(state => state.scene));
  return useCallback(
    material => {
      if (material) applyWaterTint(material, body);
    },
    [body],
  );
}
