import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { FlowGrid, type GeoFlowGrid } from '../src/sdk/layers/flow-field';

/** A grid whose flow at each node is what `at` gives there: toward the east and the north. */
function gridOf(
  place: Pick<GeoFlowGrid, 'west' | 'north' | 'cell' | 'nx' | 'ny'>,
  at: (i: number, j: number) => [number, number],
): GeoFlowGrid {
  const nodes = Array.from({ length: place.nx * place.ny }, (_, k) =>
    at(k % place.nx, Math.floor(k / place.nx)),
  );
  return {
    ...place,
    eastward: nodes.map(n => n[0]),
    northward: nodes.map(n => n[1]),
  };
}

const texel = (grid: FlowGrid, i: number, j: number) => {
  const { data, width } = grid.uniforms.uFlowGrid.value.image;
  return [0, 1, 2].map(c =>
    DataUtils.fromHalfFloat((data as Uint16Array)[4 * (j * width + i) + c]),
  );
};

describe('FlowGrid', () => {
  it('holds the flow toward the east and north, and none where either is missing', () => {
    const grid = new FlowGrid(
      gridOf({ west: 0, north: 60, cell: [0.5, 0.25], nx: 3, ny: 2 }, (i, j) =>
        i === 1 && j === 0 ? [Number.NaN, 1] : [i, -3 * j],
      ),
    );
    expect(texel(grid, 2, 1)).toEqual([2, -3, 1]);
    expect(texel(grid, 1, 0)).toEqual([0, 0, 0]);
    expect(grid.greatest).toBeCloseTo(Math.hypot(2, 3), 9);
    expect(grid.uniforms.uFlowGridPlace.value.toArray()).toEqual([
      0, 60, 0.5, 0.25,
    ]);
    grid.dispose();
  });

  it('is there between its nodes, and neither past its edges nor by a missing one', () => {
    const grid = new FlowGrid(
      gridOf({ west: -2, north: 60, cell: 1, nx: 5, ny: 4 }, (i, j) =>
        i === 3 && j === 1 ? [Number.NaN, Number.NaN] : [1, 1],
      ),
    );
    expect(grid.covers(58.5, -1.5)).toBe(true);
    expect(grid.covers(60, -2)).toBe(true);
    expect(grid.covers(57, 2)).toBe(true);
    expect(grid.covers(60.1, 0)).toBe(false);
    expect(grid.covers(56.9, 0)).toBe(false);
    expect(grid.covers(58, 2.1)).toBe(false);
    expect(grid.covers(58, -2.1)).toBe(false);
    // The node missing, and up to about half way to its neighbours.
    expect(grid.covers(59, 1)).toBe(false);
    expect(grid.covers(59, 0.6)).toBe(false);
    expect(grid.covers(59, 0.4)).toBe(true);
  });

  it('goes on round the Earth, its last column the first or not', () => {
    for (const nx of [36, 37]) {
      const grid = new FlowGrid(
        gridOf({ west: 0, north: 90, cell: 10, nx, ny: 19 }, () => [1, 0]),
      );
      expect(grid.uniforms.uFlowGrid.value.image.width).toBe(36);
      expect(grid.uniforms.uFlowGridRound.value).toBe(1);
      for (const longitude of [-179.9, -5, 0, 5, 179.9, 355, 359.9])
        expect(grid.covers(0, longitude)).toBe(true);
    }
    // Across the date line, not round.
    const across = new FlowGrid(
      gridOf({ west: 170, north: 10, cell: 1, nx: 21, ny: 3 }, () => [1, 0]),
    );
    expect(across.covers(9, 175)).toBe(true);
    expect(across.covers(9, -175)).toBe(true);
    expect(across.covers(9, -169)).toBe(false);
    expect(across.covers(9, 0)).toBe(false);
  });
});
