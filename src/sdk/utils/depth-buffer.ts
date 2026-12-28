import {
  Camera,
  Frustum,
  Matrix4,
  ShaderChunk,
  WebGLCoordinateSystem,
} from 'three';

// The depth buffer on the CPU side: what code that culls, projects or reads depth itself
// must allow for, whether the buffer is linear, logarithmic or reversed (see
// documents/working/depth-buffers.md; the shaders' side is
// sdk/materials/shaderLib/depth.glsl).

/**
 * Whether `camera`'s projection is reversed (depth 1 at the near plane, 0 at the far one), as
 * three makes it for a renderer with a reversed depth buffer (`reversedDepthBuffer`), from
 * the camera's first render on.
 *
 * @group Utils
 */
export function isReversedDepth(camera: Camera): boolean {
  return camera.reversedDepth === true;
}

/**
 * `frustum` set from `matrix` — `camera`'s projection, or that times a view — as three culls
 * with it: a reversed projection's near and far planes are read from it otherwise, and
 * without saying so both come out wrong.
 *
 * @group Utils
 */
export function setFrustumFromMatrix(
  frustum: Frustum,
  matrix: Matrix4,
  camera: Camera,
): Frustum {
  return frustum.setFromProjectionMatrix(
    matrix,
    WebGLCoordinateSystem,
    isReversedDepth(camera),
  );
}

/**
 * `frustum` with its far plane left out of the culling (always passed): what lies past the
 * camera's far plane is chosen too, as far as the view otherwise reaches (the horizon, say).
 * Its far plane is the fifth (index 4), reversed or not.
 *
 * @group Utils
 */
export function frustumPastFar(frustum: Frustum): Frustum {
  frustum.planes[4].setComponents(0, 0, 0, 1);
  return frustum;
}

/**
 * The standard NDC z (-1 at the near plane, 1 at the far one) of `z`, a point's NDC z through
 * `camera` (`Vector3.project`): a reversed projection's runs from 1 at the near plane to 0 at
 * the far one. Behind the camera, past -1 or 1 either way, as the standard one.
 *
 * @group Utils
 */
export function standardNdcZ(z: number, camera: Camera): number {
  return isReversedDepth(camera) ? 1 - 2 * z : z;
}

/**
 * three's `logDepthBufFC` for a camera's `far` plane, which a logarithmic depth buffer is
 * written with: 2 / log2(far + 1).
 *
 * @group Utils
 */
export function logDepthFactor(far: number): number {
  return 2 / Math.log2(far + 1);
}

// three's chunks that declare the log depth's varying, one per shader stage, and how.
const LOG_DEPTH_CHUNKS = [
  'logdepthbuf_pars_vertex',
  'logdepthbuf_pars_fragment',
] as const;
const LOG_DEPTH_VARYING =
  /(?:\bcentroid\s+)?\bvarying\s+float\s+vFragDepth\s*;/;

/**
 * Stop objects from showing through what lies in front of them, a pixel here and there along
 * their edges, when you use a logarithmic depth buffer with MSAA (`antialias`, on by default in
 * React Three Fiber). It is most visible from far away, where a wellbore under the seabed is only
 * a few pixels wide.
 *
 * three.js works out a logarithmic depth at the middle of the pixel. At an edge the middle can lie
 * outside the triangle, and the depth comes out too near. This makes three.js use a point inside
 * the triangle instead (`centroid`).
 *
 * ⚠️ It changes three.js's own shader code (`ShaderChunk`), for every material in your app. The
 * library never does this by itself. Call it once, before you create any materials: a material
 * that is already made keeps the old code. A shader that declares `vFragDepth` itself, instead of
 * including three.js's chunks in both its vertex and its fragment shader, no longer links.
 *
 * @returns true when it is in place, also when it already was. False when three.js's code is not
 * as expected (another version, say): nothing is changed then.
 *
 * @example
 * // In the file that starts your app
 * applyCentroidLogDepth();
 *
 * createRoot(document.getElementById('root')!).render(<App />);
 *
 * @group Utils
 */
export function applyCentroidLogDepth(): boolean {
  // Both or neither: a varying declared differently in the two stages does not link.
  if (
    !LOG_DEPTH_CHUNKS.every(name => LOG_DEPTH_VARYING.test(ShaderChunk[name]))
  )
    return false;
  for (const name of LOG_DEPTH_CHUNKS)
    ShaderChunk[name] = ShaderChunk[name].replace(
      LOG_DEPTH_VARYING,
      'centroid varying float vFragDepth;',
    );
  return true;
}

/**
 * A camera for drawing in clip space, its projection the identity, as an offscreen pass
 * drawing a fullscreen triangle uses. With a reversed depth buffer three turns every camera
 * it draws with to a reversed projection, by its `updateProjectionMatrix`, which a plain
 * `Camera` lacks: here it does nothing, the identity having no depth range to turn. ⚠️ What
 * it draws must lie at clip z 0 (inside both a standard and a reversed range).
 *
 * @group Utils
 */
export function createClipSpaceCamera(): Camera {
  const camera = new Camera() as Camera & { updateProjectionMatrix(): void };
  camera.updateProjectionMatrix = () => {};
  return camera;
}
