import {
  RELIEF_PATCH_STEPS,
  type ReliefTile,
  type ReliefTileInfo,
} from '../../sdk/geometries/relief-tiles';
import {
  tileCoarserEdges,
  TILE_EDGE_PATCH,
  TILE_EDGE_SIDES,
  tileEdgePatchBits,
  tileEdgePlaceBits,
  TILE_STITCH_DEPTHS,
  tileStitchBits,
  tileStitchSlots,
  type TileStitch,
} from '../../sdk/tiles/tile-edges';
import { tileDepth, tileParent } from '../../sdk/tiles/tile-keys';
import {
  tileOffsetIn,
  type TileTransitionDraw,
} from '../../sdk/tiles/tile-transitions';
import { LOD_COARSEN_MARGIN } from '../../sdk/utils/lod';

// ⚠️ Free of React and three.js: how the tiles shown (`TileCommits.update`) are drawn — each
// one's instance — from one frame's inputs. The stage and the probe
// (`tests/relief-tile-ladder.test.ts`) share it, so what the probe measures is what is drawn.

// A tile blending from nothing: `reliefTileFrom` with no source's slot.
const NO_SOURCE = [0, 0, 1, -1];

/**
 * The patch a tile is drawn with, as an index into `[1, ...RELIEF_PATCH_COARSER]` (how many
 * times coarser than the full patch): the coarsest whose triangles still miss the data
 * (`patchErrors`) by no more than `pixelError` on screen, `perUnit` the pixels a unit spans at
 * the tile's nearest point. The full patch for a tile without `patchErrors`, and for one whose
 * heights cross the sea's level: relief-fragment takes seabed under a triangle standing in the
 * air (`RELIEF_ALOFT`) for dry ground, and a coarse triangle across a coast stands in the air
 * over sea far from it (the Baltic and the Adriatic drawn as land from 4000 km, 2026-12-03).
 * Kept full, the waterline is the full patch's, whatever patch the tile would take.
 */
export function reliefTilePatch(
  tile: Pick<ReliefTile, 'patchErrors' | 'min' | 'max'>,
  perUnit: number,
  pixelError: number,
): number {
  if (reliefTileCrossesSea(tile)) return 0;
  const errors = tile.patchErrors ?? [];
  let patch = 0;
  while (patch < errors.length && errors[patch] * perUnit <= pixelError)
    patch++;
  return patch;
}

// Its heights over the sea's level and under it.
function reliefTileCrossesSea(tile: Pick<ReliefTile, 'min' | 'max'>) {
  return tile.min < 0 && tile.max > 0;
}

// The most tiles `known` keeps the last patch of: past it, it starts over.
const KNOWN_MAX = 8192;
// The squares across a tile's edges (west, east, north, south), as `neighbour` takes them; and
// across its corners (north-west, north-east, south-west, south-east), with the two edges
// that end there.
const EDGES: [columns: number, rows: number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
const CORNERS: [columns: number, rows: number, a: number, b: number][] = [
  [-1, -1, 0, 2],
  [1, -1, 1, 2],
  [-1, 1, 0, 3],
  [1, 1, 1, 3],
];

/** One frame's inputs to {@link reliefTileDisplay}. Not changed by it. */
export type ReliefDisplayInput = {
  /** the tiles to show, as the swaps tell them (a fill drawn from its `proxy`) */
  shown: readonly TileTransitionDraw[];
  /** a tile in, slot or not */
  tile: (key: number) => ReliefTileInfo | undefined;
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
  /** the most instances */
  maxTiles: number;
  /**
   * the pixels a unit spans at a tile's nearest point, which chooses its patch with
   * `pixelError` ({@link reliefTilePatch}); omitted, every tile is drawn with the full patch
   */
  perUnit?: (key: number, tile: ReliefTileInfo) => number;
  pixelError?: number;
  /** drawn with the full patch whatever its error (besides fixed ground): what another draw must meet */
  full?: (key: number) => boolean;
};

/** The instances' arrays {@link reliefTileDisplay} writes, a tile at a time. */
export type ReliefDisplayArrays = {
  /** 4 a tile: where (2, `place`), its depth (+ 0.5 for a leaf), its slot */
  tiles: Float32Array;
  /** 3 a tile (`place`) */
  chis: Float32Array;
  /** 4 a tile: where it lies in the tile it blends from (`tileOffsetIn`), and that one's slot */
  froms: Float32Array;
  /** 1 a tile: how much of its own look (1 settled, 0 for a fill) */
  blends: Float32Array;
  /**
   * 2 a tile: its edge mask (`tileCoarserEdges`, and the patch codes `TILE_EDGE_PATCH`), and
   * its parent's slot where a tile a level up touches it
   */
  edges: Float32Array;
  /** 4 a tile: what its edges and corners meet, and its ancestors' slots (`tileStitchBits`, `tileStitchSlots`) */
  stitch: Float32Array;
};

/** What {@link reliefTileDisplay} drew, reused frame to frame. */
export type ReliefDisplay = {
  /** the tiles written, in the order of their instances: by patch, the hidden last */
  keys: number[];
  /** per tile written, the tile whose data is drawn over it (a fill's source) */
  data: Map<number, number>;
  /** per tile shown with its data in, how deep that data is: what its neighbours' edges meet */
  depth: Map<number, number>;
  /** per tile shown with its data in, its patch (an index into `[1, ...RELIEF_PATCH_COARSER]`) */
  patch: Map<number, number>;
  /** instances written, and of them drawn (the first; the hidden follow) */
  count: number;
  drawn: number;
  /** the instances blending from a tile (their `blends` change frame to frame) */
  blending: number[];
  /** every tile with tiles shown under it */
  above: Set<number>;
  /** of the instances drawn, where each patch's begin and how many there are */
  patchStart: number[];
  patchCount: number[];
  /** the deepest data written, and the tiles of their own that are leaves */
  deepest: number;
  leaves: number;
  /** of the tiles shown, those drawn from a tile two or more levels coarser */
  coarse: number;
  /** of the tiles shown, those whose data is not in or has no slot: not drawn, a hole */
  missing: number;
  /** of the edges and corners drawn, those meeting a tile drawn more than TILE_STITCH_DEPTHS coarser: met only as far up as that, a crack */
  unstitched: number;
  /**
   * the patch each tile was last drawn with, kept while it is not: what a tile keeps within the
   * margin (LOD_COARSEN_MARGIN), and the surface a swap blends from and a fill draws
   */
  known: Map<number, number>;
  order: TileTransitionDraw[];
  byPatch: TileTransitionDraw[][];
  cut: TileTransitionDraw[];
};

/** An empty {@link ReliefDisplay}, to reuse. */
export function createReliefDisplay(): ReliefDisplay {
  return {
    keys: [],
    data: new Map(),
    depth: new Map(),
    patch: new Map(),
    count: 0,
    drawn: 0,
    blending: [],
    above: new Set(),
    patchStart: RELIEF_PATCH_STEPS.map(() => 0),
    patchCount: RELIEF_PATCH_STEPS.map(() => 0),
    deepest: 0,
    leaves: 0,
    coarse: 0,
    missing: 0,
    unstitched: 0,
    known: new Map(),
    order: [],
    byPatch: RELIEF_PATCH_STEPS.map(() => []),
    cut: [],
  };
}

/**
 * Each tile shown as an instance, into `arrays` and `out`: where it lies, its slot, what it
 * blends from and how much, and its edge mask: toward which edges and corners a tile a level
 * coarser touches it (`tileCoarserEdges`) — not a fill's, drawn from its parent already; over
 * fixed ground only toward tiles that are not, so the ground handed out stays as drawn — and
 * the patch codes. Each tile is
 * drawn with the coarsest patch whose triangles stay within `pixelError` ({@link
 * reliefTilePatch}, kept within LOD_COARSEN_MARGIN of the last), but fills, fixed ground and
 * `full` tiles; on an edge where the tile across is drawn coarser its vertices lie on that
 * tile's edge (`reliefTileVertexHeight`). The instances are written by patch, the full first,
 * the hidden last. A tile whose data is not in, or has no slot, is left out and counted
 * (`missing`).
 */
export function reliefTileDisplay(
  input: ReliefDisplayInput,
  arrays: ReliefDisplayArrays,
  out: ReliefDisplay,
): ReliefDisplay {
  const { shown, tile: tileOf, slot: slotOf, hidden, fixed } = input;
  const { tiles, chis, froms, blends, edges, stitch } = arrays;
  const { keys, data: dataOf, depth: drawnDepth, blending } = out;
  keys.length = 0;
  blending.length = 0;
  dataOf.clear();
  drawnDepth.clear();
  const patchOf = out.patch;
  patchOf.clear();
  const known = out.known;
  if (known.size > KNOWN_MAX) known.clear();

  const pixelError = input.pixelError ?? 0;
  // A fill takes the patch its source was last drawn with: it draws that surface, its own
  // triangles a subdivision of the source's. Over a coast, the full patch (reliefTilePatch).
  const patchFor = (
    key: number,
    tile: ReliefTileInfo,
    proxy: number | undefined,
  ) => {
    // Its vertices no sparser than its source's (in the fill's nodes, 2^levels as many), so
    // what it draws along its edges is its source's surface, which its neighbours meet.
    if (proxy !== undefined)
      return reliefTileCrossesSea(tile)
        ? 0
        : Math.min(
            known.get(key) ?? known.get(proxy) ?? 0,
            (known.get(proxy) ?? 0) + tileDepth(key) - tileDepth(proxy),
          );
    if (!input.perUnit || fixed?.(key) || input.full?.(key)) return 0;
    const perUnit = input.perUnit(key, tile);
    const loose = reliefTilePatch(tile, perUnit, pixelError);
    const strict = reliefTilePatch(
      tile,
      perUnit,
      pixelError * LOD_COARSEN_MARGIN,
    );
    const was = known.get(key);
    return was === undefined ? loose : Math.min(Math.max(was, strict), loose);
  };
  let coarse = 0;
  let missing = 0;
  for (const { key, proxy } of shown) {
    const data = proxy ?? key;
    const tile = tileOf(data);
    if (slotOf(data) >= 0 && tile) {
      drawnDepth.set(key, tileDepth(data));
      patchOf.set(key, patchFor(key, tile, proxy));
      if (tileDepth(key) - tileDepth(data) >= 2) coarse++;
    } else missing++;
  }
  const depthOf = (key: number) => drawnDepth.get(key);
  // Every tile with tiles drawn under it: looking up from a square across an edge, one of
  // these is finer ground, and none drawn over it — no need to go on up to the root.
  const above = out.above;
  above.clear();
  for (const key of drawnDepth.keys())
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      if (above.has(at)) break;
      above.add(at);
    }
  const isAbove = (key: number) => above.has(key);
  // Over fixed ground, the tiles across that are fixed too are as if none were drawn there:
  // a fixed tile meets only those that are not.
  const depthBeside = (key: number) =>
    fixed?.(key) ? undefined : drawnDepth.get(key);
  // The tile drawn over a square: it or the nearest over it; null where finer ones are, or
  // none (from fixed ground, a fixed one as none).
  const overOf = (square: number | null, besideFixed: boolean) => {
    for (
      let at = square;
      at !== null;
      at = tileDepth(at) > 0 ? tileParent(at) : null
    ) {
      if (drawnDepth.has(at) && !(besideFixed && fixed?.(at))) return at;
      if (above.has(at)) return null;
    }
    return null;
  };
  // A fill's source, and the swap each tile blends in.
  const proxyOf = new Map<number, number>();
  const swapOf = new Map<number, TileTransitionDraw>();
  for (const entry of shown) {
    if (entry.proxy !== undefined) proxyOf.set(entry.key, entry.proxy);
    else if (entry.from !== null) swapOf.set(entry.key, entry);
  }
  // Its vertices' step along its edges, in the nodes of the data drawn over it: a fill's,
  // its source's (its own no sparser, `patchFor`).
  const edgeStep = (key: number) => {
    const proxy = proxyOf.get(key);
    return proxy === undefined
      ? patchOf.get(key)!
      : (patchOf.get(proxy) ?? known.get(proxy) ?? 0);
  };
  const sameSwap = (a: number, b: number) => {
    const x = swapOf.get(a);
    const y = swapOf.get(b);
    return !!x && !!y && x.from === y.from && x.blend === y.blend;
  };
  let unstitched = 0;
  // What a tile's edge or corner meets: of the tiles drawn `across` it, the coarsest whose data
  // is no deeper than its own (`ds`; a finer one meets it instead), its ancestor at that depth
  // (`dk` its own), at that tile's step — the larger of theirs at the same depth. While it
  // blends, held as it settles unless every tile across blends with it in the same swap and is
  // drawn as it is (its depth, its step): only then do both sides blend alike. Where they
  // differ, one side stitched to the other's settled surface while the other blended opened a
  // slit for the blend's length (2026-12-03); held, both lie on their settled surfaces.
  const stitchTo = (
    key: number,
    dk: number,
    ds: number,
    step: number,
    swapping: boolean,
    across: readonly (number | null)[],
  ): TileStitch => {
    let coarsest = Infinity;
    let meet = step;
    for (const x of across) {
      if (x === null) continue;
      const dx = drawnDepth.get(x)!;
      if (dx > ds) continue;
      const s = edgeStep(x);
      if (dx < coarsest) {
        coarsest = dx;
        meet = s;
      } else if (dx === coarsest) meet = Math.max(meet, s);
    }
    let up: number | null = null;
    if (coarsest <= ds) {
      if (coarsest === ds) meet = Math.max(meet, step);
      up = dk - coarsest;
      if (up > TILE_STITCH_DEPTHS) {
        unstitched++;
        up = null;
      } else if (up === 0 && meet === step) up = null;
    }
    const pin =
      swapping &&
      !across.every(
        x =>
          x !== null &&
          sameSwap(key, x) &&
          drawnDepth.get(x) === ds &&
          edgeStep(x) === step,
      );
    if (up === null && !pin) return null;
    return { up, step: up === null ? 0 : meet, pin };
  };

  // By patch, the full first; the hidden last, not drawn.
  const { byPatch, cut, order } = out;
  for (const list of byPatch) list.length = 0;
  cut.length = 0;
  for (const entry of shown) {
    const patch = patchOf.get(entry.key);
    if (patch === undefined) continue;
    if (hidden?.(entry.key)) cut.push(entry);
    else byPatch[patch].push(entry);
  }
  order.length = 0;
  let start = 0;
  for (let p = 0; p < byPatch.length; p++) {
    out.patchStart[p] = Math.min(start, input.maxTiles);
    out.patchCount[p] = Math.max(
      Math.min(byPatch[p].length, input.maxTiles - start),
      0,
    );
    start += byPatch[p].length;
    for (const entry of byPatch[p]) order.push(entry);
  }
  const kept = order.length;
  for (const entry of cut) order.push(entry);

  let count = 0;
  let deepest = 0;
  let leaves = 0;
  for (let at = 0; at < order.length && count < input.maxTiles; at++) {
    const { key, from, blend, proxy } = order[at];
    // A fill: its own square, all of it drawn from the ancestor in its place.
    const data = proxy ?? key;
    const tile = tileOf(data)!;
    const slot = slotOf(data);
    const patch = patchOf.get(key)!;
    const depth = tileDepth(key);
    deepest = Math.max(deepest, tileDepth(data));
    if (proxy === undefined && tile.leaf) leaves++;
    input.place(key, tiles, 4 * count, chis, 3 * count);
    // Its depth, + 0.5 where its data says it is a leaf: only the debug view reads it.
    tiles[4 * count + 2] = depth + (tile.leaf ? 0.5 : 0);
    tiles[4 * count + 3] = slot;
    const source = proxy ?? from;
    const sourceSlot = source === null ? -1 : slotOf(source);
    if (sourceSlot >= 0) {
      froms.set(tileOffsetIn(key, source!), 4 * count);
      froms[4 * count + 3] = sourceSlot;
    } else {
      froms.set(NO_SOURCE, 4 * count);
    }
    blends[count] = proxy !== undefined ? 0 : sourceSlot >= 0 ? blend : 1;
    if (proxy === undefined && sourceSlot >= 0) blending.push(count);
    const own = proxy === undefined;
    const onFixed = !!fixed?.(key);
    const parentSlot = own && depth > 0 ? slotOf(tileParent(key)) : -1;
    let mask =
      parentSlot >= 0
        ? tileCoarserEdges(
            key,
            depth,
            onFixed ? depthBeside : depthOf,
            input.neighbour,
            isAbove,
          )
        : 0;
    mask += tileEdgePatchBits(patch, TILE_EDGE_PATCH.own);
    if (source !== null)
      mask += tileEdgePatchBits(
        patchOf.get(source) ?? known.get(source) ?? 0,
        TILE_EDGE_PATCH.from,
      );
    mask += tileEdgePlaceBits(key);
    edges[2 * count] = mask;
    edges[2 * count + 1] = mask & TILE_EDGE_SIDES ? parentSlot : -1;
    // What its edges and corners meet, and its ancestors' slots, which they meet on.
    const dataDepth = tileDepth(data);
    const step = edgeStep(key);
    const swapping = own && sourceSlot >= 0;
    const across = EDGES.map(([columns, rows]) =>
      overOf(input.neighbour(key, columns, rows), onFixed),
    );
    const sides = across.map(x =>
      stitchTo(key, depth, dataDepth, step, swapping, [x]),
    );
    const corners = CORNERS.map(([columns, rows, a, b]) =>
      stitchTo(key, depth, dataDepth, step, swapping, [
        overOf(input.neighbour(key, columns, rows), onFixed),
        across[a],
        across[b],
      ]),
    );
    const ancestor = [-1, -1, -1, -1];
    for (
      let k = 0, up = key;
      k < TILE_STITCH_DEPTHS && tileDepth(up) > 0;
      k++
    ) {
      up = tileParent(up);
      ancestor[k] = slotOf(up);
    }
    stitch[4 * count] = tileStitchBits(sides);
    stitch[4 * count + 1] = tileStitchBits(corners);
    stitch[4 * count + 2] = tileStitchSlots(ancestor[0], ancestor[1]);
    stitch[4 * count + 3] = tileStitchSlots(ancestor[2], ancestor[3]);
    keys.push(key);
    dataOf.set(key, data);
    count++;
  }

  for (const [key, patch] of patchOf) known.set(key, patch);
  out.count = count;
  out.drawn = Math.min(kept, count);
  out.deepest = deepest;
  out.leaves = leaves;
  out.coarse = coarse;
  out.missing = missing;
  out.unstitched = unstitched;
  return out;
}
