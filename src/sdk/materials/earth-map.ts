import {
  BufferGeometry,
  Float32BufferAttribute,
  Mesh,
  NoBlending,
  Scene,
  ShaderMaterial,
  type Texture,
  Uniform,
} from 'three';
import { createClipSpaceCamera } from '../utils/depth-buffer';

const vertexShader = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * The ground a map of the Earth is drawn over: a cube map of its height and slopes
 * (`ground-terrain.glsl`), and which drawing of it.
 */
export type EarthMapTerrain = {
  texture: Texture;
  version: number;
};

/** What tells one ground from another, and one drawing of it from the next. */
export const earthMapTerrainKey = ({ texture, version }: EarthMapTerrain) =>
  `${texture.uuid}:${version}`;

/**
 * What draws a cube map of the Earth a face at a time by `shader`, which includes
 * `earth-map.glsl` (whose uniforms it is given besides its own): compile it first
 * (`precompile`), then draw it with {@link earthMapScene} and {@link earthMapCamera}.
 */
export function createEarthMapGenerator(
  name: string,
  shader: string,
  uniforms: Record<string, Uniform>,
  defines: Record<string, number> = {},
): Mesh<BufferGeometry, ShaderMaterial> {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    'position',
    new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
  );
  const material = new ShaderMaterial({
    name,
    vertexShader,
    fragmentShader: shader,
    defines,
    uniforms: {
      uMapFace: new Uniform(0),
      uMapSize: new Uniform(1),
      uMapSeed: new Uniform(0),
      ...uniforms,
    },
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}

/** The scene a generator is put in while it draws, and taken out of after. */
export const earthMapScene = new Scene();
/** The camera it is drawn with. */
export const earthMapCamera = createClipSpaceCamera();
