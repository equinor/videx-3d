// The tile system's contracts (documents/tiles.md, "Contracts"), checked against the choice
// (`selectQuadtreeTiles`) and the swaps (`TileCommits`) with explicit inputs: a flat quadtree
// one root wide, tile information made up per depth, tiles coming in in a seeded random order.
// No timers, no data, no browser. A contract known to be broken today is marked `it.fails`
// with the step of the plan that mends it: it fails the suite once mended, until unmarked.

import { describe, expect, it } from 'vitest';
import {
  selectQuadtreeTiles,
  type QuadtreeSelectOptions,
  type QuadtreeSelection,
  type QuadtreeTileInfo,
} from '../src/sdk/tiles/quadtree';
import { fitTileBudget } from '../src/sdk/tiles/tile-budget';
import {
  TileCommits,
  type TileCommitChoice,
} from '../src/sdk/tiles/tile-commits';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileKey,
  tileParent,
} from '../src/sdk/tiles/tile-keys';

// One root, R wide, the eye over its middle; the roots beside it lie out of reach.
const R = 1024;
const ROOT = tileKey(0, 0, 0);
const NEAR = 50;
const MID = 1500;
const FAR = 20000;
// Pixels a unit spans at a distance, and the most error that may show.
const perUnit = (distance: number) => 500 / Math.max(distance, 1);
const PIXEL_ERROR = 2;
const MAX_DEPTH = 12;

// A seeded generator (mulberry32).
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const name = (key: number) => tileAddress(key).join('/');
// The tile itself or the nearest over it in `set`, or null.
const coverIn = (set: ReadonlySet<number>, key: number): number | null => {
  for (let at = key; ; at = tileParent(at)) {
    if (set.has(at)) return at;
    if (tileDepth(at) === 0) return null;
  }
};
// The tiles at a tile's depth touching it, across its edges and corners, inside the root.
const neighbours = (key: number): number[] => {
  const [depth, i, j] = tileAddress(key);
  const n = 2 ** depth;
  const out: number[] = [];
  for (let dj = -1; dj <= 1; dj++)
    for (let di = -1; di <= 1; di++) {
      if (di === 0 && dj === 0) continue;
      const a = i + di;
      const b = j + dj;
      if (a >= 0 && b >= 0 && a < n && b < n) out.push(tileKey(depth, a, b));
    }
  return out;
};

// What is wrong with `keys` as a cover of the root: a square twice, one under another, or
// part of the root bare. Null for none.
function coverFault(keys: readonly number[]): string | null {
  const set = new Set(keys);
  if (set.size !== keys.length) return 'a square drawn twice';
  for (const key of keys) {
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      if (set.has(at)) return `${name(key)} drawn under ${name(at)}`;
    }
  }
  const share = keys.reduce((sum, key) => sum + 4 ** -tileDepth(key), 0);
  return Math.abs(share - 1) < 1e-9 ? null : `${share} of the root covered`;
}

// Tiles shown more than a level apart, by `depthOf` (the data drawn), but those `allowed`.
function imbalance(
  depthOf: ReadonlyMap<number, number>,
  allowed: (fine: number, coarse: number) => boolean = () => false,
): string[] {
  const set = new Set(depthOf.keys());
  const out: string[] = [];
  for (const [key, depth] of depthOf) {
    for (const next of neighbours(key)) {
      const cover = coverIn(set, next);
      if (cover === null) continue;
      const theirs = depthOf.get(cover)!;
      if (depth - theirs > 1 && !allowed(key, cover))
        out.push(`${name(key)} (${depth}) beside ${name(cover)} (${theirs})`);
    }
  }
  return out;
}

// --- The choice ---------------------------------------------------------------------------

// A number in [0, 1) for a tile, the same each time.
const hash = (key: number) =>
  random((key % 2 ** 31) ^ Math.floor(key / 2 ** 31))();

// The ground's detail: the error of a tile's surface halves a level down (a root's 16, so a
// view near the ground chooses a few hundred tiles), each tile's times 0.3–1.7 where `rough`;
// nothing finer lies under a tile from `leafDepth` (a leaf), whatever its error.
const truth =
  (leafDepth: number, rough = false) =>
  (key: number): QuadtreeTileInfo => ({
    error: (16 / 2 ** tileDepth(key)) * (rough ? 0.3 + 1.4 * hash(key) : 1),
    minY: 0,
    maxY: 0,
    leaf: tileDepth(key) >= leafDepth,
  });

type ChoiceSetup = {
  real: (key: number) => QuadtreeTileInfo;
  balance?: boolean;
};

// Whether a tile lies under the root: those of the roots beside it are never in.
const underRoot = (key: number) => {
  const [depth, i, j] = tileAddress(key);
  const n = 2 ** depth;
  return i >= 0 && j >= 0 && i < n && j < n;
};

function choose(
  setup: ChoiceSetup,
  resident: ReadonlySet<number>,
  height: number,
  last: QuadtreeSelection | null,
): QuadtreeSelection {
  const options: QuadtreeSelectOptions = {
    // The whole root within reach: the corners are R / √2 from the middle.
    eye: [R / 2, height, R / 2],
    reach: R,
    pixelsPerUnit: perUnit,
    pixelError: PIXEL_ERROR,
    rootSize: R,
    maxDepth: MAX_DEPTH,
    info: key => (resident.has(key) ? setup.real(key) : undefined),
    fill: true,
    split: last?.split,
    balance: setup.balance ? neighbours : undefined,
  };
  return selectQuadtreeTiles(options);
}

// The view held at `height` while what it wants under the root comes in, until nothing is
// wanted: its last choice.
function settle(
  setup: ChoiceSetup,
  resident: Set<number>,
  height: number,
  last: QuadtreeSelection | null = null,
  checks?: (selection: QuadtreeSelection) => void,
): QuadtreeSelection {
  let selection = choose(setup, resident, height, last);
  for (let round = 0; round < 60; round++) {
    checks?.(selection);
    const wanted = selection.want.filter(
      ({ key, priority }) => priority >= 0 && underRoot(key),
    );
    if (wanted.length === 0) return selection;
    for (const { key } of wanted) resident.add(key);
    selection = choose(setup, resident, height, selection);
  }
  throw new Error('the choice never settled');
}

// The tiles drawn and filled under the root, with the depth of each.
const chosenDepths = (selection: QuadtreeSelection) => {
  const depthOf = new Map<number, number>();
  for (const key of selection.draw)
    if (underRoot(key)) depthOf.set(key, tileDepth(key));
  for (const { key } of selection.fills)
    if (underRoot(key)) depthOf.set(key, tileDepth(key));
  return depthOf;
};

// A tile's error in pixels at its nearest point to the eye over the root's middle, as the
// flat choice measures it.
function shownError(key: number, error: number, height: number) {
  const [depth, i, j] = tileAddress(key);
  const size = R / 2 ** depth;
  const dx = Math.max(i * size - R / 2, R / 2 - (i + 1) * size, 0);
  const dz = Math.max(j * size - R / 2, R / 2 - (j + 1) * size, 0);
  return error * perUnit(Math.hypot(dx, dz, height));
}

// The worst error shown of what is drawn, and where.
function worstShown(
  setup: ChoiceSetup,
  selection: QuadtreeSelection,
  height: number,
) {
  let worst = 0;
  let where = '';
  for (const key of selection.draw) {
    if (tileDepth(key) >= MAX_DEPTH) continue;
    const shown = shownError(key, setup.real(key).error, height);
    if (shown > worst) [worst, where] = [shown, name(key)];
  }
  return { worst, where };
}

// What two choices draw differently.
function drawnApart(a: QuadtreeSelection, b: QuadtreeSelection) {
  const sa = new Set(a.draw);
  const sb = new Set(b.draw);
  const onlyA = [...sa].filter(key => !sb.has(key)).map(name);
  const onlyB = [...sb].filter(key => !sa.has(key)).map(name);
  return `${onlyA.length} only in the first (${onlyA.slice(0, 3)}), ${onlyB.length} only in the second (${onlyB.slice(0, 3)})`;
}
const SAME = '0 only in the first (), 0 only in the second ()';

describe('the choice (selectQuadtreeTiles)', () => {
  it('determinism: the same inputs, the last choice included, choose the same', () => {
    const setup = { real: truth(MAX_DEPTH, true), balance: true };
    const resident = new Set([ROOT]);
    const first = settle(setup, resident, NEAR);
    const again = choose(setup, resident, NEAR, first);
    const twice = choose(setup, resident, NEAR, first);
    expect(again).toEqual(twice);
  });

  // Coming down, what was split above stays split nearer, so the margin that keeps a split
  // (LOD_COARSEN_MARGIN) holds nothing the view would not split itself. Going up it does:
  // there the route may differ, within the margin, by design. Until 2026-12-02 guesses of
  // the levels not in (`predict`) made routes down differ too: with leaves where the guess
  // put none, 492 tiles.
  const cameDown = (balance: boolean) => {
    const faults: string[] = [];
    for (const real of [truth(MAX_DEPTH, true), truth(4, true)]) {
      const setup = { real, balance };
      const cold = settle(setup, new Set([ROOT]), NEAR);
      for (const from of [FAR, MID, 300]) {
        const resident = new Set([ROOT]);
        const flown = settle(
          setup,
          resident,
          NEAR,
          settle(setup, resident, from),
        );
        const apart = drawnApart(cold, flown);
        if (apart !== SAME) faults.push(`from ${from}: ${apart}`);
      }
    }
    return faults.join('\n');
  };

  it('determinism: settled at a view, the choice is the same whichever height the camera came down from', () => {
    expect(cameDown(false)).toBe('');
  });

  // Balanced. Until 2026-12-02, coming down from 300 one tile differed (6/29/27): its parent
  // split for balance, cold it was drawn as it was, at 2.24 px (the adequacy case below);
  // come from 300, with other tiles in, it was split on.
  it('determinism: balanced, the same whichever height the camera came down from', () => {
    expect(cameDown(true)).toBe('');
  });
  it('adequacy: no tile chosen shows its error over the limit, once in', () => {
    const faults: string[] = [];
    const setup = { real: truth(MAX_DEPTH, true) };
    for (const height of [NEAR, 120, 300, MID]) {
      const settled = settle(setup, new Set([ROOT]), height);
      const { worst, where } = worstShown(setup, settled, height);
      if (worst > PIXEL_ERROR)
        faults.push(`at ${height}: ${where} shows ${worst} px`);
    }
    expect(faults.join('\n')).toBe('');
  });

  // Until 2026-12-02 a tile split for balance had its children drawn as they were, their own
  // error unchecked: one could show more than its parent did (2.9 px).
  it('adequacy: a tile chosen for balance shows its error under the limit too', () => {
    const faults: string[] = [];
    const setup = { real: truth(MAX_DEPTH, true), balance: true };
    for (const height of [NEAR, 120, 300, MID]) {
      const settled = settle(setup, new Set([ROOT]), height);
      const { worst, where } = worstShown(setup, settled, height);
      if (worst > PIXEL_ERROR)
        faults.push(`at ${height}: ${where} shows ${worst} px`);
    }
    expect(faults.join('\n')).toBe('');
  });

  // The relief's "bleeding" hillside: a leaf with 123 m of triangle error, never split until
  // 2026-12-02.
  it('adequacy: a leaf chosen shows its error under the limit too', () => {
    const setup = { real: truth(3) };
    const settled = settle(setup, new Set([ROOT]), NEAR);
    const { worst, where } = worstShown(setup, settled, NEAR);
    expect(worst, `at ${where}`).toBeLessThanOrEqual(PIXEL_ERROR);
  });

  it('never empty: what is drawn and filled covers the root once, at every step', () => {
    const faults = new Set<string>();
    const check = (selection: QuadtreeSelection) => {
      const fault = coverFault([...chosenDepths(selection).keys()]);
      if (fault) faults.add(fault);
    };
    const resident = new Set([ROOT]);
    const setup = { real: truth(8, true), balance: true };
    const far = settle(setup, resident, FAR, null, check);
    const near = settle(setup, resident, NEAR, far, check);
    settle(setup, resident, MID, near, check);
    expect([...faults].slice(0, 3).join('\n')).toBe('');
  });

  it('balance: settled, what is chosen is never more than a level apart', () => {
    const faults = new Set<string>();
    const setup = { real: truth(MAX_DEPTH, true), balance: true };
    const resident = new Set([ROOT]);
    let last: QuadtreeSelection | null = null;
    for (const height of [FAR, MID, NEAR, 300, MID, NEAR]) {
      last = settle(setup, resident, height, last);
      for (const fault of imbalance(chosenDepths(last)))
        faults.add(`at ${height}: ${fault}`);
    }
    expect([...faults].slice(0, 3).join('\n')).toBe('');
  });
  it('balance: with any tiles in, more than a level apart only beside a fill, or a tile none of whose children are in', () => {
    const faults = new Set<string>();
    let excused = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const rand = random(seed);
      // Some tiles in, down to depth 7, as a camera moving about leaves them.
      const resident = new Set([ROOT]);
      const add = (key: number) => {
        resident.add(key);
        if (tileDepth(key) < 7)
          for (const child of tileChildren(key)) if (rand() < 0.45) add(child);
      };
      add(ROOT);
      const selection = choose(
        { real: truth(MAX_DEPTH), balance: true },
        resident,
        NEAR + rand() * 400,
        null,
      );
      const filled = new Set(selection.fills.map(({ key }) => key));
      const wanted = new Set(selection.want.map(({ key }) => key));
      // It cannot be split yet: its children are wanted instead.
      const unsplittable = (coarse: number) =>
        filled.has(coarse) ||
        tileChildren(coarse).every(
          child => !resident.has(child) && wanted.has(child),
        );
      const depthOf = chosenDepths(selection);
      for (const fault of imbalance(depthOf, (_, coarse) => {
        const excuse = unsplittable(coarse);
        if (excuse) excused++;
        return excuse;
      }))
        faults.add(`seed ${seed}: ${fault}`);
    }
    expect([...faults].slice(0, 3).join('\n')).toBe('');
    expect(excused, 'the exceptions were met').toBeGreaterThan(0);
  });
});
// --- The budget ---------------------------------------------------------------------------

describe('the budget (fitTileBudget with the choice)', () => {
  // The choice with its limits `scale` times coarser, as the stage's steps.
  const scaled = (
    resident: ReadonlySet<number>,
    last: QuadtreeSelection | null,
    scale: number,
  ) =>
    selectQuadtreeTiles({
      eye: [R / 2, NEAR, R / 2],
      reach: R,
      pixelsPerUnit: perUnit,
      pixelError: PIXEL_ERROR * scale,
      rootSize: R,
      maxDepth: MAX_DEPTH,
      info: key =>
        resident.has(key) ? truth(MAX_DEPTH, true)(key) : undefined,
      fill: true,
      split: last?.split,
      balance: neighbours,
    });
  const SCALES = [1, 1.5, 2.25, 3.375, 5];

  it('holds and asks for no more than the capacity, every round, and fits the same inputs the same way', () => {
    const faults: string[] = [];
    // Less than the view near the ground wants as asked (the last assertion).
    const capacity = 120;
    const resident = new Set([ROOT]);
    let last: QuadtreeSelection | null = null;
    const steps: number[] = [];
    for (let round = 0; round < 40; round++) {
      const fitOnce = () =>
        fitTileBudget({
          capacity,
          keep: [ROOT],
          steps: SCALES.length - 1,
          choose: step => {
            const chosen = scaled(resident, last, SCALES[step]);
            return {
              held: [...chosen.draw, ...chosen.split],
              want: [...chosen.want].sort((a, b) => b.priority - a.priority),
              chosen,
            };
          },
        });
      const fit = fitOnce();
      if (JSON.stringify(fitOnce().want) !== JSON.stringify(fit.want))
        faults.push(`round ${round}: fitted again otherwise`);
      if (!fit.over && fit.used > capacity)
        faults.push(`round ${round}: ${fit.used} of ${capacity}`);
      steps.push(fit.step);
      last = fit.choice.chosen;
      const wanted = fit.want.filter(({ key }) => underRoot(key));
      if (wanted.length === 0) break;
      for (const { key } of wanted) resident.add(key);
    }
    expect(faults.join('\n')).toBe('');
    // It had to go coarser at some point: the test bites.
    expect(Math.max(...steps)).toBeGreaterThan(0);
  });
});
// --- The swaps ----------------------------------------------------------------------------

// A cover of the root to choose: each tile split with chance `p`, down to `deepest`. Not
// balanced: the choice is not always (where it cannot be), and the swaps must live with it.
function partition(rand: () => number, deepest = 4, p = 0.55): number[] {
  const out: number[] = [];
  const go = (key: number) => {
    const depth = tileDepth(key);
    if (depth === 0 || (depth < deepest && rand() < p))
      for (const child of tileChildren(key)) go(child);
    else out.push(key);
  };
  go(ROOT);
  return out;
}

// The choice for `target` with what is in: those in drawn, the rest filled from the nearest
// tile in over them and wanted (as `selectQuadtreeTiles` with `fill` gives it), and the
// target's tiles more than a level coarser than one touching them told as `unbalanced`.
function choiceOf(
  target: readonly number[],
  resident: ReadonlySet<number>,
): TileCommitChoice {
  const draw = target.filter(key => resident.has(key));
  const missing = target.filter(key => !resident.has(key));
  const targetSet = new Set(target);
  const unbalanced = new Set<number>();
  for (const key of target)
    for (const next of neighbours(key)) {
      const coarse = coverIn(targetSet, next);
      if (coarse !== null && tileDepth(coarse) < tileDepth(key) - 1)
        unbalanced.add(coarse);
    }
  return {
    draw,
    fills: missing.map(key => ({ key, source: coverIn(resident, key)! })),
    want: missing.map(key => ({ key, priority: 1 })),
    unbalanced: [...unbalanced],
  };
}

type Run = {
  // what was not covered once, by frame
  empty: string[];
  // tiles a swap showed more than a level apart, the target not, by frame
  apart: string[];
  // target tiles shown as their own, then taken back
  settledTwice: string[];
  // what was shown at the end, unlike the target; null where it is the target
  unreached: string | null;
};

// Tiles come in one a frame in a seeded order, after the first frame (only the root in); at
// `switchAt` (a frame) the target changes. Each frame what is shown is checked: never empty;
// no swap shows tiles more than a level apart (by the data drawn) but beside a tile the choice
// tells it leaves so, and no further apart than it leaves them — a pair shown as it was the
// frame before is no swap; a target tile shown as its own is never taken back while the
// target stands; and at the end, the target is shown.
function runSwaps(seed: number, change: boolean): Run {
  const rand = random(seed);
  let target = partition(rand);
  const next = change ? partition(rand) : null;
  const switchAt = change ? 1 + Math.floor(rand() * target.length) : -1;
  const resident = new Set([ROOT]);
  const commits = new TileCommits(0);
  const run: Run = { empty: [], apart: [], settledTwice: [], unreached: null };
  let shown = new Map<number, number>();
  let own = new Set<number>();
  let queue = shuffle(rand, target);
  for (let frame = 0; frame < 400; frame++) {
    if (frame === switchAt && next) {
      target = next;
      queue = shuffle(
        rand,
        target.filter(key => !resident.has(key)),
      );
      own = new Set();
    }
    const choice = choiceOf(target, resident);
    const drawn = commits.update(choice, frame * 16, {
      isIn: key => resident.has(key),
      neighbours,
    });
    const before = shown;
    shown = new Map(drawn.map(d => [d.key, tileDepth(d.proxy ?? d.key)]));
    const fault = coverFault([...shown.keys()]);
    if (fault) run.empty.push(`frame ${frame}: ${fault}`);
    const targetSet = new Set(target);
    const kept = (key: number) => before.get(key) === shown.get(key);
    // Only beside a tile the choice tells it leaves unbalanced, and no further apart than it
    // leaves them: the coarse side shown no coarser than chosen, the fine side no finer.
    const declared = new Set(choice.unbalanced);
    const allowed = (fine: number, coarse: number) => {
      if (kept(fine) && kept(coarse)) return true;
      const chosen = coverIn(targetSet, coarse);
      if (chosen === null || !declared.has(chosen)) return false;
      if (shown.get(coarse)! < tileDepth(chosen)) return false;
      const over = coverIn(targetSet, fine);
      return over === null || shown.get(fine)! <= tileDepth(over);
    };
    for (const apart of new Set(imbalance(shown, allowed)))
      run.apart.push(`frame ${frame}: ${apart}`);
    const ownNow = new Set(
      drawn
        .filter(d => d.proxy == null && targetSet.has(d.key))
        .map(d => d.key),
    );
    for (const key of own)
      if (!ownNow.has(key))
        run.settledTwice.push(`frame ${frame}: ${name(key)}`);
    own = ownNow;
    const arrived = queue.shift();
    if (arrived !== undefined) resident.add(arrived);
    // Done once a frame has seen every tile in.
    else if (frame > switchAt + 8) break;
  }
  const done = new Set(target);
  const reached =
    shown.size === done.size &&
    [...shown].every(
      ([key, depth]) => done.has(key) && depth === tileDepth(key),
    );
  if (!reached) run.unreached = `${shown.size} shown, ${done.size} chosen`;
  return run;
}

function shuffle(rand: () => number, keys: readonly number[]): number[] {
  const out = [...keys];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// The swap contracts over `count` seeded arrival orders, each run once for every test that
// looks at it (~30 ms a run).
function swapContracts(count: number) {
  const cache = new Map<boolean, Run[]>();
  const runs = (change: boolean) => {
    let list = cache.get(change);
    if (!list) {
      list = [];
      for (let seed = 1; seed <= count; seed++)
        list.push(runSwaps((change ? 10_000 : 0) + seed, change));
      cache.set(change, list);
    }
    return list;
  };
  // The first few faults of `pick` over the runs, with their seeds, and how many runs had any.
  const faultsOf = (change: boolean, pick: (run: Run) => string[]) => {
    const faults: string[] = [];
    let found = 0;
    runs(change).forEach((run, n) => {
      const some = pick(run);
      if (some.length > 0) found++;
      for (const fault of some.slice(0, 1))
        faults.push(`seed ${n + 1}, ${fault}`);
    });
    return found === 0
      ? ''
      : `${found} of ${count} runs:\n${faults.slice(0, 3).join('\n')}`;
  };

  for (const change of [false, true]) {
    const how = change ? ', the target changing on the way' : '';
    it(`liveness: every arrival order reaches the target${how}`, () => {
      expect(
        faultsOf(change, run => (run.unreached ? [run.unreached] : [])),
      ).toBe('');
    });
    it(`never empty: what is shown covers the root once, every frame${how}`, () => {
      expect(faultsOf(change, run => run.empty)).toBe('');
    });
  }

  for (const change of [false, true]) {
    const how = change ? ', the target changing on the way' : '';
    it(`balance: no swap shows tiles more than a level apart but beside one the choice tells, as far as it leaves them${how}`, () => {
      expect(faultsOf(change, run => run.apart)).toBe('');
    });
  }

  it('stability: a target tile shown as its own is not taken back while the target stands', () => {
    expect(faultsOf(false, run => run.settledTwice)).toBe('');
  });
}

describe('the swaps (TileCommits)', () => {
  swapContracts(4);
  // Until 2026-12-02 a merge committed here beside a region shown two levels finer that waited
  // for its own merge: the exception for a choice two levels apart (b9408848, `chosenOver`)
  // judged any chosen tile two levels coarser, nothing wanted under it, as the choice's own;
  // now only those the choice tells (`unbalanced`). Found by the runs above with the target
  // changing (1 in 100).
  it('balance: a merge waits beside a region shown two levels finer that waits for its own', () => {
    const commits = new TileCommits(0);
    const depth1 = [0, 1, 2, 3].map(c => tileChildren(ROOT)[c]);
    // Balanced: each depth-1 tile split, and 2/1/1 again (3/3/3 beside 1/1/1's tiles).
    const fine = depth1
      .flatMap(key => tileChildren(key))
      .flatMap(key => (key === tileKey(2, 1, 1) ? tileChildren(key) : [key]));
    const resident = new Set([ROOT, ...fine]);
    const tiles = { isIn: (key: number) => resident.has(key), neighbours };
    let shown: number[] = [];
    for (let frame = 0; frame < 4; frame++)
      shown = commits
        .update(choiceOf(fine, resident), frame * 16, tiles)
        .map(d => d.key);
    expect(coverFault(shown), 'shown before').toBeNull();
    expect(new Set(shown)).toEqual(new Set(fine));
    // Out to the depth-1 tiles, all in but 1/0/0.
    for (const key of depth1) if (key !== tileKey(1, 0, 0)) resident.add(key);
    const after = commits.update(choiceOf(depth1, resident), 64, tiles);
    const depthOf = new Map(
      after.map(d => [d.key, tileDepth(d.proxy ?? d.key)]),
    );
    expect([...new Set(imbalance(depthOf))].join('\n')).toBe('');
  });
});

describe(
  'the swaps (TileCommits), 100 arrival orders',
  { tags: ['heavy'] },
  () => {
    swapContracts(100);
  },
);
