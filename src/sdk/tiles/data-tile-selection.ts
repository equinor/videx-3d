// The camera's selection of the relief's data tiles (documents/working/tiles.md, "Choosing"). Internal.

import { Vector2, Vector3 } from 'three';
import {
  DATA_TILE_CELLS,
  DATA_TILE_MESHES,
  dataTileBytes,
  dataTileDrop,
  dataTileMeshLocator,
  dataTileMeshTriangles,
  type DataTile,
  type DataTileTriangleAt,
} from '../geometries/data-tile';
import type { Globe } from '../projection/globe';
import {
  DataTileDrawing,
  type DataTileDraw,
  type DataTileDrawOptions,
  type DataTileDrawView,
  type DataTileOverviewSquare,
} from './data-tile-draws';
import type {
  DataTileFrameInput,
  DataTileFrameOutput,
  DataTileInfo,
} from './data-tile-frame';
import { geoTileOffsets } from './geo-tile-globe';
import { geoTileKeyAt, geoTileRegion } from './geo-tile-keys';
import { tileAncestorsInto } from './tile-cover';
import { tileColumn, tileDepth, tileRow } from './tile-keys';
import type { TileStore } from './tile-store';
import type { TileWant } from './tile-streamer';

/** The data tiles' base level: every tile to depth 3 (170 tiles, some 25 MB, cells of some 20 km). */
export const DATA_TILE_BASE_DEPTH = 3;

/**
 * Where a point lies on what a selection draws ({@link DataTileSelection.locate}): the square
 * drawn over it, the tile and mesh drawn there, the triangle over the point (the tile's
 * vertices), and the point's weights in it on the tile's grid (in degrees: on the globe the
 * flat triangle drawn is a little stretched against it; `DataTileSelection.drawnAt` meets it
 * exactly).
 */
export type DataTileDrawnPoint = {
  square: number;
  data: number;
  mesh: number;
  a: number;
  b: number;
  c: number;
  wa: number;
  wb: number;
  wc: number;
};

/**
 * The drawn ground's height at a point, metres over the sea ({@link DataTileSelection.drawnAt}):
 * where a swap starts it (`from`), where it ends (`to`: the mesh, each vertex blended toward the
 * coarser mesh by its distance, as drawn at rest), and as drawn now (`current`). Without a swap,
 * all three alike.
 */
export type DataTileDrawnHeights = {
  from: number;
  to: number;
  current: number;
};

/**
 * A tile's place on the globe, as the relief's vertex shader takes it (`geoTileOffsets`): its
 * west and east edges' longitude, and its north, middle and south latitude, from the disc's
 * centre (radians); for the globe's `version`.
 */
export type DataTilePlace = {
  lon: Float32Array;
  chi: Float32Array;
  version: number;
};

const scratchTriangle = {} as DataTileTriangleAt;
const NO_WANTS: readonly TileWant[] = [];

/**
 * {@link DataTileSelection.locateOn}'s point on square `draw`, from what it looks up: the mesh's
 * triangles of the tile drawn there (`DataTileSelection.triangleAt`) and that tile's region
 * (`geoTileRegion`: west, north, span) — looked up once for points in a row on one square.
 */
export function dataTileLocateIn(
  draw: DataTileDraw,
  triangles: ReturnType<typeof dataTileMeshTriangles>,
  west: number,
  north: number,
  span: number,
  longitude: number,
  latitude: number,
  target?: DataTileDrawnPoint,
): DataTileDrawnPoint | null {
  let east = longitude - west;
  if (east < 0) east += 360;
  const x = (east / span) * DATA_TILE_CELLS;
  const y = ((north - latitude) / span) * DATA_TILE_CELLS;
  const found = triangles(x, y, scratchTriangle);
  if (!found) return null;
  const out = target ?? ({} as DataTileDrawnPoint);
  out.square = draw.key;
  out.data = draw.data;
  out.mesh = draw.mesh;
  out.a = found.a;
  out.b = found.b;
  out.c = found.c;
  out.wa = found.wa;
  out.wb = found.wb;
  out.wc = found.wc;
  return out;
}
const scratchPoint = {} as DataTileDrawnPoint;
const scratchAt = new Vector2();
const scratchWorld = new Vector3();
const scratchUp = new Vector3();
const scratchU = new Vector3();
const scratchV = new Vector3();
const scratchNormal = new Vector3();
const vertexOffsets = [new Vector2(), new Vector2(), new Vector2()];
const corners = [new Vector3(), new Vector3(), new Vector3()];
const toHeights = [0, 0, 0];
const fromHeights = [0, 0, 0];
const nowHeights = [0, 0, 0];

/** What choosing reads of a data tile in. */
export function dataTileInfo(tile: DataTile): DataTileInfo {
  return {
    key: tile.key,
    final: tile.final,
    cell: tile.cell,
    min: tile.min,
    max: tile.max,
    bytes: dataTileBytes(tile),
    errors: tile.meshes.map(m => m.error),
  };
}

// Whether two lists of draws draw the same, in order: `true` exactly; `'drawn'` the same squares,
// tiles, meshes, morphs and swaps, only the swaps' blends moved on; false otherwise.
function sameDraws(
  a: readonly DataTileDraw[],
  b: readonly DataTileDraw[],
): boolean | 'drawn' {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  let blends = true;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.key !== y.key ||
      x.data !== y.data ||
      x.mesh !== y.mesh ||
      x.morph[0] !== y.morph[0] ||
      x.morph[1] !== y.morph[1] ||
      x.from !== y.from ||
      x.fromMesh !== y.fromMesh
    )
      return false;
    if (x.blend !== y.blend) blends = false;
  }
  return blends ? true : 'drawn';
}

/**
 * A view's selection over a store of data tiles (documents/working/tiles-redesign.md, "Tiles as a
 * service"): what the view wants loaded, as the frame on the companion answers it
 * (`DataTileFrame`, fed by {@link input} and {@link take}), and what it draws from the tiles in
 * (`DataTileDrawing`, {@link choose} and {@link advance}), with where a swap's vertices start
 * ({@link startHeights}). What it holds — the answer's tiles, those drawn and those swaps start
 * from — and wants are told its store each time they change ({@link TileStore.use}). What it
 * draws is published as {@link draws}, {@link version} counting each choice and
 * {@link blendVersion} each move of its swaps.
 */
export class DataTileSelection {
  readonly drawing: DataTileDrawing;
  /** the last answer taken: what to keep in and load */
  loading: DataTileFrameOutput | null = null;
  /** counts the changes to what it draws: each new choice */
  version = 0;
  /** counts the moves of its swaps' blends between choices (`advance`): only the draws' `blend` and `from` changed */
  blendVersion = 0;
  /** counts the changes to the squares drawn, the tile or the mesh drawn over each: what lies on them is found again then */
  keysVersion = 0;
  // The squares drawn, by key, and every strict ancestor of them: where a point is looked for.
  private squares = new Map<number, DataTileDraw>();
  private squaresSpare = new Map<number, DataTileDraw>();
  private readonly squareAncestors = new Set<number>();
  // Per tile in, its meshes' triangles located, and where it lies on the globe.
  private readonly triangles = new Map<
    number,
    Map<number, ReturnType<typeof dataTileMeshTriangles>>
  >();
  private readonly places = new Map<number, DataTilePlace>();
  // Per tile in, what choosing it reads; and the tiles come and gone the frame was not told of.
  private readonly infos = new Map<number, DataTileInfo>();
  private readonly tilesIn = new Map<number, DataTileInfo>();
  private readonly tilesOut = new Set<number>();
  private sentGlobe = -1;
  private sentGeneration = -1;
  // The squares pinned (`pin`), and whether the frame was told of them.
  private pinned: [number, number, number, number][] = [];
  private pinsSent = true;
  // Where ground is handed out (`setGrounds`), and whether the frame was told of it.
  private grounds: [number, number, number, number][] = [];
  private groundsSent = true;
  /** counts the changes to where ground is handed out ({@link setGrounds}): what is drawn is chosen again */
  groundsVersion = 0;
  private readonly eyeAt = { latitude: 0, longitude: 0 };
  // What is drawn: the tiles drawn from and those swaps start from, kept in; the list kept from
  // the time before (filled anew, swapped), the sources and swaps of `drawn`, and what the store
  // is told it holds (`use`).
  private drawnKeys: number[] = [];
  private drawnSpare: number[] = [];
  private readonly drawnSources = new Set<number>();
  private readonly drawnSwapping = new Set<number>();
  private readonly usedKeys: number[] = [];
  /** per tile swapped from, its mesh located */
  private readonly locators = new Map<
    number,
    {
      mesh: number;
      at: (x: number, y: number) => number;
      drop: (x: number, y: number) => number;
    }
  >();
  /** per square swapping, its start heights, and what they were read for: the tile, the one it swaps from, and that one's mesh */
  private readonly starts = new Map<
    number,
    { data: number; from: number; fromMesh: number; heights: Float32Array }
  >();
  private readonly unsubscribe: () => void;

  constructor(
    readonly store: TileStore<DataTile>,
    options: DataTileDrawOptions = {},
  ) {
    this.drawing = new DataTileDrawing(options);
    for (const key of store.streamer.keys()) this.tileIn(key, store.get(key)!);
    this.unsubscribe = store.onChange((key, tile) => {
      if (tile) {
        this.tileIn(key, tile);
        return;
      }
      this.infos.delete(key);
      this.tilesIn.delete(key);
      this.tilesOut.add(key);
      this.locators.delete(key);
      this.triangles.delete(key);
      this.places.delete(key);
    });
  }

  /** The rules and the swaps' time from now on: choose again for them to show. */
  configure(options: DataTileDrawOptions) {
    this.drawing.configure(options);
  }

  /** what it draws now */
  get draws(): readonly DataTileDraw[] {
    return this.drawing.draws;
  }

  /** what it chose for an overview past the far plane (`DataTileDrawView.overview`): none without one */
  get overview(): readonly DataTileOverviewSquare[] {
    return this.drawing.overview;
  }

  /** whether a swap is under way: {@link advance} each frame */
  get active(): boolean {
    return this.drawing.active;
  }

  /** whether tiles came or went, or the pins or the grounds changed, that the frame has not been told of */
  get pending(): boolean {
    return (
      this.tilesIn.size > 0 ||
      this.tilesOut.size > 0 ||
      !this.pinsSent ||
      !this.groundsSent
    );
  }

  /**
   * Hold the tiles under `squares` (`geoTileSquare`'s coordinates) in down to the final ones,
   * whatever the view, and want those missing first (`DataTileFrameInput.pinned`): from the
   * frame's next run, which a change makes due. The same array again changes nothing.
   */
  pin(squares: [number, number, number, number][]) {
    if (squares === this.pinned) return;
    this.pinned = squares;
    this.pinsSent = false;
  }

  /**
   * Where ground is handed out (`geoTileSquare`'s coordinates; a stage's occupants'): chosen
   * there to half a pixel, loaded (`DataTileFrameInput.grounds`) and drawn, each square touching
   * one drawn as its mesh is, at once (`DataTileDrawing.choose`). A change makes the frame due
   * and counts in {@link groundsVersion}; the same array again changes nothing.
   */
  setGrounds(squares: [number, number, number, number][]) {
    if (squares === this.grounds) return;
    this.grounds = squares;
    this.groundsSent = false;
    this.groundsVersion++;
  }

  /** What choosing a tile in reads; undefined while it is not in. */
  info(key: number): DataTileInfo | undefined {
    return this.infos.get(key);
  }

  /**
   * The frame's next input: the view chosen for, the room the store has, and the tiles come
   * in and gone since the last. With a new `generation` (the companion's state made anew), the
   * globe and every tile in again. The store's base level loads nearest this view's eye first.
   */
  input(view: DataTileDrawView, generation = 0): DataTileFrameInput {
    const fresh = generation !== this.sentGeneration;
    if (fresh) {
      this.sentGeneration = generation;
      this.sentGlobe = -1;
      this.tilesOut.clear();
      for (const [key, info] of this.infos) this.tilesIn.set(key, info);
    }
    view.globe.geographic(view.eye, this.eyeAt);
    this.store.focus(this.eyeAt.latitude, this.eyeAt.longitude);
    const globe =
      view.globe.version !== this.sentGlobe ? view.globe.state() : undefined;
    this.sentGlobe = view.globe.version;
    const input: DataTileFrameInput = {
      now: view.now,
      globe,
      eye: [view.eye.x, view.eye.y, view.eye.z],
      view: view.view.toArray(),
      reversedDepth: view.reversedDepth,
      perUnit: view.perUnit,
      seen: view.seen,
      pastFar: view.overview !== undefined,
      keptDepth: this.store.streamer.keptDepth,
      budget: this.store.roomBytes,
      pinned: this.pinned.length > 0 ? this.pinned : undefined,
      grounds: this.grounds.length > 0 ? this.grounds : undefined,
      tilesIn: [...this.tilesIn.values()],
      tilesOut: [...this.tilesOut],
    };
    this.tilesIn.clear();
    this.tilesOut.clear();
    this.pinsSent = true;
    this.groundsSent = true;
    return input;
  }

  /** Take an answer: what it holds kept in, what it wants loaded. */
  take(output: DataTileFrameOutput) {
    this.loading = output;
    this.use();
  }

  /**
   * What to draw for `view`, from the tiles in: each square chosen from the finest tile in over
   * it, its mesh by its distance, and the swaps begun or under way (`DataTileDrawing.choose`).
   * Counted in {@link version} only where what is drawn changed: chosen again the same — most
   * choices while the camera moves — at most its swaps' blends moved on ({@link blendVersion}).
   */
  choose(view: DataTileDrawView): readonly DataTileDraw[] {
    const before = this.drawing.draws;
    const draws = this.drawing.choose(
      view,
      key => this.infos.get(key),
      this.grounds,
    );
    this.drawn(draws);
    this.noteSquares(draws);
    const same = sameDraws(before, draws);
    if (same === 'drawn') this.blendVersion++;
    else if (!same) this.version++;
    return draws;
  }

  /** The swaps' blends at `now`, without choosing again: whether any moved. Counted in {@link blendVersion}, not {@link version}: what is drawn is the same, only its blends moved on. */
  advance(now: number): boolean {
    const moved = this.drawing.advance(now);
    if (moved) {
      this.drawn(this.drawing.draws);
      this.blendVersion++;
    }
    return moved;
  }

  /**
   * Where a square's vertices start a swap from: `from`'s surface under each, as it was drawn
   * there (`fromMesh`). Read once a swap, exact (`dataTileMeshLocator`), for every vertex of the
   * tile, so a change of its mesh meanwhile reads the same. Null for a fill, where it has no
   * `from`, or that tile is gone.
   */
  startHeights(draw: DataTileDraw): Float32Array | null {
    if (draw.from === null || draw.data !== draw.key) return null;
    const tile = this.store.get(draw.data);
    const source = this.store.get(draw.from);
    if (!tile || !source) return null;
    const depth = tileDepth(draw.key);
    const levels = depth - tileDepth(draw.from);
    // A swap's source covers it: an ancestor.
    if (levels <= 0) return null;
    const fromMesh = Math.min(draw.fromMesh, source.meshes.length - 1);
    const known = this.starts.get(draw.key);
    if (
      known &&
      known.data === draw.data &&
      known.from === draw.from &&
      known.fromMesh === fromMesh
    )
      return known.heights;
    let locator = this.locators.get(draw.from);
    if (locator?.mesh !== fromMesh) {
      // Its surface as drawn: flat between its vertices less the sphere's drop (`dataTileDrop`).
      const drop = dataTileDrop(draw.from);
      const { coords: at } = source;
      const flat = source.heights.map(
        (h, i) => h - drop(at[2 * i], at[2 * i + 1]),
      );
      locator = {
        mesh: fromMesh,
        at: dataTileMeshLocator(
          { coords: at, heights: flat },
          source.meshes[fromMesh].triangles,
        ),
        drop,
      };
      this.locators.set(draw.from, locator);
    }
    // Its grid in the source's: `scale` of its cells to one of the source's.
    const scale = 2 ** levels;
    const ox =
      (tileColumn(draw.key) - tileColumn(draw.from) * scale) * DATA_TILE_CELLS;
    const oy =
      (tileRow(draw.key) - tileRow(draw.from) * scale) * DATA_TILE_CELLS;
    const { coords } = tile;
    const heights = new Float32Array(tile.heights.length);
    for (let i = 0; i < heights.length; i++) {
      const x = (ox + coords[2 * i]) / scale;
      const y = (oy + coords[2 * i + 1]) / scale;
      heights[i] = locator.at(x, y) + locator.drop(x, y);
    }
    this.starts.set(draw.key, {
      data: draw.data,
      from: draw.from,
      fromMesh,
      heights,
    });
    return heights;
  }

  /** The square drawn over a point (degrees), or null where none is. */
  drawOver(longitude: number, latitude: number): DataTileDraw | null {
    for (let depth = 0; depth <= 30; depth++) {
      const key = geoTileKeyAt(depth, longitude, latitude);
      const draw = this.squares.get(key);
      if (draw) return draw;
      if (!this.squareAncestors.has(key)) return null;
    }
    return null;
  }

  /** The square drawn with `key`, or null. */
  square(key: number): DataTileDraw | null {
    return this.squares.get(key) ?? null;
  }

  /** the squares drawn, by key: read, never kept (a new choice fills it anew) */
  get squaresByKey(): ReadonlyMap<number, DataTileDraw> {
    return this.squares;
  }

  /** every strict ancestor of the squares drawn ({@link aboveSquares}): read, never kept */
  get squaresAbove(): ReadonlySet<number> {
    return this.squareAncestors;
  }

  /** Whether tile `key` lies over squares drawn (an ancestor of one): a point in it may lie on one below. */
  aboveSquares(key: number): boolean {
    return this.squareAncestors.has(key);
  }

  /**
   * Where a point (degrees) lies on what is drawn: its square, the tile and mesh drawn there,
   * the triangle over it and its weights there on the tile's grid ({@link DataTileDrawnPoint});
   * null where nothing is drawn. Into `target` where given.
   */
  locate(
    longitude: number,
    latitude: number,
    target?: DataTileDrawnPoint,
  ): DataTileDrawnPoint | null {
    const draw = this.drawOver(longitude, latitude);
    return draw ? this.locateOn(draw, longitude, latitude, target) : null;
  }

  /** {@link locate} on square `draw`, known to be drawn over the point. */
  locateOn(
    draw: DataTileDraw,
    longitude: number,
    latitude: number,
    target?: DataTileDrawnPoint,
  ): DataTileDrawnPoint | null {
    const tile = this.store.get(draw.data);
    if (!tile) return null;
    const [west, north, span] = geoTileRegion(draw.data);
    return dataTileLocateIn(
      draw,
      this.triangleAt(tile, draw.mesh),
      west,
      north,
      span,
      longitude,
      latitude,
      target,
    );
  }

  /**
   * The drawn ground's height at a point (degrees) on the CPU: `from`, `to` and `current`
   * ({@link DataTileDrawnHeights}), where the point's vertical meets the flat triangle drawn over
   * it, its vertices placed as the relief's vertex shader (data-tile-mesh-vertex.glsl) places
   * them — each blended toward the coarser mesh by its distance from `eye`, and from where a
   * swap starts it, but on the tile's border its own height always — curve and all; null where
   * nothing is drawn. Into `target` where given.
   */
  drawnAt(
    longitude: number,
    latitude: number,
    eye: Vector3,
    globe: Globe,
    target = {} as DataTileDrawnHeights,
  ): DataTileDrawnHeights | null {
    const point = this.locate(longitude, latitude, scratchPoint);
    if (!point) return null;
    const draw = this.squares.get(point.square)!;
    const tile = this.store.get(point.data)!;
    const { heights, coarser, coords, meshes, border } = tile;
    // The vertices from `added` on blend toward the coarser mesh (none for the coarsest).
    const added = point.mesh > 0 ? meshes[point.mesh - 1].count : Infinity;
    const [near, far] = draw.morph;
    const morphs = far > near;
    const starts =
      draw.from !== null && draw.blend < 1 ? this.startHeights(draw) : null;
    const place = this.placeOf(point.data, globe);
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? point.a : k === 1 ? point.b : point.c;
      const at = dataTileVertexOffset(
        place,
        coords[2 * v] / DATA_TILE_CELLS,
        coords[2 * v + 1] / DATA_TILE_CELLS,
        vertexOffsets[k],
      );
      const own = heights[v];
      // The border does not move (a fill's square's neither: it neither morphs nor swaps).
      const moves = border[v] === 0;
      let to = own;
      if (morphs && moves && v >= added) {
        const distance = globe.sphereAt(at, own, scratchWorld).distanceTo(eye);
        to = own + (coarser[v] - own) * smoothstep(near, far, distance);
      }
      toHeights[k] = to;
      fromHeights[k] = starts && moves ? starts[v] : to;
    }
    globe.sphereOffset(latitude, longitude, scratchAt);
    const to = drawnPlane(globe, toHeights, scratchAt);
    target.from = target.to = target.current = to;
    if (!starts) return target;
    for (let k = 0; k < 3; k++)
      nowHeights[k] =
        fromHeights[k] + (toHeights[k] - fromHeights[k]) * draw.blend;
    target.from = drawnPlane(globe, fromHeights, scratchAt);
    target.current = drawnPlane(globe, nowHeights, scratchAt);
    return target;
  }
  /** Where a tile lies on the globe as it is, as the relief's vertex shader takes it. */
  placeOf(key: number, globe: Globe): DataTilePlace {
    let place = this.places.get(key);
    if (!place || place.version !== globe.version) {
      place = {
        lon: new Float32Array(2),
        chi: new Float32Array(3),
        version: globe.version,
      };
      geoTileOffsets(globe, key, place.lon, 0, place.chi, 0);
      this.places.set(key, place);
    }
    return place;
  }

  /** A tile's mesh's triangles, located (`dataTileMeshTriangles`): kept while the tile is in. */
  triangleAt(
    tile: DataTile,
    mesh: number,
  ): ReturnType<typeof dataTileMeshTriangles> {
    let meshes = this.triangles.get(tile.key);
    if (!meshes) {
      meshes = new Map();
      this.triangles.set(tile.key, meshes);
    }
    let at = meshes.get(mesh);
    if (!at) {
      at = dataTileMeshTriangles(tile.coords, tile.meshes[mesh].triangles);
      meshes.set(mesh, at);
    }
    return at;
  }

  /** Keep and want nothing more of the store. */
  dispose() {
    this.unsubscribe();
    this.store.release(this);
  }

  // A tile in, for the choice: once it has its meshes (a map's tiles come in with their relief
  // alone, and are drawn here once meshed).
  private tileIn(key: number, tile: DataTile) {
    if (!(tile.parts & DATA_TILE_MESHES)) return;
    const info = dataTileInfo(tile);
    this.infos.set(key, info);
    this.tilesOut.delete(key);
    this.tilesIn.set(key, info);
  }

  // The squares drawn, by key, for what is found on them; counted where any square, or the
  // tile or mesh drawn over one, changed.
  private noteSquares(draws: readonly DataTileDraw[]) {
    const was = this.squares;
    let same = draws.length === was.size;
    // Filled into the map kept from the choice before last: two kept, swapped each choice.
    const squares = this.squaresSpare;
    squares.clear();
    for (const draw of draws) {
      squares.set(draw.key, draw);
      if (!same) continue;
      const before = was.get(draw.key);
      same = !!before && before.data === draw.data && before.mesh === draw.mesh;
    }
    this.squaresSpare = was;
    this.squares = squares;
    if (same) return;
    tileAncestorsInto(squares.keys(), this.squareAncestors);
    this.keysVersion++;
  }

  // What is drawn now: the tiles drawn from and those its swaps start from kept in, whatever the
  // frame last answered; what the swaps no longer start from let go.
  private drawn(draws: readonly DataTileDraw[]) {
    const keys = this.drawnSpare;
    keys.length = 0;
    const { drawnSources: sources, drawnSwapping: swapping } = this;
    sources.clear();
    swapping.clear();
    for (const draw of draws) {
      keys.push(draw.data);
      if (draw.from === null) continue;
      keys.push(draw.from);
      sources.add(draw.from);
      swapping.add(draw.key);
    }
    for (const key of this.locators.keys())
      if (!sources.has(key)) this.locators.delete(key);
    for (const key of this.starts.keys())
      if (!swapping.has(key)) this.starts.delete(key);
    const was = this.drawnKeys;
    let same = keys.length === was.length;
    for (let i = 0; same && i < keys.length; i++) same = keys[i] === was[i];
    if (same) return;
    this.drawnSpare = was;
    this.drawnKeys = keys;
    this.use();
  }

  // What it holds and wants, told the store: merged with the other users' at its next flush.
  // Its held list kept, refilled only here, where the store is told again.
  private use() {
    const held = this.usedKeys;
    held.length = 0;
    const loading = this.loading?.held;
    if (loading) for (let i = 0; i < loading.length; i++) held.push(loading[i]);
    const drawn = this.drawnKeys;
    for (let i = 0; i < drawn.length; i++) held.push(drawn[i]);
    this.store.use(this, held, this.loading?.want ?? NO_WANTS);
  }
}

/**
 * Where a vertex `tx`, `ty` across a tile (0…1 east and south) lies on the globe from the disc's
 * centre (Δχ, ΔΛ, radians), as the relief's vertex shader places it (geo-tile.glsl's
 * `geoTileOffset`): its latitude on the quadratic through the tile's north, middle and south;
 * float32, as the GPU holds it.
 */
export function dataTileVertexOffset(
  place: Pick<DataTilePlace, 'lon' | 'chi'>,
  tx: number,
  ty: number,
  target: Vector2,
): Vector2 {
  const [north, middle, south] = place.chi;
  const latitude =
    north * (1 - ty) * (1 - 2 * ty) +
    middle * 4 * ty * (1 - ty) +
    south * ty * (2 * ty - 1);
  return target.set(
    Math.fround(latitude),
    Math.fround(place.lon[0] + (place.lon[1] - place.lon[0]) * tx),
  );
}

// GLSL's smoothstep, its edges apart.
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return t * t * (3 - 2 * t);
}

// The height over the ground at `at` (Δχ, ΔΛ) of the flat triangle between the vertices at
// `vertexOffsets`, `heights` high: where the vertical there meets it (data-tile-drawn.glsl's
// dataTileDrawnPlane).
function drawnPlane(
  globe: Globe,
  heights: readonly number[],
  at: Vector2,
): number {
  for (let k = 0; k < 3; k++)
    globe.sphereAt(vertexOffsets[k], heights[k], corners[k]);
  const ground = globe.sphereAt(at, 0, scratchWorld);
  const up = globe.sphereAt(at, 1, scratchUp).sub(ground);
  const normal = scratchNormal.crossVectors(
    scratchU.subVectors(corners[1], corners[0]),
    scratchV.subVectors(corners[2], corners[0]),
  );
  return normal.dot(scratchU.subVectors(corners[0], ground)) / normal.dot(up);
}
