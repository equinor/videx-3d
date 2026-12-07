import type { TileWant } from './tile-streamer';

// ⚠️ Free of three.js.

/**
 * What a choice at one step of {@link fitTileBudget} holds and wants: the tiles that must
 * stay in for it (drawn, gone through to reach them, kept ahead) and those it asks for.
 *
 * @group Tiles
 */
export type TileBudgetChoice = {
  held: Iterable<number>;
  /** in the order to ask for them: the first kept where not all fit */
  want: readonly TileWant[];
};

/**
 * What {@link fitTileBudget} settled on.
 *
 * @group Tiles
 */
export type TileBudgetFit<C extends TileBudgetChoice> = {
  /** the step taken: 0 as asked, each further one coarser (the caller's order) */
  step: number;
  choice: C;
  /** what to ask for: the choice's, trimmed to the room left at the last step */
  want: TileWant[];
  /** the tiles that must stay in, `keep` and what the choice holds, each once: their size */
  held: number;
  /** what is held and asked for, each once, its size: no more than `capacity` but where `over` */
  used: number;
  /** even at the last step, what must stay in passes `capacity`: nothing is asked for */
  over: boolean;
};

/**
 * Fits what a view holds and asks for into `capacity`: the choice at step 0, and each step
 * after it — coarser, in the caller's order — until what must stay in (`keep`: what is shown,
 * pinned, never let go) with what the choice holds and wants fits; at the last step, what it
 * wants is trimmed to the room left, in the order it lists them. From step 0 every time, so the
 * same inputs fit the same way whatever came before. Each key counts once, by its `size`: 1, a
 * count of tiles, where omitted; its bytes where tiles differ (a tile not in yet: an estimate).
 *
 * Without it, a streamer asked for more than it holds lets go of tiles still wanted, and
 * loads them again, without end; and tiles came in with no texture slot to draw them from
 * (2026-12-02).
 *
 * @group Tiles
 */
export function fitTileBudget<C extends TileBudgetChoice>(options: {
  capacity: number;
  keep: Iterable<number>;
  /** the last step: `choose` is asked for 0…`steps` */
  steps: number;
  choose: (step: number) => C;
  /** what a tile takes of `capacity`. Default 1 */
  size?: (key: number) => number;
}): TileBudgetFit<C> {
  const { capacity, steps, choose } = options;
  const size = options.size ?? (() => 1);
  const keep = new Set(options.keep);
  const total = (keys: Iterable<number>) => {
    let sum = 0;
    for (const key of keys) sum += size(key);
    return sum;
  };
  const kept = total(keep);
  for (let step = 0; ; step++) {
    const choice = choose(step);
    const held = new Set(keep);
    let holds = kept;
    for (const key of choice.held)
      if (!held.has(key)) {
        held.add(key);
        holds += size(key);
      }
    const asked = new Set<number>();
    for (const { key } of choice.want) if (!held.has(key)) asked.add(key);
    const used = holds + total(asked);
    if (used <= capacity) {
      return {
        step,
        choice,
        want: [...choice.want],
        held: holds,
        used,
        over: false,
      };
    }
    if (step < steps) continue;
    // The last step, still over: the most wanted that fit.
    const room = Math.max(capacity - holds, 0);
    const want: TileWant[] = [];
    const taken = new Set<number>();
    let takes = 0;
    for (const entry of choice.want) {
      if (takes >= room) break;
      if (held.has(entry.key)) continue;
      if (!taken.has(entry.key)) {
        const s = size(entry.key);
        if (takes + s > room) break;
        taken.add(entry.key);
        takes += s;
      }
      want.push(entry);
    }
    return {
      step,
      choice,
      want,
      held: holds,
      used: holds + takes,
      over: holds > capacity,
    };
  }
}
