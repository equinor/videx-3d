import { WebGLRenderer } from 'three';
import {
  createRockTexture,
  RockTexture,
} from '../../sdk/materials/rock-texture';
import type { SceneryMaterial } from './scenery-material';

/**
 * The subsurface's lid's rock (`void-rock.glsl`): a {@link RockTexture} baked once on the GPU, read
 * through a {@link SceneryMaterial}'s uniforms, so every material sharing them reads it too.
 * Internal to `Scenery`.
 */
export class SceneryVoidRock {
  private rock: RockTexture | null = null;
  private baking: Promise<boolean> | null = null;

  constructor(private readonly scenery: SceneryMaterial) {}

  /**
   * Bake it on `renderer`'s GPU, once its program has compiled. Until then the lid is drawn
   * even. Resolves `true` once it is in, `false` if disposed of first; called again, the same
   * promise.
   */
  bake(
    renderer: WebGLRenderer,
    onProgress?: (done: number, total: number) => void,
  ): Promise<boolean> {
    if (this.baking) return this.baking;
    const rock = createRockTexture(renderer, { onProgress });
    this.rock = rock;
    const u = this.scenery.uniforms;
    u.uSceneryVoidRockMap.value = rock.texture;
    u.uSceneryVoidRockSlope.value = rock.slopeScale;
    // Disposed of meanwhile: it is a later bake's to say.
    const baking: Promise<boolean> = rock.ready.then(
      ready => this.baking === baking && ready,
    );
    this.baking = baking;
    return baking;
  }

  dispose() {
    this.rock?.dispose();
    this.rock = null;
    this.baking = null;
    this.scenery.uniforms.uSceneryVoidRockMap.value = null;
  }
}
