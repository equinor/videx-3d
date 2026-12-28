import { useEffect, useMemo } from 'react';
import { type BufferGeometry, ShaderMaterial } from 'three';
import fragmentShader from './shaders/backdrop-fragment.glsl';
import vertexShader from './shaders/backdrop-vertex.glsl';
import type { WaterMaterial } from './water-material';

/** {@link WaterBackdrop} props. */
export type WaterBackdropProps = {
  /** the sea's surface */
  geometry: BufferGeometry;
  /** its material, whose water it is */
  surface: WaterMaterial;
};

// Before all that lies in the water: opaque things are drawn in this order first.
const BACKDROP_ORDER = -1000;

/**
 * @internal
 * The deep water under a `Water`'s surface where its `tintBy` is `'depth'` and it draws no seabed:
 * its surface then only reflects, and what lies in the water tints itself, so without this what lies
 * behind the water would show through it.
 */
export const WaterBackdrop = ({ geometry, surface }: WaterBackdropProps) => {
  const material = useMemo(() => {
    const backdrop = new ShaderMaterial({
      name: 'water-backdrop',
      vertexShader,
      fragmentShader,
      depthWrite: false,
    });
    surface.water.bind(backdrop.uniforms);
    return backdrop;
  }, [surface]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh
      geometry={geometry}
      material={material}
      renderOrder={BACKDROP_ORDER}
    />
  );
};
