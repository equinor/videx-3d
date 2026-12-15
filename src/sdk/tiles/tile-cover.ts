import { geoTileKeyAt } from './geo-tile-keys';
import { tileChild, tileDepth, tileParent } from './tile-keys';

// ⚠️ Free of three.js: shared with code that runs where the generators run.

/**
 * Where a tile lies in another, as `tileOffsetIn` gives it: its west/north corner across
 * the other (0…1 east and south), and its size there.
 *
 * @group Tiles
 */
export type TileOffset = [u: number, v: number, scale: number];

/**
 * The offset of a tile in a tile two levels of ancestry up: `inner` where the tile lies in
 * its ancestor, `outer` where that ancestor lies in its own (each as `tileOffsetIn` gives
 * them).
 *
 * @group Tiles
 */
export function composeTileOffsets(
  inner: TileOffset,
  outer: TileOffset,
): TileOffset {
  return composeTileOffsetsInto(inner, outer, [0, 0, 0]);
}

/**
 * {@link composeTileOffsets} into `out` from `at`, nothing made (for what runs every frame):
 * `inner` and `outer` read from their start. Returns `out`.
 *
 * @group Tiles
 */
export function composeTileOffsetsInto<T extends { [index: number]: number }>(
  inner: ArrayLike<number>,
  outer: ArrayLike<number>,
  out: T,
  at = 0,
): T {
  const u = outer[0] + inner[0] * outer[2];
  const v = outer[1] + inner[1] * outer[2];
  const scale = inner[2] * outer[2];
  out[at] = u;
  out[at + 1] = v;
  out[at + 2] = scale;
  return out;
}

/**
 * Every strict ancestor of `keys`: where, below a coarser tile, to look for them (see
 * {@link tilesUnder}).
 *
 * @group Tiles
 */
export function tileAncestors(keys: Iterable<number>): Set<number> {
  return tileAncestorsInto(keys, new Set<number>());
}

/**
 * {@link tileAncestors} into `found` (cleared first), which it returns: for what runs often.
 *
 * @group Tiles
 */
export function tileAncestorsInto(
  keys: Iterable<number>,
  found: Set<number>,
): Set<number> {
  found.clear();
  for (const key of keys) {
    let at = key;
    while (tileDepth(at) > 0) {
      at = tileParent(at);
      if (found.has(at)) break;
      found.add(at);
    }
  }
  return found;
}

/**
 * The tiles to draw following the squares another selection of the same quadtree draws
 * (`GeoTileLayer`'s `follow`): under each square, its descendants `levels` deeper, or with
 * `levels` negative its ancestor that many levels up; no shallower than `minDepth` nor deeper
 * than `maxDepth`; only where `covers` holds (nothing under a tile it does not hold for is
 * looked at); and none inside another chosen, the coarser kept, so they cover the squares once.
 *
 * @group Tiles
 */
export function followedTiles(
  squares: Iterable<number>,
  levels: number,
  {
    covers,
    minDepth = 0,
    maxDepth = Infinity,
  }: {
    covers?: (key: number) => boolean;
    minDepth?: number;
    maxDepth?: number;
  } = {},
): number[] {
  const list: number[] = [];
  for (const square of squares) list.push(square);
  return followedTilesInto(
    list,
    levels,
    covers,
    minDepth,
    maxDepth,
    [],
    new Set(),
  );
}

/**
 * {@link followedTiles} into `out` (emptied first), `chosen` its scratch (cleared first), nothing
 * else made: for what runs every frame. Returns `out`.
 *
 * @group Tiles
 */
export function followedTilesInto(
  squares: readonly number[],
  levels: number,
  covers: ((key: number) => boolean) | undefined,
  minDepth: number,
  maxDepth: number,
  out: number[],
  chosen: Set<number>,
): number[] {
  chosen.clear();
  out.length = 0;
  for (let s = 0; s < squares.length; s++) {
    const square = squares[s];
    const depth = tileDepth(square);
    const to = Math.max(Math.min(depth + levels, maxDepth), minDepth);
    if (to >= depth) {
      followUnder(square, depth, to, covers, chosen);
      continue;
    }
    let key = square;
    for (let d = depth; d > to; d--) key = tileParent(key);
    if (!covers || covers(key)) chosen.add(key);
  }
  for (const key of chosen) {
    let inside = false;
    for (let at = key; !inside && tileDepth(at) > 0; ) {
      at = tileParent(at);
      inside = chosen.has(at);
    }
    if (!inside) out.push(key);
  }
  return out;
}

// Under `key`, its descendants at depth `to` that `covers` holds for (and every one on the way).
function followUnder(
  key: number,
  depth: number,
  to: number,
  covers: ((key: number) => boolean) | undefined,
  chosen: Set<number>,
) {
  if (covers && !covers(key)) return;
  if (depth >= to) {
    chosen.add(key);
    return;
  }
  for (let c = 0; c < 4; c++)
    followUnder(tileChild(key, c), depth + 1, to, covers, chosen);
}

/**
 * A square to draw over, and the tile of another layer under it: `square` lies in `under`,
 * or is it.
 *
 * @group Tiles
 */
export type TileCover = { square: number; under: number };

/**
 * How the tiles another layer of the same quadtree draws cover tile `key`: the one drawn
 * over all of it — itself or an ancestor — or else, square by square, those of its
 * descendants drawn. Where neither is drawn there is nothing: the part of `key` with no
 * tile of `drawn` over it is left out, or, with `fill`, comes out too, as the coarsest
 * squares that hold none, each `under` -1 (all of `key` where nothing is drawn near it).
 *
 * To lie on another layer's surface exactly, draw each square once, from `key`'s data at
 * its offset (`tileOffsetIn(square, key)`) and the other layer's at its own
 * (`tileOffsetIn(square, under)`).
 *
 * @param drawn the other layer's tiles drawn
 * @param ancestors every strict ancestor of `drawn` ({@link tileAncestors})
 * @param fill also the squares of `key` no tile of `drawn` lies under, `under` -1
 *
 * @group Tiles
 */
export function tilesUnder(
  key: number,
  drawn: { has(key: number): boolean },
  ancestors: ReadonlySet<number>,
  out: TileCover[] = [],
  fill = false,
): TileCover[] {
  const squares: number[] = [];
  const unders: number[] = [];
  tilesUnderInto(key, drawn, ancestors, squares, unders, fill);
  for (let i = 0; i < squares.length; i++)
    out.push({ square: squares[i], under: unders[i] });
  return out;
}

/**
 * {@link tilesUnder} as two lists, nothing else made (for what runs every frame): each square
 * appended to `squares`, the tile under it to `unders` (-1 for none).
 *
 * @group Tiles
 */
export function tilesUnderInto(
  key: number,
  drawn: { has(key: number): boolean },
  ancestors: ReadonlySet<number>,
  squares: number[],
  unders: number[],
  fill = false,
) {
  for (let at = key; ; at = tileParent(at)) {
    if (drawn.has(at)) {
      squares.push(key);
      unders.push(at);
      return;
    }
    if (tileDepth(at) === 0) break;
  }
  if (!ancestors.has(key)) {
    if (fill) {
      squares.push(key);
      unders.push(-1);
    }
    return;
  }
  coversBelow(key, drawn, ancestors, squares, unders, fill);
}

function coversBelow(
  at: number,
  drawn: { has(key: number): boolean },
  ancestors: ReadonlySet<number>,
  squares: number[],
  unders: number[],
  fill: boolean,
) {
  for (let c = 0; c < 4; c++) {
    const child = tileChild(at, c);
    if (drawn.has(child)) {
      squares.push(child);
      unders.push(child);
    } else if (ancestors.has(child))
      coversBelow(child, drawn, ancestors, squares, unders, fill);
    else if (fill) {
      squares.push(child);
      unders.push(-1);
    }
  }
}

/**
 * The geographic squares of one depth over a box, each with the tile that covers it
 * ({@link geoTileCoverIndex}): what a map drawn from the tiles in reads through, a texel a
 * square.
 *
 * @group Tiles
 */
export type GeoTileCoverIndex = {
  depth: number;
  /** the north-west square's west longitude (round the globe from there east) and north latitude, degrees */
  west: number;
  north: number;
  /** a square's span, degrees */
  span: number;
  columns: number;
  rows: number;
  /** per square, row by row from the north-west, the tile over it (its key, beyond 32 bits), -1 for none */
  keys: Float64Array;
};

/**
 * The squares of `depth` over a box (west, south, east and north, degrees; east past west, the
 * box may pass ±180°), each with the finest tile at or above it that `has` holds — itself, or
 * its nearest ancestor — or -1 where none does: the tiles in, finest on top, as a map of that
 * depth's detail reads them. Its columns go round the globe; at most `maxColumns`.
 *
 * @group Tiles
 */
export function geoTileCoverIndex(
  [boxWest, boxSouth, boxEast, boxNorth]: [number, number, number, number],
  depth: number,
  has: (key: number) => boolean,
  maxColumns = 64,
): GeoTileCoverIndex {
  const span = 180 / 2 ** depth;
  const allRows = 2 ** depth;
  const allColumns = 2 * allRows;
  const rowOf = (latitude: number) =>
    Math.min(Math.max(Math.floor((90 - latitude) / span), 0), allRows - 1);
  const firstRow = rowOf(boxNorth);
  const rows = rowOf(boxSouth) - firstRow + 1;
  const firstColumn = Math.floor((boxWest + 180) / span);
  const columns = Math.min(
    Math.floor((boxEast + 180) / span) - firstColumn + 1,
    allColumns,
    maxColumns,
  );
  const keys = new Float64Array(columns * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const column =
        (((firstColumn + c) % allColumns) + allColumns) % allColumns;
      let at = geoTileKeyAt(
        depth,
        -180 + (column + 0.5) * span,
        90 - (firstRow + r + 0.5) * span,
      );
      let found = -1;
      for (;;) {
        if (has(at)) {
          found = at;
          break;
        }
        if (tileDepth(at) === 0) break;
        at = tileParent(at);
      }
      keys[r * columns + c] = found;
    }
  return {
    depth,
    west: -180 + firstColumn * span,
    north: 90 - firstRow * span,
    span,
    columns,
    rows,
    keys,
  };
}
