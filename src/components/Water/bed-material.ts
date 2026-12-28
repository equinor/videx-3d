import {
  Color,
  DoubleSide,
  ShaderMaterial,
  ShaderMaterialParameters,
  Uniform,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
} from 'three';
import { attachOitVariants } from '../../rendering/oit-material';
import { WaterBody } from '../../sdk/materials/water-body';
import fragmentShader from './shaders/bed-fragment.glsl';
import vertexShader from './shaders/bed-vertex.glsl';

/**
 * The parameters of a `BedMaterial`.
 */
export type BedMaterialParameters = ShaderMaterialParameters;

/**
 * OIT-compatible sea-bed material for the bottom face of an ocean box. Applies
 * simple sun-direction diffuse shading so the procedural bed relief is visible,
 * and keeps the underside a light sandy/yellowish colour; the water over it fades it as its
 * sea's `tintBy` says (`linkWater`). Rendered double-sided.
 *
 * At opacity 1 the OITRenderPass routes it through the opaque pass (writing
 * depth), so it occludes geometry below it; lower opacity keeps it in the
 * transparency passes so subsurface geometry shows through. Because the material
 * has no `opacity` uniform, callers must mirror the alpha onto `material.opacity`
 * to drive that routing.
 *
 * Wired for the OITRenderPass via {@link attachOitVariants} (variants share this
 * material's `uniforms` by reference, so animated uniforms stay live).
 */
export class BedMaterial extends ShaderMaterial {
  isBedMaterial = true;

  constructor(parameters: BedMaterialParameters = {}) {
    super({
      vertexShader,
      fragmentShader,
      transparent: true,
      side: DoubleSide,
      // The scene's fog stands for the water from in it.
      fog: true,
      uniforms: {
        ...UniformsUtils.clone(UniformsLib.fog),
        uColor: new Uniform(new Color('#b8a06a')),
        uSunDirection: new Uniform(new Vector3(-0.3, 0.8, -0.5).normalize()),
        uSunColor: new Uniform(new Color('#fff6e0')),
        uAmbient: new Uniform(0.45),
        uOpacity: new Uniform(1),
        uMasterOpacity: new Uniform(1),
        // Subtle procedural sand-dune relief (footprint anti-aliased in the
        // shader, so it fades to flat far out and only resolves up close).
        uDuneStrength: new Uniform(0.15),
        uDuneWavelength: new Uniform(180),
        uDuneDirection: new Uniform(new Vector2(1, 0.6).normalize()),
        uDuneSharpness: new Uniform(0),
      },
    });

    if (Object.keys(parameters).length) this.setValues(parameters);

    // Its own water until it is linked to a surface's (linkWater).
    new WaterBody().bind(this.uniforms);

    attachOitVariants(this);
  }

  /**
   * Read the surface material's water (its uniform objects, by reference), and with its
   * `tintBy` `'depth'` fade by the bed's own depth in it. Again as that changes.
   */
  linkWater(surface: { water: WaterBody }): void {
    surface.water.bind(this.uniforms);
    const depth = surface.water.tintBy === 'depth';
    if (depth === 'WATER_TINT_DEPTH' in this.defines) return;
    if (depth) this.defines.WATER_TINT_DEPTH = '';
    else delete this.defines.WATER_TINT_DEPTH;
    this.needsUpdate = true;
  }

  /** The bed's colour. */
  get color(): Color {
    return this.uniforms.uColor.value;
  }
  set color(value: Color | string | number) {
    this.uniforms.uColor.value.set(value as Color);
  }

  // Kept for the deprecated `waterColor` and `waterTint`, which nothing draws with.
  private readonly legacyTint = { color: new Color('#0a2540'), strength: 0.6 };

  /** @deprecated the bed is seen through the water over it, by the water's `optics`; no effect */
  get waterColor(): Color {
    return this.legacyTint.color;
  }
  set waterColor(value: Color | string | number) {
    this.legacyTint.color.set(value as Color);
  }

  /** @deprecated the bed is seen through the water over it, by the water's `optics`; no effect */
  get waterTint(): number {
    return this.legacyTint.strength;
  }
  set waterTint(value: number) {
    this.legacyTint.strength = value;
  }

  /** Toward the sun, in the world. */
  get sunDirection(): Vector3 {
    return this.uniforms.uSunDirection.value;
  }
  set sunDirection(value: Vector3) {
    this.uniforms.uSunDirection.value.copy(value).normalize();
  }

  /** The sun's colour, its intensity in it. */
  get sunColor(): Color {
    return this.uniforms.uSunColor.value;
  }
  set sunColor(value: Color | string | number) {
    this.uniforms.uSunColor.value.set(value as Color);
  }

  /** Ambient light floor (0..1). */
  get ambient(): number {
    return this.uniforms.uAmbient.value;
  }
  set ambient(value: number) {
    this.uniforms.uAmbient.value = value;
  }

  /** Bed opacity (also mirror onto `material.opacity` for OIT routing). */
  get bedOpacity(): number {
    return this.uniforms.uOpacity.value;
  }
  set bedOpacity(value: number) {
    this.uniforms.uOpacity.value = value;
  }

  /** Its opacity, 0 to 1. */
  get masterOpacity(): number {
    return this.uniforms.uMasterOpacity.value;
  }
  set masterOpacity(value: number) {
    this.uniforms.uMasterOpacity.value = value;
  }

  /**
   * Sand-dune relief strength (0 = off). Perturbs the shading normal by the
   * analytic slope of a procedural, footprint-anti-aliased dune height field, so
   * the bed reads with subtle relief up close and fades to flat far out.
   */
  get duneStrength(): number {
    return this.uniforms.uDuneStrength.value;
  }
  set duneStrength(value: number) {
    this.uniforms.uDuneStrength.value = value;
  }

  /** Base dune crest spacing in meters. */
  get duneWavelength(): number {
    return this.uniforms.uDuneWavelength.value;
  }
  set duneWavelength(value: number) {
    this.uniforms.uDuneWavelength.value = Math.max(value, 1);
  }

  /** Dune ridge propagation direction in world X/Z. */
  get duneDirection(): Vector2 {
    return this.uniforms.uDuneDirection.value;
  }
  set duneDirection(value: Vector2) {
    this.uniforms.uDuneDirection.value.copy(value);
  }

  /**
   * Extra crest/trough albedo banding (0 = off). Lightens the dune crests and
   * darkens the troughs on top of the normal-based shading for a stronger sense
   * of relief; follows the same footprint fade so it also vanishes far out.
   */
  get duneSharpness(): number {
    return this.uniforms.uDuneSharpness.value;
  }
  set duneSharpness(value: number) {
    this.uniforms.uDuneSharpness.value = value;
  }
}
