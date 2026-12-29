import {
  Color,
  type ColorRepresentation,
  ShaderMaterial,
  Uniform,
  Vector4,
} from 'three';
import { attachOitVariants } from '../../rendering/oit-material';
import type { ParticleField } from '../../sdk/particles/particle-field';
import fragmentShader from './shaders/fragment.glsl';
import vertexShader from './shaders/vertex.glsl';

/**
 * How the dust takes on the mantle's glow as it lies deeper: as much more for each doubling of its
 * depth.
 *
 * @group Particles
 */
export type ParticleMantle = {
  /** Its colour. Default '#ff6a2b', an ember orange. */
  color?: ColorRepresentation;
  /** How solid the most solid of it is, 0 to 1, where the glow is whole. Default 0.6. */
  opacity?: number;
  /** From this depth on, in metres under the top, it begins. Default 25000. */
  from?: number;
  /** From this depth on it is whole. Default 2900000, where the Earth's core begins. */
  to?: number;
};

/** Set the mantle's glow of a material of {@link createDustMaterial}; `null`, none. */
export function setDustMantle(
  material: ShaderMaterial,
  mantle: ParticleMantle | null,
) {
  const {
    color = '#ff6a2b',
    opacity = 0.6,
    from = 25000,
    to = 2900000,
  } = mantle ?? {};
  const start = Math.max(from, 1);
  material.uniforms.uMantleColor.value.set(color);
  // Its end past its start: they are divided by each other.
  material.uniforms.uMantle.value.set(
    start,
    Math.max(to, start * 1.001),
    Math.min(opacity, 0.999),
    mantle ? 1 : 0,
  );
}

/** `Particles`' own look: soft round specks of dust or ash, drawn from `field`. */
export function createDustMaterial(field: ParticleField): ShaderMaterial {
  return attachOitVariants(
    new ShaderMaterial({
      name: 'particles-dust',
      vertexShader,
      fragmentShader,
      uniforms: {
        ...field.uniforms,
        diffuse: new Uniform(new Color()),
        opacity: new Uniform(1),
        uMantle: new Uniform(new Vector4(1, 2, 0, 0)),
        uMantleColor: new Uniform(new Color()),
      },
      transparent: true,
      depthWrite: false,
    }),
    { blendOnly: true },
  );
}
