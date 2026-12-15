import {
  tileChild,
  tileColumn,
  tileDepth,
  tileKey,
  tileParent,
  tileRow,
} from './tile-keys';

// ⚠️ Free of three.js.
// ⚠️ The entries are walked with `forEach`, not `for (const [key, entry] of …)`: that makes a
// pair per entry, a few hundred a loop, every frame (2026-11-19).

/**
 * A tile drawn with {@link TileTransitions}: what it shows is its source's look mixed into
 * its own by `blend` — `mix(source, own, blend)` — 1 once settled.
 *
 * @group Tiles
 */
export type TileTransitionDraw = {
  key: number;
  /**
   * the tile whose look it blends from — an ancestor, which covers it — or null, to fade in
   * from nothing (or appear, where nothing can fade in)
   */
  from: number | null;
  /** 0: the source's look, 1: its own */
  blend: number;
  /**
   * a fill (see {@link TileTransitionTiles.proxy}): the ancestor it is drawn from, all of it,
   * in its own square; `from` and `blend` then do not apply. Absent for a tile of its own
   */
  proxy?: number;
};

/**
 * What {@link TileTransitions.update} needs to know of the tiles.
 *
 * @group Tiles
 */
export type TileTransitionTiles = {
  /** whether the tile is in: it can be drawn, kept drawn as a stand-in, or sampled as a source */
  isIn: (key: number) => boolean;
  /**
   * whether a chosen tile may be drawn now, as a new tile: in, and fine enough, say (an
   * overlay will not bring in a tile that would only blur). What is drawn already stays as a
   * stand-in whatever this says. Default `isIn`
   */
  drawable?: (key: number) => boolean;
  /**
   * a tile with nothing to draw over its area (an overlay's tile with no shape on it): it
   * counts as covered, by a merge's held tiles and by the tiles replacing a stand-in.
   * Omitted, none is
   */
  isBlank?: (key: number) => boolean;
  /**
   * a tile that must be drawn as chosen, swapped at once — where something else must meet
   * exactly what is drawn (a relief's ground handed to a column). Must hold for every
   * ancestor of a tile it holds for. Omitted, none is
   */
  fixed?: (key: number) => boolean;
  /**
   * a chosen tile not in, to be drawn as a fill from an ancestor that is in (a quadtree's
   * `fills`): that ancestor, or null. A fill counts as in and drawable while its ancestor is
   * in; once its own tile comes in, it blends from the ancestor to its own look. Omitted,
   * none is
   */
  proxy?: (key: number) => number | null;
};

type Entry = {
  from: number | null;
  /** when the blend started, ms */
  start: number;
  /** held after the choice let it go, blending back toward `from`, which replaces it */
  held: boolean;
  /** drawn from this ancestor, as a fill, while its own tile is not in */
  proxy: number | null;
  /** what is drawn for it, written again at each update rather than made anew */
  draw: TileTransitionDraw | null;
};

const NONE: readonly number[] = [];

/**
 * Where a tile lies in an ancestor it blends from: its offset there along its columns and
 * rows (0…1 across the ancestor) and its size (1 / 2^levels). A point `t` across the tile is
 * `offset + t * scale` across the ancestor (`geoTileFrom` in `geo-tile.glsl`).
 *
 * @group Tiles
 */
export function tileOffsetIn(
  key: number,
  ancestor: number,
): [u: number, v: number, scale: number] {
  const out: [number, number, number] = [0, 0, 0];
  tileOffsetInto(key, ancestor, out);
  return out;
}

/**
 * {@link tileOffsetIn} into `out` from `at`: u, v and scale, nothing made (for what runs every
 * frame). Returns `out`.
 *
 * @group Tiles
 */
export function tileOffsetInto<T extends { [index: number]: number }>(
  key: number,
  ancestor: number,
  out: T,
  at = 0,
): T {
  const depth = tileDepth(key);
  const from = tileDepth(ancestor);
  const scale = 1 / 2 ** (depth - from);
  out[at] =
    (tileColumn(key) - tileColumn(ancestor) * 2 ** (depth - from)) * scale;
  out[at + 1] =
    (tileRow(key) - tileRow(ancestor) * 2 ** (depth - from)) * scale;
  out[at + 2] = scale;
  return out;
}

/**
 * Soft swaps between a quadtree's levels of detail: instead of a tile popping to its
 * children, or children to their parent, each tile drawn blends from the look it replaces
 * over `duration` ms. The shader mixes the two; nothing is drawn twice, so a see-through
 * layer does not darken and an opaque one does not fight its own depth.
 *
 * - **A split**: each new tile blends from the nearest ancestor drawn last (its source,
 *   whose data it samples at its own place: a geomorph of heights, a fade of colours), up
 *   to its own.
 * - **A merge**: the tiles drawn under the new one stay drawn for `duration`, blending back
 *   toward it, and are then replaced by it, when they look the same. Only when they cover it
 *   all (blank tiles counted as covered): else it replaces them at once.
 * - **A new tile with nothing drawn around it** fades in from nothing (`from` null), or
 *   appears at once with `fadeIn` off.
 * - **Never a hole while loading**: a tile drawn stays drawn — a stand-in — until the tiles
 *   chosen in its place are in and cover all of it (blank tiles counted), whatever the
 *   choice says; those already in wait for the rest, so nothing is drawn twice. Then they
 *   replace it, blending from it. Only where nothing is chosen any more (out of view) does a
 *   drawn tile go at once. A merge given up — a coarser one, or none, chosen in its place
 *   before it is done — gives its held tiles back as ordinary drawn ones.
 * - **Fills** (`proxy`): a chosen tile not in, drawn from an ancestor that is, counts as in;
 *   once its own tile comes in, it blends from that ancestor.
 * - **A change of mind** — a merge undone before it ends — takes the blend on from where it
 *   is.
 *
 * Call {@link update} each frame with the tiles chosen to draw, in or not; while
 * {@link active}, call it every frame even if the choice did not change. Keep {@link keep}
 * in (its tiles are sampled or drawn though no longer chosen).
 *
 * @group Tiles
 */
export class TileTransitions {
  /** ms a blend takes; 0 swaps at once */
  duration: number;
  /** new tiles with nothing to blend from fade in; else they appear at once */
  fadeIn: boolean;
  private readonly entries = new Map<number, Entry>();
  /** tiles chosen to replace held ones, drawn once those are done */
  private readonly waiting = new Map<number, number>();
  private readonly kept: number[] = [];
  private busy = false;
  // What an update works with, kept between updates and cleared at the start of each: it runs
  // every frame while anything blends, over hundreds of tiles (until 2026-12-14 a dozen Sets,
  // Maps and arrays and a draw object a tile each time, some 20 times the relief's garbage).
  private readonly target = new Set<number>();
  private readonly proxyNow = new Map<number, number>();
  private readonly chosenAbove = new Set<number>();
  private readonly standIns = new Set<number>();
  private readonly above = new Set<number>();
  private readonly keeping = new Set<number>();
  private readonly found: number[] = [];
  private readonly drawn: TileTransitionDraw[] = [];

  constructor(duration = 300, fadeIn = true) {
    this.duration = duration;
    this.fadeIn = fadeIn;
  }

  /** whether a blend is under way: call {@link update} every frame while it is */
  get active(): boolean {
    return this.busy;
  }

  /** the tiles drawn or sampled that the choice no longer holds: keep them in. The same array, written again at each {@link update} */
  get keep(): readonly number[] {
    return this.kept;
  }

  /** Forget every tile: the next ones drawn appear as new. */
  clear() {
    this.entries.clear();
    this.waiting.clear();
    this.kept.length = 0;
    this.drawn.length = 0;
    this.busy = false;
  }

  private progress(entry: Entry, now: number): number {
    if (this.duration <= 0) return entry.held ? 0 : 1;
    const t = Math.min(Math.max((now - entry.start) / this.duration, 0), 1);
    return entry.held ? 1 - t : t;
  }

  /** The nearest ancestor of `key` drawn now (held or not), or null. */
  private drawnAncestor(key: number, isIn: (key: number) => boolean) {
    let depth = tileDepth(key);
    let at = key;
    while (depth > 0) {
      at = tileParent(at);
      depth--;
      if (this.entries.has(at) && isIn(at)) return at;
    }
    return null;
  }

  /**
   * The tiles to draw now, from the tiles chosen (`chosen`, in or not), each with its
   * source and blend. The same array and draw objects at each update, written again: read
   * them before the next (copy what must outlive it).
   *
   * @param now ms, as `performance.now()`
   */
  update(
    chosen: Iterable<number>,
    now: number,
    {
      isIn: inData,
      drawable: drawableData = inData,
      isBlank,
      fixed,
      proxy,
    }: TileTransitionTiles,
  ): TileTransitionDraw[] {
    const target = this.target;
    target.clear();
    for (const key of chosen) target.add(key);
    const entries = this.entries;
    // Fills chosen now, and what each is drawn from: counted as in, and drawable.
    const proxyNow = this.proxyNow;
    proxyNow.clear();
    if (proxy) {
      for (const key of target) {
        const source = proxy(key);
        if (source !== null && !inData(key) && inData(source))
          proxyNow.set(key, source);
      }
    }
    const proxyOf = (key: number): number | null => {
      const chosenFrom = proxyNow.get(key);
      if (chosenFrom !== undefined) return chosenFrom;
      const source = entries.get(key)?.proxy ?? null;
      return source !== null && inData(source) ? source : null;
    };
    const isIn = (key: number) => inData(key) || proxyOf(key) !== null;
    const drawable = (key: number) => proxyNow.has(key) || drawableData(key);
    // A tile held for a merge given up, as a coarser one or none took its place: an ordinary
    // drawn tile again, its own look, which the choice below keeps as a stand-in or holds for
    // the new merge. Let go, its area would be bare until the new merge is done.
    entries.forEach((entry, key) => {
      if (!entry.held || entry.from === null || target.has(key)) return;
      if (target.has(entry.from) && isIn(entry.from)) return;
      entry.held = false;
      entry.from = null;
      entry.start = -Infinity;
    });
    // A chosen tile that can be drawn now.
    const ready = (key: number) => target.has(key) && drawable(key);
    const blank = (key: number) => !!isBlank?.(key);

    // Every ancestor of what is chosen: where chosen tiles may lie under a drawn one.
    const chosenAbove = this.chosenAbove;
    chosenAbove.clear();
    for (const key of target) {
      let at = key;
      for (let depth = tileDepth(key); depth > 0; depth--) {
        at = tileParent(at);
        if (chosenAbove.has(at)) break;
        chosenAbove.add(at);
      }
    }
    // Whether the chosen tiles ready under `key` cover all of it that is chosen: where
    // nothing is chosen (out of view), nothing is wanted.
    const chosenCovers = (key: number): boolean => {
      if (target.has(key)) return drawable(key) || blank(key);
      if (!chosenAbove.has(key) || blank(key)) return true;
      for (let c = 0; c < 4; c++)
        if (!chosenCovers(tileChild(key, c))) return false;
      return true;
    };
    // Stand-ins: tiles drawn whose area the chosen tiles ready do not yet cover. They stay
    // drawn; the chosen tiles under them wait.
    const standIns = this.standIns;
    standIns.clear();
    entries.forEach((entry, key) => {
      if (entry.held || !isIn(key) || ready(key)) return;
      let chosenAncestor: number | null = null;
      let at = key;
      for (let depth = tileDepth(key); depth > 0; depth--) {
        at = tileParent(at);
        if (target.has(at)) {
          chosenAncestor = at;
          break;
        }
      }
      if (chosenAncestor !== null) {
        // Merging into a tile not in yet.
        if (!drawable(chosenAncestor) && !blank(chosenAncestor))
          standIns.add(key);
      } else if (target.has(key) || chosenAbove.has(key)) {
        // Splitting into tiles not all in yet.
        if (!chosenCovers(key)) standIns.add(key);
      }
    });
    let standInShallowest = Infinity;
    let standInDeepest = -1;
    standIns.forEach(key => {
      const depth = tileDepth(key);
      if (depth < standInShallowest) standInShallowest = depth;
      if (depth > standInDeepest) standInDeepest = depth;
    });
    const underStandIn = (key: number) => {
      if (standIns.size === 0) return false;
      // Only the depths stand-ins lie at can hold one: its ancestor there, from its column and
      // row (tileParent's halvings at once), not every level walked (until 2026-12-14, a fifth
      // of an overlay's update).
      const depth = tileDepth(key);
      const high = Math.min(standInDeepest, depth - 1);
      if (high < standInShallowest) return false;
      const column = tileColumn(key);
      const row = tileRow(key);
      for (let at = high; at >= standInShallowest; at--) {
        const scale = 2 ** (depth - at);
        if (
          standIns.has(
            tileKey(at, Math.floor(column / scale), Math.floor(row / scale)),
          )
        )
          return true;
      }
      return false;
    };

    // Every ancestor of what is drawn: where to look for tiles to hold on a merge.
    const above = this.above;
    above.clear();
    for (const key of entries.keys()) {
      let at = key;
      for (let depth = tileDepth(key); depth > 0; depth--) {
        at = tileParent(at);
        if (above.has(at)) break;
        above.add(at);
      }
    }
    // Whether drawn tiles under `key` cover it all.
    const covered = (key: number, levels: number): boolean => {
      if (entries.has(key) && isIn(key)) return true;
      if (blank(key)) return true;
      if (levels === 0 || !above.has(key)) return false;
      for (let c = 0; c < 4; c++)
        if (!covered(tileChild(key, c), levels - 1)) return false;
      return true;
    };
    // The tiles drawn under `key`, not held: into the update's own list, read before the next.
    const heldUnder = (key: number) => {
      const found = this.found;
      found.length = 0;
      entries.forEach((entry, drawn) => {
        if (drawn === key || entry.held) return;
        let at = drawn;
        for (let depth = tileDepth(drawn); depth > 0; depth--) {
          at = tileParent(at);
          if (at === key) {
            found.push(drawn);
            break;
          }
        }
      });
      return found;
    };

    // New tiles: a split blends from the ancestor drawn; a merge holds what is drawn under.
    for (const key of target) {
      // Not in yet, or waiting for a stand-in's other replacements.
      if (!drawable(key) || standIns.has(key) || underStandIn(key)) continue;
      const known = entries.get(key);
      if (fixed?.(key)) {
        // As chosen, at once.
        this.waiting.delete(key);
        if (known) {
          known.from = null;
          known.start = -Infinity;
          known.held = false;
        } else {
          entries.set(key, {
            from: null,
            start: -Infinity,
            held: false,
            proxy: null,
            draw: null,
          });
        }
        continue;
      }
      if (known) {
        if (known.held) {
          // Chosen again while held: on from where its blend is, toward its own look.
          const t = this.progress(known, now);
          known.held = false;
          known.start = now - t * this.duration;
        }
        continue;
      }
      if (this.waiting.has(key)) continue;
      const ancestor = this.drawnAncestor(key, isIn);
      if (ancestor !== null) {
        entries.set(key, {
          from: ancestor,
          start: now,
          held: false,
          proxy: null,
          draw: null,
        });
        continue;
      }
      const under = above.has(key) ? heldUnder(key) : NONE;
      if (under.length > 0 && this.duration > 0 && covered(key, 8)) {
        for (const drawn of under) {
          const entry = entries.get(drawn)!;
          entry.from = key;
          entry.start = now;
          entry.held = true;
        }
        this.waiting.set(key, now + this.duration);
        continue;
      }
      entries.set(key, {
        from: null,
        start: this.fadeIn && under.length === 0 ? now : -Infinity,
        held: false,
        proxy: null,
        draw: null,
      });
    }

    // Fills: drawn from their ancestor while chosen as one; their own tile in, they blend
    // from it to their own look, as a split does.
    for (const key of target) {
      const entry = entries.get(key);
      if (!entry) continue;
      const source = proxyNow.get(key);
      if (source !== undefined) {
        entry.proxy = source;
      } else if (entry.proxy !== null) {
        if (drawableData(key) && inData(entry.proxy)) {
          entry.from = entry.proxy;
          entry.start = now;
          entry.held = false;
        }
        entry.proxy = null;
      }
    }

    // Tiles let go: stand-ins stay until replaced; held ones until their blend is done (or
    // their source goes).
    entries.forEach((entry, key) => {
      if (standIns.has(key)) return;
      if (ready(key) && !underStandIn(key)) return;
      if (
        entry.held &&
        entry.from !== null &&
        (target.has(entry.from) || this.waiting.has(entry.from)) &&
        isIn(entry.from) &&
        this.progress(entry, now) > 0
      )
        return;
      entries.delete(key);
    });
    // Merges done: the tile they waited for is drawn, its own look already.
    this.waiting.forEach((until, key) => {
      if (!target.has(key)) {
        this.waiting.delete(key);
        return;
      }
      let holding = false;
      entries.forEach(entry => {
        if (entry.held && entry.from === key) holding = true;
      });
      if (now >= until || !holding) {
        this.waiting.delete(key);
        entries.set(key, {
          from: null,
          start: -Infinity,
          held: false,
          proxy: null,
          draw: null,
        });
      }
    });

    // What to draw, and what to keep in: the same list and draw objects as the last update's,
    // written again.
    const draw = this.drawn;
    draw.length = 0;
    const keep = this.keeping;
    keep.clear();
    let busy = this.waiting.size > 0;
    entries.forEach((entry, key) => {
      if (!isIn(key)) return;
      let blend = this.progress(entry, now);
      let from = entry.from;
      // From a fill: from what it is drawn from.
      if (from !== null && !inData(from)) {
        const filled = entries.get(from)?.proxy ?? null;
        if (filled !== null) from = filled;
      }
      // A source gone: its own look at once.
      if (from !== null && !inData(from)) {
        from = null;
        blend = 1;
      }
      // A fade-in done, or a blend done: settled.
      if (blend >= 1 && !entry.held) {
        entry.from = null;
        entry.start = -Infinity;
        from = null;
      } else {
        busy = true;
      }
      const filled = entry.proxy !== null && inData(entry.proxy);
      if (filled) keep.add(entry.proxy!);
      if (from !== null) keep.add(from);
      if (!ready(key) && !filled) keep.add(key);
      const out = (entry.draw ??= { key, from, blend, proxy: undefined });
      out.key = key;
      out.from = from;
      out.blend = blend;
      out.proxy = filled ? entry.proxy! : undefined;
      draw.push(out);
    });
    const kept = this.kept;
    kept.length = 0;
    keep.forEach(key => kept.push(key));
    this.busy = busy;
    return draw;
  }
}
