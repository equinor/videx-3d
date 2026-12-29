import type { Material, ShaderMaterial } from 'three';
import type { ParticleField } from '../particles/particle-field';
import particlesShader from './shaderLib/particles.glsl';

/**
 * Options for {@link applyParticles}.
 *
 * @group Particles
 */
export type ApplyParticlesOptions = {
  /**
   * Turn each particle to face the camera: for a flat shape, such as a square with a texture. Off,
   * it stands upright on the Earth, for a shape with a volume. Default true
   */
  billboard?: boolean;
};

// As three projects a vertex, but at its particle: everything after the anchor (log depth, the
// view position lit materials and OIT read) picks it up. A solid one cannot fade: it shrinks away.
const placeVertex = (
  billboard: boolean,
  solid: boolean,
) => /* glsl */ `#include <project_vertex>
{
  Particle particle = particlePlace();
  vParticleOpacity = particle.opacity;
  ${solid ? 'particle.size *= smoothstep(0.0, 0.3, particle.opacity);' : ''}
  mvPosition = vec4(particle.view + ${
    billboard
      ? 'vec3(transformed.xy * particle.size, 0.0)'
      : 'mat3(viewMatrix) * (uParticleBasis * (transformed * particle.size))'
  }, 1.0);
  gl_Position = particleClip(particle, projectionMatrix * mvPosition);
}`;

/**
 * Draw the particles of `field` with `material`: each instance of the field's geometry
 * (`ParticleField.createGeometry`) placed and sized as its particle, and as see-through as that
 * is; those of a solid material shrink away where the others fade. Returns the material.
 *
 * - **A material of three.js:** any mesh material will do. Set `transparent` and turn `depthWrite`
 *   off.
 * - **A `ShaderMaterial` of your own:** as those, if its shaders have `#include <project_vertex>`
 *   and `#include <color_fragment>`. Or place the particles yourself, for a look by size or
 *   chance: call `particlePlace()` in your vertex shader. It returns the `Particle`, with its
 *   `view` (its middle, in view space), `size` (metres), `pixels` (its size on screen), `opacity`,
 *   `depth` (metres under the top) and `random` (four numbers of its own); pass the corner you work out through
 *   `particleClip(particle, clip)`. The functions are put in before `main`.
 *
 * ⚠️ One field for each material: the field's uniforms are bound to it. Apply it after
 * `makeOitCompatible`, so that see-through objects are sorted by where the particles are. A
 * material at full opacity is set just under it: the `OITRenderPass` takes one at 1 for solid.
 *
 * @example
 * const material = applyParticles(
 *   makeOitCompatible(
 *     new MeshBasicMaterial({ map: flake, transparent: true, depthWrite: false }),
 *     { blendOnly: true },
 *   ),
 *   field,
 * );
 *
 * @group Particles
 */
export function applyParticles<T extends Material>(
  material: T,
  field: ParticleField,
  { billboard = true }: ApplyParticlesOptions = {},
): T {
  const own = (material as { isShaderMaterial?: boolean }).isShaderMaterial
    ? (material as unknown as ShaderMaterial)
    : null;
  if (own) Object.assign(own.uniforms, field.uniforms);
  if (material.transparent && material.opacity >= 1) material.opacity = 0.999;

  const solid = !material.transparent;
  const before = material.onBeforeCompile;
  // The key before patching: three's default is the hook's source, which is now this one
  // for every material patched, whatever each held before.
  const key = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer);
    Object.assign(shader.uniforms, field.uniforms);
    const placesItself = shader.vertexShader.includes('particlePlace(');
    const functions = shader.vertexShader.includes('Particle particlePlace()')
      ? ''
      : `${particlesShader}\n`;
    if (placesItself) {
      shader.vertexShader = shader.vertexShader.replace(
        /\bvoid\s+main\s*\(/,
        main => functions + main,
      );
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace(
        /\bvoid\s+main\s*\(/,
        main => `${functions}varying float vParticleOpacity;\n${main}`,
      )
      .replace('#include <project_vertex>', () =>
        placeVertex(billboard, solid),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        /\bvoid\s+main\s*\(/,
        main => `varying float vParticleOpacity;\n${main}`,
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  diffuseColor.a *= vParticleOpacity;',
      );
  };
  material.customProgramCacheKey = () =>
    `${key}|particles${billboard ? '' : '-upright'}${solid ? '-solid' : ''}`;
  material.needsUpdate = true;
  return material;
}
