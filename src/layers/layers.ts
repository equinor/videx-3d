import { Layers } from 'three';

/**
 * The three.js layers the library gives a meaning. Turn one on for an object with
 * `object.layers.enable(LAYERS.…)`, or several at once with {@link createLayers}.
 *
 * @group Layers
 */
export const LAYERS = {
  /**
   * Draw it in the opaque pass, with its material as it is: the `OITRenderPass` doesn't sort its
   * transparency.
   */
  OIT_EXCLUDED: 25,
  /** Draw it as opaque in the `OITRenderPass`, even if its material is transparent. */
  FORCE_OPAQUE: 26,
  /** Draw it over everything else, last in the `OITRenderPass`. */
  OVERLAY: 27,
  /**
   * Something that glows: drawn after the opaque objects and before the transparent ones, which
   * dim it where they are in front.
   */
  EMISSIVE: 28,
  /** Leave it out of the pointer events. */
  NOT_EMITTER: 29,
  /** Set by the `EventEmitter` on the objects with pointer events. Not for you to set. */
  EMITTER: 30,
};

/**
 * A three.js `Layers` with the given layers on, and no others. Include 0 for what should be
 * drawn as usual.
 *
 * @preventInline Layers
 *
 * @group Layers
 */
export function createLayers(...values: number[]) {
  const layers = new Layers();
  values.forEach(value => layers.enable(value));
  return layers;
}
