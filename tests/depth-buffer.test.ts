import {
  Frustum,
  Matrix4,
  PerspectiveCamera,
  ShaderChunk,
  Vector3,
} from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyCentroidLogDepth,
  setFrustumFromMatrix,
  standardNdcZ,
} from '../src/sdk/utils/depth-buffer';

// A camera as three leaves it after its first render with a reversed depth buffer.
function reversedCamera() {
  const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
  (camera as unknown as { _reversedDepth: boolean })._reversedDepth = true;
  camera.updateProjectionMatrix();
  return camera;
}

describe('depth buffer helpers', () => {
  it('culls past the far plane of a reversed projection', () => {
    const camera = reversedCamera();
    camera.updateMatrixWorld();
    const matrix = new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const frustum = setFrustumFromMatrix(new Frustum(), matrix, camera);
    expect(frustum.containsPoint(new Vector3(0, 0, -500))).toBe(true);
    expect(frustum.containsPoint(new Vector3(0, 0, -1500))).toBe(false);
    expect(frustum.containsPoint(new Vector3(0, 0, -0.05))).toBe(false);
  });

  it('turns a reversed NDC z into the standard one, behind the camera too', () => {
    const reversed = reversedCamera();
    const standard = new PerspectiveCamera(60, 1, 0.1, 1000);
    for (const z of [-0.1, -1, -50, -999, -1000, 5]) {
      const r = new Vector3(0, 0, z).project(reversed).z;
      const s = new Vector3(0, 0, z).project(standard).z;
      expect(standardNdcZ(r, reversed)).toBeCloseTo(s, 5);
      expect(standardNdcZ(s, standard)).toBe(s);
    }
  });
});

describe('applyCentroidLogDepth', () => {
  const {
    logdepthbuf_pars_vertex: vertex,
    logdepthbuf_pars_fragment: fragment,
  } = ShaderChunk;
  afterEach(() => {
    ShaderChunk.logdepthbuf_pars_vertex = vertex;
    ShaderChunk.logdepthbuf_pars_fragment = fragment;
  });
  const declared = (chunk: string) =>
    chunk.split('\n').filter(line => line.includes('vFragDepth'));

  it("declares three's log depth centroid in both stages, once however often called", () => {
    for (let call = 0; call < 2; call++) {
      expect(applyCentroidLogDepth()).toBe(true);
      for (const chunk of [
        ShaderChunk.logdepthbuf_pars_vertex,
        ShaderChunk.logdepthbuf_pars_fragment,
      ])
        expect(declared(chunk).map(line => line.trim())).toEqual([
          'centroid varying float vFragDepth;',
        ]);
    }
  });

  it('changes neither stage when one is not as expected', () => {
    ShaderChunk.logdepthbuf_pars_fragment = 'in float vFragDepth;';
    expect(applyCentroidLogDepth()).toBe(false);
    expect(ShaderChunk.logdepthbuf_pars_vertex).toBe(vertex);
    expect(ShaderChunk.logdepthbuf_pars_fragment).toBe('in float vFragDepth;');
  });
});
