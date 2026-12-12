// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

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
import { geoTileLayout, type GeoTileView } from './geo-tile-globe';
import { selectQuadtreeTiles, type QuadtreeSelection } from './quadtree';
import { tileDepth, tileParent } from './tile-keys';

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

/** How many tiles a choice draws from: its own, and the ancestors its fills are drawn from. */
export function dataTilesDrawnFrom(selection: QuadtreeSelection): number {
  const sources = new Set<number>();
  for (const { source } of selection.fills) sources.add(source);
  return selection.draw.length + sources.size;
}

/**
 * What the data tiles draw (documents/tiles-redesign.md, "The design"), on the main thread, from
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
  private readonly geoView: GeoTileView;
  private readonly layout: ReturnType<typeof geoTileLayout>;
  /** what was last drawn */
  draws: DataTileDraw[] = [];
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

  /** whether a swap is under way: {@link advance} each frame */
  get active(): boolean {
    return this.draws.some(draw => draw.from !== null);
  }

  /**
   * What to draw for `view`, from the tiles in (`tile`): the squares chosen, each from the
   * finest tile in over it, with its mesh by its distance, and the swaps begun or under way;
   * chosen a step coarser while they would draw from more tiles than `slots` ({@link step}).
   * Over `grounds` (`geoTileSquare`'s coordinates: where ground is handed out) the tiles and
   * meshes are chosen to `DATA_TILE_GROUND_PIXEL_ERROR`, and a square touching one is drawn as
   * its mesh is, at once: no blend toward the coarser mesh, no swap. What is handed out there is
   * then what is drawn.
   */
  choose(
    view: DataTileDrawView,
    tile: (key: number) => DataTileInfo | undefined,
    grounds?: readonly [number, number, number, number][],
  ): DataTileDraw[] {
    const { geoView, layout, rules } = this;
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

    // Whether a square touches the ground handed out.
    const onGround = (key: number) => {
      if (!grounds || grounds.length === 0) return false;
      const [x, z, size] = layout.square(key);
      return grounds.some(
        ([a0, b0, a1, b1]) =>
          x < a1 && z < b1 && x + size > a0 && z + size > b0,
      );
    };

    const before = this.shown;
    const shown = new Map<number, Shown>();
    const now = view.now;
    // What a square was drawn from before: its own entry, else the square drawn over it.
    const drawnOver = (key: number): Shown | null => {
      for (let at = key; ; at = tileParent(at)) {
        const entry = before.get(at);
        if (entry) return entry;
        if (tileDepth(at) === 0) return null;
      }
    };
    const draws: DataTileDraw[] = [];
    const place = (key: number, data: number) => {
      const known = tile(data);
      if (!known) return;
      const was = before.get(key);
      const over = was ?? drawnOver(key);
      const fixed = onGround(key);
      // Its mesh by its distance: the coarsest within `pixelError` (on the ground handed out,
      // half a pixel).
      const distance = layout.distance(key, known.min, known.max);
      const allowed =
        (fixed ? DATA_TILE_GROUND_PIXEL_ERROR : rules.pixelError) /
        perUnit(distance);
      let mesh = known.errors.findIndex(error => error <= allowed);
      if (mesh < 0) mesh = known.errors.length - 1;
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
      const coarser = mesh > 0 ? known.errors[mesh - 1] : 0;
      const morph: [number, number] =
        mesh > 0 && data === key && !fixed
          ? [
              (0.7 * coarser * view.perUnit) / rules.pixelError,
              (coarser * view.perUnit) / rules.pixelError,
            ]
          : [Infinity, Infinity];
      draws.push({
        key,
        data,
        mesh,
        morph,
        from: entry.from,
        fromMesh: entry.fromMesh,
        blend: 1,
      });
    };
    for (const key of selection.draw) place(key, key);
    for (const { key, source } of selection.fills) place(key, source);
    this.shown = shown;
    this.draws = draws;
    this.advance(now);
    return draws;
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
