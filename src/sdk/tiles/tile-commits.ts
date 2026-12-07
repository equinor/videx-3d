import { tileChild, tileDepth, tileParent } from './tile-keys';
import type { TileTransitionDraw } from './tile-transitions';

// ⚠️ Free of three.js.

/**
 * What {@link TileCommits.update} is chosen from: a quadtree's choice (`selectQuadtreeTiles`,
 * with `fill`).
 *
 * @group Tiles
 */
export type TileCommitChoice = {
  /** the tiles chosen to draw */
  draw: readonly number[];
  /** squares chosen whose own tile is not in, and the ancestor in to draw each from */
  fills: readonly { key: number; source: number }[];
  /** the tiles wanted: one still wanted under a square (prefetches, below 0, aside) keeps it unsettled */
  want: readonly { key: number; priority: number }[];
  /**
   * tiles the choice draws more than a level coarser than one touching them, for good
   * (`selectQuadtreeTiles`'s `unbalanced`): a commit beside one does not wait for it. Omitted,
   * none: every commit waits until its neighbours are within a level
   */
  unbalanced?: readonly number[];
  /**
   * squares out of view filled from their split parent (`selectQuadtreeTiles`'s `aside`),
   * among `fills`: no region waits for them, and what is shown under one is let go, as out of
   * view, the fill shown at once. Omitted, none
   */
  aside?: readonly number[];
};

/**
 * What {@link TileCommits.update} needs to know of the tiles.
 *
 * @group Tiles
 */
export type TileCommitTiles = {
  /** whether the tile is in: it can be drawn, or drawn from */
  isIn: (key: number) => boolean;
  /**
   * the tiles at a tile's depth touching it, across its edges and corners: given, nothing
   * is shown more than a level finer than what is shown touching it, by the depth of the
   * data drawn; regions that would break it commit together, or wait
   */
  neighbours?: (key: number) => readonly number[];
  /**
   * a tile that must be shown as chosen at once — where something else must meet exactly
   * what is drawn (a relief's ground handed to a column): a region holding one commits as
   * soon as it is chosen, without blending. Omitted, none is
   */
  fixed?: (key: number) => boolean;
};

type Shown = {
  /** drawn from this ancestor's data, all of it, in its own square; null: its own */
  proxy: number | null;
  /** what it blends from (the tile it replaced), or with `held` toward (its merge's target) */
  from: number | null;
  /** when the blend started, ms */
  start: number;
  /** blending back toward `from`, a merge's target, which replaces it once done */
  held: boolean;
};

type Commit = { remove: number[]; add: Map<number, number | null> };

/**
 * Settled swaps between a quadtree's levels of detail: what is shown changes only where the
 * choice has settled, a region at a time, in one swap, so the levels a choice passes
 * through as tiles load — each tile's children known only once it is in — are never shown.
 *
 * - **A region refines** — a tile shown replaced by the tiles chosen under it — once nothing
 *   is still wanted under it and every tile chosen there is in: all at once, each blending
 *   from the tile shown over `duration` ms (a geomorph). With `settleTimeout`, one that has
 *   waited that long refines to what is chosen so far, squares not in drawn from their
 *   ancestors (fills).
 * - **A region merges** — the tiles shown under one chosen replaced by it — once it is in:
 *   they blend back toward it together, then it replaces them. Where they do not cover it,
 *   what they leave is drawn from its data meanwhile.
 * - **Never from a blend under way**: a region waits until what is shown there has settled,
 *   so a swap starts from what is on screen.
 * - **Neighbours a level apart** (`neighbours`): a commit that would show a tile more than a
 *   level finer than one touching it, or coarser, waits for the region there to commit with
 *   it — but beside a tile the choice tells it leaves so (`unbalanced`).
 * - **New ground** (nothing shown over a square chosen: the first frames, or what turns into
 *   view) is shown at once, as chosen.
 * - **Out of view** (nothing chosen over a tile shown): let go at once. So too what is shown
 *   under a square the choice fills aside (`aside`), the fill shown in its place; no region
 *   waits for one.
 *
 * Call {@link update} each frame the choice changes, a tile comes in, and while
 * {@link active}; keep {@link keep} in.
 *
 * @group Tiles
 */
export class TileCommits {
  /** ms a swap blends over; 0 swaps at once */
  duration: number;
  /** ms a region may wait for its tiles before it refines to what is in so far; 0 never */
  settleTimeout: number;
  /**
   * what a region waits for before it refines: `'subtree'`, every tile wanted under it, every
   * square chosen there in (one swap however deep, held by its slowest tile); `'none'`, nothing:
   * it refines to what is chosen as soon as it is drawable, squares not in drawn from fills, so
   * the levels come one by one, as their tiles do. Default `'subtree'`
   */
  wait: 'subtree' | 'none' = 'subtree';
  /**
   * ms refines and merges ready are gathered over before they commit together (new ground and
   * fixed tiles at once): swaps grouped in time, not by region. 0, each as it is ready
   */
  cadence = 0;
  /** when the swaps gathered commit, Infinity while none is */
  private gatherUntil = Infinity;
  private readonly shown = new Map<number, Shown>();
  /** since when each region shown has waited to refine */
  private readonly waiting = new Map<number, number>();
  private kept: number[] = [];
  private busy = false;
  private until = Infinity;

  constructor(duration = 300, settleTimeout = 0) {
    this.duration = duration;
    this.settleTimeout = settleTimeout;
  }

  /** whether a blend is under way, or a region waits on its timeout: call {@link update} every frame while it is */
  get active(): boolean {
    return this.busy;
  }

  /** the tiles drawn or drawn from: keep them in */
  get keep(): readonly number[] {
    return this.kept;
  }

  /** Forget every tile: the next chosen are shown as new. */
  clear() {
    this.shown.clear();
    this.waiting.clear();
    this.kept = [];
    this.busy = false;
    this.until = Infinity;
    this.gatherUntil = Infinity;
  }

  private progress(entry: Shown, now: number): number {
    if (this.duration <= 0 || entry.from === null) return 1;
    return Math.min(Math.max((now - entry.start) / this.duration, 0), 1);
  }

  /**
   * The tiles to show now, from the tiles chosen, each with what it blends from and how far
   * (a fill: the ancestor it is drawn from).
   *
   * @param now ms, as `performance.now()`
   */
  update(
    choice: TileCommitChoice,
    now: number,
    { isIn, neighbours, fixed }: TileCommitTiles,
  ): TileTransitionDraw[] {
    const shown = this.shown;
    const duration = this.duration;
    const settled = (entry: Shown) =>
      !entry.held && (entry.from === null || this.progress(entry, now) >= 1);

    // Shown tiles whose data went: their squares are new ground again. A blend whose other
    // end went: settled at once.
    shown.forEach((entry, key) => {
      if (!isIn(entry.proxy ?? key)) {
        shown.delete(key);
        return;
      }
      if (entry.from !== null && !isIn(entry.from)) {
        entry.from = null;
        entry.held = false;
      }
    });

    // What is chosen, and drawn from what (a fill: an ancestor in).
    const target = new Map<number, number | null>();
    for (const key of choice.draw) if (isIn(key)) target.set(key, null);
    for (const { key, source } of choice.fills)
      if (isIn(source)) target.set(key, source);
    // Unsettled: a tile wanted, a square chosen not in yet, and every tile over either.
    const unsettled = new Set<number>();
    const unsettle = (key: number) => {
      for (let at = key; !unsettled.has(at); at = tileParent(at)) {
        unsettled.add(at);
        if (tileDepth(at) === 0) break;
      }
    };
    const aside = new Set(choice.aside);
    if (this.wait === 'subtree') {
      for (const { key, priority } of choice.want)
        if (priority >= 0) unsettle(key);
      for (const [key, source] of target)
        if (source !== null && !aside.has(key)) unsettle(key);
    }
    const anyFixed = (keys: Iterable<number>) => {
      if (!fixed) return false;
      for (const key of keys) if (fixed(key)) return true;
      return false;
    };

    // A merge given up (its target no longer chosen, or gone): on from where its blend is,
    // toward its own look.
    shown.forEach(entry => {
      if (!entry.held || entry.from === null) return;
      if (target.get(entry.from) === null) return;
      const back = 1 - this.progress(entry, now);
      entry.held = false;
      entry.start = now - back * duration;
    });

    // Out of view, filled from its split parent (`aside`): what is shown under it goes, as out
    // of view, and the fill shows at once — as a merge, it would wait for good, kept in.
    if (aside.size > 0)
      shown.forEach((_, key) => {
        for (let at = key; tileDepth(at) > 0; ) {
          at = tileParent(at);
          if (aside.has(at)) {
            shown.delete(key);
            return;
          }
        }
      });

    const shownAbove = ancestorsOf(shown.keys());
    const nearestShown = (key: number): number | null => {
      for (let at = key; ; at = tileParent(at)) {
        if (shown.has(at)) return at;
        if (tileDepth(at) === 0) return null;
      }
    };

    // Each chosen square: the same as shown; under a tile shown (that tile's region, to
    // refine); over tiles shown (a merge); or new ground, shown at once.
    const refines = new Map<number, number[]>();
    const merges: number[] = [];
    for (const [key, source] of target) {
      const over = nearestShown(key);
      if (over === key) {
        if (shown.get(key)!.proxy !== source) push(refines, key, key);
      } else if (over !== null) {
        push(refines, over, key);
      } else if (shownAbove.has(key)) {
        merges.push(key);
      } else {
        shown.set(key, {
          proxy: source,
          from: null,
          start: -Infinity,
          held: false,
        });
      }
    }
    // Shown tiles with nothing chosen over or under them: out of view.
    shown.forEach((_, key) => {
      if (refines.has(key)) return;
      for (let at = key; ; at = tileParent(at)) {
        if (target.has(at)) return;
        if (tileDepth(at) === 0) break;
      }
      shown.delete(key);
    });
    for (const key of [...this.waiting.keys()])
      if (!refines.has(key)) this.waiting.delete(key);

    // The commits ready this frame.
    const commits: Commit[] = [];
    refines.forEach((chosen, key) => {
      const entry = shown.get(key)!;
      const pinned = anyFixed(chosen);
      if (!pinned && !settled(entry)) return;
      // Waiting for nothing, drawable is complete: squares not in are drawn from fills, but a refine
      // into nothing but its own tile again (fills from it alone) changes nothing.
      const own = entry.proxy ?? key;
      const complete =
        !unsettled.has(key) &&
        (this.wait === 'none'
          ? chosen.some(at => target.get(at) !== own)
          : chosen.every(at => target.get(at) === null || aside.has(at)));
      let ready = complete || pinned;
      if (!ready && this.settleTimeout > 0) {
        const since = this.waiting.get(key) ?? now;
        this.waiting.set(key, since);
        ready = now - since >= this.settleTimeout;
      }
      if (!ready) return;
      const add = new Map<number, number | null>();
      for (const at of chosen) add.set(at, target.get(at)!);
      commits.push({ remove: [key], add });
    });
    const holding = new Map<number, number[]>();
    for (const key of merges) {
      // What is shown under it, and what it leaves bare: drawn from its data meanwhile.
      const under: number[] = [];
      const source = target.get(key)!;
      const walk = (at: number) => {
        if (shown.has(at)) under.push(at);
        else if (shownAbove.has(at))
          for (let c = 0; c < 4; c++) walk(tileChild(at, c));
        else {
          shown.set(at, {
            proxy: source ?? key,
            from: null,
            start: -Infinity,
            held: false,
          });
          under.push(at);
        }
      };
      walk(key);
      if (source !== null) continue;
      if (!anyFixed([key]) && !under.every(at => settled(shown.get(at)!)))
        continue;
      holding.set(key, under);
      commits.push({ remove: under, add: new Map([[key, null]]) });
    }

    // Neighbours a level apart: a commit that would leave a tile more than a level finer than
    // what covers a tile touching it — by the depth of the data drawn — waits, until none does.
    // Only what a commit adds is judged: what is shown already stays as it is. Beside a tile
    // the choice tells it leaves unbalanced for good (`unbalanced`: it can never split it), it
    // does not wait: nothing would ever change. Until 2026-12-02 such a commit waited for good,
    // and every commit beside it in turn, as finer than what it left: with the view held still,
    // whole regions drawn from the root. From then until the choice told them, a commit did not
    // wait beside any chosen tile two levels coarser that nothing under it was wanted for —
    // which let a merge show beside a region still shown two levels finer, waiting for its own.
    const unbalanced = new Set(choice.unbalanced);
    // The tile the choice draws over a square, or under which it is drawn.
    const chosenOver = (key: number): number | null => {
      for (let at = key; ; at = tileParent(at)) {
        if (target.has(at)) return at;
        if (tileDepth(at) === 0) return null;
      }
    };
    if (neighbours && commits.length > 0) {
      for (let changed = true; changed; ) {
        changed = false;
        const after = new Map<number, number>();
        const owner = new Map<number, number>();
        shown.forEach((entry, key) =>
          after.set(key, tileDepth(entry.proxy ?? key)),
        );
        commits.forEach((commit, i) => {
          for (const key of commit.remove) after.delete(key);
          commit.add.forEach((proxy, key) => {
            after.set(key, tileDepth(proxy ?? key));
            owner.set(key, i);
          });
        });
        // Every tile with tiles under it after: looking up from a square, one of these is
        // finer ground, none over it — the search stops there, not at the root.
        const afterAbove = new Set<number>();
        after.forEach((_, key) => {
          for (let at = key; tileDepth(at) > 0; ) {
            at = tileParent(at);
            if (afterAbove.has(at)) break;
            afterAbove.add(at);
          }
        });
        const coverOf = (key: number): number | null => {
          for (let at = key; ; at = tileParent(at)) {
            if (after.has(at)) return at;
            if (tileDepth(at) === 0 || afterAbove.has(at)) return null;
          }
        };
        const drop = new Set<number>();
        after.forEach((depth, key) => {
          for (const next of neighbours(key)) {
            const cover = coverOf(next);
            if (cover === null || after.get(cover)! >= depth - 1) continue;
            // The choice itself leaves the two apart there, for good: waiting would never end.
            // Only as far apart as it leaves them: not where the coarse side is shown coarser
            // still meanwhile (drawn from a tile over it), nor the fine side finer (waiting
            // to merge into the tile chosen over it).
            const chosen = chosenOver(next);
            // Either side out of view (`aside`): its seam is not seen, and the choice never
            // balances for it — an aside square two levels finer than a tile in view beside it
            // left the region waiting for good, as did one coarser (2026-12-04).
            if (chosen !== null && aside.has(chosen)) continue;
            const mine = owner.get(key);
            const mineChosen = chosenOver(key);
            if (mineChosen !== null && aside.has(mineChosen)) continue;
            if (
              chosen !== null &&
              unbalanced.has(chosen) &&
              after.get(cover)! >= tileDepth(chosen) &&
              (mineChosen === null || depth <= tileDepth(mineChosen))
            )
              continue;
            const theirs = owner.get(cover);
            if (mine !== undefined && !anyFixed(commits[mine].add.keys()))
              drop.add(mine);
            else if (
              theirs !== undefined &&
              !anyFixed(commits[theirs].add.keys())
            )
              drop.add(theirs);
          }
        });
        if (drop.size > 0) {
          for (const i of [...drop].sort((a, b) => b - a)) commits.splice(i, 1);
          changed = true;
        }
      }
    }

    // Gathered (`cadence`): what is ready waits for the window the first opened, then commits
    // with all that came ready in it; what must show at once (fixed) does not wait.
    let gathering = false;
    if (this.cadence > 0 && commits.length > 0) {
      if (this.gatherUntil === Infinity) this.gatherUntil = now + this.cadence;
      if (now < this.gatherUntil) {
        for (let i = commits.length - 1; i >= 0; i--)
          if (!anyFixed(commits[i].add.keys())) commits.splice(i, 1);
        gathering = true;
      } else this.gatherUntil = Infinity;
    } else if (commits.length === 0) this.gatherUntil = Infinity;

    // Commit: a refine at once, each new tile blending from the one it replaces; a merge
    // holds what is shown, blending back toward it.
    for (const commit of commits) {
      const [first] = commit.add.keys();
      const merging = holding.get(first);
      const pinned = anyFixed(commit.add.keys());
      if (merging && commit.remove.length > 0 && duration > 0 && !pinned) {
        for (const key of merging) {
          const entry = shown.get(key)!;
          entry.held = true;
          entry.from = first;
          entry.start = now;
        }
        continue;
      }
      let from: number | null = null;
      if (!merging && commit.remove.length === 1) {
        const replaced = shown.get(commit.remove[0])!;
        from = replaced.proxy ?? commit.remove[0];
      }
      for (const key of commit.remove) {
        shown.delete(key);
        this.waiting.delete(key);
      }
      commit.add.forEach((proxy, key) => {
        const blends =
          from !== null && proxy === null && duration > 0 && !pinned;
        shown.set(key, {
          proxy,
          from: blends ? from : null,
          start: blends ? now : -Infinity,
          held: false,
        });
      });
    }
    // Merges done blending back: their target replaces them.
    const done = new Map<number, number[]>();
    shown.forEach((entry, key) => {
      if (!entry.held || entry.from === null) return;
      const list = done.get(entry.from) ?? [];
      list.push(key);
      done.set(entry.from, list);
    });
    done.forEach((under, key) => {
      if (!under.every(at => this.progress(shown.get(at)!, now) >= 1)) return;
      for (const at of under) shown.delete(at);
      shown.set(key, {
        proxy: null,
        from: null,
        start: -Infinity,
        held: false,
      });
    });

    // What to draw, and what to keep in.
    const draw: TileTransitionDraw[] = [];
    const keep = new Set<number>();
    let busy = gathering || (this.settleTimeout > 0 && this.waiting.size > 0);
    let until = gathering ? this.gatherUntil : Infinity;
    if (this.settleTimeout > 0)
      for (const since of this.waiting.values())
        until = Math.min(until, since + this.settleTimeout);
    shown.forEach((entry, key) => {
      if (entry.proxy !== null) {
        keep.add(entry.proxy);
        draw.push({ key, from: null, blend: 1, proxy: entry.proxy });
        return;
      }
      keep.add(key);
      const t = this.progress(entry, now);
      if (entry.from === null || (!entry.held && t >= 1)) {
        entry.from = null;
        draw.push({ key, from: null, blend: 1 });
        return;
      }
      busy = true;
      until = Math.min(until, entry.start + duration);
      keep.add(entry.from);
      draw.push({ key, from: entry.from, blend: entry.held ? 1 - t : t });
    });
    this.kept = [...keep];
    this.busy = busy;
    this.until = until;
    return draw;
  }

  /**
   * When what {@link update} shows next changes other than by its blends: a blend ends, or a
   * region's wait times out. Until then, with the choice and the tiles in as they were, a
   * frame needs only the blends ({@link blendOf}), not another update. Infinity: nothing due.
   */
  get changesAt(): number {
    return this.until;
  }

  /** How far a tile {@link update} showed blends at `now`, as its draw's `blend`: 1 settled. */
  blendOf(key: number, now: number): number {
    const entry = this.shown.get(key);
    if (!entry || entry.proxy !== null || entry.from === null) return 1;
    const t = this.progress(entry, now);
    return entry.held ? 1 - t : t;
  }

  /**
   * When a tile {@link update} showed started blending, and whether back toward what it
   * blends from (a merge's): its blend is `t` over {@link duration} from `start`, or `1 − t`.
   */
  blendState(key: number): { start: number; held: boolean } {
    const entry = this.shown.get(key);
    return { start: entry?.start ?? -Infinity, held: entry?.held ?? false };
  }
}

function push(map: Map<number, number[]>, key: number, value: number) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// Every strict ancestor of `keys`.
function ancestorsOf(keys: Iterable<number>): Set<number> {
  const out = new Set<number>();
  for (const key of keys) {
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      if (out.has(at)) break;
      out.add(at);
    }
  }
  return out;
}
