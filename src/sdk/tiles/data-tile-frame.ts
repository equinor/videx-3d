// ⚠️ Free of React and the DOM: it runs on the companion worker (documents/companion.md).
// What the data tiles load, chosen on the companion (documents/working/tiles.md, "Choosing"). Internal.

import { Frustum, Matrix4, Vector3, WebGLCoordinateSystem } from 'three';
import type { CompanionTask } from '../companion/companion-task';
import { Globe, type GlobeState } from '../projection/globe';
import { geoTileLayout, type GeoTileView } from './geo-tile-globe';
import {
  selectPinnedTiles,
  selectQuadtreeTiles,
  type QuadtreeSelection,
  type QuadtreeTileInfo,
} from './quadtree';
import { fitTileBudget } from './tile-budget';
import { tileDepth } from './tile-keys';
import { TILE_BUDGET } from './tile-store';
import type { TileWant } from './tile-streamer';
import { frustumPastFar } from '../utils/depth-buffer';

/** What the frame knows of a data tile in (`dataTileInfo`): enough to choose, not to draw. */
export type DataTileInfo = {
  key: number;
  final: boolean;
  /** metres between its grid's nodes along a meridian */
  cell: number;
  min: number;
  max: number;
  /** what it holds, for the budget */
  bytes: number;
  /** its meshes' errors, coarsest first */
  errors: number[];
};

/** How the data tiles are chosen: what is loaded ({@link DataTileFrame}) and drawn (`DataTileDrawing`) by. */
export type DataTileChoiceRules = {
  /** the most a mesh's error may show at its nearest point, pixels. Default 2 */
  pixelError?: number;
  /**
   * the most pixels a cell of a tile not final may span at its nearest point before it splits:
   * what keeps its shading sharp, apart from its meshes' error (`pixelError`), which splits it
   * too. Default 4
   */
  cellPixels?: number;
  /** the deepest tile. Default 20 */
  maxDepth?: number;
  /**
   * the most tiles drawn from at once, each taking a texture slot in the renderer: past it the
   * view is chosen a step coarser ({@link DATA_TILE_ERROR_STEPS}), as for the budget, rather
   * than drawn with holes. The ground handed out stays at its half pixel. Default no limit
   */
  slots?: number;
};

/** How a {@link DataTileFrame} chooses what to load. */
export type DataTileFrameInit = DataTileChoiceRules & {
  /**
   * bytes the tiles held and asked for may take together, those never let go (the base level)
   * not counted (a tile not in yet: the mean of those in), where an input gives no `budget`.
   * Default `TILE_BUDGET`
   */
  budget?: number;
  /** what the host's tiles are made from: another starts the frame over */
  source?: string;
};

/** One run: the camera, and the tiles come in and gone since the last. */
export type DataTileFrameInput = {
  /** ms, as `performance.now()` */
  now: number;
  /** the globe, when it is new to the frame (the first run, or it changed) */
  globe?: GlobeState;
  /** the camera's position, in the world */
  eye: [number, number, number];
  /** its projection times its inverse world matrix, column-major, and whether its depth is reversed */
  view: number[];
  reversedDepth: boolean;
  /** pixels a unit spans at distance 1 (`pixelsPerUnit(camera, height)(1)`) */
  perUnit: number;
  /** tiles wholly farther than this are left out */
  seen: number;
  /**
   * the view's far plane left out of the culling: tiles past it are chosen too, out to `seen`,
   * for an overview drawn from them (`DataTileDrawView.overview`)
   */
  pastFar?: boolean;
  /** tiles this deep or shallower are never let go (the streamer's `keptDepth`): held whatever is chosen, outside the budget */
  keptDepth: number;
  /** bytes the tiles held and asked for may take now, those kept not counted: the store's room (`TileStore.roomBytes`) */
  budget?: number;
  /**
   * squares (`geoTileSquare`'s coordinates: west longitude, minus north latitude, east, minus
   * south) whose tiles are held in down to the final ones, whatever the view, wanted first:
   * what is placed on the ground there settles on the finest data (`ReliefSampler.pin`)
   */
  pinned?: [number, number, number, number][];
  /**
   * squares (as `pinned`'s) where ground is handed out (a stage's occupants'): there tiles are
   * chosen to {@link DATA_TILE_GROUND_PIXEL_ERROR}, so what ends at the drawn ground never
   * stands off it visibly
   */
  grounds?: [number, number, number, number][];
  tilesIn: DataTileInfo[];
  tilesOut: number[];
};

/** What a run answers: what to keep in and to load. */
export type DataTileFrameOutput = {
  /** its `now` */
  now: number;
  /** the tiles to keep in: chosen (drawn and split), and the level fetched ahead that is in */
  held: number[];
  /** the tiles to load, the most wanted first */
  want: TileWant[];
  /** the tiles the choice split */
  split: number[];
  /** the step taken: 0 as asked, each further one coarser ({@link DATA_TILE_ERROR_STEPS}), for the slots or the budget */
  step: number;
};

/**
 * The steps a choice of the data tiles takes coarser, `pixelError` and `cellPixels` times each in
 * turn: for the budget (`fitTileBudget`), and for the slots (`DataTileChoiceRules.slots`).
 */
export const DATA_TILE_ERROR_STEPS = [1, 1.5, 2.25, 3.375];
// Bytes a tile is taken to hold before any is in.
const DATA_TILE_GUESS = 64 * 1024;

/**
 * Over the ground handed out (`DataTileFrameInput.grounds`), the most a tile's meshes' error may
 * show on screen, pixels: a gap between a face ending there and the ground is then never seen.
 * Its cells are judged as anywhere (`cellPixels`): they hold the shading, not where the ground is
 * drawn.
 */
export const DATA_TILE_GROUND_PIXEL_ERROR = 0.5;

/** `squares` as the quadtree's choice takes them, each to {@link DATA_TILE_GROUND_PIXEL_ERROR}. */
export function dataTileGroundsFiner(
  squares: readonly [number, number, number, number][] | undefined,
) {
  return squares?.map(bounds => ({
    bounds,
    pixelError: DATA_TILE_GROUND_PIXEL_ERROR,
  }));
}

/** `rules` with their defaults. */
export function dataTileChoiceRules(
  rules: DataTileChoiceRules = {},
): Required<DataTileChoiceRules> {
  return {
    pixelError: rules.pixelError ?? 2,
    cellPixels: rules.cellPixels ?? 4,
    maxDepth: rules.maxDepth ?? 20,
    slots: rules.slots ?? Infinity,
  };
}

// Each tile info's, made once: the choice asks for it for every child it looks at, thousands of
// times a choice. A DataTileInfo is not changed once made (a tile in again makes a new one).
const quadtreeInfos = new WeakMap<DataTileInfo, QuadtreeTileInfo>();

/**
 * A data tile as the quadtree's choice judges it: one holding all the data there is (`final`)
 * never splits, its error drawn by its meshes; another splits once its finest mesh would show
 * more than `pixelError` at its nearest point — on the coarsest depths the globe's curve keeps
 * even that mesh farther off the data than half a cell (`dataTileSpatialError`), so the cells
 * alone left a depth-1 tile drawn some 6 pixels off at the Earth's rim — or once its cells
 * (`cell`, along a meridian: their longest side) span more than `cellPixels` there
 * ({@link dataTileCellPixels}). Kept apart: judged as an error, the cells split to a pixel
 * where the error's limit is half a pixel (the ground handed out), up to 16 times the tiles
 * there, more than the renderer's slots (2026-12-12). Made once per tile info: not to be changed.
 */
export function dataTileQuadtreeInfo(tile: DataTileInfo): QuadtreeTileInfo {
  let info = quadtreeInfos.get(tile);
  if (info) return info;
  const finest = tile.errors.length ? tile.errors[tile.errors.length - 1] : 0;
  info = {
    error: tile.final ? 0 : finest,
    minY: tile.min,
    maxY: tile.max,
    leaf: tile.final,
    cell: tile.cell,
  };
  quadtreeInfos.set(tile, info);
  return info;
}

/** The quadtree's `cellPixels` for the data tiles, `scale` times coarser (a budget's step). */
export function dataTileCellPixels(
  rules: Required<DataTileChoiceRules>,
  scale = 1,
) {
  return { pixels: rules.cellPixels * scale };
}

/**
 * What the data tiles load (documents/working/tiles-redesign.md, "The design"), on the companion: the
 * tiles the view draws when all are in — a tile holding all the data never split, another split
 * once its finest mesh's error shows more than `pixelError` or its cells span more than
 * `cellPixels` ({@link dataTileQuadtreeInfo}) — and the level a zoom-out or a turn draws from
 * next (each drawn tile's parent and its siblings), fetched ahead, and the tiles under the
 * pinned squares down to the final ones, wanted first (`DataTileFrameInput.pinned`), all within
 * the budget, and no more squares than the slots once their tiles are in. It knows the tiles by
 * their {@link DataTileInfo} alone. What is drawn is chosen apart, on the main thread, from the
 * tiles in (`DataTileDrawing`): this frame's latency delays loading only.
 */
export class DataTileFrame {
  private readonly rules: Required<DataTileChoiceRules>;
  private readonly budget: number;
  private readonly known = new Map<number, DataTileInfo>();
  private knownBytes = 0;
  private split: ReadonlySet<number> = new Set();
  private readonly geoView: GeoTileView;
  private readonly layout: ReturnType<typeof geoTileLayout>;
  private readonly matrix = new Matrix4();
  /** the last choice */
  chosen: QuadtreeSelection | null = null;

  constructor(init: DataTileFrameInit = {}) {
    this.rules = dataTileChoiceRules(init);
    this.budget = init.budget ?? TILE_BUDGET;
    this.geoView = {
      globe: new Globe(),
      eye: new Vector3(),
      eyeAt: { latitude: 0, longitude: 0 },
      altitude: 0,
      frustum: new Frustum(),
      seen: 0,
      level: 0,
      floor: 0,
    };
    this.layout = geoTileLayout(this.geoView);
  }

  /** What to keep in and load for `input`'s camera. */
  frame(input: DataTileFrameInput): DataTileFrameOutput {
    const { geoView, layout, known, rules } = this;
    if (input.globe) geoView.globe = Globe.fromState(input.globe);
    for (const key of input.tilesOut) {
      const info = known.get(key);
      if (!info) continue;
      this.knownBytes -= info.bytes;
      known.delete(key);
    }
    for (const info of input.tilesIn) {
      this.knownBytes += info.bytes - (known.get(info.key)?.bytes ?? 0);
      known.set(info.key, info);
    }
    const globe = geoView.globe;
    geoView.eye.fromArray(input.eye);
    globe.geographic(geoView.eye, geoView.eyeAt);
    geoView.altitude = globe.altitude(geoView.eye);
    geoView.seen = input.seen;
    this.matrix.fromArray(input.view);
    geoView.frustum.setFromProjectionMatrix(
      this.matrix,
      WebGLCoordinateSystem,
      input.reversedDepth,
    );
    if (input.pastFar) frustumPastFar(geoView.frustum);
    const perUnit = (distance: number) =>
      input.perUnit / Math.max(distance, 1e-6);

    const info = (key: number) => {
      const tile = known.get(key);
      return tile ? dataTileQuadtreeInfo(tile) : undefined;
    };
    const finer = dataTileGroundsFiner(input.grounds);
    const choose = (scale: number) =>
      selectQuadtreeTiles({
        eye: [0, geoView.altitude, 0],
        reach: input.seen,
        pixelsPerUnit: perUnit,
        pixelError: rules.pixelError * scale,
        cellPixels: dataTileCellPixels(rules, scale),
        maxDepth: rules.maxDepth,
        info,
        split: this.split,
        layout,
        // Over the ground handed out, the meshes to half a pixel whatever the budget asks.
        finer,
        // A split tile's children in view not in yet: their squares drawn from it, so the
        // others in are drawn as chosen (as DataTileDrawing draws them).
        fill: true,
        // Each drawn tile's parent and its siblings, last: what a zoom-out or a turn draws from.
        prefetch: true,
      });
    // A tile not in yet: as large as those in are, on average.
    const typical =
      known.size > 0 ? this.knownBytes / known.size : DATA_TILE_GUESS;
    // The pinned: held down to the final tiles, the first missing on each path wanted ahead of
    // the view's; within the budget, as what is shown is.
    const pinning =
      input.pinned && input.pinned.length > 0
        ? selectPinnedTiles({
            squares: input.pinned,
            info: key => {
              const tile = known.get(key);
              return tile ? { leaf: tile.final } : undefined;
            },
            maxDepth: rules.maxDepth,
            layout,
          })
        : null;
    // Never let go, so held whatever is chosen, and outside the budget: the base level.
    const kept: number[] = [];
    let keptBytes = 0;
    for (const [key, tile] of known)
      if (tileDepth(key) <= input.keptDepth) {
        kept.push(key);
        keptBytes += tile.bytes;
      }
    // Each step's choice, once.
    const chosen = new Map<number, QuadtreeSelection>();
    const chooseAt = (step: number) => {
      let selection = chosen.get(step);
      if (!selection) {
        selection = choose(DATA_TILE_ERROR_STEPS[step]);
        chosen.set(step, selection);
      }
      return selection;
    };
    // From the first step whose squares, once their own tiles are in, fit the slots: nothing
    // finer than can be drawn is loaded.
    const last = DATA_TILE_ERROR_STEPS.length - 1;
    let first = 0;
    while (first < last) {
      const { draw, fills } = chooseAt(first);
      if (draw.length + fills.length <= rules.slots) break;
      first++;
    }
    const fit = fitTileBudget({
      capacity: (input.budget ?? this.budget) + keptBytes,
      size: key => known.get(key)?.bytes ?? typical,
      keep: pinning ? [...kept, ...pinning.keep] : kept,
      steps: last - first,
      choose: from => {
        const step = first + from;
        const selection = chooseAt(step);
        // Fetched ahead only while the view fits as asked.
        const ahead = step === 0;
        const want: TileWant[] = selection.want
          .filter(({ priority }) => ahead || priority >= 0)
          .sort((a, b) => b.priority - a.priority);
        return {
          held: [
            ...(pinning?.keep ?? []),
            ...selection.draw,
            ...selection.split,
            ...(ahead ? selection.prefetched : []),
          ],
          want: pinning ? [...pinning.want, ...want] : want,
          selection,
        };
      },
    });
    const selection = fit.choice.selection;
    this.split = selection.split;
    this.chosen = selection;
    return {
      now: input.now,
      held: [...new Set(fit.choice.held)],
      want: fit.want,
      split: [...selection.split],
      step: first + fit.step,
    };
  }
}

/**
 * The data tiles' frame as a companion task: the selection (`DataTileSelection`) sends the camera
 * and the tiles come in and gone, and takes what comes back.
 */
export const dataTileFrameTask: CompanionTask<
  DataTileFrameInit,
  DataTileFrameInput,
  DataTileFrameOutput,
  DataTileFrame
> = {
  name: 'dataTileFrame',
  create: init => new DataTileFrame(init),
  run: (frame, input) => frame.frame(input),
};
