import { ShaderMaterial } from 'three';
import vertexShader from './shaders/depth/vertex.glsl';
import fragmentShader from './shaders/depth/fragment.glsl';

/**
 * @deprecated only `readDepth` uses it. To be removed in a later major release.
 */
export class DepthReadMaterial extends ShaderMaterial {
  constructor() {
    super({
      vertexShader,
      fragmentShader,
      uniforms: {
        cameraNear: { value: 0 },
        cameraFar: { value: 1 },
        depthTexture: { value: null },
        cameraWasPerspective: { value: null },
      },
      toneMapped: false,
      depthWrite: false,
      depthTest: false,
    });
  }
}
