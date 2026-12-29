import { type CubeTexture, Uniform, Vector2, type WebGLRenderer } from 'three';
import {
  acquireWindMap,
  bakeWindMap,
  releaseWindMap,
  type WindMap,
} from './wind-map';

// How far apart the maps are drawn (the weather's seconds): the systems travel some 20 km in it, a
// quarter of a texel.
const SPAN = 1800;
// How many frames a map has at least to be drawn in before it is needed, a face a frame: further
// apart where the clock runs so fast that they would come sooner.
const SPAN_FRAMES = 12;

/**
 * The weather systems' surface wind over the whole Earth as the weather's clock runs: two wind maps
 * (`wind-map.ts`, `'surface'`) it blends between, and the next, drawn a face a frame meanwhile. Read by
 * `wind-trail.glsl` through its {@link uniforms}.
 */
export class WindMapSeries {
  readonly uniforms = {
    /** the wind at the earlier of the two */
    uWindMap: new Uniform<CubeTexture | null>(null),
    /** and at the later */
    uWindMapNext: new Uniform<CubeTexture | null>(null),
    /** x how far from the earlier to the later (0 to 1); y 1: the maps, 0: `uWindStatic` */
    uWindMix: new Uniform(new Vector2()),
  };
  private renderer: WebGLRenderer | null = null;
  private older: WindMap | null = null;
  private newer: WindMap | null = null;
  private next: WindMap | null = null;
  // The clock at the last update, and how far it runs in a frame, eased.
  private time = 0;
  private step = 0;

  /**
   * The wind of the systems of `seed` at the weather's `time` (seconds), a face more drawn with
   * `renderer`; all of a map at once for another seed or a jump of the clock. Once a frame.
   */
  update(renderer: WebGLRenderer, seed: number, time: number): void {
    const { older } = this;
    const last = (this.next ?? this.newer ?? older)?.time ?? 0;
    if (
      !older ||
      this.renderer !== renderer ||
      older.seed !== seed ||
      time < older.time ||
      time > last + this.span()
    ) {
      this.clear();
      this.renderer = renderer;
      this.older = this.acquire(seed, Math.floor(time));
      bakeWindMap(renderer, this.older);
      this.step = 0;
    } else this.step += (Math.max(time - this.time, 0) - this.step) * 0.1;
    this.time = time;

    if (!this.newer)
      this.newer = this.acquire(seed, this.older!.time + this.span());
    if (bakeWindMap(renderer, this.newer, 1)) {
      this.next ??= this.acquire(seed, this.newer.time + this.span());
      if (bakeWindMap(renderer, this.next, 1) && time >= this.newer.time) {
        releaseWindMap(renderer, this.older!);
        this.older = this.newer;
        this.newer = this.next;
        this.next = null;
      }
    }
    const from = this.older!;
    const to = this.newer;
    const { uWindMap, uWindMapNext, uWindMix } = this.uniforms;
    uWindMap.value = from.texture;
    uWindMapNext.value = to.ready ? to.texture : from.texture;
    uWindMix.value.set(
      to.ready ? Math.min((time - from.time) / (to.time - from.time), 1) : 0,
      1,
    );
  }

  /** Let go of the maps: drawn anew at the next {@link update}. */
  clear(): void {
    if (this.renderer)
      for (const map of [this.older, this.newer, this.next])
        if (map) releaseWindMap(this.renderer, map);
    this.older = this.newer = this.next = null;
    this.uniforms.uWindMap.value = this.uniforms.uWindMapNext.value = null;
    this.uniforms.uWindMix.value.set(0, 0);
  }

  private acquire(seed: number, time: number) {
    return acquireWindMap(this.renderer!, seed, null, time, 'surface');
  }

  private span() {
    return Math.max(SPAN, Math.ceil(this.step * SPAN_FRAMES));
  }
}
