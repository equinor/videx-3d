import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { nearPlaneReach } from '../src/sdk/utils/camera';

describe('nearPlaneReach', () => {
  it('is how far the corners of the near plane lie from the camera, zoomed or not', () => {
    const camera = new PerspectiveCamera(60, 2, 0.1, 1000);
    for (const zoom of [1, 3]) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      const corner = new Vector3(1, 1, -1).applyMatrix4(
        camera.projectionMatrixInverse,
      );
      expect(nearPlaneReach(camera)).toBeCloseTo(corner.length(), 6);
    }
  });

  it('is nothing for an orthographic camera', () => {
    expect(nearPlaneReach(new OrthographicCamera())).toBe(0);
  });
});
