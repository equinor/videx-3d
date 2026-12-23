// What the data tiles draw, chosen on the main thread from the tiles in (documents/working/tiles.md,
// "Choosing"). Internal.

import { Frustum, Matrix4, Vector3, WebGLCoordinateSystem } from 'three';
import { Globe } from '../projection/globe';
import {
  DATA_TILE_ERROR_STEPS,
  DATA_TILE_GROUND_PIXEL_ERROR,
  dataTileCellPixels,
  dataTileChoiceRules,
  dataTileGroundsFiner,
  dataTileQuadtreeInfo,
  type DataTileChoiceRules,
  type DataTileInfo,
} from './data-tile-frame';
import {
  geoTileLayout,
  geoTileSquareInto,
  type GeoTileView,
} from './geo-tile-globe';
import {
  QuadtreeScratch,
  selectQuadtreeTiles,
  type QuadtreeSelection,
} from './quadtree';
import { tileDepth, tileParent } from './tile-keys';
import { frustumPastFar } from '../utils/depth-buffer';

/** A square drawn ({@link DataTileDrawing}). */
export type DataTileDraw = {
  key: number;
  /** the tile whose mesh is drawn over `key`'s square: its own, or (a fill) the deepest ancestor in */
  data: number;
  /** which of its meshes */
  mesh: number;
  /** distances over which the vertices its mesh adds blend toward the mesh before's surface (the tile's `coarser`); none (a fill, or its coarsest mesh): [Infinity, Infinity] */
  morph: [number, number];
  /**
   * what its vertices start from (`DataTileSelection.startHeights`): the coarser tile drawn over its
   * square before it came in, and the mesh it was drawn with there; and how far they have come,
   * 1 its own. Its shading is its own at once
   */
  from: number | null;
  fromMesh: number;
  blend: number;
};

/** The camera, for {@link DataTileDrawing.choose}: its own view, which what is drawn covers. */
export type DataTileDrawView = {
  /** ms, as `performance.now()`: the swaps' clock */
  now: number;
  globe: Globe;
  /** the camera's position, in the world */
  eye: Vector3;
  /** its projection times its inverse world matrix, and whether its depth is reversed */
  view: Matrix4;
  reversedDepth: boolean;
  /** pixels a unit spans at distance 1 (`pixelsPerUnit(camera, height)(1)`) */
  perUnit: number;
  /** tiles wholly farther than this are left out */
  seen: number;
  /**
   * An overview past the camera's far plane (`far`, metres), drawn from the same choice: the far
   * plane left out of the culling, so the squares are chosen out to `seen`; those whose nearest
   * point lies past `far` are not drawn, and those reaching past `from` (metres, at most `far`)
   * listed for the overview ({@link DataTileDrawing.overview}); both by `slack` metres more (default
   * 0), so a square the eye brings across either before the next choice is on both sides. None:
   * chosen inside the far plane
   */
  overview?: { far: number; from: number; slack?: number };
};

/** A square chosen for an overview past the far plane ({@link DataTileDrawing.overview}). */
export type DataTileOverviewSquare = {
  key: number;
  /** the tile it is drawn from: its own, or (a fill) the deepest ancestor in */
  data: number;
};

/**
 * Ms a data tile's swap moves its vertices over by default: its shading is its own at once, so
 * only the geometry's step is softened, and readers of the drawn ground see it move briefly.
 */
export const DATA_TILE_TRANSITION = 150;

/** How a {@link DataTileDrawing} chooses and swaps. */
export type DataTileDrawOptions = DataTileChoiceRules & {
  /** ms a swap's vertices move over, from the coarser surface to their own. Default `DATA_TILE_TRANSITION` */
  transition?: number;
};

// A square drawn: from which tile and mesh, and the swap it began with (`since`, `from`).
type Shown = {
  data: number;
  mesh: number;
  since: number;
  from: number | null;
  fromMesh: number;
};

const drawnFromSources = new Set<number>();
const scratchSquare: [number, number, number] = [0, 0, 0];

/** How many tiles a choice draws from: its own, and the ancestors its fills are drawn from. */
export function dataTilesDrawnFrom(selection: QuadtreeSelection): number {
  const sources = drawnFromSources;
  sources.clear();
  for (const { source } of selection.fills) sources.add(source);
  const count = selection.draw.length + sources.size;
  sources.clear();
  return count;
}

/**
 * Why the drawing's choice splits a tile in or not, as it last chose ({@link DataTileDrawing.judge}):
 * the numbers `selectQuadtreeTiles` judges it by, before the margin a tile split last time keeps.
 */
export type DataTileVerdict = {
  /** metres from the eye to its nearest point, and the pixels a metre spans there */
  distance: number;
  pixelsPerMetre: number;
  /** the step it was chosen at (`DataTileDrawing.step`), and whether it touches the ground handed out */
  step: number;
  onGround: boolean;
  /** its finest mesh's error on screen, pixels, and the most allowed: `pixelError` at the step, the ground's half pixel there */
  errorPixels: number;
  errorLimit: number;
  /** its cells on screen, pixels, and the most allowed (`cellPixels` at the step): a final tile's never split it */
  cellPixels: number;
  cellLimit: number;
  final: boolean;
  /** the deepest tile chosen: never split */
  deepest: boolean;
  /** whether these split it, and whether the last choice split it (the margin kept) */
  splits: boolean;
  splitLast: boolean;
  /** the most its mesh may lie off the data where it is drawn as its own square, metres: the coarsest mesh within it is drawn */
  meshAllowed: number;
};

/**
 * What the data tiles draw (documents/working/tiles-redesign.md, "The design"), on the main thread, from
 * the tiles in: each square the view chooses (as `DataTileFrame` chooses what to load, by the
 * same rules) drawn from the finest tile in over it — its own, or the deepest ancestor in (a
 * fill) — so nothing is drawn coarser than the tiles in allow, and nothing waits on a worker. A
 * tile is drawn as soon as it is in: its square's vertices move from the coarser surface drawn
 * there before to their own over `transition` (a geomorph); its shading is its own at once, so
 * its coast never sweeps between two tiles' (2026-12-08). A merge, a fill and new ground are
 * drawn as they are at once.
 */
export class DataTileDrawing {
  private rules: Required<DataTileChoiceRules>;
  private transition: number;
  private split: ReadonlySet<number> = new Set();
  private shown = new Map<number, Shown>();
  // Kept from one choice to the next: the map `shown` is filled into anew (two, swapped); the
  // draws' lists and records, two of each used in turn, so the last choice's stand while the
  // next is made (`DataTileSelection` tells them apart); and what the quadtree chooses in.
  private shownSpare = new Map<number, Shown>();
  private readonly drawLists: [DataTileDraw[], DataTileDraw[]] = [[], []];
  private readonly drawPools: [DataTileDraw[], DataTileDraw[]] = [[], []];
  private drawTurn = 0;
  private readonly quadtree = new QuadtreeScratch();
  // The last view's pixels a unit spans at distance 1, and the ground handed out: what `judge` reads.
  private perUnit = 1;
  private grounds: readonly [number, number, number, number][] | undefined;
  private readonly geoView: GeoTileView;
  private readonly layout: ReturnType<typeof geoTileLayout>;
  /** what was last drawn: its records written over two choices later */
  draws: DataTileDraw[] = [];
  /** what was last chosen for the overview past the far plane (`DataTileDrawView.overview`): none without one */
  overview: DataTileOverviewSquare[] = [];
  /** the step it was last chosen at: 0 as asked, each further one coarser, to fit the slots (`DataTileChoiceRules.slots`) */
  step = 0;

  constructor(options: DataTileDrawOptions = {}) {
    this.rules = dataTileChoiceRules(options);
    this.transition = options.transition ?? DATA_TILE_TRANSITION;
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

  /** The rules and the swaps' time from now on: choose again for them to show. */
  configure(options: DataTileDrawOptions) {
    this.rules = dataTileChoiceRules(options);
    this.transition = options.transition ?? DATA_TILE_TRANSITION;
  }

  /** the most tiles it draws from (`DataTileChoiceRules.slots`): Infinity without a limit */
  get slots(): number {
    return this.rules.slots;
  }

  /** whether a swap is under way: {@link advance} each frame */
  get active(): boolean {
    const draws = this.draws;
    for (let i = 0; i < draws.length; i++)
      if (draws[i].from !== null) return true;
    return false;
  }

  /**
   * What to draw for `view`, from the tiles in (`tile`): the squares chosen, each from the
   * finest tile in over it, with its mesh by its distance, and the swaps begun or under way;
   * chosen a step coarser while they would draw from more tiles than `slots` ({@link step}).
   * Over `grounds` (`geoTileSquare`'s coordinates: where ground is handed out) the tiles and
   * meshes are chosen to `DATA_TILE_GROUND_PIXEL_ERROR`, and a square touching one is drawn as
   * its mesh is, at once: no blend toward the coarser mesh, no swap. What is handed out there is
   * then what is drawn. With `view.overview`, chosen past the far plane too, the squares there
   * listed in {@link overview} rather than drawn.
   */
  choose(
    view: DataTileDrawView,
    tile: (key: number) => DataTileInfo | undefined,
    grounds?: readonly [number, number, number, number][],
  ): DataTileDraw[] {
    const { geoView, layout, rules } = this;
    const pastFar = view.overview;
    this.perUnit = view.perUnit;
    this.grounds = grounds;
    geoView.globe = view.globe;
    geoView.eye.copy(view.eye);
    view.globe.geographic(geoView.eye, geoView.eyeAt);
    geoView.altitude = view.globe.altitude(geoView.eye);
    geoView.seen = view.seen;
    geoView.frustum.setFromProjectionMatrix(
      view.view,
      WebGLCoordinateSystem,
      view.reversedDepth,
    );
    if (pastFar) frustumPastFar(geoView.frustum);
    const perUnit = (distance: number) =>
      view.perUnit / Math.max(distance, 1e-6);
    const finer = dataTileGroundsFiner(grounds);
    const select = (scale: number) =>
      selectQuadtreeTiles({
        eye: [0, geoView.altitude, 0],
        reach: view.seen,
        pixelsPerUnit: perUnit,
        pixelError: rules.pixelError * scale,
        cellPixels: dataTileCellPixels(rules, scale),
        maxDepth: rules.maxDepth,
        info: key => {
          const known = tile(key);
          return known ? dataTileQuadtreeInfo(known) : undefined;
        },
        split: this.split,
        layout,
        // Over the ground handed out, the meshes to half a pixel.
        finer,
        // A split tile's children in view not in yet: their squares drawn from it.
        fill: true,
        scratch: this.quadtree,
      });
    // A step coarser while it would draw from more tiles than the slots hold: drawn coarser
    // rather than with holes.
    const last = DATA_TILE_ERROR_STEPS.length - 1;
    let step = 0;
    let selection = select(DATA_TILE_ERROR_STEPS[0]);
    while (step < last && dataTilesDrawnFrom(selection) > rules.slots)
      selection = select(DATA_TILE_ERROR_STEPS[++step]);
    this.step = step;
    this.split = selection.split;

    const before = this.shown;
    const shown = this.shownSpare;
    shown.clear();
    const now = view.now;
    // What a square was drawn from before: its own entry, else the square drawn over it.
    const drawnOver = (key: number): Shown | null => {
      for (let at = key; ; at = tileParent(at)) {
        const entry = before.get(at);
        if (entry) return entry;
        if (tileDepth(at) === 0) return null;
      }
    };
    const turn = (this.drawTurn ^= 1);
    const draws = this.drawLists[turn];
    const pool = this.drawPools[turn];
    draws.length = 0;
    const overview: DataTileOverviewSquare[] = [];
    const place = (key: number, data: number) => {
      const known = tile(data);
      if (!known) return;
      const distance = layout.distance(key, known.min, known.max);
      // Past the far plane: the overview's where it reaches past where that starts, a mesh
      // drawn only where its nearest point lies inside the far plane (both, across it), each by
      // the slack more: the eye moves on before the next choice, and the tiles and the overview
      // each leave the other its side per pixel, so a square on both sides draws no more.
      if (pastFar) {
        const slack = pastFar.slack ?? 0;
        if (distance + 2 * layout.width(key) > pastFar.from - slack)
          overview.push({ key, data });
        if (distance >= pastFar.far + slack) return;
      }
      const was = before.get(key);
      const over = was ?? drawnOver(key);
      const fixed = this.onGround(key);
      // Its mesh by its distance: the coarsest within `pixelError` (on the ground handed out,
      // half a pixel).
      const allowed =
        (fixed ? DATA_TILE_GROUND_PIXEL_ERROR : rules.pixelError) /
        perUnit(distance);
      const { errors } = known;
      let mesh = errors.length - 1;
      for (let m = 0; m < errors.length; m++)
        if (errors[m] <= allowed) {
          mesh = m;
          break;
        }
      let entry: Shown;
      if (was && was.data === data) entry = was;
      else if (
        !fixed &&
        data === key &&
        over !== null &&
        over.data !== data &&
        tileDepth(over.data) < tileDepth(data) &&
        tile(over.data)
      )
        // Its own tile in, over coarser ground: its vertices start from that ground, as drawn.
        entry = {
          data,
          mesh,
          since: now,
          from: over.data,
          fromMesh: over.mesh,
        };
      else entry = { data, mesh, since: -Infinity, from: null, fromMesh: 0 };
      entry.mesh = mesh;
      // On the ground handed out, a swap under way ends at once.
      if (fixed) entry.from = null;
      shown.set(key, entry);
      // Where the next coarser mesh is allowed, and a little nearer: the blend toward it. None
      // for a fill: it is drawn cut to its square (`dataTileMeshClip`), its mesh as it is; nor on
      // the ground handed out.
      const coarser = mesh > 0 ? errors[mesh - 1] : 0;
      const draw = (pool[draws.length] ??= {
        key: 0,
        data: 0,
        mesh: 0,
        morph: [Infinity, Infinity],
        from: null,
        fromMesh: 0,
        blend: 1,
      });
      draw.key = key;
      draw.data = data;
      draw.mesh = mesh;
      if (mesh > 0 && data === key && !fixed) {
        draw.morph[0] = (0.7 * coarser * view.perUnit) / rules.pixelError;
        draw.morph[1] = (coarser * view.perUnit) / rules.pixelError;
      } else {
        draw.morph[0] = Infinity;
        draw.morph[1] = Infinity;
      }
      draw.from = entry.from;
      draw.fromMesh = entry.fromMesh;
      draw.blend = 1;
      draws.push(draw);
    };
    for (const key of selection.draw) place(key, key);
    for (const { key, source } of selection.fills) place(key, source);
    this.shownSpare = before;
    this.shown = shown;
    this.draws = draws;
    this.overview = overview;
    this.advance(now);
    return draws;
  }

  /**
   * Why the last choice splits `tile` (in, at `key`) or not ({@link DataTileVerdict}): as
   * `selectQuadtreeTiles` judges it, by its finest mesh's error and its cells on screen at its
   * nearest point, at the step taken and over the ground handed out, before the margin a tile
   * split last time keeps. For a tile's account (Alt+click on a `GeoRelief` with `debug`).
   */
  judge(key: number, tile: DataTileInfo): DataTileVerdict {
    const { layout, rules } = this;
    const scale = DATA_TILE_ERROR_STEPS[this.step];
    const distance = layout.distance(key, tile.min, tile.max);
    const pixelsPerMetre = this.perUnit / Math.max(distance, 1e-6);
    const onGround = this.onGround(key);
    const errorPixels = dataTileQuadtreeInfo(tile).error * pixelsPerMetre;
    const errorLimit = onGround
      ? Math.min(rules.pixelError * scale, DATA_TILE_GROUND_PIXEL_ERROR)
      : rules.pixelError * scale;
    const cellPixels = tile.cell * pixelsPerMetre;
    const cellLimit = dataTileCellPixels(rules, scale).pixels;
    const deepest = tileDepth(key) >= rules.maxDepth;
    return {
      distance,
      pixelsPerMetre,
      step: this.step,
      onGround,
      errorPixels,
      errorLimit,
      cellPixels,
      cellLimit,
      final: tile.final,
      deepest,
      splits:
        !deepest &&
        (errorPixels > errorLimit || (!tile.final && cellPixels > cellLimit)),
      splitLast: this.split.has(key),
      meshAllowed:
        (onGround ? DATA_TILE_GROUND_PIXEL_ERROR : rules.pixelError) /
        pixelsPerMetre,
    };
  }

  // Whether a square touches the ground handed out, as last chosen.
  private onGround(key: number): boolean {
    const grounds = this.grounds;
    if (!grounds || grounds.length === 0) return false;
    const [x, z, size] = geoTileSquareInto(key, scratchSquare);
    for (let g = 0; g < grounds.length; g++) {
      const [a0, b0, a1, b1] = grounds[g];
      if (x < a1 && z < b1 && x + size > a0 && z + size > b0) return true;
    }
    return false;
  }

  /** The swaps' blends at `now`, without choosing again: whether any moved. */
  advance(now: number): boolean {
    let moved = false;
    for (const draw of this.draws) {
      if (draw.from === null) continue;
      const entry = this.shown.get(draw.key)!;
      const t =
        this.transition > 0
          ? Math.min(Math.max((now - entry.since) / this.transition, 0), 1)
          : 1;
      draw.blend = t;
      if (t >= 1) {
        draw.from = null;
        entry.from = null;
      }
      moved = true;
    }
    return moved;
  }
}
