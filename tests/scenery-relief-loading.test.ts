// What the relief's progress display is told (`reliefLoading`), from explicit wants and tiles in.

import { describe, expect, it } from 'vitest';
import {
  dataTileLoading,
  reliefLoading,
  type ReliefAwaited,
} from '../src/components/Scenery/scenery-relief-loading';
import { tileChildren, tileKey } from '../src/sdk/tiles/tile-keys';
import {
  PINNED_TILE_PRIORITY,
  PREFETCH_TILE_PRIORITY,
} from '../src/sdk/tiles/quadtree';

const root = tileKey(0, 0, 0);
const [a, b] = tileChildren(root);

describe('reliefLoading', () => {
  it('waits for no prefetch, nor a tile under one in', () => {
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    const report = reliefLoading(
      [
        { key: root, priority: PREFETCH_TILE_PRIORITY },
        { key: a, priority: 1 },
      ],
      () => false,
      () => 'queued',
      awaited,
    );
    expect(report).toEqual({ settled: 0, loading: 0, queued: 1 });

    const under = reliefLoading(
      [{ key: a, priority: 1 }],
      key => key === root,
      () => 'queued',
      { keys: new Set(), settled: 0 },
    );
    expect(under).toEqual({ settled: 0, loading: 0, queued: 0 });
  });

  it('counts a hole settled once something over it is in', () => {
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    const wanted = [{ key: a, priority: 1 }];
    reliefLoading(
      wanted,
      () => false,
      () => 'loading',
      awaited,
    );
    const report = reliefLoading(
      wanted,
      key => key === root,
      () => null,
      awaited,
    );
    expect(report).toEqual({ settled: 1, loading: 0, queued: 0 });
    expect(awaited.keys.size).toBe(0);
  });

  it('lets go uncounted of a hole no longer wanted, or no longer loading', () => {
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    reliefLoading(
      [
        { key: a, priority: 1 },
        { key: b, priority: 1 },
      ],
      () => false,
      () => 'loading',
      awaited,
    );
    const report = reliefLoading(
      [{ key: b, priority: 1 }],
      () => false,
      () => null,
      awaited,
    );
    expect(report).toEqual({ settled: 0, loading: 0, queued: 0 });
    expect(awaited.keys.size).toBe(0);
  });

  it('with `levels`, waits while what is drawn over a tile is more levels above it', () => {
    const [aa] = tileChildren(a);
    const [aaa] = tileChildren(aa);
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    const wanted = [{ key: aaa, priority: 1 }];
    // Drawn from its grandparent: two levels coarse, waited for.
    expect(
      reliefLoading(
        wanted,
        key => key === root || key === a,
        () => 'loading',
        awaited,
        1,
      ),
    ).toEqual({ settled: 0, loading: 1, queued: 0 });
    // Its parent in: a level coarse, settled.
    expect(
      reliefLoading(
        wanted,
        key => key === root || key === a || key === aa,
        () => 'loading',
        awaited,
        1,
      ),
    ).toEqual({ settled: 1, loading: 0, queued: 0 });
  });
});

describe('dataTileLoading', () => {
  // A base level of depth 1: the root and its four children.
  const children = tileChildren(root);
  const baseKeys = [root, ...children];
  const [deep] = tileChildren(tileChildren(children[0])[0]);
  const [pinned] = tileChildren(tileChildren(children[3])[0]);
  const storeOf = (settled: number, loading: number[]) =>
    ({
      baseKeys,
      baseDepth: 1,
      baseSettledCount: settled,
      streamer: {
        pending: (key: number) => (loading.includes(key) ? 'loading' : null),
      },
    }) as unknown as Parameters<typeof dataTileLoading>[0];
  const wanted = [
    { key: deep, priority: 1 },
    // The base level's own, under what is placed on the ground, and fetched ahead: not waited for.
    { key: children[2], priority: 1 },
    { key: pinned, priority: PINNED_TILE_PRIORITY },
    { key: tileChildren(children[1])[0], priority: PREFETCH_TILE_PRIORITY },
  ];

  it('waits for the base level first, every tile of it not back yet, asked for or not', () => {
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    expect(
      dataTileLoading(
        storeOf(2, [children[1], deep, pinned]),
        wanted,
        () => false,
        awaited,
      ),
    ).toEqual({ settled: 2, loading: 2, queued: 2 });
  });

  it('then the view, until what is drawn over it is a level coarse at most', () => {
    const awaited: ReliefAwaited = { keys: new Set(), settled: 0 };
    const store = storeOf(5, [deep]);
    const inBase = (key: number) => baseKeys.includes(key);
    expect(dataTileLoading(store, wanted, inBase, awaited)).toEqual({
      settled: 5,
      loading: 1,
      queued: 0,
    });
    const parent = tileChildren(children[0])[0];
    expect(
      dataTileLoading(
        store,
        wanted,
        key => inBase(key) || key === parent,
        awaited,
      ),
    ).toEqual({ settled: 6, loading: 0, queued: 0 });
  });
});
