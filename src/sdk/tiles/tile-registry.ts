// A `World`'s tiles: its stores and selections, and the units that run on them each frame in the
// order of what they read (documents/working/tiles.md, "The World's tiles"). Internal: how a host would
// add a source of its own is open (tiles-redesign.md, "Open").

import { TILE_BUDGET, type TileStoreLike } from './tile-store';

/** A square a selection draws, and the tile it is drawn from: its own, or an ancestor (a fill). */
export type TileDrawnSquare = {
  key: number;
  data: number;
};

/** What the {@link TileRegistry} knows of a selection, and what another reads of it. */
export type TileSelectionLike = {
  readonly store: TileStoreLike;
  /** counts the changes to what it draws */
  readonly version: number;
  /** the squares it draws now */
  readonly draws: readonly TileDrawnSquare[];
  /** counts the changes to its squares, or to the tile drawn over one */
  readonly keysVersion: number;
  /** squares past the camera's far plane it chose for an overview, drawn flat; a new list as they change */
  readonly overview?: readonly TileDrawnSquare[];
};

/**
 * A unit of a `World`'s tiles' frame ({@link TileRegistry.addUnit}): what it publishes or does,
 * by `name` (a selection's, say: `relief/main`), and the names of what it reads, which run before
 * it. Several units may share a name: all of them run before a unit reading it.
 */
export type TileUnit<S> = {
  name: string;
  reads?: readonly string[];
  run: (state: S) => void;
};

/** A store {@link TileRegistry.shareStore} hands out: let go of with its last user. */
export type SharedTileStore = TileStoreLike & { dispose(): void };

/**
 * A selection published from what a user of a store draws, each square from its own tile (a
 * `GeoTileLayer`'s, `layer/<id>`), for others to read: {@link update} with it each frame.
 */
export class PublishedTileSelection implements TileSelectionLike {
  version = 0;
  keysVersion = 0;
  draws: readonly TileDrawnSquare[] = [];
  private blends: number[] = [];

  constructor(readonly store: TileStoreLike) {}

  /** What it draws now, with each square's blend: a new list where the squares changed, and the versions counted on. */
  update(drawn: readonly { key: number; blend: number }[]) {
    const draws = this.draws;
    let same = draws.length === drawn.length;
    for (let i = 0; same && i < drawn.length; i++)
      same = draws[i].key === drawn[i].key;
    if (!same) {
      this.draws = drawn.map(({ key }) => ({ key, data: key }));
      this.blends = drawn.map(({ blend }) => blend);
      this.keysVersion++;
      this.version++;
      return;
    }
    let changed = false;
    for (let i = 0; i < drawn.length; i++) {
      if (this.blends[i] === drawn[i].blend) continue;
      this.blends[i] = drawn[i].blend;
      changed = true;
    }
    if (changed) this.version++;
  }
}

/**
 * The tiles of a `World` (documents/working/tiles-redesign.md, "Tiles as a service"): its stores and
 * selections by name (`relief`, `relief/main`; stores shared by what their tiles are made from,
 * `field:…`), the units that run on them each frame, and the budget all stores share.
 * {@link frame} runs once a frame: every unit, each after the units it reads, then each store
 * flushed with the room the others leave it. `S` is what each unit is handed (the frame's state).
 */
export class TileRegistry<S = void> {
  /** counts the stores and selections added and gone */
  version = 0;
  private budget: number;
  private readonly stores = new Map<string, TileStoreLike>();
  private readonly selections = new Map<string, TileSelectionLike>();
  // The units in the order added; and in the order they run, found again as they come and go.
  private readonly units = new Set<TileUnit<S>>();
  private ordered: TileUnit<S>[] | null = [];
  // The stores, each once, as of `storesVersion` (flush).
  private readonly storeList: TileStoreLike[] = [];
  private storesVersion = -1;
  // The cycles warned of, by their units' names, once each.
  private readonly warned = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private readonly shared = new Map<
    string,
    { store: SharedTileStore; users: number; remove: () => void }
  >();

  /** @param budget bytes all its stores' tiles may hold together, their base levels not counted */
  constructor(budget = TILE_BUDGET) {
    this.budget = budget;
  }

  /** bytes all its stores' tiles may hold together, their base levels not counted */
  get budgetBytes(): number {
    return this.budget;
  }

  /** What all its stores may hold from the next frame. */
  setBudget(bytes: number) {
    this.budget = bytes;
  }

  /** A store under `name`; a second under the same name is ignored while the first is there. Returns the release. */
  addStore(name: string, store: TileStoreLike): () => void {
    return this.add(this.stores, 'store', name, store);
  }

  /** The store under `name`, or null. */
  store<T extends TileStoreLike = TileStoreLike>(name: string): T | null {
    return (this.stores.get(name) as T | undefined) ?? null;
  }

  /**
   * The store under `name` for one more user, made by `create` (and added, as {@link addStore})
   * if there is none: users of the same name share its tiles, so the name must say what they
   * are made from. `release` lets go of this user's share, once; with the last, the store is
   * taken out and disposed.
   */
  shareStore<T extends SharedTileStore>(
    name: string,
    create: () => T,
  ): { store: T; release: () => void } {
    let shared = this.shared.get(name);
    if (!shared) {
      const store = create();
      shared = { store, users: 0, remove: this.addStore(name, store) };
      this.shared.set(name, shared);
    }
    const held = shared;
    held.users++;
    let released = false;
    return {
      store: held.store as T,
      release: () => {
        if (released) return;
        released = true;
        if (--held.users > 0) return;
        if (this.shared.get(name) === held) this.shared.delete(name);
        held.remove();
        held.store.dispose();
      },
    };
  }

  /** A selection under `name` (`<store>/<view>`), as {@link addStore}. Returns the release. */
  addSelection(name: string, selection: TileSelectionLike): () => void {
    return this.add(this.selections, 'selection', name, selection);
  }

  /** The selection under `name`, or null. */
  selection<T extends TileSelectionLike = TileSelectionLike>(
    name: string,
  ): T | null {
    return (this.selections.get(name) as T | undefined) ?? null;
  }

  /**
   * Run `unit` each frame, after the units it reads (by their names; a name no unit has is passed
   * over) and otherwise in the order added. Units that read each other in a cycle run in the order
   * added, with a warning, once. Returns the release.
   */
  addUnit(unit: TileUnit<S>): () => void {
    this.units.add(unit);
    this.ordered = null;
    return () => {
      if (this.units.delete(unit)) this.ordered = null;
    };
  }

  /** Told whenever a store or a selection is added or gone. Returns the release. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** One frame: every unit, each after what it reads, then the stores flushed. */
  frame(state: S) {
    for (const unit of this.order()) unit.run(state);
    this.flush();
  }

  /**
   * Each store flushed in turn, its room what the budget leaves after the others' tiles as they
   * hold them then: a store over its room lets go of its own least recently used, and the next
   * is measured after.
   */
  flush() {
    // The stores, each once (one may be under two names): listed again as they come or go.
    if (this.storesVersion !== this.version) {
      this.storesVersion = this.version;
      this.storeList.length = 0;
      for (const store of new Set(this.stores.values()))
        this.storeList.push(store);
    }
    const stores = this.storeList;
    for (let s = 0; s < stores.length; s++) {
      const store = stores[s];
      let others = 0;
      for (let o = 0; o < stores.length; o++)
        if (o !== s) others += stores[o].heldBytes;
      store.setRoom(Math.max(this.budget - others, 0));
      store.flush();
    }
  }

  private add<V>(
    map: Map<string, V>,
    kind: string,
    name: string,
    value: V,
  ): () => void {
    if (map.has(name)) {
      if (map.get(name) !== value)
        console.warn(
          `TileRegistry: a second ${kind} named '${name}' is ignored while the first is there.`,
        );
      return () => {};
    }
    map.set(name, value);
    this.changed();
    return () => {
      if (map.get(name) !== value) return;
      map.delete(name);
      this.changed();
    };
  }

  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  // The units in the order they run: again only as they come or go. Of the units ready to run
  // (every unit of each name they read has run), the first added; what is left in a cycle, in
  // the order added.
  private order(): readonly TileUnit<S>[] {
    if (this.ordered) return this.ordered;
    const units = [...this.units];
    const byName = new Map<string, number>();
    for (const unit of units)
      byName.set(unit.name, (byName.get(unit.name) ?? 0) + 1);
    const pending = new Map(byName);
    const done = new Set<TileUnit<S>>();
    const ordered: TileUnit<S>[] = [];
    const ready = (unit: TileUnit<S>) =>
      (unit.reads ?? []).every(
        name => name === unit.name || !pending.get(name),
      );
    while (ordered.length < units.length) {
      const next = units.find(unit => !done.has(unit) && ready(unit));
      if (!next) break;
      done.add(next);
      ordered.push(next);
      pending.set(next.name, pending.get(next.name)! - 1);
    }
    if (ordered.length < units.length) {
      const left = units.filter(unit => !done.has(unit));
      const names = [...new Set(left.map(unit => unit.name))].sort().join(', ');
      if (!this.warned.has(names)) {
        this.warned.add(names);
        console.warn(
          `TileRegistry: units read each other in a cycle (${names}); they run in the order added.`,
        );
      }
      ordered.push(...left);
    }
    this.ordered = ordered;
    return ordered;
  }
}
