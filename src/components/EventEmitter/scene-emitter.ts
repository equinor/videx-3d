/**
 * What an {@link EventEmitter} in a scene tells what lies outside it there (a
 * `CameraNavigation`'s Shift+click, say): whether a click now would reach one of its objects.
 */
export type SceneEmitter = {
  /** the pointer is over the canvas and over an object with a click handler */
  pointerOverClickable(): boolean;
};

const EMITTERS = new WeakMap<object, SceneEmitter>();

/** The {@link EventEmitter} in `scene`, or null without one. */
export function sceneEmitter(scene: object): SceneEmitter | null {
  return EMITTERS.get(scene) ?? null;
}

/** An {@link EventEmitter} tells `scene` it is there; returns the release. */
export function registerSceneEmitter(
  scene: object,
  emitter: SceneEmitter,
): () => void {
  EMITTERS.set(scene, emitter);
  return () => {
    if (EMITTERS.get(scene) === emitter) EMITTERS.delete(scene);
  };
}
