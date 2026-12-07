// Contracts of the relief's tiles over time, on the stage's frame loop (relief-frame-harness):
// a session as a user has it (relief-session: in from space to the skerries off Stavanger, over
// to Lysefjorden, three views saved and jumped between at random, a fast zoom out), then:
//
// - C1, settles to the choice: held still, once nothing loads, every tile drawn in view is
//   drawn as chosen: none the choice splits, none drawn from an ancestor while its own is in.
// - C2, whatever the way there: what it settles to equals a fresh start at the same view.
// - C3, no holes on the move: through a zoom or a flight, the ground within sight is covered.
// - C4, no ping-pong: held still, no tile drawn, let go and drawn again.
// - C5, the saved views fit in together: what each holds once settled fits the budget, and
//   jumping between them builds no tile again.
//
// Heavy (the demo reliefs' tiles are built for real): `npm run test:heavy`. Needs the demo
// reliefs (`npm run generate-relief`).

import { beforeAll, describe, expect, it } from 'vitest';
import { tileDepth } from '../src/sdk/tiles/tile-keys';
import { HAS_RELIEF_DATA, ReliefFrameHarness } from './relief-frame-harness';
import { pingPongs, runSession, V1 } from './relief-session';

describe.skipIf(!HAS_RELIEF_DATA)(
  'relief tiles over a session (contracts)',
  { tags: ['heavy'] },
  () => {
    const h = new ReliefFrameHarness();
    let run: Awaited<ReturnType<typeof runSession>> & { h: ReliefFrameHarness };
    beforeAll(async () => {
      run = { h, ...(await runSession(h)) };
    }, 900_000);

    it('C1: held still, settles to the choice: every tile drawn in view is drawn as chosen', () => {
      const unsettled = run.h.unsettled();
      expect(
        {
          settled: run.settled,
          unsettled: unsettled.slice(0, 10),
          count: unsettled.length,
        },
        `${unsettled.length} tiles in view not drawn as chosen; settled ${run.settled}`,
      ).toEqual({ settled: true, unsettled: [], count: 0 });
    });

    it('C2: settles to the same tiles whatever the way there', async () => {
      const after = run.h.drawnInView();
      const fresh = new ReliefFrameHarness();
      const { settled } = await fresh.settle(V1, 30_000);
      const alone = fresh.drawnInView();
      const differ: string[] = [];
      for (const [key, data] of after)
        if (alone.get(key) !== data)
          differ.push(
            `session ${key}@${tileDepth(key)} from ${tileDepth(data)}`,
          );
      for (const [key, data] of alone)
        if (after.get(key) !== data)
          differ.push(`fresh ${key}@${tileDepth(key)} from ${tileDepth(data)}`);
      expect(
        { settled, differ: differ.slice(0, 12), count: differ.length },
        `${differ.length} differences: session ${after.size} tiles in view, fresh ${alone.size}`,
      ).toEqual({ settled: true, differ: [], count: 0 });
    }, 300_000);

    it('C3: on the move, the ground within sight is covered', () => {
      const holes = run.records
        .filter(r => r.kind === 'move' && r.holes > 0)
        .map(r => `${r.phase} frame ${r.frame}: ${r.holes} of ${r.samples}`);
      expect(holes.slice(0, 12), `${holes.length} frames with holes`).toEqual(
        [],
      );
    });

    it('C4: held still, no tile is drawn, let go and drawn again', () => {
      const found = pingPongs(run.records);
      const shown = found
        .slice(0, 12)
        .map(p => `${p.phase} frame ${p.frame}: ${p.key}@${p.depth}`);
      expect(shown, `${found.length} tiles drawn again after going`).toEqual(
        [],
      );
    });

    it('C5: the three views fit in together, and jumping between them builds no tile again', () => {
      const rebuilt = run.records
        .filter(r => r.phase.startsWith('jump') && r.rebuilt > 0)
        .reduce((sum, r) => sum + r.rebuilt, 0);
      expect(
        { held: run.held.size, fits: run.held.size <= run.h.capacity, rebuilt },
        `the views hold ${run.held.size} tiles of ${run.h.capacity}; ${rebuilt} built again in the jumps`,
      ).toEqual({ held: run.held.size, fits: true, rebuilt: 0 });
    });
  },
);
