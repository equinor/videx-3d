import {
  Matrix3,
  MeshStandardMaterial,
  Plane,
  ShaderLib,
  Texture,
  Vector3,
  Vector4,
  WebGLProgramParametersWithUniforms,
  WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { applyGlobe } from '../src/sdk/materials/apply-globe';
import { applyWaterTint, WaterBody } from '../src/sdk/materials/water-body';
import { makeOitCompatible } from '../src/rendering/oit-material';
import { Globe } from '../src/sdk/projection/globe';

// A water whose sea leaves the tint to what lies in it.
const byDepth = () => {
  const body = new WaterBody();
  body.tintBy = 'depth';
  return body;
};

const compile = (material: MeshStandardMaterial) => {
  const shader = {
    vertexShader: ShaderLib.standard.vertexShader,
    fragmentShader: ShaderLib.standard.fragmentShader,
    uniforms: {},
  } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
};

// The water of a scene, which the seas drawn in it write.
describe('WaterBody', () => {
  it('stays with the sea that holds it, until that lets go', () => {
    const scene = new WaterBody();
    const scenery = {};
    const box = new WaterBody();
    box.level = -50;
    scene.level = 3;
    scene.owner = scenery;
    scene.held = true;
    scene.copyFrom(box);
    expect(scene.level).toBe(3);
    scene.release(box);
    expect(scene.owner).toBe(scenery);
    scene.release(scenery);
    scene.copyFrom(box);
    expect(scene.level).toBe(-50);
  });

  it('forgets all that shapes the water as its sea lets go', () => {
    const scene = new WaterBody();
    const from = new WaterBody();
    const cut = new Plane(new Vector3(1, 0, 0), 20);
    from.tintBy = 'depth';
    from.extent = [0, 0, 10, 10];
    from.setOutline({ texture: new Texture(), toUv: new Matrix3() });
    from.held = true;
    from.section = new Vector4(...cut.normal, cut.constant);
    from.setCutaway({
      anchor: new Vector3(1, 2, 3),
      heading: new Vector3(0, 0, -1),
      shape: new Vector3(1, 1, 1),
      waveA: new Vector3(),
      waveB: new Vector3(),
      water: 1,
    });
    scene.copyFrom(from);
    expect(scene.tintBy).toBe('depth');
    const { uniforms } = scene;
    expect(uniforms.uWaterBodySection.value.w).toBe(20);
    expect(uniforms.uWaterBodyOutlined.value).toBe(1);
    expect(uniforms.uWaterBodyCut.value).toBe(1);
    scene.release(from);
    expect(scene.tintBy).toBe('surface');
    expect(uniforms.uWaterBodySection.value.toArray()).toEqual([0, 0, 0, 0]);
    expect(uniforms.uWaterBodyOutlined.value).toBe(0);
    expect(uniforms.uWaterBodyOutline.value).toBeNull();
    expect(uniforms.uWaterBodyCut.value).toBe(0);
    expect(uniforms.uWaterBodyExtent.value.x).toBeLessThan(-1e29);
  });
});

describe('applyWaterTint', () => {
  it('defines the depth map sampling its water reads the seabed with, before it is called', () => {
    const { fragmentShader } = compile(
      applyWaterTint(new MeshStandardMaterial(), byDepth()),
    );
    const defined = fragmentShader.indexOf('float sampleDepthMap(');
    expect(defined).toBeGreaterThan(-1);
    expect(defined).toBeLessThan(
      fragmentShader.indexOf('= sampleDepthMap(uWaterBodyBed'),
    );
  });

  it('leaves the material as it was while the sea tints it, and compiles it again as that changes', () => {
    const plain = new MeshStandardMaterial();
    const material = new MeshStandardMaterial();
    const body = new WaterBody();
    applyWaterTint(material, body);
    expect(compile(material)).toEqual(compile(plain));
    expect(material.customProgramCacheKey()).toBe(
      plain.customProgramCacheKey(),
    );

    const before = material.version;
    body.tintBy = 'depth';
    expect(material.version).toBeGreaterThan(before);
    expect(compile(material).fragmentShader).toContain('waterBodyTint(');
    expect(material.customProgramCacheKey()).not.toBe(
      plain.customProgramCacheKey(),
    );

    body.tintBy = 'surface';
    expect(compile(material)).toEqual(compile(plain));
  });

  it('keeps up what the OIT passes draw it with', () => {
    const body = new WaterBody();
    const material = makeOitCompatible(
      applyWaterTint(new MeshStandardMaterial(), body),
    );
    const { front } = material.getOitVariants();
    const compiled = () =>
      compile(front as MeshStandardMaterial).fragmentShader.includes(
        'waterBodyTint(',
      );
    expect(compiled()).toBe(false);
    body.tintBy = 'depth';
    material.getOitVariants();
    expect(compiled()).toBe(true);
  });

  it('fades in linear light, before the colour is converted', () => {
    const { fragmentShader } = compile(
      applyWaterTint(new MeshStandardMaterial(), byDepth()),
    );
    const fades = fragmentShader.indexOf('gl_FragColor.rgb = waterBodyTint(');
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
    applyWaterTint(material, byDepth());
    if (!after) applyGlobe(material, new Globe());
    const { vertexShader } = compile(material);
    const placed = vertexShader.indexOf(
      'mvPosition = viewMatrix * vec4(globePlaced',
    );
    expect(placed).toBeGreaterThan(-1);
    expect(vertexShader.indexOf('vWaterBodyWorld = ')).toBeGreaterThan(placed);
  });
});
