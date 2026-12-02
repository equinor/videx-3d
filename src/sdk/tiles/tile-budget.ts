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
  /** the tiles that must stay in: `keep` and what the choice holds, each once */
  held: number;
  /** what is held and asked for, each once: no more than `capacity` but where `over` */
  used: number;
  /** even at the last step, what must stay in passes `capacity`: nothing is asked for */
  over: boolean;
};

/**
 * Fits what a view holds and asks for into `capacity` tiles: the choice at step 0, and each
 * step after it — coarser, in the caller's order — until what must stay in (`keep`: what is
 * shown, pinned, never let go) with what the choice holds and wants fits; at the last step,
 * what it wants is trimmed to the room left, in the order it lists them. From step 0 every time,
 * so the same inputs fit the same way whatever came before. Each key counts once.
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
}): TileBudgetFit<C> {
  const { capacity, steps, choose } = options;
  const keep = new Set(options.keep);
  for (let step = 0; ; step++) {
    const choice = choose(step);
    const held = new Set(keep);
    for (const key of choice.held) held.add(key);
    const asked = new Set<number>();
    for (const { key } of choice.want) if (!held.has(key)) asked.add(key);
    const used = held.size + asked.size;
    if (used <= capacity) {
      return {
        step,
        choice,
        want: [...choice.want],
        held: held.size,
        used,
        over: false,
      };
    }
    if (step < steps) continue;
    // The last step, still over: the most wanted that fit.
    const room = Math.max(capacity - held.size, 0);
    const want: TileWant[] = [];
    const taken = new Set<number>();
    for (const entry of choice.want) {
      if (taken.size >= room) break;
      if (held.has(entry.key)) continue;
      if (!taken.has(entry.key)) taken.add(entry.key);
      want.push(entry);
    }
    return {
      step,
      choice,
      want,
      held: held.size,
      used: held.size + taken.size,
      over: held.size > capacity,
    };
  }
}
