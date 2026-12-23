import { ShaderMaterial } from 'three';
import vertexShader from './shaders/uv/vertex.glsl';
import fragmentShader from './shaders/uv/fragment.glsl';

/**
 * Draws a geometry's UV coordinates as colours.
 *
 * @deprecated a debugging aid nothing in the library uses. To be removed in a later major
 * release.
 */
export const uvMaterial = new ShaderMaterial({
  vertexShader,
  fragmentShader,
});
