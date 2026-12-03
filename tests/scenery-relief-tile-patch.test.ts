import { describe, expect, it } from 'vitest';
import { createSceneryReliefTilePatch } from '../src/components/Scenery/scenery-relief-tiles';

describe('createSceneryReliefTilePatch', () => {
  it('lays a coarser patch over the same node coordinates, its nodes `step` apart', () => {
    // The vertex shader reads a node's height at its coordinates: every patch spans 0…8 here.
    for (const [cells, step] of [
      [8, 1],
      [4, 2],
      [2, 4],
    ]) {
      const patch = createSceneryReliefTilePatch(cells, 1, step);
      const position = patch.getAttribute('position');
      const xs = new Set<number>();
      for (let i = 0; i < position.count; i++) xs.add(position.getX(i));
      expect([...xs].sort((a, b) => a - b)).toEqual(
        Array.from({ length: cells + 1 }, (_, i) => i * step),
      );
      expect(patch.getIndex()!.count).toBe(6 * cells * cells);
    }
  });
});
