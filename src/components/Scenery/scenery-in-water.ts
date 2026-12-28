import { Box3, type Material, type Object3D, Vector3 } from 'three';
import { applyWaterTint, sceneWaterBody } from '../../sdk/materials/water-body';

/** What {@link addInWater} has taken charge of. */
export type InWater = {
  /** Look through the object again: what was added to it since, and where it has moved. */
  update(): void;
  /** Let go of the object: shown, whatever draws. Its materials stay tinted by the scene's water. */
  release(): void;
};

type Entry = { object: Object3D; box: Box3 };

const IN_WATER = new WeakMap<object, Set<Entry>>();

const entriesOf = (scene: object) => {
  let entries = IN_WATER.get(scene);
  if (!entries) {
    entries = new Set();
    IN_WATER.set(scene, entries);
  }
  return entries;
};

/**
 * Have `object`, with all it holds, lie in the water of `scene`'s sea as the library's own content
 * does: for an object of a host's own, in or partly in the water. `SceneryInWater` without React.
 *
 * - Its materials tint what they draw by its depth in the water while the sea leaves that to what
 *   lies in it (its `tintBy` `'depth'`: `applyWaterTint`). Any sea's: a `Scenery`'s, a `Water`'s, a
 *   `ZoneStack`'s.
 * - A `Scenery` hides it (`visible`) where it would be drawn over the sea hiding it: a `Scenery`'s
 *   sea past its `SceneryStage` is a background, which nothing is behind.
 *
 * Call `update` after adding to it or moving it: what it holds is looked through then only.
 *
 * @group Components
 */
export function addInWater(scene: Object3D, object: Object3D): InWater {
  const entry: Entry = { object, box: new Box3() };
  const entries = entriesOf(scene);
  const update = () => {
    const body = sceneWaterBody(scene);
    object.traverse(o => {
      const material = (o as Object3D & { material?: Material | Material[] })
        .material;
      if (Array.isArray(material))
        for (const m of material) applyWaterTint(m, body);
      else if (material) applyWaterTint(material, body);
    });
    entry.box.setFromObject(object);
  };
  entries.add(entry);
  update();
  return {
    update,
    release() {
      entries.delete(entry);
      object.visible = true;
    },
  };
}

/** The sea a `Scenery` draws, as {@link showInWater} asks after it: `SceneryMaterial` is one. */
export type InWaterSea = {
  /** a point's height along up, as the sky measures it */
  heightOf(p: Vector3): number;
  /** the sea's level in the same measure */
  seaLevel: number;
  globe: {
    enabled: boolean;
    radius: number;
    upAt(p: Vector3, target: Vector3): Vector3;
  };
  /** whether a stage draws the sea where the view from the camera to `p` meets it */
  stageDraws(camera: Vector3, p: Vector3): boolean;
};

const corner = new Vector3();
const middle = new Vector3();
const cameraUp = new Vector3();
const objectUp = new Vector3();

/**
 * Whether what fills `box` shows from `camera` past a sea drawn as a background: not where the sea
 * lies wholly over it, nor where the Earth does, unless a stage draws the sea there, which hides it
 * itself.
 */
export function inWaterShows(
  sea: InWaterSea,
  camera: Vector3,
  box: Box3,
): boolean {
  const over = sea.heightOf(camera) - sea.seaLevel;
  // From in the water nothing of the sea's lies before it; an empty group hides nothing.
  if (over <= 0 || box.isEmpty()) return true;
  box.getCenter(middle);
  if (sea.stageDraws(camera, middle)) return true;
  let top = -Infinity;
  for (let i = 0; i < 8; i++) {
    corner.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    top = Math.max(top, sea.heightOf(corner) - sea.seaLevel);
  }
  if (top <= 0) return false;
  if (!sea.globe.enabled) return true;
  // Past the horizon of both: as far as each sees over the sea.
  const { radius } = sea.globe;
  const apart =
    radius *
    sea.globe.upAt(camera, cameraUp).angleTo(sea.globe.upAt(middle, objectUp));
  return apart < Math.sqrt(2 * radius * over) + Math.sqrt(2 * radius * top);
}

/**
 * @internal
 * Show or hide what lies in `scene`'s water (`addInWater`) for `camera`, over the `sea` a `Scenery`
 * draws; `null`, none drawn: all of it shows.
 */
export function showInWater(
  scene: object,
  sea: InWaterSea | null,
  camera: Vector3,
): void {
  const entries = IN_WATER.get(scene);
  if (!entries) return;
  for (const { object, box } of entries)
    object.visible = !sea || inWaterShows(sea, camera, box);
}
