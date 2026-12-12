import { describe, expect, it } from 'vitest';
import {
  manualReliefCoarser,
  manualReliefFiner,
  manualReliefSelection,
} from '../src/components/Scenery/scenery-relief-manual';
import { tileChildren, tileKey } from '../src/sdk/tiles/tile-keys';

describe('manual relief tiles', () => {
  const tile = tileKey(3, 2, 5);
  const [a, b, c, d] = tileChildren(tile);

  it('draws a tile finer, a leaf too, and coarser back', () => {
    const tiles = new Set([tile, tileKey(3, 3, 5)]);
    expect(manualReliefFiner(tiles, tile, 19)).toBe(true);
    expect([...tiles].sort()).toEqual([a, b, c, d, tileKey(3, 3, 5)].sort());
    // Two levels down under one child; coarser from any tile under the tile takes it all back.
    manualReliefFiner(tiles, b, 19);
    expect(manualReliefCoarser(tiles, tileChildren(b)[2])).toBe(true);
    expect(manualReliefCoarser(tiles, c)).toBe(true);
    expect([...tiles].sort()).toEqual([tile, tileKey(3, 3, 5)].sort());
  });

  it('changes only tiles drawn, and no deeper than the deepest', () => {
    const tiles = new Set([tile]);
    expect(manualReliefFiner(tiles, a, 19)).toBe(false);
    expect(manualReliefFiner(tiles, tile, 3)).toBe(false);
    const root = tileKey(0, 0, 0);
    expect(manualReliefCoarser(new Set([root]), root)).toBe(false);
    expect([...tiles]).toEqual([tile]);
  });

  it('draws those in, and fills the rest from an ancestor in while they load', () => {
    const isIn = (key: number) => key === tile || key === a;
    const selection = manualReliefSelection(new Set([a, b]), isIn);
    expect(selection.draw).toEqual([a]);
    expect(selection.fills).toEqual([{ key: b, source: tile }]);
    expect(selection.want).toEqual([{ key: b, priority: 1 }]);
    // Every ancestor kept in, for the fills and the edges blended toward a parent.
    expect(selection.split.has(tile)).toBe(true);
    expect(selection.split.has(tileKey(0, 0, 0))).toBe(true);
  });
});
