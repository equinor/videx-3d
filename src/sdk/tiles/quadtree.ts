import type { Vec3 } from '../types/common';
import { LOD_COARSEN_MARGIN } from '../utils/lod';
import {
  TILE_ROOT_SIZE,
  tileAddress,
  tileChild,
  tileChildren,
  tileColumn,
  tileDepth,
  tileKey,
  tileParent,
  tileRow,
} from './tile-keys';

// ⚠️ What a tile holds, and how the view is tested, are the caller's.

// A tile's square, read at once (`squareInto`); and the children of a tile split for balance:
// read before the next is split.
const scratchSquare: [number, number, number] = [0, 0, 0];
const splitKeys = new Float64Array(4);
const splitIn = [false, false, false, false];
const splitAside = new Float64Array(4);

/**
 * What {@link selectQuadtreeTiles} needs of a tile that is in.
 *
 * @group Tiles
 */
export type QuadtreeTileInfo = {
  /** how far its surface strays from the data it stands for, in scene units */
  error: number;
  /** the lowest and highest Y it reaches */
  minY: number;
  maxY: number;
  /**
   * nothing finer lies under it: its cells' size never splits it (`cellPixels`), but its
   * error still does — its children, drawn finer, follow the same data more closely
   */
  leaf: boolean;
  /**
   * what it shades holds all there is (finer than it is drawn, say): `cellPixels` does not
   * split it, only its error. Default `leaf`
   */
  sharp?: boolean;
  /**
   * shaded unevenly whatever its shape — across a coast, say: `cellPixels` applies to it
   * whatever `minSlope` says
   */
  rough?: boolean;
  /**
   * how wide its cells are along the ground, in scene units, as `cellPixels` judges them:
   * where they are not its width over `cellPixels.cells` (a grid of longitude and latitude,
   * whose cells are longest along the meridians, say)
   */
  cell?: number;
};

/**
 * How a quadtree's tiles lie, when not as squares in X/Z about the origin (a geographic
 * quadtree's, say): its roots, each tile's square in the layout's own coordinates — in
 * which `finer` and pinned squares are given too — and, in scene units, how far a tile is
 * from the eye, whether it can be seen, and how wide it is along the ground.
 *
 * @group Tiles
 */
export type QuadtreeLayout = {
  roots: readonly number[];
  /** a tile's min corner and width, in the layout's coordinates */
  square(key: number): [number, number, number];
  /** {@link square} into `out`, which it returns: nothing made. Omitted, `square` is used */
  squareInto?(
    key: number,
    out: [number, number, number],
  ): [number, number, number];
  /** from the eye to the nearest point of the tile, reaching from `minY` to `maxY` */
  distance(key: number, minY: number, maxY: number): number;
  /** whether the tile, reaching from `minY` to `maxY`, can be seen: within reach and in view */
  shows(key: number, minY: number, maxY: number): boolean;
  /**
   * whether the tile, reaching from `minY` to `maxY`, is within reach, in view or not (for
   * `aside`); omitted, none out of view is
   */
  reaches?(key: number, minY: number, maxY: number): boolean;
  /** how wide the tile is along the ground: its cells are this over their count */
  width(key: number): number;
};

/**
 * How {@link selectQuadtreeTiles} chooses.
 *
 * @group Tiles
 */
export type QuadtreeSelectOptions = {
  /** the camera, in the tiles' frame */
  eye: Vec3;
  /** tiles wholly farther than this from the eye, along X/Z, are left out */
  reach: number;
  /** pixels one unit spans at a distance (see `pixelsPerUnit`) */
  pixelsPerUnit: (distance: number) => number;
  /** the most a tile's error may show on screen, in pixels */
  pixelError: number;
  /** the deepest tile, whatever the error. Default 24 */
  maxDepth?: number;
  /** the roots' width. Default {@link TILE_ROOT_SIZE} */
  rootSize?: number;
  /** a tile that is in, or undefined */
  info: (key: number) => QuadtreeTileInfo | undefined;
  /** whether a prism reaches into the view; omitted, every tile does */
  inView?: (
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    minY: number,
    maxY: number,
  ) => boolean;
  /** the most error allowed over a square, whatever it shows on screen; omitted, none */
  errorCap?: (minX: number, minZ: number, maxX: number, maxZ: number) => number;
  /**
   * Squares (min X, min Z, max X, max Z) where a tile's error may show less than
   * `pixelError`: a tile that overlaps one is split until its error shows no more than
   * that one's `pixelError` (the least of them), and merged back by the same rule.
   */
  finer?: {
    bounds: [number, number, number, number];
    pixelError: number;
  }[];
  /**
   * What a tile holds besides its shape — its shading, say — read at its cells: a tile
   * that is not a leaf is also split while its cells (its own `cell`, else its width over
   * `cells`) span more than `pixels` on screen at its nearest point, however small its
   * error — but only where the ground's slope strays from the tile's by more than
   * `minSlope` (its error over half a cell; default 0, everywhere), or the tile is
   * `rough`: flat ground is shaded alike at any depth. `pixels` may be a function of the
   * tile's distance (from its nearest point), for a limit that changes across the view.
   * Neither `finer` nor `errorCap` changes it. Omitted, only the error splits.
   */
  cellPixels?: {
    /** cells along a tile's side, where its info gives no `cell` */
    cells?: number;
    pixels: number | ((distance: number) => number);
    minSlope?: number;
  };
  /** the tiles split last time: one is merged back only once well under the limit */
  split?: ReadonlySet<number>;
  /**
   * how the tiles lie, when not as squares in X/Z (see {@link QuadtreeLayout}): then
   * `eye`, `reach`, `rootSize` and `inView` are not used, and `finer` and `errorCap` take
   * the layout's coordinates
   */
  layout?: QuadtreeLayout;
  /**
   * Where a split tile has some of its children in view in and others not: draw those in,
   * each as it is chosen, and fill the squares of those not in from the tile itself
   * (`fills`), rather than drawing the tile over all of them. Finer tiles already in then
   * stay drawn after a large zoom-out while the rest load. A tile none of whose children in
   * view are in is drawn whole, as without it. Default `false`
   */
  fill?: boolean;
  /**
   * With `fill`: the children of a split tile that are out of view but within reach are
   * filled from it (`fills`, and told in `aside`) rather than left out — never split, never
   * wanted — and a root out of view within reach is drawn: what is chosen covers the ground
   * within reach, so ground turning into view faster than the view is chosen again shows,
   * coarse, rather than nothing (holes in the near ground in a fast zoom-out, 2026-12-04).
   * Default `false`
   */
  aside?: boolean;
  /**
   * Also want, at {@link PREFETCH_TILE_PRIORITY}, each drawn tile's parent and the parent's
   * siblings that are not in: the level a zoom-out goes to next, ahead of it. Default `false`
   */
  prefetch?: boolean;
  /**
   * The tiles at the same depth touching a tile, across its edges and its corners
   * (`geoTileNeighbours`, say): given, no tile is drawn more than a level coarser than one
   * touching it. A coarser one is split — a leaf too, whose children hold no more than it —
   * its children in chosen as the view chooses them (split on where their own error or cells
   * would be), those not in wanted, at {@link BALANCE_TILE_PRIORITY}, and with `fill` their
   * squares filled from it; so a tile's edge blended toward its parent meets what is drawn
   * next to it (a relief's seams). Fills, and a tile whose children in view are none in (or
   * without `fill`, not all), are not split; one that never can be (none of its children in
   * view, or the deepest) is told in `unbalanced`. Omitted, none.
   */
  balance?: (key: number) => readonly number[];
  /**
   * What it works in and answers in, kept by the caller from one call to the next
   * ({@link QuadtreeScratch}): nothing made once it is big enough. The answer is then the
   * scratch's, read before the call after next — its `split` too, but for one passed back as
   * `split`, which is never written over. Omitted, all of it made anew
   */
  scratch?: QuadtreeScratch;
};

// One answer of `selectQuadtreeTiles`, with the records of its fills and wants.
type QuadtreeAnswer = QuadtreeSelection & {
  fillPool: { key: number; source: number }[];
  wantPool: { key: number; priority: number }[];
};

function quadtreeAnswer(): QuadtreeAnswer {
  return {
    draw: [],
    fills: [],
    want: [],
    split: new Set(),
    prefetched: [],
    unbalanced: [],
    aside: [],
    fillPool: [],
    wantPool: [],
  };
}

/**
 * What {@link selectQuadtreeTiles} works in (`scratch`), for what chooses every frame: two
 * answers, used in turn, and the sets and lists it chooses with.
 *
 * @group Tiles
 */
export class QuadtreeScratch {
  /** @internal */
  readonly answers: [QuadtreeAnswer, QuadtreeAnswer] = [
    quadtreeAnswer(),
    quadtreeAnswer(),
  ];
  /** @internal */
  next = 0;
  /** @internal */
  insideKeys = new Float64Array(0);
  /** @internal */
  insideInfo: (QuadtreeTileInfo | undefined)[] = [];
  /** @internal */
  asideKeys = new Float64Array(0);
  /** @internal */
  readonly drawn = new Set<number>();
  /** @internal */
  readonly filled = new Set<number>();
  /** @internal */
  readonly wanted = new Set<number>();
  /** @internal */
  readonly stuck = new Set<number>();
  /** @internal */
  readonly told = new Set<number>();
  /** @internal */
  readonly seen = new Set<number>();
  /** @internal */
  readonly queue: number[] = [];
}

/** The priority {@link selectQuadtreeTiles} wants prefetched tiles at: after every other. */
export const PREFETCH_TILE_PRIORITY = -1;

/**
 * The priority {@link selectQuadtreeTiles} wants the tiles its `balance` splits for at:
 * after those the view wants, before prefetched ones.
 */
export const BALANCE_TILE_PRIORITY = 0;

/**
 * What {@link selectQuadtreeTiles} chose.
 *
 * @group Tiles
 */
export type QuadtreeSelection = {
  /** the tiles to draw: together with `fills`, they cover what is in view, once */
  draw: number[];
  /**
   * squares to draw from an ancestor's data until their own tile is in (`fill`): `key` the
   * tile not in, `source` the ancestor drawn in its place, which is in. Empty without `fill`
   */
  fills: { key: number; source: number }[];
  /** the tiles wanted and not in, with how much: pixels of error over the limit, Infinity for a root */
  want: { key: number; priority: number }[];
  /** the tiles split this time, for the next call's `split` */
  split: Set<number>;
  /** prefetched tiles that are in (`prefetch`): keep them in as the drawn ones are */
  prefetched: number[];
  /**
   * the tiles drawn more than a level coarser than one touching them that `balance` can never
   * split (none of their children in view, or the deepest): where the choice itself is not
   * balanced. Not those whose children are wanted, which it splits once they are in
   */
  unbalanced: number[];
  /**
   * the squares out of view (`aside`): those filled from their split parent, among `fills`,
   * and the roots drawn, among `draw`. No tile is wanted for them, and a choice waits for none
   * of them
   */
  aside: number[];
};

/**
 * Choose the tiles to draw from a quadtree in X/Z, roots `rootSize` wide about the origin.
 * A tile is split while its error, on screen at its nearest point, is over `pixelError`
 * — and merged back only once under it by `LOD_COARSEN_MARGIN`, as `selectLodLevel`
 * does — or while its error is over `errorCap` there, or (with `cellPixels`) while its
 * cells span more pixels there than allowed — but a `leaf` or `sharp` tile's cells, which
 * hold all the data there is. Over `finer` squares the limit is theirs. Only `maxDepth`
 * stops a tile's error from splitting it. A split tile is drawn until all four of its
 * children in view are in — or, with `fill`, its children in are drawn and the squares of
 * those not in are filled from it — and those not in are wanted: the ground is never
 * missing, nor drawn twice. Tiles out of view are left out — or with `aside`, filled from
 * their split parent — judged by their own heights
 * once in and by their parent's until then.
 *
 * @group Tiles
 */
export function selectQuadtreeTiles(
  options: QuadtreeSelectOptions,
): QuadtreeSelection {
  const {
    eye,
    reach,
    pixelsPerUnit,
    pixelError,
    maxDepth = 24,
    rootSize = TILE_ROOT_SIZE,
    info,
    inView,
    errorCap,
    finer,
    cellPixels,
    split: wasSplit,
    layout,
    fill = false,
    prefetch = false,
    balance,
  } = options;
  const keepAside = fill && !!options.aside;
  const [ex, ey, ez] = eye;
  const scratch = options.scratch;
  // The answer: the scratch's not holding `split` as passed (the one before, as a rule).
  let answer: QuadtreeAnswer;
  if (scratch) {
    let n = scratch.next;
    if (scratch.answers[n].split === wasSplit) n ^= 1;
    scratch.next = n ^ 1;
    answer = scratch.answers[n];
    answer.draw.length = 0;
    answer.fills.length = 0;
    answer.want.length = 0;
    answer.split.clear();
    answer.prefetched.length = 0;
    answer.unbalanced.length = 0;
    answer.aside.length = 0;
  } else answer = quadtreeAnswer();
  const { draw, fills, want, split, prefetched, unbalanced, aside } = answer;
  const { fillPool, wantPool } = answer;
  const addFill = (key: number, source: number) => {
    const record = (fillPool[fills.length] ??= { key: 0, source: 0 });
    record.key = key;
    record.source = source;
    fills.push(record);
  };
  const addWant = (key: number, priority: number) => {
    const record = (wantPool[want.length] ??= { key: 0, priority: 0 });
    record.key = key;
    record.priority = priority;
    want.push(record);
  };

  // The most error a square's tile may show: the least of `pixelError` and the finer
  // squares it overlaps.
  const limitOver = (minX: number, minZ: number, size: number) => {
    let limit = pixelError;
    if (finer) {
      for (const { bounds, pixelError: error } of finer) {
        if (
          minX < bounds[2] &&
          minZ < bounds[3] &&
          minX + size > bounds[0] &&
          minZ + size > bounds[1]
        )
          limit = Math.min(limit, error);
      }
    }
    return limit;
  };

  // Along X/Z, from the eye to the nearest point of a square.
  const nearXZ = (minX: number, minZ: number, size: number) => {
    const dx = Math.max(minX - ex, ex - (minX + size), 0);
    const dz = Math.max(minZ - ez, ez - (minZ + size), 0);
    return Math.hypot(dx, dz);
  };
  const shows = (
    minX: number,
    minZ: number,
    size: number,
    minY: number,
    maxY: number,
  ) =>
    nearXZ(minX, minZ, size) <= reach &&
    (!inView || inView(minX, minZ, minX + size, minZ + size, minY, maxY));

  // A tile's square, how far it is, whether it shows and how wide it is: the layout's, or
  // as squares in X/Z. ⚠️ No tuples where the choice asks a tile at a time: it asks
  // thousands of times a frame, and each was garbage (2026-11-19).
  const squareOf = (key: number): [number, number, number] => {
    if (layout)
      return layout.squareInto
        ? layout.squareInto(key, scratchSquare)
        : layout.square(key);
    const [depth, i, j] = tileAddress(key);
    const size = rootSize / 2 ** depth;
    return [i * size, j * size, size];
  };
  const sizeOf = (key: number) => rootSize / 2 ** tileDepth(key);
  const distanceOf = (key: number, minY: number, maxY: number) => {
    if (layout) return layout.distance(key, minY, maxY);
    const size = sizeOf(key);
    return Math.hypot(
      nearXZ(tileColumn(key) * size, tileRow(key) * size, size),
      Math.max(minY - ey, ey - maxY, 0),
    );
  };
  const showsTile = (key: number, minY: number, maxY: number) => {
    if (layout) return layout.shows(key, minY, maxY);
    const size = sizeOf(key);
    return shows(tileColumn(key) * size, tileRow(key) * size, size, minY, maxY);
  };
  // Within reach, in view or not (`aside`).
  const reachesTile = (key: number, minY: number, maxY: number) => {
    if (layout) return !!layout.reaches?.(key, minY, maxY);
    const size = sizeOf(key);
    return nearXZ(tileColumn(key) * size, tileRow(key) * size, size) <= reach;
  };
  // Only these need a tile's square in the layout's coordinates.
  const bySquare = !!errorCap || (finer !== undefined && finer.length > 0);

  // The children in view of the tile `visit` splits at each depth (it goes a level down at
  // a time): 4 slots a depth.
  const slots = 4 * (maxDepth + 1);
  if (scratch && scratch.insideKeys.length < slots) {
    scratch.insideKeys = new Float64Array(slots);
    scratch.insideInfo = new Array(slots);
    scratch.asideKeys = new Float64Array(slots);
  }
  const insideKeys = scratch?.insideKeys ?? new Float64Array(slots);
  const insideInfo: (QuadtreeTileInfo | undefined)[] =
    scratch?.insideInfo ?? new Array(slots);
  // And those out of view within reach (`aside`), filled from it once it is split.
  const asideKeys = scratch?.asideKeys ?? new Float64Array(slots);
  const putAside = (at: number, count: number, source: number) => {
    for (let n = at; n < at + count; n++) {
      addFill(asideKeys[n], source);
      aside.push(asideKeys[n]);
    }
  };

  // How far a tile is over the limits that split it, in pixels: above 0 it is split (with
  // the margin a tile split last time keeps, also when under 0); -Infinity where it is never.
  // A leaf is split by its error as any tile: drawn a patch cell to several of its nodes
  // (`detail`), a leaf's triangles missed steep data by 100 m and more, never split, so the
  // hillside behind showed through (until 2026-12-02).
  const excessOf = (key: number, tile: QuadtreeTileInfo): number => {
    const depth = tileDepth(key);
    if (depth >= maxDepth) return -Infinity;
    const distance = distanceOf(key, tile.minY, tile.maxY);
    const scale = pixelsPerUnit(distance);
    const shown = tile.error * scale;
    // How far a cell spans on screen, over its limit (0 at the limit); only where the
    // ground's slope strays from the tile's.
    const cell = !cellPixels
      ? 0
      : (tile.cell ??
        (cellPixels.cells
          ? (layout ? layout.width(key) : sizeOf(key)) / cellPixels.cells
          : 0));
    const cellLimit = !cellPixels
      ? 0
      : typeof cellPixels.pixels === 'function'
        ? cellPixels.pixels(distance)
        : cellPixels.pixels;
    const cellOver =
      cellPixels &&
      !tile.sharp &&
      !tile.leaf &&
      (!cellPixels.minSlope ||
        tile.rough ||
        tile.error > (cellPixels.minSlope * cell) / 2)
        ? cell * scale - cellLimit
        : -Infinity;
    let cap = Infinity;
    let limit = pixelError;
    if (bySquare) {
      const [minX, minZ, size] = squareOf(key);
      if (errorCap) cap = errorCap(minX, minZ, minX + size, minZ + size);
      limit = limitOver(minX, minZ, size);
    }
    const wasThere = !!wasSplit?.has(key);
    const splits =
      shown > limit ||
      tile.error > cap ||
      cellOver > 0 ||
      (wasThere && shown > limit * LOD_COARSEN_MARGIN) ||
      (wasThere &&
        !!cellPixels &&
        cellOver > cellLimit * (LOD_COARSEN_MARGIN - 1));
    if (!splits) return -Infinity;
    // How much: what a split it causes is wanted by. At least 0, kept by the margin alone.
    return Math.max(shown - limit, cellOver, tile.error > cap ? limit : 0, 0);
  };

  // A tile is chosen by what it holds alone, once in: no guess of the levels under it, which
  // made the choice depend on the route the camera took (`predict`, 2026-12-01 to 12-02).
  const visit = (key: number, tile: QuadtreeTileInfo) => {
    const depth = tileDepth(key);
    const excess = excessOf(key, tile);
    if (excess === -Infinity) {
      draw.push(key);
      return;
    }
    const at = 4 * depth;
    let count = 0;
    let asides = 0;
    let missing = false;
    let some = false;
    for (let c = 0; c < 4; c++) {
      const child = tileChild(key, c);
      const childInfo = info(child);
      const range = childInfo ?? tile;
      if (!showsTile(child, range.minY, range.maxY)) {
        if (keepAside && reachesTile(child, range.minY, range.maxY))
          asideKeys[at + asides++] = child;
        continue;
      }
      insideKeys[at + count] = child;
      insideInfo[at + count] = childInfo;
      count++;
      if (!childInfo) missing = true;
      else some = true;
    }
    // In view by its own heights, none of its children by theirs: drawn, not left out.
    if (count === 0 && asides > 0) {
      draw.push(key);
      return;
    }
    if (missing) {
      const priority = excess;
      for (let n = at; n < at + count; n++) {
        if (!insideInfo[n]) addWant(insideKeys[n], priority);
      }
      if (!fill || !some) {
        draw.push(key);
        return;
      }
      // Those in as chosen, the rest filled from this tile.
      split.add(key);
      putAside(at, asides, key);
      for (let n = at; n < at + count; n++) {
        const childInfo = insideInfo[n];
        if (childInfo) visit(insideKeys[n], childInfo);
        else addFill(insideKeys[n], key);
      }
      return;
    }
    split.add(key);
    putAside(at, asides, key);
    for (let n = at; n < at + count; n++) visit(insideKeys[n], insideInfo[n]!);
  };

  // Balanced (`balance`): a drawn tile more than a level coarser than one touching it is
  // split, until none is; each tile split brings its children in to be looked at in turn,
  // each chosen by the view's own rule (`visit`): one whose error or cells the view would
  // split is split on. Until 2026-12-02 they were drawn as they were, their own error unchecked
  // (2.9 px over a 2 px limit in the contract tests). A tile it can never split (none of its
  // children in view, or the deepest) is left as it is, and told: `unbalanced`.
  const balanceDrawn = () => {
    if (!balance) return;
    const drawn = scratch?.drawn ?? new Set<number>();
    const filled = scratch?.filled ?? new Set<number>();
    const wanted = scratch?.wanted ?? new Set<number>();
    const stuck = scratch?.stuck ?? new Set<number>();
    drawn.clear();
    filled.clear();
    wanted.clear();
    stuck.clear();
    for (let n = 0; n < draw.length; n++) drawn.add(draw[n]);
    for (let n = 0; n < fills.length; n++) filled.add(fills[n].key);
    for (let n = 0; n < want.length; n++) wanted.add(want[n].key);
    // The tile drawn or filled over a square: it, or its nearest ancestor that is.
    const covering = (key: number): number | null => {
      for (let at = key; ; at = tileParent(at)) {
        if (drawn.has(at) || filled.has(at)) return at;
        if (tileDepth(at) === 0) return null;
      }
    };
    // Split `at` for balance: false where it cannot be — for good where none of its children
    // is in view or it is the deepest (`stuck`), for now where its children in view are not
    // in (wanted). A leaf too: its children hold no more than it, but meet a finer
    // neighbour's parent.

    const splitFor = (at: number): boolean => {
      const tile = info(at);
      if (!tile || tileDepth(at) >= maxDepth) {
        stuck.add(at);
        return false;
      }
      let count = 0;
      let asides = 0;
      let some = false;
      let missing = false;
      for (let c = 0; c < 4; c++) {
        const child = tileChild(at, c);
        const childInfo = info(child);
        const range = childInfo ?? tile;
        if (!showsTile(child, range.minY, range.maxY)) {
          if (keepAside && reachesTile(child, range.minY, range.maxY))
            splitAside[asides++] = child;
          continue;
        }
        splitKeys[count] = child;
        splitIn[count] = !!childInfo;
        count++;
        if (childInfo) some = true;
        else missing = true;
      }
      for (let n = 0; n < count; n++) {
        const child = splitKeys[n];
        if (splitIn[n] || wanted.has(child)) continue;
        wanted.add(child);
        addWant(child, BALANCE_TILE_PRIORITY);
      }
      if (count === 0) {
        stuck.add(at);
        return false;
      }
      if (missing && (!fill || !some)) return false;
      drawn.delete(at);
      split.add(at);
      for (let n = 0; n < asides; n++) {
        const child = splitAside[n];
        filled.add(child);
        stuck.add(child);
        addFill(child, at);
        aside.push(child);
      }
      for (let n = 0; n < count; n++) {
        const child = splitKeys[n];
        if (!splitIn[n]) {
          filled.add(child);
          addFill(child, at);
          queue.push(child);
          continue;
        }
        // As the view would choose it: what it draws, fills and wants joins the balance.
        const d0 = draw.length;
        const f0 = fills.length;
        const w0 = want.length;
        visit(child, info(child)!);
        for (let i = d0; i < draw.length; i++) {
          drawn.add(draw[i]);
          queue.push(draw[i]);
        }
        for (let i = f0; i < fills.length; i++) {
          filled.add(fills[i].key);
          queue.push(fills[i].key);
        }
        for (let i = w0; i < want.length; i++) wanted.add(want[i].key);
      }
      return true;
    };
    const queue = scratch?.queue ?? [];
    queue.length = 0;
    for (let n = 0; n < draw.length; n++) queue.push(draw[n]);
    // Out of view (`aside`): never split, and nothing in view is split for them.
    for (const key of aside) stuck.add(key);
    for (const key of filled) if (!stuck.has(key)) queue.push(key);
    while (queue.length > 0) {
      const key = queue.pop()!;
      if (!drawn.has(key) && !filled.has(key)) continue;
      const depth = tileDepth(key);
      if (depth < 2) continue;
      // Each neighbour's tile split until within a level of this one, or it cannot be.
      for (const neighbour of balance(key)) {
        for (;;) {
          const at = covering(neighbour);
          if (at === null || !drawn.has(at)) break;
          if (tileDepth(at) >= depth - 1 || !splitFor(at)) break;
        }
      }
    }
    // Those it left more than a level coarser than a tile touching them, for good.
    const told = scratch?.told ?? new Set<number>();
    told.clear();
    const tell = (key: number) => {
      const depth = tileDepth(key);
      for (const neighbour of balance(key)) {
        const at = covering(neighbour);
        if (at === null || !stuck.has(at) || told.has(at)) continue;
        if (tileDepth(at) >= depth - 1) continue;
        told.add(at);
        unbalanced.push(at);
      }
    };
    if (stuck.size > 0) {
      for (const key of drawn) tell(key);
      for (const key of filled) tell(key);
    }
    // In the order chosen, those split for it left out.
    let kept = 0;
    for (let n = 0; n < draw.length; n++)
      if (drawn.has(draw[n])) draw[kept++] = draw[n];
    draw.length = kept;
  };

  // Each drawn tile's parent and the parent's siblings not in: wanted last.
  const prefetchAround = () => {
    if (!prefetch) return;
    const seen = scratch?.seen ?? new Set<number>();
    seen.clear();
    for (const key of draw) {
      if (tileDepth(key) < 2) continue;
      const parent = tileParent(key);
      const grand = tileParent(parent);
      if (seen.has(grand)) continue;
      seen.add(grand);
      for (let c = 0; c < 4; c++) {
        const aunt = tileChild(grand, c);
        if (info(aunt)) {
          if (aunt !== parent) prefetched.push(aunt);
        } else addWant(aunt, PREFETCH_TILE_PRIORITY);
      }
    }
  };

  if (layout) {
    for (const key of layout.roots) {
      const root = info(key);
      if (!root) {
        addWant(key, Infinity);
        continue;
      }
      if (!showsTile(key, root.minY, root.maxY)) {
        if (keepAside && reachesTile(key, root.minY, root.maxY)) {
          draw.push(key);
          aside.push(key);
        }
        continue;
      }
      visit(key, root);
    }
    balanceDrawn();
    prefetchAround();
    return answer;
  }
  const i0 = Math.floor((ex - reach) / rootSize);
  const i1 = Math.floor((ex + reach) / rootSize);
  const j0 = Math.floor((ez - reach) / rootSize);
  const j1 = Math.floor((ez + reach) / rootSize);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const minX = i * rootSize;
      const minZ = j * rootSize;
      if (nearXZ(minX, minZ, rootSize) > reach) continue;
      const key = tileKey(0, i, j);
      const root = info(key);
      if (!root) {
        addWant(key, Infinity);
        continue;
      }
      if (!shows(minX, minZ, rootSize, root.minY, root.maxY)) {
        if (keepAside) {
          draw.push(key);
          aside.push(key);
        }
        continue;
      }
      visit(key, root);
    }
  }
  balanceDrawn();
  prefetchAround();
  return answer;
}

/**
 * The priority {@link selectPinnedTiles} wants its tiles with: ahead of any the view wants
 * but a root.
 *
 * @group Tiles
 */
export const PINNED_TILE_PRIORITY = 1e9;

/**
 * The tiles under pinned squares (min X, min Z, max X, max Z), down to the leaves: what
 * must stay in whatever the view, so what is placed there settles on the finest data.
 * Those in are kept, the first missing on each path is wanted, ahead of the view's. The
 * squares are walked together, each tile once with the squares over it; at most `limit`
 * tiles.
 *
 * @group Tiles
 */
export function selectPinnedTiles(options: {
  squares: [number, number, number, number][];
  /** whether a tile that is in is a leaf, or undefined while it is not in */
  info: (key: number) => { leaf: boolean } | undefined;
  /** the deepest tile. Default 24 */
  maxDepth?: number;
  /** the roots' width. Default {@link TILE_ROOT_SIZE} */
  rootSize?: number;
  /** the most tiles walked. Default 1024 */
  limit?: number;
  /** how the tiles lie (see {@link QuadtreeLayout}): `squares` are in its coordinates */
  layout?: Pick<QuadtreeLayout, 'roots' | 'square'>;
}): { keep: number[]; want: { key: number; priority: number }[] } {
  const {
    squares,
    info,
    maxDepth = 24,
    rootSize = TILE_ROOT_SIZE,
    limit = 1024,
    layout,
  } = options;
  type Square = [number, number, number, number];
  const keep: number[] = [];
  const want: { key: number; priority: number }[] = [];
  let walked = 0;
  const visit = (key: number, over: Square[]) => {
    if (walked >= limit) return;
    walked++;
    const tile = info(key);
    if (!tile) {
      want.push({ key, priority: PINNED_TILE_PRIORITY });
      return;
    }
    keep.push(key);
    const depth = tileDepth(key);
    if (tile.leaf || depth >= maxDepth) return;
    for (const child of tileChildren(key)) {
      const [cx, cz, size] = squareOf(child);
      const under = over.filter(
        ([x0, z0, x1, z1]) =>
          cx <= x1 && cz <= z1 && cx + size >= x0 && cz + size >= z0,
      );
      if (under.length > 0) visit(child, under);
    }
  };
  const squareOf = (key: number): [number, number, number] => {
    if (layout) return layout.square(key);
    const [depth, i, j] = tileAddress(key);
    const size = rootSize / 2 ** depth;
    return [i * size, j * size, size];
  };
  const roots = new Map<number, Square[]>();
  if (layout) {
    for (const key of layout.roots) {
      const [rx, rz, size] = squareOf(key);
      const over = squares.filter(
        ([x0, z0, x1, z1]) =>
          rx <= x1 && rz <= z1 && rx + size >= x0 && rz + size >= z0,
      );
      if (over.length > 0) roots.set(key, over);
    }
  }
  for (const square of layout ? [] : squares) {
    const [x0, z0, x1, z1] = square;
    for (
      let j = Math.floor(z0 / rootSize);
      j <= Math.floor(z1 / rootSize);
      j++
    ) {
      for (
        let i = Math.floor(x0 / rootSize);
        i <= Math.floor(x1 / rootSize);
        i++
      ) {
        const key = tileKey(0, i, j);
        const over = roots.get(key);
        if (over) over.push(square);
        else roots.set(key, [square]);
      }
    }
  }
  for (const [key, over] of roots) visit(key, over);
  return { keep, want };
}
