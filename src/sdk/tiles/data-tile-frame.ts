import { Frustum, Matrix4, Vector3, WebGLCoordinateSystem } from 'three';
import {
  DATA_TILE_CELLS,
  dataTileBytes,
  dataTileMeshLocator,
  type DataTile,
} from '../geometries/data-tile';
import type { Globe } from '../projection/globe';
import { geoTileLayout, type GeoTileView } from './geo-tile-globe';
import { geoTileNeighbour, geoTileNeighbours } from './geo-tile-keys';
import { selectQuadtreeTiles, type QuadtreeSelection } from './quadtree';
import { fitTileBudget } from './tile-budget';
import { TileCommits } from './tile-commits';
import { tileAddress, tileDepth, tileParent } from './tile-keys';
import { TileStreamer, type TileWant } from './tile-streamer';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

/** How a {@link DataTileFrame} chooses, swaps and loads. */
export type DataTileFrameOptions = {
  /** loads a tile (`buildDataTile`, on a worker): null where there is none */
  load: (key: number) => Promise<DataTile | null>;
  /**
   * bytes the tiles held and asked for may take together (a tile not in yet: the mean of those
   * in), and the streamer holds, the least recently used let go past it. Default 128 MB
   */
  budget?: number;
  /** the most a mesh's error may show at its nearest point, pixels. Default 2 */
  pixelError?: number;
  /** ms a swap blends over. Default 300 */
  transition?: number;
  /** the deepest tile. Default 20 */
  maxDepth?: number;
};

/** The camera, for one frame. */
export type DataTileFrameView = {
  /** ms, as `performance.now()`: the swaps' clock */
  now: number;
  globe: Globe;
  /** the camera's position, in the world */
  eye: Vector3;
  /** its projection times its inverse world matrix */
  view: Matrix4;
  /** pixels a unit spans at distance 1 (`pixelsPerUnit(camera, height)(1)`) */
  perUnit: number;
  /** tiles wholly farther than this are left out */
  seen: number;
};

/** A tile drawn this frame ({@link DataTileFrame.frame}). */
export type DataTileDraw = {
  key: number;
  /** the tile whose mesh is drawn over `key`'s square: its own, or (a merge's) the one it merges into */
  data: number;
  /** which of its meshes */
  mesh: number;
  /** distances over which the vertices its mesh adds blend toward the mesh before's surface (the tile's `coarser`); none: [Infinity, Infinity] */
  morph: [number, number];
  /** what its vertices start from (`startHeights`), and how far they have come: 1 its own */
  from: number | null;
  blend: number;
  /** per side (bit 0 west, 1 east, 2 north, 3 south) a tile a level coarser drawn across: its points between that tile's snap onto its edge */
  snap: number;
};

const ERROR_STEPS = [1, 1.5, 2.25, 3.375];
const DATA_TILE_BUDGET = 128 * 1024 * 1024;
// Bytes a tile is taken to hold before any is in.
const DATA_TILE_GUESS = 64 * 1024;

/**
 * The prototype's frame (documents/tiles-redesign.md, "The design"), on the main thread: the
 * data tiles chosen by their error, a tile holding all the data never split, neighbours within
 * a level; swapped a region at a time once settled (`TileCommits`), each vertex of a swap starting
 * from the surface it replaces; each tile drawn with the coarsest of its meshes within
 * `pixelError` at its nearest point. Free of React; the loading is the caller's.
 */
export class DataTileFrame {
  readonly streamer: TileStreamer<DataTile>;
  private readonly commits: TileCommits;
  private readonly pixelError: number;
  private readonly maxDepth: number;
  private readonly budget: number;
  private split: ReadonlySet<number> = new Set();
  private readonly geoView: GeoTileView;
  private readonly layout: ReturnType<typeof geoTileLayout>;
  private readonly meshOf = new Map<number, number>();
  /** per tile swapped from, the mesh it was last drawn with, located */
  private readonly locators = new Map<
    number,
    { mesh: number; at: (x: number, y: number) => number }
  >();
  /** per tile blending, its start heights, and what they were read for */
  private readonly starts = new Map<
    number,
    { name: string; heights: Float32Array }
  >();
  /** the last choice */
  chosen: QuadtreeSelection | null = null;
  /** what it holds in: the tiles chosen (drawn and split) and those its swaps keep */
  held: number[] = [];

  constructor(globe: Globe, options: DataTileFrameOptions) {
    this.pixelError = options.pixelError ?? 2;
    this.maxDepth = options.maxDepth ?? 20;
    this.budget = options.budget ?? DATA_TILE_BUDGET;
    this.commits = new TileCommits(options.transition ?? 300);
    this.geoView = {
      globe,
      eye: new Vector3(),
      eyeAt: { latitude: 0, longitude: 0 },
      altitude: 0,
      frustum: new Frustum(),
      seen: 0,
      level: 0,
      floor: 0,
    };
    this.layout = geoTileLayout(this.geoView);
    this.streamer = new TileStreamer<DataTile>(
      {
        load: options.load,
        bytes: dataTileBytes,
      },
      {
        budget: this.budget,
        onEvict: key => {
          this.meshOf.delete(key);
          this.locators.delete(key);
          this.starts.delete(key);
        },
      },
    );
  }

  /** The tiles chosen, swapped and drawn this frame. */
  frame(view: DataTileFrameView): DataTileDraw[] {
    const { geoView, layout, streamer } = this;
    geoView.globe = view.globe;
    geoView.eye.copy(view.eye);
    view.globe.geographic(view.eye, geoView.eyeAt);
    geoView.altitude = view.globe.altitude(view.eye);
    geoView.seen = view.seen;
    geoView.frustum.setFromProjectionMatrix(view.view, WebGLCoordinateSystem);
    const perUnit = (distance: number) =>
      view.perUnit / Math.max(distance, 1e-6);

    // A tile holding all the data there is never splits: its error is drawn by its meshes.
    const info = (key: number) => {
      const tile = streamer.get(key);
      if (!tile) return undefined;
      return {
        error: tile.final ? 0 : tile.error,
        minY: tile.min,
        maxY: tile.max,
        leaf: tile.final,
      };
    };
    const choose = (pixelError: number) =>
      selectQuadtreeTiles({
        eye: [0, geoView.altitude, 0],
        reach: view.seen,
        pixelsPerUnit: perUnit,
        pixelError,
        maxDepth: this.maxDepth,
        info,
        split: this.split,
        layout,
        balance: geoTileNeighbours,
      });
    // A tile not in yet: as large as those in are, on average.
    const { resident, bytes } = streamer.stats;
    const typical = resident > 0 ? bytes / resident : DATA_TILE_GUESS;
    const fit = fitTileBudget({
      capacity: this.budget,
      size: key => {
        const tile = streamer.get(key);
        return tile ? dataTileBytes(tile) : typical;
      },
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

    const shown = this.commits.update(selection, view.now, {
      isIn: key => streamer.get(key) !== undefined,
      neighbours: geoTileNeighbours,
    });
    this.held = [
      ...new Set([...selection.draw, ...selection.split, ...this.commits.keep]),
    ];
    streamer.update(this.held, fit.want);

    // Each drawn: its mesh by its distance, its sides snapped where a tile a level coarser is drawn.
    const drawn = new Set<number>();
    for (const { key } of shown) drawn.add(key);
    const draws: DataTileDraw[] = [];
    for (const { key, proxy, from, blend } of shown) {
      const data = proxy ?? key;
      const tile = streamer.get(data);
      if (!tile) continue;
      const distance = layout.distance(key, tile.min, tile.max);
      const allowed = this.pixelError / perUnit(distance);
      let mesh = tile.meshes.findIndex(m => m.error <= allowed);
      if (mesh < 0) mesh = tile.meshes.length - 1;
      this.meshOf.set(data, mesh);
      // Where the next coarser mesh is allowed, and a little nearer: the blend toward it.
      const morph: [number, number] =
        mesh > 0
          ? [
              (0.7 * tile.meshes[mesh - 1].error * view.perUnit) /
                this.pixelError,
              (tile.meshes[mesh - 1].error * view.perUnit) / this.pixelError,
            ]
          : [Infinity, Infinity];
      let snap = 0;
      if (proxy === undefined && tileDepth(key) > 0) {
        const sides: [number, number][] = [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ];
        sides.forEach(([columns, rows], bit) => {
          const across = geoTileNeighbour(key, columns, rows);
          if (
            across !== null &&
            !drawn.has(across) &&
            drawn.has(tileParent(across))
          )
            snap |= 1 << bit;
        });
      }
      draws.push({
        key,
        data,
        mesh,
        morph,
        from: proxy === undefined ? from : null,
        blend: proxy === undefined ? blend : 1,
        snap,
      });
    }
    // What the swaps under way start from: the rest let go.
    const sources = new Set<number>();
    const blending = new Set<number>();
    for (const draw of draws)
      if (draw.from !== null && draw.blend < 1) {
        sources.add(draw.from);
        blending.add(draw.key);
      }
    for (const key of this.locators.keys())
      if (!sources.has(key)) this.locators.delete(key);
    for (const key of this.starts.keys())
      if (!blending.has(key)) this.starts.delete(key);
    return draws;
  }

  /**
   * Where a draw's vertices start (`from`'s surface under each, as it was last drawn): what a
   * swap blends from, a merge toward. Read once a swap, exact (`dataTileMeshLocator`). Null
   * where it has no `from`, or that tile is gone.
   */
  startHeights(draw: DataTileDraw): Float32Array | null {
    if (draw.from === null) return null;
    const tile = this.streamer.get(draw.data);
    const source = this.streamer.get(draw.from);
    if (!tile || !source) return null;
    const [depth, column, row] = tileAddress(draw.key);
    const [fromDepth, fromColumn, fromRow] = tileAddress(draw.from);
    const levels = depth - fromDepth;
    // A swap's source covers it (an ancestor) or lies under it (a merge's target is its own key's ancestor too).
    if (levels < 0) return null;
    const fromMesh = Math.min(
      this.meshOf.get(draw.from) ?? 0,
      source.meshes.length - 1,
    );
    const name = `${draw.data}:${draw.mesh}:${draw.from}:${fromMesh}`;
    const known = this.starts.get(draw.key);
    if (known?.name === name) return known.heights;
    let locator = this.locators.get(draw.from);
    if (locator?.mesh !== fromMesh) {
      locator = {
        mesh: fromMesh,
        at: dataTileMeshLocator(source, source.meshes[fromMesh].triangles),
      };
      this.locators.set(draw.from, locator);
    }
    // Its grid in the source's: `scale` of its cells to one of the source's.
    const scale = 2 ** levels;
    const ox = (column - fromColumn * scale) * DATA_TILE_CELLS;
    const oy = (row - fromRow * scale) * DATA_TILE_CELLS;
    const { coords } = tile;
    const heights = new Float32Array(tile.meshes[draw.mesh].count);
    for (let i = 0; i < heights.length; i++)
      heights[i] = locator.at(
        (ox + coords[2 * i]) / scale,
        (oy + coords[2 * i + 1]) / scale,
      );
    this.starts.set(draw.key, { name, heights });
    return heights;
  }

  /** a swap under way, or a region waiting: call {@link frame} every frame while it is */
  get active(): boolean {
    return this.commits.active;
  }
}
