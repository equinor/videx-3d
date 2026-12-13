// A `World`'s tiles: its stores and selections, run in phases (documents/tiles.md, "The World's
// tiles"). Internal: how a host would add a source of its own is open (tiles-redesign.md, "Open").

import { TILE_BUDGET, type TileStoreLike } from './tile-store';

/**
 * A frame's phases, in order: `select`, where selections choose what their views want and draw
 * and publish it; `read`, where what reads a store or a selection does (the relief's drawing, the
 * ground maps), after every selection. The stores flush last: what every user holds and wants,
 * merged.
 */
export type TilePhase = 'select' | 'read';

/** What the {@link TileRegistry} knows of a selection. */
export type TileSelectionLike = {
  readonly store: TileStoreLike;
  /** counts the changes to what it draws */
  readonly version: number;
};

/** A store {@link TileRegistry.shareStore} hands out: let go of with its last user. */
export type SharedTileStore = TileStoreLike & { dispose(): void };

/**
 * The tiles of a `World` (documents/tiles-redesign.md, "Tiles as a service"): its stores and
 * selections by name (`relief`, `relief/main`; stores shared by what their tiles are made from,
 * `field:…`), what runs in each phase of a frame, and the budget all stores share. {@link frame}
 * runs once a frame: every `select`, every `read`, then each store flushed with the room the
 * others leave it. `S` is what each phase is handed (the frame's state).
 */
export class TileRegistry<S = void> {
  /** counts the stores and selections added and gone */
  version = 0;
  private budget: number;
  private readonly stores = new Map<string, TileStoreLike>();
  private readonly selections = new Map<string, TileSelectionLike>();
  private readonly phases: Record<TilePhase, Set<(state: S) => void>> = {
    select: new Set(),
    read: new Set(),
  };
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

  /** Run `fn` in `phase` each frame, after those added before it. Returns the release. */
  on(phase: TilePhase, fn: (state: S) => void): () => void {
    this.phases[phase].add(fn);
    return () => this.phases[phase].delete(fn);
  }

  /** Told whenever a store or a selection is added or gone. Returns the release. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** One frame: every `select`, every `read`, then the stores flushed. */
  frame(state: S) {
    for (const fn of this.phases.select) fn(state);
    for (const fn of this.phases.read) fn(state);
    this.flush();
  }

  /**
   * Each store flushed in turn, its room what the budget leaves after the others' tiles as they
   * hold them then: a store over its room lets go of its own least recently used, and the next
   * is measured after.
   */
  flush() {
    const stores = [...new Set(this.stores.values())];
    for (const store of stores) {
      let others = 0;
      for (const other of stores)
        if (other !== store) others += other.heldBytes;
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
}
