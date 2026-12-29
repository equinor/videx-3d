import {
  BoxGeometry,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  ShaderLib,
  ShaderMaterial,
  Vector3,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it } from 'vitest';
import { makeOitCompatible } from '../src/rendering/oit-material';
import { applyParticles } from '../src/sdk/materials/apply-particles';
import {
  particleDensityAt,
  ParticleField,
  type ParticleView,
} from '../src/sdk/particles/particle-field';
import { geoFrameAt } from '../src/sdk/projection/geo-frame';
import { Globe } from '../src/sdk/projection/globe';
import { globeCarry } from '../src/sdk/projection/place-frame';
import { carryCamera } from '../src/sdk/utils/camera';

const camera = () => new PerspectiveCamera(60, 1.5, 0.1, 1e7);
const view = (
  cam: PerspectiveCamera,
  rest: Partial<ParticleView> = {},
): ParticleView => ({
  camera: cam,
  delta: 0,
  height: 1000,
  distance: 1000,
  globe: null,
  ...rest,
});

const seedsOf = (field: ParticleField) =>
  field.createGeometry().getAttribute('particleSeed').array as Float32Array;
const fract = (x: number) => x - Math.floor(x);

/** Where particle `i` lies in the world, straying left out: `particlePlace` by the uniforms. */
function placeOf(field: ParticleField, seeds: Float32Array, i: number) {
  const u = field.uniforms;
  const boxes = u.uParticleShares.value.w;
  const box = u.uParticleBoxes.value[i % boxes];
  const [x, y, z, own] = seeds.subarray(i * 4, i * 4 + 4);
  const rise = (u.uParticleFlow.value.x * Math.floor(5 + 7 * own)) / 8;
  const off = [
    fract(x - box.x + 0.5) - 0.5,
    fract(y + rise - box.y + 0.5) - 0.5,
    fract(z - box.z + 0.5) - 0.5,
  ];
  const inverseRadius = u.uParticleState.value.z;
  const at = new Vector3(...off).multiplyScalar(box.w);
  const height = at.y;
  const spread = Math.max(1 + at.y * inverseRadius, 0);
  at.x *= spread;
  at.z *= spread;
  at.y -= 0.5 * (at.x * at.x + at.z * at.z) * inverseRadius;
  return {
    world: at.applyMatrix3(u.uParticleBasis.value).add(u.uParticleOrigin.value),
    height,
    away: Math.hypot(...off),
    edge: box.w,
  };
}

/** The most any particle well inside its box both times moved, as a share of its box. */
function mostMoved(field: ParticleField, change: () => void) {
  const seeds = seedsOf(field);
  const before = Array.from({ length: field.count }, (_, i) =>
    placeOf(field, seeds, i),
  );
  change();
  let most = 0;
  let compared = 0;
  for (let i = 0; i < field.count; i++) {
    const now = placeOf(field, seeds, i);
    if (before[i].away > 0.4 || now.away > 0.4 || before[i].edge !== now.edge)
      continue;
    compared++;
    most = Math.max(
      most,
      now.world.distanceTo(before[i].world) / before[i].edge,
    );
  }
  expect(compared).toBeGreaterThan(field.count / 20);
  return most;
}

describe('ParticleField', () => {
  it('stands still in the world as the camera moves and turns through it', () => {
    const field = new ParticleField(3000);
    const cam = camera();
    cam.position.set(1200, -3000, 800);
    field.update(view(cam));
    const moved = mostMoved(field, () => {
      cam.position.set(1310, -3080, 740);
      cam.lookAt(0, -2000, 0);
      field.update(view(cam));
    });
    expect(moved).toBeLessThan(1e-4);
  });

  it('stands still on the globe too, in many small steps', () => {
    const globe = new Globe();
    const field = new ParticleField(3000);
    const cam = camera();
    cam.position.set(300000, -40000, 0);
    field.update(view(cam, { globe }));
    const moved = mostMoved(field, () => {
      for (let i = 1; i <= 50; i++) {
        cam.position.set(300000 + 2 * i, -40000 - i, 1.5 * i);
        field.update(view(cam, { globe }));
      }
    });
    expect(moved).toBeLessThan(1e-3);
  });

  it('rises away from the centre of the Earth, wherever the camera is', () => {
    const globe = new Globe();
    const cam = camera();
    const field = new ParticleField(30);
    let worst = 0;
    for (const place of [
      [0, -2000, 0],
      [3000000, -2500000, 1000000],
      [0, -12000000, 0],
      [-6000000, -6371000, 0],
    ]) {
      cam.position.set(place[0], place[1], place[2]);
      field.update(view(cam, { globe }));
      const up = new Vector3(0, 1, 0).applyMatrix3(
        field.uniforms.uParticleBasis.value,
      );
      const away = cam.position.clone().sub(globe.centre).normalize();
      worst = Math.max(worst, up.distanceTo(away));
    }
    expect(worst).toBeLessThan(1e-6);

    // Up where it is as time passes, by its own speed.
    const seeds = seedsOf(field);
    const before = placeOf(field, seeds, 1).height;
    field.update(view(cam, { globe, delta: 1 }));
    const after = placeOf(field, seeds, 1);
    const risen = (after.height - before) / after.edge;
    expect(fract(risen + 0.5) - 0.5).toBeGreaterThan(0);
  });

  it('stays as the camera sees it when the scene takes another frame', () => {
    const globe = new Globe();
    globe.setFrame(geoFrameAt(2, 60));
    const cam = camera();
    cam.position.set(150000, -20000, 90000);
    cam.lookAt(100000, -5000, 0);
    const field = new ParticleField(3000);
    field.update(view(cam, { globe }));
    const inView = (i: number) =>
      cam.worldToLocal(placeOf(field, seedsOf(field), i).world);
    const before = Array.from({ length: 60 }, (_, i) => inView(i));

    const old = globe.clone();
    globe.setFrame(geoFrameAt(7, 63));
    carryCamera(globeCarry(old, globe), cam);
    field.update(view(cam, { globe }));
    let most = 0;
    for (let i = 0; i < before.length; i++)
      most = Math.max(most, inView(i).distanceTo(before[i]) / 4000);
    // Turned with the map by some degrees, they would be off by hundredths.
    expect(most).toBeLessThan(2e-3);
  });

  it('is as exact after a week as at the start', () => {
    const field = new ParticleField(300);
    const cam = camera();
    field.update(view(cam, { delta: 7 * 24 * 3600 + 0.37 }));
    const { x: rise, y: turn } = field.uniforms.uParticleFlow.value;
    expect(rise).toBeGreaterThanOrEqual(0);
    expect(rise).toBeLessThan(8);
    expect(turn).toBeLessThan(1);
    expect(field.uniforms.uParticleState.value.x).toBeLessThan(1);
    // A frame's step, in single precision as the shader has it, is still a step.
    const before = Math.fround(rise);
    field.update(view(cam, { delta: 1 / 60 }));
    const step = Math.fround(field.uniforms.uParticleFlow.value.x) - before;
    expect(step / (0.01 / 3 / 60)).toBeCloseTo(1, 1);
  });

  it('fades its boxes over as the camera looks farther, never at once', () => {
    const field = new ParticleField(300);
    const cam = camera();
    const { uParticleShares, uParticleBoxes } = field.uniforms;
    const shown = () =>
      new Map(
        uParticleBoxes.value.map((box, i) => [
          box.w,
          uParticleShares.value.getComponent(i),
        ]),
      );
    let last: Map<number, number> | null = null;
    let jump = 0;
    let total = 0;
    for (let i = 0; i <= 400; i++) {
      field.update(view(cam, { distance: 100 * 1.02 ** i, delta: 1 / 60 }));
      const now = shown();
      const sum = [...now.values()].reduce((a, b) => a + b, 0);
      total = Math.max(total, Math.abs(sum - 2));
      if (last)
        for (const edge of new Set([...now.keys(), ...last.keys()]))
          jump = Math.max(
            jump,
            Math.abs((now.get(edge) ?? 0) - (last.get(edge) ?? 0)),
          );
      last = now;
    }
    expect(jump).toBeLessThan(0.1);
    expect(total).toBeLessThan(1e-6);
  });

  it('keeps a particle its size on screen at any scale', () => {
    const cam = camera();
    const sizes = [50, 1000, 40000, 1000000].map(distance => {
      const field = new ParticleField(3);
      field.update(view(cam, { distance }));
      const size = field.uniforms.uParticleSize.value.x;
      const edge = 2 ** Math.floor(Math.log2(4 * distance));
      const metresPerPixel = (2 * distance * Math.tan(Math.PI / 6)) / 1000;
      return (size * edge) / metresPerPixel / field.size;
    });
    // Of what is asked for: within the factor of two between one box and the next.
    expect(Math.min(...sizes)).toBeGreaterThan(1 / 1.5);
    expect(Math.max(...sizes)).toBeLessThan(1.5);
  });

  it('draws few where it is sparse, all deep down, and none above the top', () => {
    const field = new ParticleField(3000);
    const cam = camera();
    field.density = { top: -90, fade: 100, sparse: 0.2, from: 5000, to: 25000 };
    const at = (y: number) => {
      cam.position.set(0, y, 0);
      return field.update(view(cam, { distance: 500 }));
    };
    expect(at(5000)).toBe(0);
    expect(at(-2000)).toBe(600);
    expect(at(-12000)).toBeGreaterThan(900);
    expect(at(-12000)).toBeLessThan(2700);
    expect(at(-40000)).toBe(3000);
    field.presence = 0;
    expect(at(-40000)).toBe(0);
  });

  it('tells how deep the camera is, under the top or else the sea', () => {
    const globe = new Globe();
    const field = new ParticleField(3);
    const cam = camera();
    cam.position.set(0, -1000000, 0);
    const depth = () => {
      field.update(view(cam, { globe }));
      return field.uniforms.uParticleDepth.value.x;
    };
    expect(depth()).toBeCloseTo(1000000, 0);
    field.density = { top: -90, fade: 100, sparse: 0.2, from: 5000, to: 25000 };
    expect(depth()).toBeCloseTo(999910, 0);
  });

  it('grows denser only downward', () => {
    const density = { sparse: 0.2, from: 5000, to: 25000 };
    let last = 0;
    let falls = 0;
    for (let depth = -1000; depth < 40000; depth += 250) {
      const share = particleDensityAt(depth, density);
      if (share < last) falls++;
      last = share;
    }
    expect(falls).toBe(0);
    expect(particleDensityAt(3000, density)).toBe(0.2);
    expect(last).toBe(1);
  });

  it('fills one box of a given size, in metres', () => {
    const field = new ParticleField(300);
    field.extent = 200;
    field.size = 0.05;
    field.speed = -9;
    const cam = camera();
    expect(field.update(view(cam, { delta: 1 }))).toBe(300);
    const u = field.uniforms;
    expect(u.uParticleShares.value.w).toBe(1);
    expect(u.uParticleBoxes.value[0].w).toBe(200);
    expect(u.uParticleSize.value.x * 200).toBeCloseTo(0.05);
    // Down 9 m in a second, over again at 8 boxes.
    expect((8 - u.uParticleFlow.value.x) * 200).toBeCloseTo(9);
  });

  it('instances a shape given, its attributes shared', () => {
    const shape = new BoxGeometry();
    const field = new ParticleField(10);
    const geometry = field.createGeometry(shape);
    expect(geometry.index).toBe(shape.index);
    expect(geometry.getAttribute('normal')).toBe(shape.getAttribute('normal'));
    expect(geometry.getAttribute('particleSeed').count).toBe(field.count);
  });
});

describe('applyParticles', () => {
  const compile = (
    material: MeshStandardMaterial | MeshBasicMaterial | ShaderMaterial,
    source: { vertexShader: string; fragmentShader: string },
  ) => {
    const shader = { ...source, uniforms: {} };
    material.onBeforeCompile(
      shader as unknown as WebGLProgramParametersWithUniforms,
      {} as WebGLRenderer,
    );
    return shader as typeof shader & { uniforms: Record<string, unknown> };
  };

  it('places each vertex at its particle before OIT and log depth read it', () => {
    const field = new ParticleField(3);
    const { vertexShader, fragmentShader, uniforms } = compile(
      applyParticles(
        makeOitCompatible(new MeshBasicMaterial({ transparent: true }), {
          blendOnly: true,
        }),
        field,
      ),
      ShaderLib.basic,
    );
    const placed = vertexShader.indexOf('mvPosition = vec4(particle.view');
    expect(placed).toBeGreaterThan(
      vertexShader.indexOf('#include <project_vertex>'),
    );
    expect(placed).toBeLessThan(
      vertexShader.indexOf('vViewPosition = -mvPosition.xyz'),
    );
    expect(placed).toBeLessThan(
      vertexShader.indexOf('#include <logdepthbuf_vertex>'),
    );
    expect(fragmentShader).toContain('diffuseColor.a *= vParticleOpacity;');
    expect(uniforms.uParticleBoxes).toBe(field.uniforms.uParticleBoxes);
  });

  it('leaves placing them to a shader that does it itself, with the functions', () => {
    const field = new ParticleField(3);
    const material = applyParticles(new ShaderMaterial(), field);
    const { vertexShader } = compile(material, {
      vertexShader:
        'void main() { Particle p = particlePlace(); gl_Position = projectionMatrix * vec4(p.view, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    });
    expect(vertexShader.split('Particle particlePlace()')).toHaveLength(2);
    expect(vertexShader).not.toContain('vParticleOpacity');
    expect(material.uniforms.uParticleFlow).toBe(field.uniforms.uParticleFlow);
  });

  it('follows another field once given it, its particles placed once', () => {
    const material = new MeshBasicMaterial({ transparent: true });
    applyParticles(material, new ParticleField(3));
    const first = material.customProgramCacheKey();
    const field = new ParticleField(3);
    applyParticles(material, field);
    const { vertexShader, uniforms } = compile(material, ShaderLib.basic);
    expect(uniforms.uParticleBoxes).toBe(field.uniforms.uParticleBoxes);
    expect(vertexShader.split('Particle particlePlace()')).toHaveLength(2);
    expect(vertexShader.split('= particlePlace()')).toHaveLength(2);
    // Else three keeps the program it has, and the old field with it.
    expect(material.customProgramCacheKey()).not.toBe(first);
  });

  it('keeps a see-through material from being taken for solid', () => {
    const field = new ParticleField(3);
    const see = applyParticles(
      new MeshBasicMaterial({ transparent: true }),
      field,
    );
    expect(see.opacity).toBeLessThan(1);
    expect(applyParticles(new MeshBasicMaterial(), field).opacity).toBe(1);
  });
});
