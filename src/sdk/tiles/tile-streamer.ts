import { tileAddress, tileChildren, tileDepth } from './tile-keys';

/**
 * Where a {@link TileStreamer}'s tiles come from.
 *
 * @group Tiles
 */
export type TileSource<T> = {
  /**
   * the tile, or null where there is none (it is not asked for again for a while). With
   * {@link parts}: holding at least `parts`, and given the tile in (`have`) when only parts it
   * lacks are wanted, to build onto
   */
  load(key: number, parts?: number, have?: T): Promise<T | null>;
  /** what a tile in holds, for the budget */
  bytes(tile: T): number;
  /**
   * a tile's parts, as bits, where they are built as asked for (`TileWant.parts`): `all` of
   * them, and those a tile holds. Without, every tile holds all there is
   */
  parts?: { all: number; of(tile: T): number };
};

/**
 * How a {@link TileStreamer} loads and keeps tiles.
 *
 * @group Tiles
 */
export type TileStreamerOptions<T> = {
  /** loads at a time, per lane (see {@link TileWant.lane}). Default 4 */
  concurrency?: number;
  /** loads at a time in a lane of its own count, by lane: one below another's, say. Default `concurrency` */
  laneConcurrency?: Readonly<Record<number, number>>;
  /** what the tiles in may hold together, in bytes. Default 48 MB */
  budget?: number;
  /** tiles no deeper than this are never let go. Default 2 */
  keepDepth?: number;
  /** updates before a tile that came back empty, or failed, is asked for again. Default 120 */
  retryAfter?: number;
  /** a tile has come in: anew, or in place of `previous` with more of its parts */
  onLoad?: (key: number, tile: T, previous?: T) => void;
  /** a tile has been let go */
  onEvict?: (key: number, tile: T) => void;
};

type Resident<T> = { tile: T; bytes: number; used: number };

/**
 * A tile wanted by a {@link TileStreamer}: the most wanted first. Each `lane` (default 0)
 * loads up to `concurrency` at a time of its own, so what one lane wants never waits behind
 * another's: a view's near tiles and its far overview, say. `parts` (bits; default all) are
 * the parts it is wanted with, where the source builds them as asked for: a tile in without
 * them is loaded again onto what it holds.
 *
 * @group Tiles
 */
export type TileWant = {
  key: number;
  priority: number;
  lane?: number;
  parts?: number;
};

/**
 * Loads the tiles wanted, the most wanted first and a few at a time, and keeps those in
 * under a budget, letting go of the least recently used first — of tiles as recently used,
 * the deepest first, and never one with a tile under it still in (a choice reaches a tile
 * only through its ancestors). Not tied to what a tile holds.
 *
 * Call {@link TileStreamer.update} once per frame with the tiles used and the tiles
 * wanted (see `selectQuadtreeTiles`).
 *
 * @group Tiles
 */
export class TileStreamer<T> {
  private readonly source: TileSource<T>;
  private concurrency: number;
  private budget: number;
  private readonly keepDepth: number;
  private readonly retryAfter: number;
  private readonly laneConcurrency: Readonly<Record<number, number>>;
  private readonly onLoad?: (key: number, tile: T, previous?: T) => void;
  private readonly onEvict?: (key: number, tile: T) => void;

  private resident = new Map<number, Resident<T>>();
  /** what is loading: the lane it was wanted in, and the parts asked for */
  private loading = new Map<number, { lane: number; parts: number }>();
  private failed = new Map<number, number>();
  private queue: TileWant[] = [];
  // Scratch kept between updates: nothing made a frame.
  private readonly busy = new Map<number, number>();
  private readonly byPriority = (a: TileWant, b: TileWant) =>
    b.priority - a.priority;
  private readonly statsOut = {
    resident: 0,
    bytes: 0,
    loading: 0,
    queued: 0,
    settled: 0,
  };
  private frame = 0;
  private held = 0;
  private settled = 0;
  private disposed = false;

  constructor(source: TileSource<T>, options: TileStreamerOptions<T> = {}) {
    this.source = source;
    this.concurrency = options.concurrency ?? 4;
    this.laneConcurrency = options.laneConcurrency ?? {};
    this.budget = options.budget ?? 48 * 1024 * 1024;
    this.keepDepth = options.keepDepth ?? 2;
    this.retryAfter = options.retryAfter ?? 120;
    this.onLoad = options.onLoad;
    this.onEvict = options.onEvict;
  }

  /** The tile, if it is in. */
  get(key: number): T | undefined {
    return this.resident.get(key)?.tile;
  }

  /** The tiles in. */
  keys(): IterableIterator<number> {
    return this.resident.keys();
  }

  /** The depth down to which tiles in are never let go (`keepDepth`). */
  get keptDepth(): number {
    return this.keepDepth;
  }

  /**
   * Whether the tile is `loading` or `queued` (wanted at the last {@link update}, its turn
   * to come); null if neither: in, back without a tile or failed, or not wanted.
   */
  pending(key: number): 'loading' | 'queued' | null {
    if (this.loading.has(key)) return 'loading';
    return this.queue.some(entry => entry.key === key) ? 'queued' : null;
  }

  /** What the tiles in may hold together, in bytes, from now on: a smaller budget lets go at the next update. */
  setBudget(bytes: number) {
    this.budget = bytes;
  }

  /**
   * Loads at a time per lane (`concurrency`; lanes with a count of their own keep it), at least
   * one, from the next update: fewer lets none of those under way go.
   */
  setConcurrency(loads: number) {
    this.concurrency = Math.max(Math.floor(loads), 1);
  }

  /**
   * What it holds and does now; `settled` counts the loads that came back since it was
   * made, with a tile, with none, or failed. The same object each time, its values set anew.
   */
  get stats(): {
    readonly resident: number;
    readonly bytes: number;
    readonly loading: number;
    readonly queued: number;
    readonly settled: number;
  } {
    const out = this.statsOut;
    out.resident = this.resident.size;
    out.bytes = this.held;
    out.loading = this.loading.size;
    out.queued = this.queue.length;
    out.settled = this.settled;
    return out;
  }

  /**
   * One frame: marks `used` — the tiles drawn, and the ones the selection went through
   * to reach them (`split`), without which it cannot reach them again — replaces what is
   * wanted with `wanted` (the most wanted first), starts loading what it can, and lets go
   * of the least recently used tiles over the budget. `wanted`'s entries are kept until the
   * next update: give new ones, or the same ones unchanged.
   */
  update(used: Iterable<number>, wanted: readonly TileWant[]) {
    if (this.disposed) return;
    this.frame++;
    for (const key of used) {
      const entry = this.resident.get(key);
      if (entry) entry.used = this.frame;
    }
    const queue = this.queue;
    queue.length = 0;
    for (let i = 0; i < wanted.length; i++) {
      const want = wanted[i];
      const { key } = want;
      const parts = this.partsOf(want);
      const resident = this.resident.get(key);
      if (resident && this.holds(resident.tile, parts)) continue;
      const loading = this.loading.get(key);
      if (loading && (loading.parts & parts) === parts) continue;
      const at = this.failed.get(key);
      if (at === undefined || this.frame - at > this.retryAfter)
        queue.push(want);
    }
    queue.sort(this.byPriority);
    this.pump();
    this.evict();
  }

  /** Let go of every tile; loads still out are dropped when they come back. */
  dispose() {
    this.disposed = true;
    for (const [key, entry] of this.resident) this.onEvict?.(key, entry.tile);
    this.resident.clear();
    this.queue = [];
    this.held = 0;
  }

  // The parts a want asks for: all there are unless it says.
  private partsOf(want: TileWant): number {
    return want.parts ?? this.source.parts?.all ?? -1;
  }

  // Whether a tile in holds `parts`.
  private holds(tile: T, parts: number): boolean {
    const of = this.source.parts;
    return !of || (of.of(tile) & parts) === parts;
  }

  private pump() {
    const busy = this.busy;
    busy.clear();
    for (const { lane } of this.loading.values())
      busy.set(lane, (busy.get(lane) ?? 0) + 1);
    let kept = 0;
    for (let at = 0; at < this.queue.length; at++) {
      const want = this.queue[at];
      const { key } = want;
      const lane = want.lane ?? 0;
      const wantedParts = this.partsOf(want);
      const resident = this.resident.get(key);
      if (resident && this.holds(resident.tile, wantedParts)) continue;
      // Loading with fewer parts: built onto once it is in.
      if (this.loading.has(key)) {
        this.queue[kept++] = want;
        continue;
      }
      if (
        (busy.get(lane) ?? 0) >=
        (this.laneConcurrency[lane] ?? this.concurrency)
      ) {
        this.queue[kept++] = want;
        continue;
      }
      busy.set(lane, (busy.get(lane) ?? 0) + 1);
      // In without the parts wanted: loaded onto what it holds.
      const have = resident?.tile;
      const parts =
        have && this.source.parts
          ? wantedParts | this.source.parts.of(have)
          : wantedParts;
      this.loading.set(key, { lane, parts });
      const loading = !this.source.parts
        ? this.source.load(key)
        : have
          ? this.source.load(key, parts, have)
          : this.source.load(key, parts);
      loading
        .then(tile => {
          if (this.loading.delete(key)) this.settled++;
          if (this.disposed) return;
          if (!tile) {
            this.failed.set(key, this.frame);
          } else {
            const bytes = this.source.bytes(tile);
            // Built onto a tile still in: in its place, as recently used.
            const was = this.resident.get(key);
            if (was) this.held -= was.bytes;
            this.resident.set(key, {
              tile,
              bytes,
              used: was ? was.used : this.frame,
            });
            this.held += bytes;
            this.failed.delete(key);
            this.onLoad?.(key, tile, was?.tile);
          }
          this.pump();
        })
        .catch(error => {
          if (this.loading.delete(key)) this.settled++;
          if (this.disposed) return;
          this.failed.set(key, this.frame);
          console.warn(`TileStreamer: tile ${tileAddress(key)} failed`, error);
          this.pump();
        });
    }
    this.queue.length = kept;
  }

  private evict() {
    if (this.held <= this.budget) return;
    const candidates: [number, Resident<T>][] = [];
    for (const item of this.resident) {
      if (item[1].used >= this.frame) continue;
      if (tileDepth(item[0]) <= this.keepDepth) continue;
      candidates.push(item);
    }
    // The least recently used first; of those as recent, the deepest. A tile with a child still
    // in stays: let go before its children, they were held but out of reach of any choice,
    // which goes down through ancestors in (2026-12-08: a region left all at once went in the
    // order it loaded, its coarsest first).
    candidates.sort(
      (a, b) => a[1].used - b[1].used || tileDepth(b[0]) - tileDepth(a[0]),
    );
    for (const [key, entry] of candidates) {
      if (this.held <= this.budget) break;
      if (tileChildren(key).some(child => this.resident.has(child))) continue;
      this.resident.delete(key);
      this.held -= entry.bytes;
      this.onEvict?.(key, entry.tile);
    }
  }
}
