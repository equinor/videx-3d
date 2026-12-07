// ⚠️ Free of React and the DOM: it runs on the companion worker (documents/companion.md).
// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

import { Frustum, Matrix4, Vector3, WebGLCoordinateSystem } from 'three';
import type { CompanionTask } from '../companion/companion-task';
import { Globe, type GlobeState } from '../projection/globe';
import { geoTileLayout, type GeoTileView } from './geo-tile-globe';
import { geoTileNeighbours } from './geo-tile-keys';
import { selectQuadtreeTiles, type QuadtreeSelection } from './quadtree';
import { fitTileBudget } from './tile-budget';
import { TileCommits } from './tile-commits';
import type { TileWant } from './tile-streamer';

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

/** How a {@link DataTileFrame} chooses and swaps. */
export type DataTileFrameInit = {
  /** the most a mesh's error may show at its nearest point, pixels. Default 2 */
  pixelError?: number;
  /**
   * the most pixels a cell of a tile not final may span at its nearest point before it splits:
   * no more than twice `pixelError`, for its finest mesh (half a cell) to be within it there.
   * Default 4
   */
  cellPixels?: number;
  /** ms a swap blends over. Default 300 */
  transition?: number;
  /** the deepest tile. Default 20 */
  maxDepth?: number;
  /**
   * bytes the tiles held and asked for may take together (a tile not in yet: the mean of those
   * in): the host's streamer holds as much. Default `DATA_TILE_BUDGET`
   */
  budget?: number;
  /** what the host's tiles are made from: another starts the frame over */
  source?: string;
  /** what a region waits for before it refines (`TileCommits.wait`). Default `'none'` */
  wait?: 'subtree' | 'none';
  /** ms swaps that come ready are gathered over (`TileCommits.cadence`). Default 100 */
  cadence?: number;
  /**
   * neighbours drawn within a level (the choice's `balance`, the swaps' `neighbours`), as
   * before skirts: to compare. Default false
   */
  neighbours?: boolean;
};

/** One run: the camera, and the tiles come in and gone since the last. */
export type DataTileFrameInput = {
  /** ms, as `performance.now()`: the swaps' clock */
  now: number;
  /** the globe, when it is new to the frame (the first run, or it changed) */
  globe?: GlobeState;
  /** the camera's position, in the world */
  eye: [number, number, number];
  /** its projection times its inverse world matrix, column-major */
  view: number[];
  /** pixels a unit spans at distance 1 (`pixelsPerUnit(camera, height)(1)`) */
  perUnit: number;
  /** tiles wholly farther than this are left out */
  seen: number;
  tilesIn: DataTileInfo[];
  tilesOut: number[];
};

/** A tile drawn ({@link DataTileFrame.frame}). */
export type DataTileDraw = {
  key: number;
  /** the tile whose mesh is drawn over `key`'s square: its own, or (a merge's) the one it merges into */
  data: number;
  /** which of its meshes */
  mesh: number;
  /** distances over which the vertices its mesh adds blend toward the mesh before's surface (the tile's `coarser`); none: [Infinity, Infinity] */
  morph: [number, number];
  /** what its vertices start from (`DataTileHost.startHeights`), and how far they have come: 1 its own */
  from: number | null;
  blend: number;
};

/** What a run answers. */
export type DataTileFrameOutput = {
  /** its `now` */
  now: number;
  draws: DataTileDraw[];
  /** the tiles to keep in: chosen (drawn and split) and those the swaps keep */
  held: number[];
  /** the tiles to load, the most wanted first */
  want: TileWant[];
  /** the tiles the choice split */
  split: number[];
  /** a swap under way, or a region waiting: run again next frame */
  active: boolean;
  /** the budget's step: 0 as asked, each further one a coarser error (`fitTileBudget`) */
  step: number;
};

/** What the tiles in and asked for may take together by default, bytes. */
export const DATA_TILE_BUDGET = 256 * 1024 * 1024;
const ERROR_STEPS = [1, 1.5, 2.25, 3.375];
// ms swaps that come ready are gathered over (`TileCommits.cadence`).
const COMMIT_CADENCE = 100;
// Bytes a tile is taken to hold before any is in.
const DATA_TILE_GUESS = 64 * 1024;

/**
 * The prototype's frame (documents/tiles-redesign.md, "The design"), on the companion: the data
 * tiles chosen, a tile holding all the data never split and another split once its cells span
 * more than `cellPixels`, all within the budget, a child of a split tile not in yet drawn from it
 * meanwhile (a fill, clipped to its square); neighbours at any depths, their cracks closed by
 * skirts (`DataTile.skirt`). Swapped a level at a time as its tiles come in, what came ready
 * within `COMMIT_CADENCE` together (`TileCommits`); each tile drawn with the coarsest of its
 * meshes within `pixelError` at its nearest point. It knows the tiles by their {@link DataTileInfo} alone: the host loads and draws them
 * (`DataTileHost`).
 */
export class DataTileFrame {
  private readonly commits: TileCommits;
  private readonly pixelError: number;
  private readonly cellPixels: number;
  private readonly maxDepth: number;
  private readonly budget: number;
  private readonly neighbours: boolean;
  private readonly known = new Map<number, DataTileInfo>();
  private knownBytes = 0;
  private split: ReadonlySet<number> = new Set();
  private readonly geoView: GeoTileView;
  private readonly layout: ReturnType<typeof geoTileLayout>;
  private readonly matrix = new Matrix4();
  /** the last choice */
  chosen: QuadtreeSelection | null = null;

  constructor(init: DataTileFrameInit = {}) {
    this.pixelError = init.pixelError ?? 2;
    this.cellPixels = init.cellPixels ?? 4;
    this.maxDepth = init.maxDepth ?? 20;
    this.budget = init.budget ?? DATA_TILE_BUDGET;
    this.commits = new TileCommits(init.transition ?? 300);
    // A level as soon as its tiles are in, what came ready within COMMIT_CADENCE swapped together.
    this.commits.wait = init.wait ?? 'none';
    this.commits.cadence = init.cadence ?? COMMIT_CADENCE;
    this.neighbours = init.neighbours ?? false;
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

  /** The tiles chosen, swapped and drawn for `input`'s camera. */
  frame(input: DataTileFrameInput): DataTileFrameOutput {
    const { geoView, layout, known } = this;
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
    geoView.frustum.setFromProjectionMatrix(this.matrix, WebGLCoordinateSystem);
    const perUnit = (distance: number) =>
      input.perUnit / Math.max(distance, 1e-6);

    // A tile holding all the data there is never splits: its error is drawn by its meshes. Another
    // splits once its cells span more than cellPixels, judged as an error at pixelError.
    const info = (key: number) => {
      const tile = known.get(key);
      if (!tile) return undefined;
      return {
        error: tile.final ? 0 : (tile.cell * this.pixelError) / this.cellPixels,
        minY: tile.min,
        maxY: tile.max,
        leaf: tile.final,
      };
    };
    const choose = (pixelError: number) =>
      selectQuadtreeTiles({
        eye: [0, geoView.altitude, 0],
        reach: input.seen,
        pixelsPerUnit: perUnit,
        pixelError,
        maxDepth: this.maxDepth,
        info,
        split: this.split,
        layout,
        balance: this.neighbours ? geoTileNeighbours : undefined,
        // A split tile's children in view not in yet: their squares drawn from it, not it whole,
        // so the rest stay drawn (ground coming within reach as higher tiles come in, say).
        fill: true,
      });
    // A tile not in yet: as large as those in are, on average.
    const typical =
      known.size > 0 ? this.knownBytes / known.size : DATA_TILE_GUESS;
    const fit = fitTileBudget({
      capacity: this.budget,
      size: key => known.get(key)?.bytes ?? typical,
      keep: this.commits.keep,
      steps: ERROR_STEPS.length - 1,
      choose: step => {
        const selection = choose(this.pixelError * ERROR_STEPS[step]);
        const want: TileWant[] = [...selection.want].sort(
          (a, b) => b.priority - a.priority,
        );
        return {
          held: [...selection.draw, ...selection.split],
          want,
          selection,
        };
      },
    });
    const selection = fit.choice.selection;
    this.split = selection.split;
    this.chosen = selection;

    const shown = this.commits.update(selection, input.now, {
      isIn: key => known.has(key),
      neighbours: this.neighbours ? geoTileNeighbours : undefined,
    });

    // Each drawn with its mesh by its distance.
    const draws: DataTileDraw[] = [];
    for (const { key, proxy, from, blend } of shown) {
      const data = proxy ?? key;
      const tile = known.get(data);
      if (!tile) continue;
      const distance = layout.distance(key, tile.min, tile.max);
      const allowed = this.pixelError / perUnit(distance);
      let mesh = tile.errors.findIndex(error => error <= allowed);
      if (mesh < 0) mesh = tile.errors.length - 1;
      // Where the next coarser mesh is allowed, and a little nearer: the blend toward it.
      const coarser = mesh > 0 ? tile.errors[mesh - 1] : 0;
      const morph: [number, number] =
        mesh > 0
          ? [
              (0.7 * coarser * input.perUnit) / this.pixelError,
              (coarser * input.perUnit) / this.pixelError,
            ]
          : [Infinity, Infinity];
      draws.push({
        key,
        data,
        mesh,
        morph,
        from: proxy === undefined ? from : null,
        blend: proxy === undefined ? blend : 1,
      });
    }
    return {
      now: input.now,
      draws,
      held: [
        ...new Set([
          ...selection.draw,
          ...selection.split,
          ...this.commits.keep,
        ]),
      ],
      want: fit.want,
      split: [...selection.split],
      active: this.commits.active,
      step: fit.step,
    };
  }
}

/**
 * The data tiles' frame as a companion task: the host (`DataTileHost`) sends the camera and the
 * tiles come in and gone, and draws what comes back.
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
