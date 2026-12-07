import {
  RELIEF_TILE_CELLS,
  type ReliefTileInfo,
} from '../../sdk/geometries/relief-tiles';
import {
  GEO_TILE_ROOT_SPAN,
  geoTileRegion,
} from '../../sdk/tiles/geo-tile-keys';
import {
  selectPinnedTiles,
  selectQuadtreeTiles,
  type QuadtreeLayout,
  type QuadtreeSelection,
  type QuadtreeTileInfo,
} from '../../sdk/tiles/quadtree';
import { fitTileBudget } from '../../sdk/tiles/tile-budget';
import { tileDepth } from '../../sdk/tiles/tile-keys';
import type { TileWant } from '../../sdk/tiles/tile-streamer';

// ⚠️ Free of React and three.js: what the stage's relief chooses to draw, hold and load, from
// one frame's inputs — the stage, the probe (`tests/relief-tile-ladder.test.ts`) and the
// tests share it.

/** The deepest tile: about 1 m cells north–south (geographic tiles, 180° / 2^19 / 32). */
export const RELIEF_MAX_DEPTH = 19;
/**
 * The slope a tile's surface may stray from the ground's before its cells' size on screen
 * splits it too: about 0.6°. Flat seabed is shaded alike at any depth.
 */
export const RELIEF_CELL_MIN_SLOPE = 0.01;
/**
 * Over the ground handed out (`onGround`), the most a tile's error may show on screen: a gap
 * between a face and the ground is then never seen.
 */
export const RELIEF_GROUND_PIXEL_ERROR = 0.5;
/**
 * The deepest tile the overview past the tiles' reach draws: 180° / 2^14 / 32, about 38 m
 * cells north–south. A wide region is drawn coarser (see RELIEF_OVERVIEW_MAX_ENTRIES).
 */
export const RELIEF_OVERVIEW_MAX_DEPTH = 14;
/**
 * The most a cell of the overview's may span on screen, in pixels: it is coloured, lit and
 * its coast drawn per pixel from the tiles' heights, so they must be about as fine as the
 * pixels — the tiles', drawn as geometry and lit from filtered normals, need not be.
 */
export const RELIEF_OVERVIEW_CELL_PIXELS = 2;
/**
 * The most entries along a side of the overview's index (`SceneryReliefAtlas`): tiles no
 * narrower than an entry are drawn deeper than this allows over a wide region, so a region
 * that would need more is drawn from coarser tiles. 512 x 512 entries are 4 MB.
 */
export const RELIEF_OVERVIEW_MAX_ENTRIES = 512;
/** The streamer's lane the overview's tiles load in (`TileWant.lane`), beside the tiles'. */
export const RELIEF_OVERVIEW_LANE = 1;

/**
 * The steps the budget goes coarser by, in turn, until what is held and asked for fits the
 * streamer's (`fitTileBudget`): first nothing fetched ahead, then the overview's cells
 * larger on screen (by half, three times), then the near tiles no longer eased toward its
 * rules, then their limits larger (by half, three times). The near tiles go last: they never
 * go without for the overview.
 */
export const RELIEF_BUDGET_STEPS: readonly {
  prefetch: boolean;
  overview: number;
  easing: boolean;
  near: number;
}[] = [
  { prefetch: true, overview: 1, easing: true, near: 1 },
  { prefetch: false, overview: 1, easing: true, near: 1 },
  { prefetch: false, overview: 1.5, easing: true, near: 1 },
  { prefetch: false, overview: 2.25, easing: true, near: 1 },
  { prefetch: false, overview: 3.375, easing: true, near: 1 },
  { prefetch: false, overview: 3.375, easing: false, near: 1 },
  { prefetch: false, overview: 3.375, easing: false, near: 1.5 },
  { prefetch: false, overview: 3.375, easing: false, near: 2.25 },
  { prefetch: false, overview: 3.375, easing: false, near: 3.375 },
];

/**
 * The region the overview's tiles cover (min X, min Z, max X, max Z in `geoTileSquare`'s
 * coordinates), and the deepest tile its index holds over it: no narrower than an entry of
 * at most RELIEF_OVERVIEW_MAX_ENTRIES along a side.
 */
export function reliefOverviewRegion(draw: readonly number[]) {
  let west = Infinity;
  let north = Infinity;
  let east = -Infinity;
  let south = -Infinity;
  for (const key of draw) {
    // As `geoTileSquare`'s: west longitude, minus the north latitude.
    const [a, north0, width] = geoTileRegion(key);
    const b = -north0;
    west = Math.min(west, a);
    north = Math.min(north, b);
    east = Math.max(east, a + width);
    south = Math.max(south, b + width);
  }
  const extent = Math.max(east - west, south - north);
  const depth =
    extent > 0 && Number.isFinite(extent)
      ? Math.max(
          Math.min(
            RELIEF_OVERVIEW_MAX_DEPTH,
            Math.floor(
              Math.log2(
                (RELIEF_OVERVIEW_MAX_ENTRIES * GEO_TILE_ROOT_SPAN) / extent,
              ),
            ),
          ),
          0,
        )
      : RELIEF_OVERVIEW_MAX_DEPTH;
  return {
    bounds: [west, north, east, south] as [number, number, number, number],
    depth,
  };
}

/**
 * One frame's inputs to {@link chooseReliefTiles}: the view, the tiles in, and what the
 * last frame chose (`history`). Not changed by it.
 */
export type ReliefChoiceInput = {
  /** the eye's height in the tiles' Y: the sea's level and its altitude over it */
  y: number;
  /** pixels a unit spans at a distance */
  perUnit: (distance: number) => number;
  /** how far the near tiles reach: the stage's reach, or the horizon nearer */
  seen: number;
  /** the stage's reach: where the overview takes over */
  reach: number;
  /** how far ground can be seen (the overview's reach) */
  horizon: number;
  /** the sea's level in the tiles' Y */
  level: number;
  /** whether the sea is water (else its bed is seen dry) */
  wet: boolean;
  /** the camera under the ground: the tiles' tops face away, no cell limit */
  under: boolean;
  pixelError: number;
  cellPixels: number;
  /** the tiles' nodes to a patch cell */
  detail: number;
  /** how the near tiles lie this frame (`geoTileLayout`) */
  layout: QuadtreeLayout;
  /** the tiles touching a tile at its depth (`geoTileNeighbours`) */
  neighbours: (key: number) => readonly number[];
  /** a tile in with a slot to draw it from, or undefined */
  tile: (key: number) => ReliefTileInfo | undefined;
  /** a tile in, slot or not */
  resident: (key: number) => ReliefTileInfo | undefined;
  /** never seen (inside the open hollow, from over it): never split, as if no finer lay under it */
  hidden: (key: number) => boolean;
  /** the ground handed out, whose limit is `RELIEF_GROUND_PIXEL_ERROR` (in the layout's coordinates) */
  handed: readonly [number, number, number, number][];
  /** the squares pinned down to the finest tiles (in the layout's coordinates) */
  pinned: readonly [number, number, number, number][];
  /**
   * the overview past the near tiles' reach, while ground lies there to see; null where not:
   * `prepare` sets its layout for the frame, given the deepest ground the near tiles draw
   */
  overview: { prepare: (lowest: number) => QuadtreeLayout } | null;
  /** what the last frame chose */
  history: {
    split: ReadonlySet<number>;
    overviewSplit: ReadonlySet<number>;
    /** the deepest ground the overview drew, metres over the sea (0 or below) */
    overviewLowest: number;
    /** the overview's cells' limit on screen, in pixels */
    overviewPixels: number;
  };
  /** what the tiles held and asked for must fit: `keep` (shown, pinned, never let go) stays */
  budget: { capacity: number; keep: Iterable<number> };
};

/** What {@link chooseReliefTiles} chose. */
export type ReliefChoice = {
  near: QuadtreeSelection;
  overview: QuadtreeSelection | null;
  pinning: ReturnType<typeof selectPinnedTiles> | null;
  /** the near tiles eased toward the overview's rules */
  easing: boolean;
  /** what the near tiles fetch ahead is kept and asked for */
  prefetching: boolean;
  /** what to ask the streamer for: the pinned first, the near tiles', the overview's (in its lane) */
  want: TileWant[];
  budget: { step: number; held: number; used: number; over: boolean };
  /** the deepest ground the near tiles draw, with the overview's as it last chose */
  lowest: number;
  /** for the next frame's `history`, where the overview chose */
  overviewPixels: number;
  overviewLowest: number;
} & ReliefChoiceRules;

/** How a tile is judged, as the view chose: what a click's account of a tile reads. */
export type ReliefChoiceRules = {
  info: (key: number) => QuadtreeTileInfo | undefined;
  cellLimit: ((distance: number) => number) | null;
};

// A tile's info, as the choice reads it: no finer tiles loaded where it is never seen.
const baseInfo = (input: ReliefChoiceInput) => (key: number) => {
  const tile = input.tile(key);
  if (!tile) return undefined;
  const hidden = input.hidden(key);
  return {
    error: hidden ? 0 : tile.error,
    minY: input.level + tile.min,
    maxY: input.level + tile.max,
    leaf: tile.leaf || hidden,
    // Its own nodes hold all the data under it: its cells' size does not split it.
    sharp: tile.sharp ?? tile.leaf,
    // Across the coast, land and sea are shaded apart however flat the tile; and across
    // where a finer layer ends, or over one between its nodes.
    rough: tile.edge || (tile.min < 0 && tile.max > 0),
  } as QuadtreeTileInfo;
};

/**
 * The near tiles' rules, eased toward the overview's or not: toward their reach, from half
 * of it, cells as fine on screen as the overview's (as it last chose them), and every tile
 * split by them where it colours by height — with the water off, or above the sea — so the
 * two meet at the same detail.
 */
export function reliefChoiceRules(
  input: ReliefChoiceInput,
  easing: boolean,
): ReliefChoiceRules {
  const { reach, cellPixels, detail, wet, level, layout, under } = input;
  const toward = (distance: number) =>
    easing ? Math.min(Math.max((2 * distance) / reach - 1, 0), 1) : 0;
  // The overview's limit is on the tiles' own nodes, theirs on their patches' cells.
  const finest = Math.min(input.history.overviewPixels * detail, cellPixels);
  const cellLimit = (distance: number) =>
    cellPixels * (finest / cellPixels) ** toward(distance);
  const base = baseInfo(input);
  return {
    info: key => {
      const known = base(key);
      if (
        known &&
        !known.rough &&
        (!wet || known.maxY > level) &&
        toward(layout.distance(key, known.minY, known.maxY)) > 0
      )
        known.rough = true;
      return known;
    },
    cellLimit: under ? null : easing ? cellLimit : () => cellPixels,
  };
}

/** What is pinned, held in down to the finest tiles whatever the view; null with no pins. */
export function reliefPinning(input: ReliefChoiceInput) {
  return input.pinned.length > 0
    ? selectPinnedTiles({
        squares: [...input.pinned],
        info: key => {
          const tile = input.resident(key);
          return tile ? { leaf: tile.leaf } : undefined;
        },
        maxDepth: RELIEF_MAX_DEPTH,
        layout: input.layout,
      })
    : null;
}

/**
 * What the stage's relief draws, holds and asks for this frame: the near tiles (balanced,
 * filled, fetched ahead), the overview past their reach, the pinned, all within the budget —
 * the first of `RELIEF_BUDGET_STEPS` that fits, from the first every frame, so a pose has
 * one choice whatever came before it but `history` (the margin a split keeps).
 */
export function chooseReliefTiles(input: ReliefChoiceInput): ReliefChoice {
  const { y, perUnit, seen, horizon, pixelError, under, detail, history } =
    input;
  const beyond = input.overview !== null;

  // The near tiles' choice, eased or not, its limits `scale` times coarser; each once.
  const nearChoices = new Map<string, QuadtreeSelection>();
  const chooseNear = (ease: boolean, scale: number) => {
    const key = `${ease}|${scale}`;
    const known = nearChoices.get(key);
    if (known) return known;
    const rules = reliefChoiceRules(input, ease);
    const chosen = selectQuadtreeTiles({
      eye: [0, y, 0],
      reach: seen,
      pixelsPerUnit: perUnit,
      pixelError: pixelError * scale,
      // Under the ground the tiles' tops face away: their shading is not seen.
      cellPixels: rules.cellLimit
        ? {
            cells: RELIEF_TILE_CELLS,
            pixels: (distance: number) => rules.cellLimit!(distance) * scale,
            minSlope: RELIEF_CELL_MIN_SLOPE,
          }
        : undefined,
      maxDepth: RELIEF_MAX_DEPTH,
      info: rules.info,
      split: history.split,
      // Over the ground handed out, what ends at it never stands off it visibly.
      finer: input.handed.map(bounds => ({
        bounds,
        pixelError: RELIEF_GROUND_PIXEL_ERROR,
      })),
      layout: input.layout,
      // After a zoom-out, finer tiles in stay drawn; the squares still loading are filled
      // from the nearest tile in over them. The level a zoom-out goes to next is fetched
      // ahead, last: drawn in the meantime over what turns into view.
      fill: true,
      prefetch: true,
      // What turns into view faster than the view is chosen again shows, coarse: the squares
      // out of view are filled from their split parent, not left bare.
      aside: true,
      // No tile more than a level coarser than one touching it: each blends its edges
      // toward its parent where a coarser one touches it (reliefTileEdges), and so meets it.
      balance: input.neighbours,
    });
    nearChoices.set(key, chosen);
    return chosen;
  };

  // The deepest ground in view, metres over the sea (0 or below): of the tiles drawn (a fill
  // by its source) and the overview's as it last chose them, where a view past the reach
  // can meet ground. Not of every tile in: a coarse one holds an ocean's deepest (135 more
  // tiles at 2 km over the North Sea, for nothing seen; 2026-11-19) — nor of the squares out
  // of view (`aside`), drawn from coarse tiles for the same reason.
  const lowestOf = (near: QuadtreeSelection) => {
    let lowest = beyond ? history.overviewLowest : 0;
    const aside = near.aside.length > 0 ? new Set(near.aside) : null;
    for (const key of near.draw)
      if (!aside?.has(key))
        lowest = Math.min(lowest, input.resident(key)?.min ?? 0);
    for (const fill of near.fills)
      if (!aside?.has(fill.key))
        lowest = Math.min(lowest, input.resident(fill.source)?.min ?? 0);
    return lowest;
  };

  // The overview's tiles, by the same rules, out to the horizon, its cells `coarser` times
  // larger on screen, and no deeper than its index allows over the region it covers (chosen
  // again where it would be). Land is coloured by its height per pixel, and with the water
  // off so is the seabed: their cells split by their size on screen however flat. Under the
  // water only a slope's shading would show — and the water hides it.
  const base = baseInfo(input);
  const overviewInfo = (key: number) => {
    const tile = base(key);
    if (!tile) return undefined;
    tile.rough ||= !input.wet || tile.maxY > input.level;
    return tile;
  };
  const overviewChoices = new Map<
    QuadtreeSelection,
    Map<number, QuadtreeSelection>
  >();
  const chooseOverview = (near: QuadtreeSelection, coarser: number) => {
    let byFactor = overviewChoices.get(near);
    if (!byFactor) overviewChoices.set(near, (byFactor = new Map()));
    const known = byFactor.get(coarser);
    if (known) return known;
    const layout = input.overview!.prepare(lowestOf(near));
    const pixels = RELIEF_OVERVIEW_CELL_PIXELS * coarser;
    let maxDepth = RELIEF_OVERVIEW_MAX_DEPTH;
    let chosen: QuadtreeSelection;
    for (let attempt = 0; ; attempt++) {
      chosen = selectQuadtreeTiles({
        eye: [0, y, 0],
        reach: horizon,
        pixelsPerUnit: perUnit,
        pixelError,
        // Read per pixel from the tiles' own nodes, which its limit is on.
        cellPixels: under
          ? undefined
          : {
              cells: RELIEF_TILE_CELLS * detail,
              pixels,
              minSlope: RELIEF_CELL_MIN_SLOPE,
            },
        maxDepth,
        info: overviewInfo,
        split: history.overviewSplit,
        layout,
      });
      if (attempt > 0) break;
      const allowed = reliefOverviewRegion(chosen.draw).depth;
      const deepest = Math.max(
        0,
        ...chosen.draw.map(key => tileDepth(key)),
        ...chosen.want.map(({ key }) => tileDepth(key)),
      );
      if (deepest <= allowed) break;
      maxDepth = allowed;
    }
    byFactor.set(coarser, chosen);
    return chosen;
  };

  const pinning = reliefPinning(input);
  const keep = new Set<number>(input.budget.keep);
  if (pinning) for (const key of pinning.keep) keep.add(key);
  const fit = fitTileBudget({
    capacity: input.budget.capacity,
    keep,
    steps: RELIEF_BUDGET_STEPS.length - 1,
    choose: step => {
      const {
        prefetch,
        overview: coarser,
        easing: ease,
        near,
      } = RELIEF_BUDGET_STEPS[step];
      const chosen = chooseNear(ease && beyond, near);
      const past = beyond ? chooseOverview(chosen, coarser) : null;
      const held: number[] = [...chosen.draw, ...chosen.split];
      if (prefetch) held.push(...chosen.prefetched);
      if (past) held.push(...past.draw, ...past.split);
      // Pinned first, then the near tiles', then the overview's: kept in that order where
      // not all fit.
      const want: TileWant[] = pinning ? [...pinning.want] : [];
      for (const entry of [...chosen.want].sort(
        (a, b) => b.priority - a.priority,
      ))
        if (prefetch || entry.priority >= 0) want.push(entry);
      if (past)
        for (const { key, priority } of [...past.want].sort(
          (a, b) => b.priority - a.priority,
        ))
          want.push({ key, priority, lane: RELIEF_OVERVIEW_LANE });
      return { held, want, near: chosen, past, prefetch, ease, coarser };
    },
  });

  const { near, past } = fit.choice;
  const easing = fit.choice.ease && beyond;
  let overviewLowest = 0;
  if (past)
    for (const key of past.draw)
      overviewLowest = Math.min(overviewLowest, input.resident(key)?.min ?? 0);
  return {
    near,
    overview: past,
    pinning,
    easing,
    prefetching: fit.choice.prefetch,
    want: fit.want,
    budget: {
      step: fit.step,
      held: fit.held,
      used: fit.used,
      over: fit.over,
    },
    lowest: lowestOf(near),
    overviewPixels: past
      ? RELIEF_OVERVIEW_CELL_PIXELS * fit.choice.coarser
      : history.overviewPixels,
    overviewLowest,
    ...reliefChoiceRules(input, easing),
  };
}
