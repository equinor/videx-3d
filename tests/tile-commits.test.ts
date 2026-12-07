import { describe, expect, it } from 'vitest';
import { geoTileNeighbours } from '../src/sdk/tiles/geo-tile-keys';
import {
  TileCommits,
  type TileCommitChoice,
} from '../src/sdk/tiles/tile-commits';
import { tileChildren, tileKey, tileParent } from '../src/sdk/tiles/tile-keys';
import type { TileTransitionDraw } from '../src/sdk/tiles/tile-transitions';

const ROOT = tileKey(0, 0, 0);
const [C0, C1, C2, C3] = tileChildren(ROOT);
const G0 = tileChildren(C0);

const tilesIn = (...keys: number[]) => {
  const held = new Set(keys);
  return { isIn: (key: number) => held.has(key) };
};
const choose = (
  draw: number[],
  want: number[] = [],
  fills: { key: number; source: number }[] = [],
  unbalanced: number[] = [],
): TileCommitChoice => ({
  draw,
  fills,
  want: want.map(key => ({ key, priority: 1 })),
  unbalanced,
});
const keys = (draw: TileTransitionDraw[]) =>
  draw.map(({ key }) => key).sort((a, b) => a - b);
const sorted = (list: number[]) => [...list].sort((a, b) => a - b);
const byKey = (draw: TileTransitionDraw[]) =>
  new Map(draw.map(entry => [entry.key, entry]));

describe('TileCommits', () => {
  it("waiting for nothing ('none'), refines a level as soon as it is drawable, its squares not in drawn from fills", () => {
    // ROOT shown; its children chosen, C2 and C3 not in yet (filled from ROOT), and the tiles
    // under C0 still wanted.
    const some = tilesIn(ROOT, C0, C1);
    const choice = choose(
      [C0, C1],
      G0,
      [C2, C3].map(key => ({ key, source: ROOT })),
    );
    const subtree = new TileCommits(300);
    subtree.update(choose([ROOT]), 0, some);
    expect(keys(subtree.update(choice, 10, some))).toEqual([ROOT]);
    const none = new TileCommits(300);
    none.wait = 'none';
    none.update(choose([ROOT]), 0, some);
    const draw = byKey(none.update(choice, 10, some));
    expect(sorted([...draw.keys()])).toEqual(sorted([C0, C1, C2, C3]));
    expect(draw.get(C0)).toMatchObject({ from: ROOT });
    expect(draw.get(C2)).toMatchObject({ proxy: ROOT });
    // Nothing but fills from the tile shown: nothing to swap.
    const only = new TileCommits(300);
    only.wait = 'none';
    only.update(choose([ROOT]), 0, tilesIn(ROOT));
    const fills = [C0, C1, C2, C3].map(key => ({ key, source: ROOT }));
    expect(keys(only.update(choose([], [], fills), 10, tilesIn(ROOT)))).toEqual(
      [ROOT],
    );
  });

  it('gathers what comes ready over its cadence, and commits it together', () => {
    const commits = new TileCommits(0);
    commits.wait = 'none';
    commits.cadence = 100;
    commits.update(choose([C0, C1, C2, C3]), 0, tilesIn(C0, C1, C2, C3));
    // Two regions come ready 40 ms apart (C0's, then C1's): both commit at the window's end.
    const two = tilesIn(ROOT, ...G0, ...tileChildren(C1), C0, C1, C2, C3);
    commits.update(choose([...G0, C1, C2, C3]), 10, two);
    expect(commits.active).toBe(true);
    const at50 = commits.update(
      choose([...G0, ...tileChildren(C1), C2, C3]),
      50,
      two,
    );
    expect(keys(at50)).toEqual(sorted([C0, C1, C2, C3]));
    const at110 = commits.update(
      choose([...G0, ...tileChildren(C1), C2, C3]),
      110,
      two,
    );
    expect(keys(at110)).toEqual(sorted([...G0, ...tileChildren(C1), C2, C3]));
    expect(commits.active).toBe(false);
  });

  it('refines beside squares filled aside without waiting, and lets go of what is shown under one', () => {
    const all = tilesIn(ROOT, C0, C1, C2, C3, ...G0);
    const fillsOf = (squares: number[]) =>
      squares.map(key => ({ key, source: ROOT }));
    // C2 and C3 out of view, filled from ROOT: as plain fills the region waits for them.
    const outOf = (aside: boolean) => {
      const commits = new TileCommits(300);
      commits.update(choose([ROOT]), 0, all);
      const choice = choose([C0, C1], [], fillsOf([C2, C3]));
      return commits.update(
        aside ? { ...choice, aside: [C2, C3] } : choice,
        10,
        all,
      );
    };
    expect(keys(outOf(false))).toEqual([ROOT]);
    expect(keys(outOf(true))).toEqual(sorted([C0, C1, C2, C3]));
    // C0's children shown, then C0 out of view: as a plain fill it would merge, and wait for
    // good; aside, they go and the fill shows at once.
    const intoView = (aside: boolean) => {
      const commits = new TileCommits(300);
      commits.update(choose([C1, C2, C3, ...G0]), 0, all);
      const choice = choose([C1, C2, C3], [], fillsOf([C0]));
      return commits.update(
        aside ? { ...choice, aside: [C0] } : choice,
        10,
        all,
      );
    };
    expect(keys(intoView(false))).toEqual(sorted([C1, C2, C3, ...G0]));
    expect(keys(intoView(true))).toEqual(sorted([C0, C1, C2, C3]));
    // Neighbours a level apart: beside aside fills drawn from the root, two levels over the
    // region refined, the commit does not wait (it waited for good).
    const commits = new TileCommits(300);
    const near = { ...all, neighbours: geoTileNeighbours };
    commits.update(choose([ROOT]), 0, near);
    const draw = commits.update(
      { ...choose(G0, [], fillsOf([C1, C2, C3])), aside: [C1, C2, C3] },
      10,
      near,
    );
    expect(keys(draw)).toEqual(sorted([...G0, C1, C2, C3]));
    // And an aside square two levels finer than a tile in view beside it (C1): drawn from its
    // depth-3 parent, at depth 4. The choice never balances for it; it waited for good.
    const H = tileChildren(G0[0]);
    const S = tileChildren(H[0]);
    const across = tileChildren(tileChildren(tileChildren(C1)[0])[0])[0];
    const deep = tilesIn(ROOT, C0, C1, C2, C3, ...G0, ...H);
    const touching = {
      ...deep,
      neighbours: (key: number) => (key === S[0] ? [across] : []),
    };
    const finer = new TileCommits(300);
    finer.update(choose([ROOT]), 0, touching);
    const chosen = [C1, C2, C3, G0[1], G0[2], G0[3], H[1], H[2], H[3]];
    const refined = finer.update(
      {
        ...choose(
          chosen,
          [],
          S.map(key => ({ key, source: H[0] })),
        ),
        aside: S,
      },
      10,
      touching,
    );
    expect(keys(refined)).toEqual(sorted([...chosen, ...S]));
  });

  it('shows new ground at once, then refines a region only once it has settled', () => {
    const commits = new TileCommits(300);
    let draw = commits.update(
      choose([ROOT], [C0, C1, C2, C3]),
      0,
      tilesIn(ROOT),
    );
    expect(draw).toEqual([{ key: ROOT, from: null, blend: 1 }]);
    // The children are in, but one is split and its children are wanted: nothing changes.
    const some = tilesIn(ROOT, C0, C1, C2, C3);
    draw = commits.update(choose([C1, C2, C3], G0), 10, some);
    expect(keys(draw)).toEqual([ROOT]);
    // All in: the level it passed through (C0) is never shown.
    const all = tilesIn(ROOT, C0, C1, C2, C3, ...G0);
    draw = commits.update(choose([C1, C2, C3, ...G0]), 20, all);
    expect(keys(draw)).toEqual(sorted([C1, C2, C3, ...G0]));
    for (const entry of draw) {
      expect(entry.from).toBe(ROOT);
      expect(entry.blend).toBe(0);
    }
    expect(commits.active).toBe(true);
    draw = commits.update(choose([C1, C2, C3, ...G0]), 320, all);
    expect(draw.every(entry => entry.from === null && entry.blend === 1)).toBe(
      true,
    );
    expect(commits.active).toBe(false);
  });

  it('merges together, blending back toward the parent, then shows it', () => {
    const commits = new TileCommits(300);
    const all = tilesIn(ROOT, C0, C1, C2, C3);
    commits.update(choose([C0, C1, C2, C3]), 0, all);
    let draw = commits.update(choose([ROOT]), 10, all);
    expect(keys(draw)).toEqual(sorted([C0, C1, C2, C3]));
    expect(draw.every(entry => entry.from === ROOT && entry.blend === 1)).toBe(
      true,
    );
    draw = commits.update(choose([ROOT]), 160, all);
    expect(draw.every(entry => entry.blend === 0.5)).toBe(true);
    draw = commits.update(choose([ROOT]), 310, all);
    expect(draw).toEqual([{ key: ROOT, from: null, blend: 1 }]);
  });

  it('tells when what it shows next changes, and the blends until then, without an update', () => {
    const commits = new TileCommits(300);
    const all = tilesIn(ROOT, C0, C1, C2, C3);
    commits.update(choose([ROOT]), 0, all);
    expect(commits.changesAt).toBe(Infinity);
    // A refine at 20 blends until 320; a merge at 100 holds what is shown until 400.
    commits.update(choose([C0, C1, C2, C3]), 20, all);
    expect(commits.changesAt).toBe(320);
    expect(commits.blendOf(C0, 170)).toBe(0.5);
    const merging = new TileCommits(300);
    merging.update(choose([C0, C1, C2, C3]), 0, all);
    merging.update(choose([ROOT]), 100, all);
    expect(merging.changesAt).toBe(400);
    const draw = byKey(merging.update(choose([ROOT]), 250, all));
    expect(merging.blendOf(C0, 250)).toBe(draw.get(C0)!.blend);
    expect(merging.blendOf(C0, 250)).toBe(0.5);
  });

  it('starts no swap from a blend under way: the region waits for it', () => {
    const commits = new TileCommits(300);
    const all = tilesIn(ROOT, C0, C1, C2, C3, ...G0);
    commits.update(choose([ROOT]), 0, all);
    commits.update(choose([C0, C1, C2, C3]), 10, all);
    // C0 blends from ROOT until 310: its children wait.
    let draw = commits.update(choose([C1, C2, C3, ...G0]), 100, all);
    expect(keys(draw)).toEqual(sorted([C0, C1, C2, C3]));
    draw = commits.update(choose([C1, C2, C3, ...G0]), 310, all);
    expect(keys(draw)).toEqual(sorted([C1, C2, C3, ...G0]));
    const g = byKey(draw).get(G0[0])!;
    expect(g.from).toBe(C0);
    expect(g.blend).toBe(0);
  });

  it('commits neighbouring regions together where one alone would leave them two levels apart', () => {
    const commits = new TileCommits(0);
    const a = tileKey(2, 1, 1);
    const b = tileKey(2, 2, 1);
    const aGrand = tileChildren(a).flatMap(c => tileChildren(c));
    const bChildren = tileChildren(b);
    const all = tilesIn(a, b, ...tileChildren(a), ...aGrand, ...bChildren);
    const tiles = { ...all, neighbours: geoTileNeighbours };
    commits.update(choose([a, b]), 0, tiles);
    // `a` is ready two levels down; `b` still waits for its children: `a` waits with it.
    let draw = commits.update(choose([...aGrand, b], bChildren), 10, tiles);
    expect(keys(draw)).toEqual(sorted([a, b]));
    draw = commits.update(choose([...aGrand, ...bChildren]), 20, tiles);
    expect(keys(draw)).toEqual(sorted([...aGrand, ...bChildren]));
  });

  it('does not wait on a neighbour the choice tells it leaves two levels coarser', () => {
    const commits = new TileCommits(0);
    const a = tileKey(2, 1, 1);
    const b = tileKey(2, 2, 1);
    const aGrand = tileChildren(a).flatMap(c => tileChildren(c));
    const tiles = {
      ...tilesIn(a, b, ...tileChildren(a), ...aGrand),
      neighbours: geoTileNeighbours,
    };
    commits.update(choose([a, b]), 0, tiles);
    // `b` stays as it is, unbalanced for good (its children out of view, say): `a`'s
    // grandchildren are shown beside it, as chosen, rather than wait for ever.
    const draw = commits.update(choose([...aGrand, b], [], [], [b]), 10, tiles);
    expect(keys(draw)).toEqual(sorted([...aGrand, b]));
  });

  it('waits beside a tile two levels coarser the choice does not tell', () => {
    const commits = new TileCommits(0);
    const a = tileKey(2, 1, 1);
    const b = tileKey(2, 2, 1);
    const aGrand = tileChildren(a).flatMap(c => tileChildren(c));
    const tiles = {
      ...tilesIn(a, b, ...tileChildren(a), ...aGrand),
      neighbours: geoTileNeighbours,
    };
    commits.update(choose([a, b]), 0, tiles);
    // Until 2026-12-02 `a` went on as if the choice had told `b`, nothing under it wanted.
    const draw = commits.update(choose([...aGrand, b]), 10, tiles);
    expect(keys(draw)).toEqual(sorted([a, b]));
  });

  it('nor on one coming in at the same time, the choice leaving them two levels apart', () => {
    const commits = new TileCommits(0);
    const a = tileKey(2, 1, 1);
    const b = tileKey(2, 2, 1);
    const above = tileParent(b);
    const aGrand = tileChildren(a).flatMap(c => tileChildren(c));
    const tiles = {
      ...tilesIn(a, b, above, ...tileChildren(a), ...aGrand),
      neighbours: geoTileNeighbours,
    };
    // `b` shown from the tile over it meanwhile; then in, and chosen as it is beside `a`'s
    // grandchildren: both regions are shown as chosen. Until 2026-12-02 `a` waited on `b`
    // shown from over it, and then on `b` as chosen, for ever.
    commits.update(choose([a], [b], [{ key: b, source: above }]), 0, tiles);
    let draw = commits.update(choose([...aGrand, b], [], [], [b]), 10, tiles);
    expect(keys(draw)).toEqual(sorted([...aGrand, b]));
    expect(byKey(draw).get(b)!.proxy).toBeUndefined();
    draw = commits.update(choose([...aGrand, b], [], [], [b]), 20, tiles);
    expect(keys(draw)).toEqual(sorted([...aGrand, b]));
  });

  it('refines one level alone: a level apart is allowed', () => {
    const commits = new TileCommits(0);
    const a = tileKey(2, 1, 1);
    const b = tileKey(2, 2, 1);
    const tiles = {
      ...tilesIn(a, b, ...tileChildren(a)),
      neighbours: geoTileNeighbours,
    };
    commits.update(choose([a, b]), 0, tiles);
    const draw = commits.update(choose([...tileChildren(a), b]), 10, tiles);
    expect(keys(draw)).toEqual(sorted([...tileChildren(a), b]));
  });

  it('lets go at once of what nothing chosen lies over or under: out of view', () => {
    const commits = new TileCommits(300);
    const other = tileKey(0, 1, 0);
    const all = tilesIn(ROOT, other);
    commits.update(choose([ROOT, other]), 0, all);
    expect(keys(commits.update(choose([ROOT]), 10, all))).toEqual([ROOT]);
  });

  it('with a settle timeout, refines to what is in so far once it has waited', () => {
    const commits = new TileCommits(0, 500);
    const some = tilesIn(ROOT, C0, C1);
    commits.update(choose([ROOT]), 0, some);
    const partial = choose(
      [C0, C1],
      [C2, C3],
      [
        { key: C2, source: ROOT },
        { key: C3, source: ROOT },
      ],
    );
    expect(keys(commits.update(partial, 100, some))).toEqual([ROOT]);
    expect(commits.active).toBe(true);
    const draw = byKey(commits.update(partial, 600, some));
    expect(sorted([...draw.keys()])).toEqual(sorted([C0, C1, C2, C3]));
    expect(draw.get(C2)!.proxy).toBe(ROOT);
    expect(draw.get(C0)!.proxy).toBeUndefined();
    // Off (the default), it would have waited on.
    const never = new TileCommits(0);
    never.update(choose([ROOT]), 0, some);
    expect(keys(never.update(partial, 10_000, some))).toEqual([ROOT]);
  });

  it('commits a fixed tile as soon as it is chosen, without blending', () => {
    const commits = new TileCommits(300);
    const some = { ...tilesIn(ROOT, C0, C1, C2, C3), fixed: () => true };
    commits.update(choose([ROOT]), 0, some);
    const draw = commits.update(
      choose([C1, C2, C3], G0, [{ key: C0, source: ROOT }]),
      10,
      some,
    );
    expect(keys(draw)).toEqual(sorted([C0, C1, C2, C3]));
    expect(draw.every(entry => entry.blend === 1 && entry.from === null)).toBe(
      true,
    );
  });

  it('draws what finer tiles leave of a merge not in yet from its source, never a hole', () => {
    const commits = new TileCommits(300);
    const [g0, g1] = G0;
    const some = tilesIn(ROOT, g0, g1);
    commits.update(choose([g0, g1]), 0, some);
    // C0 is chosen, not in: drawn from ROOT meanwhile, where g0 and g1 do not cover it.
    const draw = byKey(
      commits.update(choose([], [C0], [{ key: C0, source: ROOT }]), 10, some),
    );
    expect(sorted([...draw.keys()])).toEqual(sorted(G0));
    expect(draw.get(g0)!.proxy).toBeUndefined();
    expect(draw.get(G0[2])!.proxy).toBe(ROOT);
  });
});
