import { describe, expect, it } from 'vitest';
import { SquareContents } from '../src/sdk/tiles/square-contents';
import { tileChildren, tileKey } from '../src/sdk/tiles/tile-keys';

// A source whose builds resolve when told: each square's content its key, 100 bytes.
function deferred(
  covered = (_: number) => true,
  nothing = new Set<number>(),
  budget = 250,
) {
  const pending = new Map<number, () => void>();
  const asked: number[] = [];
  const contents = new SquareContents<number>(
    {
      key: 'test',
      covers: covered,
      build: key =>
        new Promise(resolve => {
          asked.push(key);
          pending.set(key, () => resolve(nothing.has(key) ? null : key));
        }),
      bytes: () => 100,
    },
    { budget, concurrency: 2 },
  );
  const finish = async (key: number) => {
    pending.get(key)!();
    pending.delete(key);
    await Promise.resolve();
    await Promise.resolve();
  };
  return { contents, asked, finish };
}

describe('SquareContents', () => {
  const parent = tileKey(4, 3, 5);
  const [a, b, c] = tileChildren(parent);

  it('builds the most wanted first, a few at a time, and keeps the rest wanted', async () => {
    const { contents, asked, finish } = deferred();
    contents.want(a, 1);
    contents.want(b, 3);
    contents.want(c, 2);
    contents.update();
    expect(asked).toEqual([b, c]);
    await finish(b);
    contents.update();
    expect(asked).toEqual([b, c, a]);
    expect(contents.get(b)).toBe(b);
  });

  it('draws a square from its nearest ancestor built while it builds, then from its own', async () => {
    const { contents, finish } = deferred();
    contents.want(parent, 1);
    contents.update();
    expect(contents.find(a)).toBe(-1);
    await finish(parent);
    expect(contents.find(a)).toBe(parent);
    contents.want(a, 1);
    contents.update();
    await finish(a);
    expect(contents.find(a)).toBe(a);
  });

  it('draws nothing where nothing lies: not covered, or an ancestor built with nothing', async () => {
    const { contents, finish } = deferred(key => key !== c, new Set([parent]));
    expect(contents.find(c)).toBe(-1);
    contents.want(c, 1);
    contents.update();
    expect(contents.pending).toBe(0);
    contents.want(parent, 1);
    contents.update();
    await finish(parent);
    expect(contents.find(a)).toBe(-1);
  });

  it('lets the least recently used go over its budget, never what was drawn this frame or the last', async () => {
    const { contents, finish } = deferred(undefined, undefined, 150);
    for (const key of [a, b]) contents.want(key, 1);
    contents.update();
    await finish(a);
    await finish(b);
    contents.want(c, 1);
    contents.update();
    await finish(c);
    // 300 bytes over 150: `b` drawn this frame and `c` just built are kept, over the budget.
    contents.touch([b]);
    contents.update();
    expect(contents.get(a)).toBeUndefined();
    expect(contents.get(b)).toBe(b);
    expect(contents.get(c)).toBe(c);
    expect(contents.heldBytes).toBe(200);
    // Drawn no longer: let go down to the budget.
    contents.update();
    contents.update();
    expect(contents.heldBytes).toBeLessThanOrEqual(150);
  });
});
