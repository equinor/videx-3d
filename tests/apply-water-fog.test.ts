import {
  MeshStandardMaterial,
  ShaderLib,
  WebGLProgramParametersWithUniforms,
  WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { applyGlobe } from '../src/sdk/materials/apply-globe';
import { applyWaterFog, WaterBody } from '../src/sdk/materials/water-body';
import { Globe } from '../src/sdk/projection/globe';

const compile = (material: MeshStandardMaterial) => {
  const shader = {
    vertexShader: ShaderLib.standard.vertexShader,
    fragmentShader: ShaderLib.standard.fragmentShader,
    uniforms: {},
  } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
};

describe('applyWaterFog', () => {
  it('defines the depth map sampling its water reads the seabed with, before it is called', () => {
    const { fragmentShader } = compile(
      applyWaterFog(new MeshStandardMaterial(), new WaterBody()),
    );
    const defined = fragmentShader.indexOf('float sampleDepthMap(');
    expect(defined).toBeGreaterThan(-1);
    expect(defined).toBeLessThan(
      fragmentShader.indexOf('= sampleDepthMap(uWaterBodyBed'),
    );
  });

  it('fades in linear light, before the colour is converted', () => {
    const { fragmentShader } = compile(
      applyWaterFog(new MeshStandardMaterial(), new WaterBody()),
    );
    const fades = fragmentShader.indexOf('gl_FragColor.rgb = waterBodyFog(');
    expect(fades).toBeGreaterThan(
      fragmentShader.indexOf('#include <opaque_fragment>'),
    );
    expect(fades).toBeLessThan(
      fragmentShader.indexOf('#include <tonemapping_fragment>'),
    );
  });

  it.each([
    ['applied after', true],
    ['applied before', false],
  ])('fades by where the globe puts a vertex, %s applyGlobe', (_, after) => {
    const material = new MeshStandardMaterial();
    if (after) applyGlobe(material, new Globe());
    applyWaterFog(material, new WaterBody());
    if (!after) applyGlobe(material, new Globe());
    const { vertexShader } = compile(material);
    const placed = vertexShader.indexOf(
      'mvPosition = viewMatrix * vec4(globePlaced',
    );
    expect(placed).toBeGreaterThan(-1);
    expect(vertexShader.indexOf('vWaterBodyWorld = ')).toBeGreaterThan(placed);
  });
});
