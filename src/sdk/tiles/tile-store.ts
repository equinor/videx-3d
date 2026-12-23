// One source's tiles, whoever reads them (documents/working/tiles.md, "The store"). Internal.

import { GEO_TILE_ROOTS, geoTileKeyAt, geoTileRegion } from './geo-tile-keys';
import { tileChildren, tileDepth, tileParent } from './tile-keys';
import { TileStreamer, type TileWant } from './tile-streamer';

/**
 * What the tiles of all stores may hold together by default, bytes, their base levels not
 * counted: room for the relief and the layers beside it.
 */
export const TILE_BUDGET = 512 * 1024 * 1024;

/** The deepest tile a store looks for an answer in by default. */
export const TILE_STORE_MAX_DEPTH = 20;

/**
 * The lane a map's selection (`TopDownTileSelection`) wants its tiles in: below the main view's
 * (lane 0), loading {@link TILE_MAP_LANE_LOADS} at a time of its own, so the main view never
 * waits behind it for more than a load.
 */
export const TILE_MAP_LANE = 1;
/** Loads at a time in {@link TILE_MAP_LANE}, by default. */
export const TILE_MAP_LANE_LOADS = 1;

// Ahead of anything else wanted: the base level loads first, coarsest first, and at each depth
// the nearest the focus first.
const BASE_PRIORITY = 1e12;
// Between depths, more than any angle (degrees) between two places.
const BASE_DEPTH_STEP = 1e3;
const DEG = Math.PI / 180;

/** Degrees: west, south, east and north. */
export type TileExtent = [number, number, number, number];

/**
 * What a {@link TileStore}'s tiles hold and how they are made: any kind of data, elevation
 * or none.
 */
export type TileStoreSource<T> = {
  /** what its tiles are made from: stores of the same key hold the same tiles */
  key: string;
  /**
   * the tile, on a worker; null where there is none. With {@link parts}: holding at least
   * `parts`, built onto `have` (the tile in) where given
   */
  load(key: number, parts?: number, have?: T): Promise<T | null>;
  /** what a tile in holds, for the budget */
  bytes(tile: T): number;
  /**
   * where its tiles' parts are built as asked for (a map needs no meshes): `all` of them as
   * bits, and those a tile holds. A want without `parts` asks for all (`TileWant.parts`)
   */
  parts?: { all: number; of(tile: T): number };
  /** where it has data: no tile outside exists, and no answer is given there. Default the globe */
  extent?: TileExtent;
  /** whether anything lies over a tile inside the extent. Default everything */
  covers?(key: number): boolean;
  /**
   * the base level: the tiles over the extent to this depth, loaded first and never let go,
   * the least detail there is wherever it is asked for. None by default
   */
  baseDepth?: number;
  /** the deepest tile it gives. Default `TILE_STORE_MAX_DEPTH` */
  maxDepth?: number;
  /**
   * with elevation, the ground's height in a tile at a point (degrees), metres over the sea:
   * null in a hole. Without, the store gives no heights
   */
  heightAt?(tile: T, longitude: number, latitude: number): number | null;
};

/** What a {@link TileSlots} puts a part of a tile into: a texture array of slots. */
export type TileSlotTextures<P> = {
  /** its slot, or -1 when all are taken */
  put(part: P): number;
  release(slot: number): void;
  dispose(): void;
};

/**
 * A kind of a store's tiles on the GPU, in one renderer: each tile drawn or read keeps its slot
 * while it is used (each frame, {@link slotOf} or {@link touch}), the least recently used let go
 * when all are taken, and every slot of a tile the store lets go of freed
 * ({@link TileStore.slots}). Shared by every user in that renderer: one not drawing anew this
 * frame still touches what it draws, or another may take its slots. A slot used this frame or
 * the last is never taken: a user reading after the store's flush (at the default frame
 * priority, say) counts a frame on from one in the tiles' units.
 */
export class TileSlots<
  T,
  P,
  X extends TileSlotTextures<P> = TileSlotTextures<P>,
> {
  private readonly held = new Map<
    number,
    { key: number; slot: number; used: number }
  >();

  constructor(
    readonly textures: X,
    private readonly part: (tile: T) => P,
    private readonly clock: () => number,
  ) {}

  /** The tile's slot, put in if it has none; -1 while every slot was used this frame or the last. */
  slotOf(key: number, tile: T): number {
    const now = this.clock();
    const held = this.held.get(key);
    if (held) {
      held.used = now;
      return held.slot;
    }
    let slot = this.textures.put(this.part(tile));
    // A record let go for it, reused.
    let spare: { key: number; slot: number; used: number } | null = null;
    if (slot < 0) {
      let oldest: { key: number; slot: number; used: number } | null = null;
      for (const entry of this.held.values())
        if (entry.used < now - 1 && (!oldest || entry.used < oldest.used))
          oldest = entry;
      if (!oldest) return -1;
      this.release(oldest.key);
      spare = oldest;
      slot = this.textures.put(this.part(tile));
    }
    if (slot >= 0) {
      const record = spare ?? { key, slot, used: now };
      record.key = key;
      record.slot = slot;
      record.used = now;
      this.held.set(key, record);
    }
    return slot;
  }

  /** The tiles' slots kept this frame, as {@link slotOf} keeps them, without putting any in. */
  touch(keys: Iterable<number>) {
    const now = this.clock();
    if (Array.isArray(keys)) {
      for (let i = 0; i < keys.length; i++) {
        const held = this.held.get(keys[i]);
        if (held) held.used = now;
      }
      return;
    }
    for (const key of keys) {
      const held = this.held.get(key);
      if (held) held.used = now;
    }
  }

  /** The tile's slot freed, if it has one. */
  release(key: number) {
    const held = this.held.get(key);
    if (!held) return;
    this.textures.release(held.slot);
    this.held.delete(key);
  }

  dispose() {
    this.held.clear();
    this.textures.dispose();
  }
}

/** What the {@link TileRegistry} needs of a store, whatever its tiles. */
export type TileStoreLike = {
  readonly key: string;
  /** bytes its tiles in hold, its base level not counted */
  readonly heldBytes: number;
  setRoom(bytes: number): void;
  flush(): void;
};

// Whether a geographic tile overlaps an extent.
function overlaps(key: number, [w, s, e, n]: TileExtent): boolean {
  const [west, north, span] = geoTileRegion(key);
  return west < e && west + span > w && north > s && north - span < n;
}

// Degrees between two places (latitude, longitude in degrees).
function angleBetween(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const s1 = Math.sin(((lat2 - lat1) * DEG) / 2);
  const s2 = Math.sin(((lon2 - lon1) * DEG) / 2);
  const h = s1 * s1 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * s2 * s2;
  return (2 * Math.asin(Math.min(Math.sqrt(h), 1))) / DEG;
}

/**
 * One source's tiles, whoever reads them (documents/working/tiles-redesign.md, "Tiles as a service"):
 * the tiles in and their cache (`TileStreamer`), the base level first and for good, what each
 * user (a selection, a reader) keeps in and wants loaded, merged once a frame ({@link flush}),
 * the tiles' parts on the GPU per renderer ({@link slots}), and the answers about the data:
 * where it has none — outside its extent, in a hole, before its base level is in — null, never a
 * default.
 */
export class TileStore<T> implements TileStoreLike {
  readonly source: TileStoreSource<T>;
  readonly streamer: TileStreamer<T>;
  /** the base level's depth, -1 for none */
  readonly baseDepth: number;
  /** every tile of the base level, coarsest first */
  readonly baseKeys: readonly number[];
  /** counts the tiles come in and let go */
  version = 0;
  /** counts its flushes: a frame, for what its users hold */
  frame = 0;
  private room: number;
  private baseBytes = 0;
  private readonly baseSet: ReadonlySet<number>;
  private readonly baseSettled = new Set<number>();
  private readonly uses = new Map<
    object,
    { held: readonly number[]; want: readonly TileWant[] }
  >();
  private readonly listeners = new Set<(key: number, tile: T | null) => void>();
  private readonly slotSets = new Map<
    object,
    Map<string, TileSlots<T, unknown, TileSlotTextures<unknown>>>
  >();
  private readonly focusAt = { latitude: 0, longitude: 0 };
  private readonly maxDepth: number;
  // Per tile, how many tiles in lie under it: where an answer stops looking finer.
  private readonly under = new Map<number, number>();
  // The depth the last answer came from: where the next starts, as points asked for in a row
  // (along a pipeline, over a grid) mostly lie under the same tiles.
  private answerDepth = 0;
  // The last answer's tile, while the tiles in hold (`version`), for answers down to `depth`:
  // where none lies under it (or it is that deep) — `final` — a point in it is answered from it
  // again without looking (nodes along a pipeline, a grid, mostly ask the same tile in a row).
  private readonly lastAnswer = {
    version: -1,
    depth: -1,
    key: -1,
    at: -1,
    tile: undefined as T | undefined,
    final: false,
  };
  private disposed = false;
  // A flush's lists and the base level's wants, kept: nothing made a frame.
  private readonly flushHeld: number[] = [];
  private readonly flushWants: TileWant[] = [];
  private readonly baseWants: TileWant[];
  private readonly baseCentres: Float64Array;

  constructor(
    source: TileStoreSource<T>,
    options: {
      /** bytes its tiles may hold, its base level not counted. Default `TILE_BUDGET` */
      room?: number;
      /** loads at a time, per lane. Default 4 */
      concurrency?: number;
      /** loads at a time in lanes of their own count. Default {@link TILE_MAP_LANE}'s {@link TILE_MAP_LANE_LOADS} */
      laneConcurrency?: Readonly<Record<number, number>>;
    } = {},
  ) {
    this.source = source;
    this.room = options.room ?? TILE_BUDGET;
    this.maxDepth = source.maxDepth ?? TILE_STORE_MAX_DEPTH;
    this.baseDepth = source.baseDepth ?? -1;
    const base: number[] = [];
    let level = GEO_TILE_ROOTS.filter(key => this.has(key));
    for (let depth = 0; depth <= this.baseDepth; depth++) {
      base.push(...level);
      level = level.flatMap(key => tileChildren(key)).filter(k => this.has(k));
    }
    this.baseKeys = base;
    this.baseSet = new Set(base);
    // Each base tile's want, its priority set at each flush, and its middle (latitude, longitude).
    this.baseWants = base.map(key => ({ key, priority: 0 }));
    this.baseCentres = new Float64Array(2 * base.length);
    base.forEach((key, b) => {
      const [west, north, span] = geoTileRegion(key);
      this.baseCentres[2 * b] = north - span / 2;
      this.baseCentres[2 * b + 1] = west + span / 2;
    });
    const settled = (key: number) => () => {
      this.baseSettled.add(key);
    };
    this.streamer = new TileStreamer<T>(
      {
        load: (key, parts, have) => {
          const loading = source.parts
            ? source.load(key, parts, have)
            : source.load(key);
          if (this.baseSet.has(key)) loading.then(settled(key), settled(key));
          return loading;
        },
        bytes: tile => source.bytes(tile),
        parts: source.parts,
      },
      {
        budget: this.room,
        concurrency: options.concurrency,
        laneConcurrency: options.laneConcurrency ?? {
          [TILE_MAP_LANE]: TILE_MAP_LANE_LOADS,
        },
        keepDepth: this.baseDepth,
        onLoad: (key, tile, previous) => {
          if (this.baseSet.has(key))
            this.baseBytes +=
              source.bytes(tile) - (previous ? source.bytes(previous) : 0);
          if (!previous) this.countUnder(key, 1);
          this.version++;
          for (const listener of this.listeners) listener(key, tile);
        },
        onEvict: key => {
          this.countUnder(key, -1);
          for (const kinds of this.slotSets.values())
            for (const slots of kinds.values()) slots.release(key);
          this.version++;
          this.lastAnswer.tile = undefined;
          this.lastAnswer.final = false;
          for (const listener of this.listeners) listener(key, null);
        },
      },
    );
  }

  get key(): string {
    return this.source.key;
  }

  /** whether every tile of the base level has come back (with a tile or none) */
  get baseReady(): boolean {
    return this.baseSettled.size >= this.baseKeys.length;
  }

  /** how many of the base level's tiles have come back */
  get baseSettledCount(): number {
    return this.baseSettled.size;
  }

  /** bytes its tiles in hold, its base level not counted */
  get heldBytes(): number {
    return this.streamer.stats.bytes - this.baseBytes;
  }

  /** bytes its tiles may hold now, its base level not counted (`setRoom`) */
  get roomBytes(): number {
    return this.room;
  }

  /** Whether the tile can exist: no deeper than its deepest, over its extent, and covered. */
  has(key: number): boolean {
    const { extent, covers } = this.source;
    if (tileDepth(key) > this.maxDepth) return false;
    if (extent && !overlaps(key, extent)) return false;
    return covers ? covers(key) : true;
  }

  /** The tile, if it is in. */
  get(key: number): T | undefined {
    return this.streamer.get(key);
  }

  /** Told of each tile come in, and (with null) each let go. Returns the release. */
  onChange(listener: (key: number, tile: T | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Where the base level loads nearest first (degrees): the main view's camera, say. */
  focus(latitude: number, longitude: number) {
    this.focusAt.latitude = latitude;
    this.focusAt.longitude = longitude;
  }

  /**
   * What `user` keeps in (its tiles marked used at each flush) and wants loaded, the most
   * wanted first: replaced at each call, merged with every other user's at the next flush.
   */
  use(user: object, held: readonly number[], want: readonly TileWant[]) {
    const known = this.uses.get(user);
    if (known) {
      known.held = held;
      known.want = want;
    } else this.uses.set(user, { held, want });
  }

  /** `user` keeps and wants nothing any more. */
  release(user: object) {
    this.uses.delete(user);
  }

  /** Bytes its tiles may hold from the next flush, its base level not counted. */
  setRoom(bytes: number) {
    this.room = bytes;
  }

  /** Loads at a time per lane from the next flush (`TileStreamer.setConcurrency`): a map's lane keeps its own. */
  setConcurrency(loads: number) {
    this.streamer.setConcurrency(loads);
  }

  /**
   * Once a frame, after its users have said what they use (`TileRegistry.frame` calls it):
   * their tiles marked used, the base level wanted first and then what they want, loads
   * started, and the least recently used let go over the room.
   */
  flush() {
    if (this.disposed) return;
    this.frame++;
    const held = this.flushHeld;
    const wants = this.flushWants;
    held.length = 0;
    wants.length = 0;
    const { focusAt } = this;
    // The base level first, whoever wants what: lanes of their own (a map's) wait until every
    // tile of it has been asked for; the main lane waits behind it by priority.
    let baseAsked = true;
    const baseKeys = this.baseKeys;
    for (let b = 0; b < baseKeys.length; b++) {
      const key = baseKeys[b];
      if (this.streamer.get(key)) continue;
      if (
        !this.baseSettled.has(key) &&
        this.streamer.pending(key) !== 'loading'
      )
        baseAsked = false;
      const want = this.baseWants[b];
      want.priority =
        BASE_PRIORITY -
        tileDepth(key) * BASE_DEPTH_STEP -
        angleBetween(
          focusAt.latitude,
          focusAt.longitude,
          this.baseCentres[2 * b],
          this.baseCentres[2 * b + 1],
        );
      wants.push(want);
    }
    for (const use of this.uses.values()) {
      for (let i = 0; i < use.held.length; i++) held.push(use.held[i]);
      for (let i = 0; i < use.want.length; i++) {
        const want = use.want[i];
        if (baseAsked || !want.lane) wants.push(want);
      }
    }
    this.streamer.setBudget(this.room + this.baseBytes);
    this.streamer.update(held, wants);
  }

  /**
   * The ground's height at a point (degrees), metres over the sea, from the finest tile in
   * there (the **data** answer); null outside the extent, in a hole, where no tile is in, or
   * without elevation.
   */
  heightAt(longitude: number, latitude: number): number | null {
    return this.answer(longitude, latitude, this.maxDepth);
  }

  /**
   * The ground's height at a point from the base level alone (the **base** answer): never
   * changes once the base level is in. Null as {@link heightAt}, and without a base level.
   */
  baseHeightAt(longitude: number, latitude: number): number | null {
    return this.answer(longitude, latitude, this.baseDepth);
  }

  /**
   * A kind of its tiles on the GPU in a renderer (`owner`), made by `create` the first time it
   * is asked for there: the same for every user in that renderer, so a tile is put in once.
   * `part` is what of a tile goes in.
   */
  slots<P, X extends TileSlotTextures<P>>(
    owner: object,
    kind: string,
    create: () => X,
    part: (tile: T) => P,
  ): TileSlots<T, P, X> {
    let kinds = this.slotSets.get(owner);
    if (!kinds) {
      kinds = new Map();
      this.slotSets.set(owner, kinds);
    }
    let slots = kinds.get(kind) as TileSlots<T, P, X> | undefined;
    if (!slots) {
      slots = new TileSlots(create(), part, () => this.frame);
      kinds.set(
        kind,
        slots as unknown as TileSlots<T, unknown, TileSlotTextures<unknown>>,
      );
    }
    return slots;
  }

  /**
   * Let go of `owner`'s slots on the GPU (a renderer disposed, or a map's slots grown), every
   * kind or `kind` alone: their textures disposed, and asked for anew next time.
   */
  releaseSlots(owner: object, kind?: string) {
    const kinds = this.slotSets.get(owner);
    if (!kinds) return;
    for (const [name, slots] of kinds) {
      if (kind !== undefined && name !== kind) continue;
      slots.dispose();
      kinds.delete(name);
    }
    if (kinds.size === 0) this.slotSets.delete(owner);
  }

  /** Let go of every tile and slot; loads still out are dropped when they come back. */
  dispose() {
    this.disposed = true;
    this.uses.clear();
    this.streamer.dispose();
    for (const kinds of this.slotSets.values())
      for (const slots of kinds.values()) slots.dispose();
    this.slotSets.clear();
    this.listeners.clear();
  }

  // The finest tile in at a point down from `depth`: its height there. Looked for from the last
  // answer's depth: finer while tiles in lie under the one there, else coarser — exact however
  // the tiles in are spread, a lookup or two for a point near the last.
  private answer(
    longitude: number,
    latitude: number,
    depth: number,
  ): number | null {
    const { heightAt, extent } = this.source;
    if (!heightAt || depth < 0) return null;
    if (extent) {
      const [w, s, e, n] = extent;
      if (longitude < w || longitude > e || latitude < s || latitude > n)
        return null;
    }
    const { streamer, under } = this;
    const last = this.lastAnswer;
    if (
      last.final &&
      last.version === this.version &&
      last.depth === depth &&
      geoTileKeyAt(last.at, longitude, latitude) === last.key
    )
      return heightAt(last.tile!, longitude, latitude);
    const start = Math.min(this.answerDepth, depth);
    let found: T | undefined;
    let foundAt = -1;
    let foundKey = -1;
    for (let d = start; ; d++) {
      const key = geoTileKeyAt(d, longitude, latitude);
      const tile = streamer.get(key);
      if (tile) {
        found = tile;
        foundAt = d;
        foundKey = key;
      }
      if (d >= depth || !under.has(key)) break;
    }
    // None there nor under it: the finest above it.
    for (let d = start - 1; !found && d >= 0; d--) {
      foundKey = geoTileKeyAt(d, longitude, latitude);
      found = streamer.get(foundKey);
      foundAt = d;
    }
    if (!found) return null;
    this.answerDepth = foundAt;
    last.version = this.version;
    last.depth = depth;
    last.key = foundKey;
    last.at = foundAt;
    last.tile = found;
    last.final = foundAt >= depth || !under.has(foundKey);
    return heightAt(found, longitude, latitude);
  }

  // A tile come in (1) or let go (-1): counted under each of its ancestors.
  private countUnder(key: number, by: 1 | -1) {
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      const count = (this.under.get(at) ?? 0) + by;
      if (count > 0) this.under.set(at, count);
      else this.under.delete(at);
    }
  }
}
