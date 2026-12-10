import { describe, expect, it } from 'vitest';
import type { SceneryReliefDrawn } from '../src/components/Scenery/scenery-relief-hub';
import { SceneryReliefHub } from '../src/components/Scenery/scenery-relief-hub';
import {
  WorldReliefHeights,
  type WorldReliefHeightsTiles,
} from '../src/components/World/world-relief-heights';
import { RELIEF_TILES } from '../src/components/World/world-tiles';
import { GEO_TILE_ROOTS } from '../src/sdk/tiles/geo-tile-keys';
import { tileChildren } from '../src/sdk/tiles/tile-keys';

type FakeTile = { min: number; max: number };

// A relief store with the tiles in `tiles`, as far as the heights read it.
function fakeStore(tiles: Map<number, FakeTile>) {
  return {
    version: 0,
    get: (key: number) => tiles.get(key),
    heightAt: () => 42,
    streamer: { keys: () => tiles.keys() },
    onChange: () => () => {},
  };
}

// A World's tiles holding `store` as its relief store, or none.
function fakeTiles(store: ReturnType<typeof fakeStore> | null) {
  const listeners = new Set<() => void>();
  const tiles = {
    current: store,
    store: (name: string) => (name === RELIEF_TILES ? tiles.current : null),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => listeners.forEach(listener => listener()),
  };
  return tiles;
}

const root = GEO_TILE_ROOTS[0];
const child = tileChildren(root)[2];
const grandchild = tileChildren(child)[1];

describe('WorldReliefHeights', () => {
  it("takes a tile's range from the finest tile in over it", () => {
    const tiles = new Map<number, FakeTile>([[child, { min: -300, max: 900 }]]);
    const heights = new WorldReliefHeights(
      fakeTiles(fakeStore(tiles)) as unknown as WorldReliefHeightsTiles,
      new SceneryReliefHub(),
    );
    expect(heights.rangeAt(grandchild)).toEqual([-300, 900]);
    expect(heights.rangeAt(child)).toEqual([-300, 900]);
    expect(heights.rangeAt(root)).toBeNull();
    tiles.set(grandchild, { min: 10, max: 20 });
    expect(heights.rangeAt(grandchild)).toEqual([10, 20]);
  });

  it('answers from the relief store once there is one, else from the hub', () => {
    const hub = new SceneryReliefHub();
    hub.current = {
      heightAt: () => 7,
      rangeAt: () => [1, 2],
      highest: 99,
      resident: 3,
    } as unknown as SceneryReliefDrawn;
    const tiles = fakeTiles(null);
    const heights = new WorldReliefHeights(
      tiles as unknown as WorldReliefHeightsTiles,
      hub,
    );
    expect(heights.heightAt(0, 0)).toBe(7);
    expect(heights.highest).toBe(99);
    const before = heights.version;

    tiles.current = fakeStore(new Map([[root, { min: -50, max: 1200 }]]));
    tiles.notify();
    expect(heights.heightAt(0, 0)).toBe(42);
    expect(heights.rangeAt(child)).toEqual([-50, 1200]);
    expect(heights.highest).toBe(1200);
    expect(heights.version).not.toBe(before);
  });

  it('finds the highest ground again as the tiles in change', () => {
    const tiles = new Map<number, FakeTile>([[root, { min: 0, max: 500 }]]);
    const store = fakeStore(tiles);
    const heights = new WorldReliefHeights(
      fakeTiles(store) as unknown as WorldReliefHeightsTiles,
      new SceneryReliefHub(),
    );
    expect(heights.highest).toBe(500);
    tiles.set(child, { min: 0, max: 2400 });
    store.version++;
    expect(heights.highest).toBe(2400);
  });
});
