// ⚠️ Free of React and the DOM: it runs on the companion worker (documents/companion.md).
import { Frustum, Matrix4, Vector3, WebGLCoordinateSystem } from 'three';
import type { CompanionTask } from '../../sdk/companion/companion-task';
import type { ReliefTileInfo } from '../../sdk/geometries/relief-tiles';
import { Globe, type GlobeState } from '../../sdk/projection/globe';
import {
  geoTileLayout,
  geoTileOffsets,
  geoTileSquare,
  type GeoTileView,
} from '../../sdk/tiles/geo-tile-globe';
import {
  geoTileNeighbour,
  geoTileNeighbours,
} from '../../sdk/tiles/geo-tile-keys';
import type {
  QuadtreeLayout,
  QuadtreeSelection,
} from '../../sdk/tiles/quadtree';
import { TileCommits } from '../../sdk/tiles/tile-commits';
import { tileDepth } from '../../sdk/tiles/tile-keys';
import type { TileWant } from '../../sdk/tiles/tile-streamer';
import { sceneryHollowHoldsTile } from './scenery-hollow-shape';
import {
  chooseReliefTiles,
  RELIEF_OVERVIEW_CELL_PIXELS,
  reliefPinning,
  type ReliefChoiceInput,
} from './scenery-relief-choice';
import {
  createReliefDisplay,
  reliefTileDisplay,
} from './scenery-relief-display';
import { manualReliefSelection } from './scenery-relief-manual';

/** A tile in, as the frame reads it: what choosing and drawing it read, and its texture slot (-1: none). */
export type ReliefFrameTile = ReliefTileInfo & { slot: number };

/** What the frame is told of a tile come in: what of it choosing and drawing read, and its slot. */
export function reliefFrameTile(
  tile: ReliefTileInfo,
  slot: number,
): ReliefFrameTile {
  return {
    min: tile.min,
    max: tile.max,
    error: tile.error,
    leaf: tile.leaf,
    sharp: tile.sharp,
    edge: tile.edge,
    patchErrors: tile.patchErrors,
    slot,
  };
}

/** A square in the tiles' coordinates (`geoTileSquare`'s): min, min, max, max. */
type Square = [number, number, number, number];

/** What a relief frame is made with ({@link sceneryReliefFrame}). */
export type ReliefFrameInit = {
  /** the most instances */
  maxTiles: number;
};

/**
 * One frame's inputs to the relief's choice, swaps and instances ({@link sceneryReliefFrame}),
 * all plain data: the stage builds them when it goes, the latest.
 */
export type ReliefFrameInput = {
  /** ms, the main thread's `performance.now()`: the swaps' clock */
  now: number;
  /** choose again; else the last choice stands, its swaps and instances brought up to date */
  choose: boolean;
  /** the tiles come in since the last input, and gone */
  tilesIn: [number, ReliefFrameTile][];
  tilesOut: number[];
  /** tiles this deep or shallower stay in whatever (the streamer's `keptDepth`) */
  keptDepth: number;
  /** the globe, when it changed (and with the first) */
  globe?: GlobeState;
  /** the camera's position, its altitude over the sea, and its height in the tiles' Y */
  eye: [number, number, number];
  altitude: number;
  y: number;
  /** the sea's level in the tiles' Y; the lowest ground that hides what lies past it */
  level: number;
  floor: number;
  /** how far the near tiles reach (the stage's reach, or the horizon nearer), the stage's reach, and the horizon */
  seen: number;
  reach: number;
  horizon: number;
  wet: boolean;
  under: boolean;
  /** the view chosen for: its projection times the camera's inverse world matrix, and whether its depth is reversed */
  view: number[];
  reversedDepth: boolean;
  /** pixels a unit spans: `scale` / distance (perspective) or `scale` */
  perUnit: { scale: number; perspective: boolean };
  pixelError: number;
  cellPixels: number;
  detail: number;
  /** ms a swap blends over, and a region waits before it refines to what is in */
  transition: number;
  settleTimeout: number;
  /** the tiles held and asked for must fit this many */
  capacity: number;
  /** the overview past the near tiles' reach (with a sky, while ground lies there), and where it starts as a share of their reach */
  overview: boolean;
  handover: number;
  /** the ground handed out, and the squares pinned to the finest tiles */
  handed: Square[];
  pinned: Square[];
  /** the see-through regions' squares, drawn with the full patch; null: none */
  seeThrough: Square[] | null;
  /** the hollow's open opening (its radius and wander); null: shut */
  hollow: { radius: number; wander: number } | null;
  /** the tiles drawn by hand; null: as the view chooses */
  manual: number[] | null;
  /** tell what the view chooses (`chosen`), to draw it by hand from then on */
  capture: boolean;
};

/**
 * What a frame gives the stage: its instances (each array as many as it drew), what to keep
 * in and ask for, and what the swaps' blends need until `changesAt`.
 */
export type ReliefFrameOutput = {
  count: number;
  drawn: number;
  patchStart: number[];
  patchCount: number[];
  tiles: Float32Array;
  chis: Float32Array;
  froms: Float32Array;
  blends: Float32Array;
  edges: Float32Array;
  /** 4 an instance: what its edges and corners meet, and its ancestors' slots */
  stitch: Float32Array;
  /** per instance, its tile, the tile whose data is drawn over it, and the tile it blends from or is filled from (-1: none) */
  keys: Float64Array;
  data: Float64Array;
  sources: Float64Array;
  /** per instance blending from a tile: its index, when its blend started and 1 if it blends back (a merge's) */
  blending: Float64Array;
  /** when the swaps next change other than by their blends; Infinity: nothing due */
  changesAt: number;
  /** a blend under way, or a region waiting on its timeout */
  active: boolean;
  deepest: number;
  leaves: number;
  coarse: number;
  missing: number;
  /** tiles the choice leaves more than a level coarser than one touching them */
  unbalanced: number;
  /** edges and corners meeting a tile drawn too much coarser to meet (`ReliefDisplay.unstitched`) */
  unstitched: number;
  budget: { step: number; held: number; used: number; over: boolean };
  /** the tiles to keep in, and those to ask for (`TileStreamer.update`) */
  keep: Float64Array;
  wanted: TileWant[];
  /** the overview's tiles drawn, for its index; null: no overview */
  overview: Float64Array | null;
  /** the deepest ground in view, metres over the sea (the overview's `lowest`) */
  lowest: number;
  /** what the choice split, for a click's account of a tile */
  split: Float64Array;
  /** what the view chose, to be drawn by hand from now on; null: not asked for */
  chosen: Float64Array | null;
};

// A frustum plane every point lies in front of: the overview's frustum has no far plane.
const NO_PLANE_NORMAL = new Vector3();

/**
 * The relief's choice, swaps and instances, frame to frame (`chooseReliefTiles`,
 * `TileCommits`, `reliefTileDisplay`): what the stage drew in its frame loop until it went to
 * the companion worker (2026-12-03). Its state is what it chose and showed last, and the
 * tiles in as it was told them.
 */
export class ReliefFrame {
  private readonly tiles = new Map<number, ReliefFrameTile>();
  private globe = new Globe();
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly view: GeoTileView;
  private layout!: QuadtreeLayout;
  private readonly overview: {
    frustum: Frustum;
    view: GeoTileView;
    reach: number;
    lowest: number;
    pixels: number;
    tiles: QuadtreeLayout;
    last: QuadtreeSelection | null;
  };
  private readonly commits = new TileCommits();
  private readonly display = createReliefDisplay();
  private split: ReadonlySet<number> = new Set();
  private overviewSplit: ReadonlySet<number> = new Set();
  private last: {
    selection: QuadtreeSelection;
    overview: QuadtreeSelection | null;
    prefetching: boolean;
    wanted: TileWant[];
    pinned: number[];
    lowest: number;
    budget: ReliefFrameOutput['budget'];
  } | null = null;
  private readonly hollowHolds = new Map<number, boolean>();
  private hollowKey = '';
  private readonly arrays: {
    tiles: Float32Array;
    chis: Float32Array;
    froms: Float32Array;
    blends: Float32Array;
    edges: Float32Array;
    stitch: Float32Array;
  };

  constructor(private readonly init: ReliefFrameInit) {
    this.view = {
      globe: this.globe,
      eye: new Vector3(),
      eyeAt: { latitude: 0, longitude: 0 },
      altitude: 0,
      frustum: this.frustum,
      seen: 0,
      level: 0,
    };
    const overviewFrustum = new Frustum();
    this.overview = {
      frustum: overviewFrustum,
      view: { ...this.view, frustum: overviewFrustum },
      reach: 0,
      lowest: 0,
      pixels: RELIEF_OVERVIEW_CELL_PIXELS,
      last: null,
      tiles: null!,
    };
    this.makeLayouts();
    const max = init.maxTiles;
    this.arrays = {
      tiles: new Float32Array(4 * max),
      chis: new Float32Array(3 * max),
      froms: new Float32Array(4 * max),
      blends: new Float32Array(max),
      edges: new Float32Array(2 * max),
      stitch: new Float32Array(4 * max),
    };
  }

  // How the tiles lie, near and in the overview: made anew with a new globe, whose version
  // (what a layout keeps its distances by) starts over.
  private makeLayouts() {
    this.layout = geoTileLayout(this.view);
    const overview = this.overview;
    const geo = geoTileLayout(overview.view);
    overview.tiles = {
      ...geo,
      // A tile's farthest point lies no farther than its nearest and twice its width.
      shows: (key, minY, maxY) =>
        geo.shows(key, minY, maxY) &&
        geo.distance(key, minY, maxY) + 2 * geo.width(key) > overview.reach,
    };
  }

  frame(input: ReliefFrameInput): ReliefFrameOutput {
    const { tiles, overview } = this;
    for (const key of input.tilesOut) tiles.delete(key);
    for (const [key, tile] of input.tilesIn) tiles.set(key, tile);
    if (input.globe) {
      this.globe = Globe.fromState(input.globe);
      this.view.globe = this.globe;
      overview.view.globe = this.globe;
      this.hollowHolds.clear();
      this.makeLayouts();
    }
    const globe = this.globe;
    const view = this.view;
    view.eye.fromArray(input.eye);
    globe.geographic(view.eye, view.eyeAt);
    view.altitude = input.altitude;
    view.seen = input.seen;
    view.level = input.level;
    view.floor = input.floor;
    const isIn = (key: number) => (tiles.get(key)?.slot ?? -1) >= 0;
    const tileOf = (key: number) => {
      const tile = tiles.get(key);
      return tile && tile.slot >= 0 ? tile : undefined;
    };
    const overSquares = (squares: readonly Square[], key: number) => {
      if (squares.length === 0) return false;
      const [a, b, width] = geoTileSquare(key);
      return squares.some(
        ([a0, b0, a1, b1]) =>
          a < a1 && b < b1 && a + width > a0 && b + width > b0,
      );
    };
    const overHanded = (key: number) => overSquares(input.handed, key);
    // Seen from over it, the hollow's open opening peels the ground away (relief-fragment): a
    // tile wholly inside is never seen. Per tile while the globe and the opening hold.
    const hollow = input.hollow;
    const hollowKey = hollow ? `${hollow.radius},${hollow.wander}` : '';
    if (hollowKey !== this.hollowKey) {
      this.hollowKey = hollowKey;
      this.hollowHolds.clear();
    }
    const inOpening = (key: number) => {
      if (!hollow) return false;
      let inside = this.hollowHolds.get(key);
      if (inside === undefined) {
        inside = sceneryHollowHoldsTile(
          globe,
          hollow.radius,
          hollow.wander,
          key,
        );
        this.hollowHolds.set(key, inside);
      }
      return inside;
    };
    const perUnit = input.perUnit.perspective
      ? (distance: number) => input.perUnit.scale / Math.max(distance, 1e-6)
      : () => input.perUnit.scale;

    if (input.choose || !this.last)
      this.choose(input, tileOf, inOpening, perUnit);
    const last = this.last!;
    const captured =
      input.capture && input.choose && !input.manual
        ? new Float64Array([
            ...last.selection.draw,
            ...last.selection.fills.map(({ key }) => key),
          ])
        : null;

    // What is shown changes a region at a time, once the choice there has settled: the
    // levels the choice passes through as tiles come in are never shown. Over the ground
    // handed out, as chosen at once, which must meet what is drawn exactly.
    const onHanded = input.handed.length > 0 ? overHanded : undefined;
    const commits = this.commits;
    commits.duration = input.transition;
    commits.settleTimeout = input.settleTimeout;
    const shown = commits.update(last.selection, input.now, {
      isIn,
      neighbours: geoTileNeighbours,
      fixed: onHanded,
    });
    const arrays = this.arrays;
    const display = reliefTileDisplay(
      {
        shown,
        tile: key => tiles.get(key),
        slot: key => tiles.get(key)?.slot ?? -1,
        hidden: hollow && !input.under ? inOpening : undefined,
        fixed: onHanded,
        neighbour: geoTileNeighbour,
        place: (key, into, at, chiInto, chiAt) =>
          geoTileOffsets(globe, key, into, at, chiInto, chiAt),
        maxTiles: this.init.maxTiles,
        // Each with the coarsest patch whose triangles stay within the limit, as seen from here.
        perUnit: (key, tile) =>
          perUnit(
            this.layout.distance(
              key,
              input.level + tile.min,
              input.level + tile.max,
            ),
          ),
        pixelError: input.pixelError,
        full: input.seeThrough
          ? key => overSquares(input.seeThrough!, key)
          : undefined,
      },
      arrays,
      this.display,
    );
    const count = display.count;
    const keys = new Float64Array(display.keys);
    const data = new Float64Array(count);
    const sources = new Float64Array(count);
    const sourceOf = new Map(
      shown.map(entry => [entry.key, entry.proxy ?? entry.from ?? -1]),
    );
    for (let i = 0; i < count; i++) {
      const key = display.keys[i];
      data[i] = display.data.get(key) ?? key;
      sources[i] = sourceOf.get(key) ?? -1;
    }
    const blending = new Float64Array(3 * display.blending.length);
    display.blending.forEach((i, at) => {
      const { start, held } = commits.blendState(display.keys[i]);
      blending[3 * at] = i;
      blending[3 * at + 1] = start;
      blending[3 * at + 2] = held ? 1 : 0;
    });
    const selection = last.selection;
    return {
      count,
      drawn: display.drawn,
      patchStart: [...display.patchStart],
      patchCount: [...display.patchCount],
      tiles: arrays.tiles.slice(0, 4 * count),
      chis: arrays.chis.slice(0, 3 * count),
      froms: arrays.froms.slice(0, 4 * count),
      blends: arrays.blends.slice(0, count),
      edges: arrays.edges.slice(0, 2 * count),
      stitch: arrays.stitch.slice(0, 4 * count),
      keys,
      data,
      sources,
      blending,
      changesAt: commits.changesAt,
      active: commits.active,
      deepest: display.deepest,
      leaves: display.leaves,
      coarse: display.coarse,
      missing: display.missing,
      unbalanced: selection.unbalanced.length,
      unstitched: display.unstitched,
      budget: last.budget,
      // What the budget let it ask for: the pinned first, the overview's in a lane of their own.
      keep: new Float64Array([
        ...selection.draw,
        ...selection.split,
        ...(last.prefetching ? selection.prefetched : []),
        ...last.pinned,
        ...commits.keep,
        ...(last.overview
          ? [...last.overview.draw, ...last.overview.split]
          : []),
      ]),
      wanted: last.wanted,
      overview: last.overview ? new Float64Array(last.overview.draw) : null,
      lowest: last.lowest,
      split: new Float64Array(this.split),
      chosen: captured,
    };
  }

  // The near tiles, the overview past their reach, the pinned, within the budget; or by hand.
  private choose(
    input: ReliefFrameInput,
    tileOf: (key: number) => ReliefFrameTile | undefined,
    inOpening: (key: number) => boolean,
    perUnit: (distance: number) => number,
  ) {
    const { tiles, overview } = this;
    this.matrix.fromArray(input.view);
    this.frustum.setFromProjectionMatrix(
      this.matrix,
      WebGLCoordinateSystem,
      input.reversedDepth,
    );
    const handedOver = (key: number) => {
      if (input.handed.length === 0) return false;
      const [a, b, width] = geoTileSquare(key);
      return input.handed.some(
        ([a0, b0, a1, b1]) =>
          a < a1 && b < b1 && a + width > a0 && b + width > b0,
      );
    };
    // What is shown (and blended from), pinned and never let go stays.
    const keep = new Set<number>(this.commits.keep);
    for (const key of tiles.keys())
      if (tileDepth(key) <= input.keptDepth) keep.add(key);
    const choiceInput: ReliefChoiceInput = {
      y: input.y,
      perUnit,
      seen: input.seen,
      reach: input.reach,
      horizon: input.horizon,
      level: input.level,
      wet: input.wet,
      under: input.under,
      pixelError: input.pixelError,
      cellPixels: input.cellPixels,
      detail: input.detail,
      layout: this.layout,
      neighbours: geoTileNeighbours,
      tile: tileOf,
      resident: key => tiles.get(key),
      hidden: key => !input.under && inOpening(key) && !handedOver(key),
      handed: input.handed,
      pinned: input.pinned,
      overview: input.overview
        ? {
            prepare: lowest => {
              overview.frustum.copy(this.frustum);
              overview.frustum.planes[4].set(NO_PLANE_NORMAL, 1);
              overview.view.eye.copy(this.view.eye);
              overview.view.eyeAt = this.view.eyeAt;
              overview.view.altitude = input.altitude;
              overview.view.seen = input.horizon;
              overview.view.level = input.level;
              overview.view.floor = input.floor;
              const above = Math.max(input.altitude, 1);
              overview.reach =
                input.reach *
                Math.max(above / (above - lowest), input.handover);
              return overview.tiles;
            },
          }
        : null,
      history: {
        split: this.split,
        overviewSplit: this.overviewSplit,
        overviewLowest: overview.lowest,
        overviewPixels: overview.pixels,
      },
      budget: { capacity: input.capacity, keep },
    };

    if (input.manual) {
      const selection = manualReliefSelection(
        new Set(input.manual),
        key => (tiles.get(key)?.slot ?? -1) >= 0,
      );
      const pinning = reliefPinning(choiceInput);
      // By hand, as it last chose: its tiles kept in, none wanted.
      const overviewSelection = overview.last && {
        ...overview.last,
        want: [],
      };
      let lowest = input.overview ? overview.lowest : 0;
      for (const key of selection.draw)
        lowest = Math.min(lowest, tiles.get(key)?.min ?? 0);
      for (const fill of selection.fills)
        lowest = Math.min(lowest, tiles.get(fill.source)?.min ?? 0);
      if (!overviewSelection) {
        overview.lowest = 0;
        overview.last = null;
      }
      this.last = {
        selection,
        overview: overviewSelection,
        prefetching: true,
        wanted: pinning ? [...pinning.want] : [],
        pinned: pinning ? [...pinning.keep] : [],
        lowest,
        budget: { step: 0, held: 0, used: 0, over: false },
      };
      return;
    }
    const choice = chooseReliefTiles(choiceInput);
    const selection = choice.near;
    this.split = selection.split;
    if (choice.overview) {
      this.overviewSplit = choice.overview.split;
      overview.pixels = choice.overviewPixels;
      overview.lowest = choice.overviewLowest;
      overview.last = choice.overview;
    } else {
      overview.lowest = 0;
      overview.last = null;
    }
    this.last = {
      selection,
      overview: choice.overview,
      prefetching: choice.prefetching,
      wanted: choice.want,
      pinned: choice.pinning ? [...choice.pinning.keep] : [],
      lowest: choice.lowest,
      budget: choice.budget,
    };
  }
}

/**
 * The relief's choice, swaps and instances as a companion task: the stage's frame loop sends
 * the view and the tiles come in, and draws what comes back (SceneryStageReliefTiles).
 *
 * @group Companion
 */
export const sceneryReliefFrame: CompanionTask<
  ReliefFrameInit,
  ReliefFrameInput,
  ReliefFrameOutput,
  ReliefFrame
> = {
  name: 'sceneryReliefFrame',
  create: init => new ReliefFrame(init),
  run: (frame, input) => frame.frame(input),
  transfer: output =>
    [
      output.tiles,
      output.chis,
      output.froms,
      output.blends,
      output.edges,
      output.stitch,
      output.keys,
      output.data,
      output.sources,
      output.blending,
      output.keep,
      output.split,
      output.overview,
      output.chosen,
    ]
      .filter(array => array !== null)
      .map(array => array!.buffer),
};
