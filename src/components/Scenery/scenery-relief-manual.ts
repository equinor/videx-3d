import { Vector3 } from 'three';
import type { QuadtreeSelection } from '../../sdk/tiles/quadtree';
import {
  tileChildren,
  tileDepth,
  tileNearestIn,
  tileParent,
} from '../../sdk/tiles/tile-keys';

// A relief's tiles drawn by hand (GeoRelief's `manualTiles`, a debugging aid): the squares
// drawn, whatever the view, changed only by clicks. None lies under another.

// Whether `key` is `ancestor` or lies under it.
function within(key: number, ancestor: number): boolean {
  const depth = tileDepth(ancestor);
  let at = key;
  while (tileDepth(at) > depth) at = tileParent(at);
  return at === ancestor;
}

/**
 * Draw the four children of `key`, one of `tiles`, in its place: a leaf's too, whose children
 * hold no more than it. False where it is not one of them, or is `maxDepth` deep already.
 */
export function manualReliefFiner(
  tiles: Set<number>,
  key: number,
  maxDepth: number,
): boolean {
  if (!tiles.has(key) || tileDepth(key) >= maxDepth) return false;
  tiles.delete(key);
  for (const child of tileChildren(key)) tiles.add(child);
  return true;
}

/**
 * Draw the parent of `key`, one of `tiles`, in place of everything drawn under that parent.
 * False where it is not one of them, or is a root.
 */
export function manualReliefCoarser(tiles: Set<number>, key: number): boolean {
  if (!tiles.has(key) || tileDepth(key) === 0) return false;
  const parent = tileParent(key);
  for (const other of [...tiles])
    if (within(other, parent)) tiles.delete(other);
  tiles.add(parent);
  return true;
}

/**
 * What to draw and load for hand-drawn `tiles`, as `selectQuadtreeTiles` would hand it back:
 * those in drawn; the rest wanted, and filled meanwhile from their nearest ancestor in; and
 * every ancestor kept in (`split`), for the fills and the edges blended toward a parent.
 */
export function manualReliefSelection(
  tiles: ReadonlySet<number>,
  isIn: (key: number) => boolean,
): QuadtreeSelection {
  const draw: number[] = [];
  const fills: QuadtreeSelection['fills'] = [];
  const want: QuadtreeSelection['want'] = [];
  const split = new Set<number>();
  for (const key of tiles) {
    if (isIn(key)) draw.push(key);
    else {
      want.push({ key, priority: 1 });
      const source =
        tileDepth(key) > 0 ? tileNearestIn(tileParent(key), isIn) : null;
      if (source !== null) fills.push({ key, source });
    }
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      split.add(at);
    }
  }
  return {
    draw,
    fills,
    want,
    split,
    prefetched: [],
    unbalanced: [],
    aside: [],
  };
}

const MAX_STEPS = 4096;
const point = new Vector3();

/**
 * How far along the ray from `origin` (`direction` a unit vector) it first crosses the ground:
 * `gap` gives the height over the ground at a point, negative below it, or null where there is
 * none. Stepped by half the gap (at least 1e-4 of the way so far), then narrowed by halves, so
 * a slope steeper than about 2 : 1 can be stepped over. Null with no crossing within `reach`.
 */
export function reliefRayDistance(
  origin: Vector3,
  direction: Vector3,
  reach: number,
  gap: (at: Vector3) => number | null,
): number | null {
  const gapAt = (distance: number) =>
    gap(point.copy(origin).addScaledVector(direction, distance));
  let near = 0;
  let gapNear = gapAt(0);
  // From under the ground (the subsurface's lid), the crossing is up through it.
  const side = gapNear !== null && gapNear < 0 ? -1 : 1;
  for (let step = 0; step < MAX_STEPS; step++) {
    const stride =
      gapNear === null
        ? Math.max(near * 0.01, 10)
        : Math.max(Math.abs(gapNear) * 0.5, near * 1e-4, 0.1);
    const far = near + stride;
    if (far > reach) return null;
    const gapFar = gapAt(far);
    if (gapFar !== null && gapFar * side <= 0) {
      let a = near;
      let b = far;
      for (let k = 0; k < 40; k++) {
        const middle = (a + b) / 2;
        const g = gapAt(middle);
        if (g !== null && g * side <= 0) b = middle;
        else a = middle;
      }
      return b;
    }
    near = far;
    gapNear = gapFar;
  }
  return null;
}
