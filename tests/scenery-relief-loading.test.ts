// What the relief's progress display is told (`reliefLoading`), from explicit wants and tiles in.

import { describe, expect, it } from 'vitest';
import {
  reliefLoading,
  type ReliefAwaited,
} from '../src/components/Scenery/scenery-relief-loading';
import { tileChildren, tileKey } from '../src/sdk/tiles/tile-keys';
import { PREFETCH_TILE_PRIORITY } from '../src/sdk/tiles/quadtree';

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
});
