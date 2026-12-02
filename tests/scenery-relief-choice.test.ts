// The stage's relief choice (`chooseReliefTiles`) from explicit inputs: a flat quadtree one
// root wide, the eye over its middle, tiles made up per depth. No data, no three.js.

import { describe, expect, it } from 'vitest';
import {
  chooseReliefTiles,
  RELIEF_BUDGET_STEPS,
  RELIEF_GROUND_PIXEL_ERROR,
  reliefPinning,
  type ReliefChoice,
  type ReliefChoiceInput,
} from '../src/components/Scenery/scenery-relief-choice';
import type { ReliefTile } from '../src/sdk/geometries/relief-tiles';
import type { QuadtreeLayout } from '../src/sdk/tiles/quadtree';
import {
  tileAddress,
  tileDepth,
  tileKey,
  tileParent,
} from '../src/sdk/tiles/tile-keys';

const R = 1024;
const ROOT = tileKey(0, 0, 0);
const HEIGHT = 60;
const LEAF_DEPTH = 7;

const squareOf = (key: number): [number, number, number] => {
  const [depth, i, j] = tileAddress(key);
  const size = R / 2 ** depth;
  return [i * size, j * size, size];
};

// The root's squares as they lie, the eye over its middle at `HEIGHT`; all within reach.
const layout: QuadtreeLayout = {
  roots: [ROOT],
  square: squareOf,
  distance: (key, minY, maxY) => {
    const [x, z, size] = squareOf(key);
    const dx = Math.max(x - R / 2, R / 2 - (x + size), 0);
    const dz = Math.max(z - R / 2, R / 2 - (z + size), 0);
    return Math.hypot(dx, dz, Math.max(minY - HEIGHT, HEIGHT - maxY, 0));
  },
  shows: () => true,
  width: key => squareOf(key)[2],
};

// Flat land 10 m over the sea: its error halves a level down; nothing finer from LEAF_DEPTH.
const made = (key: number): ReliefTile => ({
  key,
  cells: 32,
  heights: new Float32Array(0),
  normals: new Uint16Array(0),
  layers: new Uint8Array(0),
  min: 10,
  max: 10,
  error: 16 / 2 ** tileDepth(key),
  leaf: tileDepth(key) >= LEAF_DEPTH,
  edge: false,
});

function inputOf(
  resident: ReadonlySet<number>,
  split: ReadonlySet<number>,
  over: Partial<ReliefChoiceInput>,
): ReliefChoiceInput {
  const tile = (key: number) => (resident.has(key) ? made(key) : undefined);
  return {
    y: HEIGHT,
    perUnit: distance => 500 / Math.max(distance, 1),
    seen: R,
    reach: R,
    horizon: 4 * R,
    level: 0,
    wet: true,
    under: false,
    pixelError: 2,
    cellPixels: 64,
    detail: 1,
    layout,
    neighbours: () => [],
    tile,
    resident: tile,
    hidden: () => false,
    handed: [],
    pinned: [],
    overview: null,
    history: {
      split,
      overviewSplit: new Set(),
      overviewLowest: 0,
      overviewPixels: 2,
    },
    budget: { capacity: 1e6, keep: [] },
    ...over,
  };
}

// The view held while everything it wants comes in: its last choice.
function settle(over: Partial<ReliefChoiceInput> = {}): ReliefChoice {
  const resident = new Set([ROOT]);
  let split: ReadonlySet<number> = new Set();
  for (let round = 0; round < 40; round++) {
    const choice = chooseReliefTiles(inputOf(resident, split, over));
    split = choice.near.split;
    const wanted = choice.want.filter(
      ({ key, priority }) => priority >= 0 && !resident.has(key),
    );
    if (wanted.length === 0) return choice;
    for (const { key } of wanted) resident.add(key);
  }
  throw new Error('the choice never settled');
}

const deepestOver = (
  keys: readonly number[],
  [x0, z0, x1, z1]: [number, number, number, number],
) =>
  Math.max(
    0,
    ...keys
      .filter(key => {
        const [x, z, size] = squareOf(key);
        return x < x1 && z < z1 && x + size > x0 && z + size > z0;
      })
      .map(tileDepth),
  );

describe('chooseReliefTiles', () => {
  it('never splits a tile that is never seen', () => {
    expect(settle().near.draw.length).toBeGreaterThan(1);
    const hidden = settle({ hidden: () => true });
    expect(hidden.near.draw).toEqual([ROOT]);
    expect(hidden.info(ROOT)?.error).toBe(0);
  });

  it('splits over the ground handed out to its own, finer limit', () => {
    // A corner, far from the eye: coarse in the view's own choice.
    const square: [number, number, number, number] = [0, 0, 64, 64];
    const plain = deepestOver(settle().near.draw, square);
    const handed = deepestOver(settle({ handed: [square] }).near.draw, square);
    expect(RELIEF_GROUND_PIXEL_ERROR).toBeLessThan(2);
    expect(handed).toBeGreaterThan(plain);
  });

  it('eases toward the overview only where there is one', () => {
    expect(settle().easing).toBe(false);
    const withOverview = settle({ overview: { prepare: () => layout } });
    expect(withOverview.easing).toBe(true);
    expect(withOverview.overview).not.toBeNull();
  });

  it('goes coarser by its steps until what it holds fits', () => {
    const roomy = settle();
    expect(roomy.budget.step).toBe(0);
    expect(roomy.prefetching).toBe(true);
    const capacity = Math.floor(roomy.budget.used / 2);
    const tight = chooseReliefTiles(
      inputOf(
        new Set([ROOT, ...roomy.near.draw.flatMap(ancestors)]),
        roomy.near.split,
        { budget: { capacity, keep: [] } },
      ),
    );
    expect(tight.budget.step).toBeGreaterThan(0);
    expect(tight.prefetching).toBe(
      RELIEF_BUDGET_STEPS[tight.budget.step].prefetch,
    );
    // Within the capacity, or over it only at the last step.
    expect(tight.budget.used <= capacity || tight.budget.over).toBe(true);
  });

  it('asks for the pinned tiles first', () => {
    const pinned: [number, number, number, number][] = [[0, 0, 8, 8]];
    const input = inputOf(new Set([ROOT]), new Set(), { pinned });
    const pinning = reliefPinning(input)!;
    expect(pinning.want.length).toBeGreaterThan(0);
    const choice = chooseReliefTiles(input);
    expect(choice.want.slice(0, pinning.want.length)).toEqual(pinning.want);
  });
});

// A tile and every tile over it.
function ancestors(key: number): number[] {
  const out = [key];
  for (let at = key; tileDepth(at) > 0; ) out.push((at = tileParent(at)));
  return out;
}
