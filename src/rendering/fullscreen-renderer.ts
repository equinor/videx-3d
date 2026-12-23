import {
  BufferGeometry,
  Camera,
  Float32BufferAttribute,
  Material,
  Mesh,
  OrthographicCamera,
  RawShaderMaterial,
  Texture,
  Uniform,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import fragmentShader from './shaders/copy-frag.glsl';
import vertexShader from './shaders/copy-vert.glsl';

/**
 * Draws a material or a texture over a whole render target.
 *
 * @group Rendering
 */
export class FullscreenRenderer {
  /** The camera it draws with. */
  camera: Camera;
  /** The triangle that covers the target. */
  mesh: Mesh;
  /** What `renderTexture` draws with. */
  copyMaterial: RawShaderMaterial;

  constructor() {
    const _camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const _geometry = new BufferGeometry();

    _geometry.setAttribute(
      'position',
      new Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3),
    );
    _geometry.setAttribute(
      'uv',
      new Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2),
    );

    const _copyMaterial = new RawShaderMaterial({
      uniforms: {
        opacity: new Uniform(1),
        source: new Uniform<Texture | null>(null),
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.camera = _camera;
    this.mesh = new Mesh(_geometry, _copyMaterial);
    this.copyMaterial = _copyMaterial;
  }

  /** Free what it holds on the GPU. It cannot be used after. */
  dispose() {
    this.mesh.geometry.dispose();
    this.copyMaterial.dispose();
  }

  /** Draw `material` over `buffer`, or the screen for null. */
  renderMaterial(
    renderer: WebGLRenderer,
    buffer: WebGLRenderTarget | null,
    material: Material,
  ) {
    this.mesh.material = material;

    renderer.setRenderTarget(buffer);
    renderer.render(this.mesh, this.camera);
  }

  /** Draw `texture` over `buffer`, or the screen for null. */
  renderTexture(
    renderer: WebGLRenderer,
    buffer: WebGLRenderTarget | null,
    texture: Texture,
    opacity: number = 1,
  ) {
    this.copyMaterial.uniforms.source.value = texture;
    this.copyMaterial.uniforms.opacity.value = opacity;
    this.renderMaterial(renderer, buffer, this.copyMaterial);
  }
}
