import { Matrix4, Quaternion, Vector3, type Camera } from 'three';

// The tiles are chosen for a view wider than the camera's by this share of its half-width and
// half-height, and chosen again only once the camera has turned, and moved, past that margin:
// the angle it turned, and the distance it moved over its height above the ground (how far the
// ground nearest in view shifts, and the share its detail changes by) together. A camera on
// the move does not choose every frame (until 2026-12-03 it did, 10–48 ms a frame orbiting at
// 1.8 km over Lysefjorden). Tiles coming in choose again at most every
// RELIEF_CHOICE_ARRIVALS_MS; their swaps are committed as they come.
export const RELIEF_CHOICE_MARGIN = 0.25;
export const RELIEF_CHOICE_ARRIVALS_MS = 100;

/** Where tiles were chosen ({@link ReliefChoiceGate.pose}): what the view chosen for covers. */
export type ReliefChoicePose = {
  position: Vector3;
  quaternion: Quaternion;
  /** the camera's height over the ground then */
  height: number;
  /** how far the camera may turn (radians, its moves over `height` counted in) */
  turn: number;
};

/**
 * Whether the view chosen at `pose` still covers `camera`: it has turned and moved through no
 * more than the whole margin (the gate chooses again at its `ahead` share of it).
 */
export function reliefChoiceCovers(
  pose: ReliefChoicePose,
  camera: Camera,
): boolean {
  return (
    camera.quaternion.angleTo(pose.quaternion) +
      camera.position.distanceTo(pose.position) / pose.height <=
    pose.turn
  );
}

/**
 * When the relief's tiles are chosen again (`SceneryStageReliefTiles`'s frame loop): what they
 * were last chosen for — the settings (`key`), the objects they were chosen with (`deps`, by
 * identity), the camera's pose and the tiles in then — and the view they were chosen for, wider
 * than the camera's.
 */
export class ReliefChoiceGate {
  private key = '';
  private deps: readonly unknown[] = [];
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  // How far the camera may turn before choosing again; its height over the ground then (a
  // move over it counts as a turn); when; and the tiles in then.
  private turn = 0;
  private height = 1;
  private at = -Infinity;
  private changes = -1;
  private readonly projection = new Matrix4();

  /**
   * @param ahead the share of the margin the camera may turn and move through before it chooses
   * again: under 1, the choice is made before the camera leaves the view it was made for, so an
   * answer that comes a frame or more later still covers it. Default 1
   */
  constructor(private readonly ahead = 1) {}

  /** How far the camera may turn (radians, its moves over its height counted in) from where it last chose: what the view chosen for covers. 0 for a camera other than perspective. */
  get margin(): number {
    return this.turn;
  }

  /** Where it last chose, as a copy: to tell later whether that view still covers the camera ({@link reliefChoiceCovers}). */
  pose(): ReliefChoicePose {
    return {
      position: this.position.clone(),
      quaternion: this.quaternion.clone(),
      height: this.height,
      turn: this.turn,
    };
  }

  /** Whether to choose again: the settings or objects changed, the camera left the view chosen for, or tiles came in or went. */
  due(
    key: string,
    deps: readonly unknown[],
    camera: Camera,
    changes: number,
    now: number,
  ): boolean {
    return (
      this.key === '' ||
      key !== this.key ||
      deps.length !== this.deps.length ||
      deps.some((dep, i) => dep !== this.deps[i]) ||
      camera.quaternion.angleTo(this.quaternion) +
        camera.position.distanceTo(this.position) / this.height >
        this.turn * this.ahead ||
      (changes !== this.changes && now - this.at >= RELIEF_CHOICE_ARRIVALS_MS)
    );
  }

  /**
   * Chosen now, with the camera `height` over the ground: remembered, and the view to choose
   * for written to `view` — a perspective camera's wider by the margin, which it may turn and
   * move through until an edge of its own reaches that view's; any other's as it is, chosen
   * again as it turns or moves at all.
   */
  choose(
    key: string,
    deps: readonly unknown[],
    camera: Camera,
    height: number,
    changes: number,
    now: number,
    view: Matrix4,
  ): Matrix4 {
    this.key = key;
    this.deps = [...deps];
    this.at = now;
    this.changes = changes;
    this.position.copy(camera.position);
    this.quaternion.copy(camera.quaternion);
    this.height = Math.max(height, 1);
    const projection = this.projection.copy(camera.projectionMatrix);
    const p = projection.elements;
    this.turn = 0;
    if (p[15] === 0) {
      const widen = 1 + RELIEF_CHOICE_MARGIN;
      this.turn = Math.min(
        Math.atan(widen / p[0]) - Math.atan(1 / p[0]),
        Math.atan(widen / p[5]) - Math.atan(1 / p[5]),
      );
      p[0] /= widen;
      p[5] /= widen;
    }
    return view.multiplyMatrices(projection, camera.matrixWorldInverse);
  }
}
