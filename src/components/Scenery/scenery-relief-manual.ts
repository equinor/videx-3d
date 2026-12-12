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
