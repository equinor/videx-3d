import { PackedBufferGeometry } from '../../sdk';

/**
 * The name of the generator that builds a `Surface`'s mesh.
 *
 * @group Generators
 */
export const surfaceGeometry = 'surfaceGeometry';
/**
 * The name of the generator that prepares a `Surface`'s depths and normals for its material.
 *
 * @group Generators
 */
export const surfaceTextures = 'surfaceTextures';

/**
 * What the `surfaceGeometry` generator returns: the mesh, packed for sending.
 *
 * @group Generators
 */
export type SurfaceGeometryResponse = PackedBufferGeometry;
/**
 * What the `surfaceTextures` generator returns.
 *
 * @group Generators
 */
export type SurfaceTexturesResponse = {
  /** The depths of every node of the grid. */
  elevationImageBuffer: Float32Array;
  /** The normals of every node, where they were asked for. */
  normalImageBuffer?: Uint8Array;
};
