import type { ReliefTile } from '../../sdk/geometries/relief-tiles';
import { tileCoarserEdges, TILE_EDGE_SIDES } from '../../sdk/tiles/tile-edges';
import { tileDepth, tileParent } from '../../sdk/tiles/tile-keys';
import {
  tileOffsetIn,
  type TileTransitionDraw,
} from '../../sdk/tiles/tile-transitions';

// ⚠️ Free of React and three.js: how the tiles shown (`TileCommits.update`) are drawn — each
// one's instance — from one frame's inputs. The stage and the probe
// (`tests/relief-tile-ladder.test.ts`) share it, so what the probe measures is what is drawn.

// A tile blending from nothing: `reliefTileFrom` with no source's slot.
const NO_SOURCE = [0, 0, 1, -1];

/** One frame's inputs to {@link reliefTileDisplay}. Not changed by it. */
export type ReliefDisplayInput = {
  /** the tiles to show, as the swaps tell them (a fill drawn from its `proxy`) */
  shown: readonly TileTransitionDraw[];
  /** a tile in, slot or not */
  tile: (key: number) => ReliefTile | undefined;
  /** a tile's texture slot, or -1 for none */
  slot: (key: number) => number;
  /**
   * never seen (inside the hollow's open opening, from over it): drawn last, past the
   * instances drawn, still told with the rest. Omitted, none is
   */
  hidden?: (key: number) => boolean;
  /** over the ground handed out, which must meet what is drawn exactly: no edges blended */
  fixed?: (key: number) => boolean;
  /** the tile at a tile's depth `columns` east and `rows` south of it, or null */
  neighbour: (key: number, columns: number, rows: number) => number | null;
  /** where a tile is drawn, into `tiles` (4 a tile, its first 2) and `chis` (3 a tile) */
  place: (
    key: number,
    tiles: Float32Array,
    tilesAt: number,
    chis: Float32Array,
    chisAt: number,
  ) => void;
  /** a tile's cells' width, metres: its skirt drops a share of it below its error */
  cellWidth: (key: number) => number;
  /** the most instances */
  maxTiles: number;
};

/** The instances' arrays {@link reliefTileDisplay} writes, a tile at a time. */
export type ReliefDisplayArrays = {
  /** 4 a tile: where (2, `place`), its depth (+ 0.5 for a leaf), its slot */
  tiles: Float32Array;
  /** 3 a tile (`place`) */
  chis: Float32Array;
  /** 1 a tile: how far its skirt drops */
  skirts: Float32Array;
  /** 4 a tile: where it lies in the tile it blends from (`tileOffsetIn`), and that one's slot */
  froms: Float32Array;
  /** 1 a tile: how much of its own look (1 settled, 0 for a fill) */
  blends: Float32Array;
  /** 2 a tile: its edge mask (`tileCoarserEdges`), and its parent's slot where it blends */
  edges: Float32Array;
};

/** What {@link reliefTileDisplay} drew, reused frame to frame. */
export type ReliefDisplay = {
  /** the tiles written, in the order of their instances (the hidden last) */
  keys: number[];
  /** per tile written, the tile whose data is drawn over it (a fill's source) */
  data: Map<number, number>;
  /** per tile shown with its data in, how deep that data is: what its neighbours' edges meet */
  depth: Map<number, number>;
  /** instances written, and of them drawn (the first; the hidden follow) */
  count: number;
  drawn: number;
  /** the deepest data written, and the tiles of their own that are leaves */
  deepest: number;
  leaves: number;
  /** of the tiles shown, those drawn from a tile two or more levels coarser */
  coarse: number;
  /** of the tiles shown, those whose data is not in or has no slot: not drawn, a hole */
  missing: number;
  order: TileTransitionDraw[];
  cut: TileTransitionDraw[];
};

/** An empty {@link ReliefDisplay}, to reuse. */
export function createReliefDisplay(): ReliefDisplay {
  return {
    keys: [],
    data: new Map(),
    depth: new Map(),
    count: 0,
    drawn: 0,
    deepest: 0,
    leaves: 0,
    coarse: 0,
    missing: 0,
    order: [],
    cut: [],
  };
}

/**
 * Each tile shown as an instance, into `arrays` and `out`: where it lies, its slot, its
 * skirt (deep enough to close the crack to a neighbour a level coarser, or to the tile it
 * blends from), what it blends from and how much, and toward which edges and corners a
 * coarser tile touches it, its parent's surface (`tileCoarserEdges`) — not a fill's, drawn
 * from its parent already, nor over fixed ground. A tile whose data is not in, or has no
 * slot, is left out and counted (`missing`).
 */
export function reliefTileDisplay(
  input: ReliefDisplayInput,
  arrays: ReliefDisplayArrays,
  out: ReliefDisplay,
): ReliefDisplay {
  const { shown, tile: tileOf, slot: slotOf, hidden, fixed } = input;
  const { tiles, chis, skirts, froms, blends, edges } = arrays;
  const { keys, data: dataOf, depth: drawnDepth } = out;
  keys.length = 0;
  dataOf.clear();
  drawnDepth.clear();

  let coarse = 0;
  let missing = 0;
  for (const { key, proxy } of shown) {
    const data = proxy ?? key;
    if (slotOf(data) >= 0 && tileOf(data)) {
      drawnDepth.set(key, tileDepth(data));
      if (tileDepth(key) - tileDepth(data) >= 2) coarse++;
    } else missing++;
  }
  const depthOf = (key: number) => drawnDepth.get(key);

  let order = shown;
  let kept = shown.length;
  if (hidden) {
    const { order: seen, cut } = out;
    seen.length = 0;
    cut.length = 0;
    for (const entry of shown) (hidden(entry.key) ? cut : seen).push(entry);
    kept = seen.length;
    for (const entry of cut) seen.push(entry);
    order = seen;
  }

  let count = 0;
  let drawn = -1;
  let deepest = 0;
  let leaves = 0;
  for (let at = 0; at < order.length; at++) {
    if (at === kept) drawn = count;
    const { key, from, blend, proxy } = order[at];
    if (count >= input.maxTiles) break;
    // A fill: its own square, all of it drawn from the ancestor in its place.
    const data = proxy ?? key;
    const tile = tileOf(data);
    const slot = slotOf(data);
    if (!tile || slot < 0) continue;
    const depth = tileDepth(key);
    deepest = Math.max(deepest, tileDepth(data));
    if (proxy === undefined && tile.leaf) leaves++;
    input.place(key, tiles, 4 * count, chis, 3 * count);
    // Its depth, + 0.5 where its data says it is a leaf: only the debug view reads it.
    tiles[4 * count + 2] = depth + (tile.leaf ? 0.5 : 0);
    tiles[4 * count + 3] = slot;
    const parent =
      proxy === undefined && depth > 0 ? tileOf(tileParent(key)) : undefined;
    skirts[count] =
      Math.max(tile.error, parent?.error ?? 0) + input.cellWidth(key) * 0.05;
    const source = proxy ?? from;
    const sourceSlot = source === null ? -1 : slotOf(source);
    if (sourceSlot >= 0) {
      froms.set(tileOffsetIn(key, source!), 4 * count);
      froms[4 * count + 3] = sourceSlot;
      // Blending from a coarser tile, its skirt drops as deep as that tile's error.
      skirts[count] = Math.max(skirts[count], tileOf(source!)?.error ?? 0);
    } else {
      froms.set(NO_SOURCE, 4 * count);
    }
    blends[count] = proxy !== undefined ? 0 : sourceSlot >= 0 ? blend : 1;
    const parentSlot =
      proxy === undefined && depth > 0 && !fixed?.(key)
        ? slotOf(tileParent(key))
        : -1;
    const mask =
      parentSlot >= 0
        ? tileCoarserEdges(key, depth, depthOf, input.neighbour)
        : 0;
    edges[2 * count] = mask;
    edges[2 * count + 1] = mask & TILE_EDGE_SIDES ? parentSlot : -1;
    keys.push(key);
    dataOf.set(key, data);
    count++;
  }

  out.count = count;
  out.drawn = drawn < 0 ? count : drawn;
  out.deepest = deepest;
  out.leaves = leaves;
  out.coarse = coarse;
  out.missing = missing;
  return out;
}
