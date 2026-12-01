import { describe, expect, it } from 'vitest';
import {
  stackRelease,
  stackSea,
  surfaceZone,
} from '../src/components/Zones/zone-defs';
import { createGeneratorRouter } from '../src/contexts/generator-router';
import { DEFAULT_GENERATOR_AFFINITY } from '../src/contexts/GeneratorsContextProvider';
import { TileStreamer } from '../src/sdk/tiles/tile-streamer';

describe('a pool of generator registries', () => {
  it('sends each call to the least busy, but a group always to one', () => {
    const router = createGeneratorRouter(3, {
      zone: 'stack',
      release: 'stack',
    });
    const [a, doneA] = router.start('tile');
    const [b] = router.start('tile');
    const [c] = router.start('tile');
    expect(new Set([a, b, c])).toEqual(new Set([0, 1, 2]));
    doneA();
    // `a` is free again: the next call goes there; and the group stays where it began.
    const [zone] = router.start('zone');
    expect(zone).toBe(a);
    for (let i = 0; i < 5; i++) {
      expect(router.start('release')[0]).toBe(zone);
      expect(router.start('zone')[0]).toBe(zone);
    }
    expect(router.start('tile')[0]).not.toBe(zone);
  });

  it('keeps the zone stack’s generators together by default', () => {
    expect(DEFAULT_GENERATOR_AFFINITY[surfaceZone]).toBeDefined();
    expect(DEFAULT_GENERATOR_AFFINITY[stackSea]).toBe(
      DEFAULT_GENERATOR_AFFINITY[surfaceZone],
    );
    expect(DEFAULT_GENERATOR_AFFINITY[stackRelease]).toBe(
      DEFAULT_GENERATOR_AFFINITY[surfaceZone],
    );
  });
});

describe('TileStreamer lanes', () => {
  it('loads each lane up to its concurrency, one never waiting behind the other', () => {
    const started: number[] = [];
    const streamer = new TileStreamer<number>(
      {
        load: key => {
          started.push(key);
          return new Promise<number>(() => {});
        },
        bytes: () => 1,
      },
      { concurrency: 2 },
    );
    streamer.update(
      [],
      [
        { key: 1, priority: 9 },
        { key: 2, priority: 8 },
        { key: 3, priority: 7 },
        { key: 11, priority: 1, lane: 1 },
        { key: 12, priority: 0, lane: 1 },
        { key: 13, priority: 0, lane: 1 },
      ],
    );
    expect(started.sort((x, y) => x - y)).toEqual([1, 2, 11, 12]);
    expect(streamer.stats.queued).toBe(2);
  });
});
