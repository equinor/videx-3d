import { describe, expect, it } from 'vitest';
import { fitTileBudget } from '../src/sdk/tiles/tile-budget';

// A choice at each step: `held` tiles numbered from `from`, `wanted` more after them, listed
// the most wanted first.
const choiceOf = (from: number, held: number, wanted: number) => ({
  held: Array.from({ length: held }, (_, n) => from + n),
  want: Array.from({ length: wanted }, (_, n) => ({
    key: from + held + n,
    priority: wanted - n,
  })),
});

describe('fitTileBudget', () => {
  it('takes the choice as asked where it fits', () => {
    const asked: number[] = [];
    const fit = fitTileBudget({
      capacity: 10,
      keep: [100, 101],
      steps: 3,
      choose: step => {
        asked.push(step);
        return choiceOf(0, 4, 4);
      },
    });
    expect(asked).toEqual([0]);
    expect(fit).toMatchObject({ step: 0, held: 6, used: 10, over: false });
    expect(fit.want.length).toBe(4);
  });

  it('goes a step coarser at a time, from the first, until it fits', () => {
    // Each step holds and wants less.
    const sizes = [
      [8, 6],
      [6, 4],
      [4, 2],
    ];
    const run = () => {
      const asked: number[] = [];
      const fit = fitTileBudget({
        capacity: 8,
        keep: [100, 101],
        steps: 2,
        choose: step => {
          asked.push(step);
          return choiceOf(0, sizes[step][0], sizes[step][1]);
        },
      });
      return { asked, fit };
    };
    const { asked, fit } = run();
    expect(asked).toEqual([0, 1, 2]);
    expect(fit).toMatchObject({ step: 2, held: 6, used: 8, over: false });
    // The same inputs, the same fit.
    expect(run().fit).toEqual(fit);
  });

  it('at the last step, asks only for those first in its list that fit', () => {
    const fit = fitTileBudget({
      capacity: 7,
      keep: [100],
      steps: 1,
      choose: () => choiceOf(0, 4, 5),
    });
    expect(fit.step).toBe(1);
    expect(fit.over).toBe(false);
    expect(fit.want.map(({ key }) => key)).toEqual([4, 5]);
    expect(fit.used).toBe(7);
  });

  it('never lets what must stay in go: past the capacity, it asks for nothing', () => {
    const keep = Array.from({ length: 6 }, (_, n) => 100 + n);
    const fit = fitTileBudget({
      capacity: 8,
      keep,
      steps: 0,
      choose: () => choiceOf(0, 4, 3),
    });
    expect(fit).toMatchObject({ held: 10, over: true });
    expect(fit.want).toEqual([]);
  });

  it('counts each tile once: held twice, or wanted where it is held', () => {
    const fit = fitTileBudget({
      capacity: 4,
      keep: [0, 1],
      steps: 0,
      choose: () => ({
        held: [1, 2, 2],
        want: [
          { key: 2, priority: 1 },
          { key: 3, priority: 1 },
          { key: 3, priority: 0, lane: 1 },
        ],
      }),
    });
    expect(fit).toMatchObject({ step: 0, held: 3, used: 4, over: false });
  });

  it('weighs each tile by its size, asking in its list order up to the first that does not fit', () => {
    // Tiles 0–3 are 10 each; 4 is 50.
    const size = (key: number) => (key === 4 ? 50 : 10);
    const choose = () => ({
      held: [0, 1],
      want: [4, 2, 3].map((key, n) => ({ key, priority: 3 - n })),
    });
    expect(
      fitTileBudget({ capacity: 100, keep: [], steps: 0, choose, size }),
    ).toMatchObject({ step: 0, held: 20, used: 90, over: false });
    const fit = fitTileBudget({
      capacity: 60,
      keep: [],
      steps: 0,
      choose,
      size,
    });
    expect(fit.want.map(({ key }) => key)).toEqual([]);
    expect(fit).toMatchObject({ held: 20, used: 20, over: false });
  });
});
