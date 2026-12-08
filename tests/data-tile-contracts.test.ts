// The relief's contracts over time (relief-frame-contracts) on the data tiles prototype
// (data-tile-harness, documents/tiles-redesign.md): the same session, the same five contracts.
//
// - C1, settles to the choice: held still, once nothing loads, every tile drawn in view is
//   drawn as chosen: none the choice splits, none drawn from an ancestor while its own is in.
// - C2, whatever the way there: what it settles to equals a fresh start at the same view.
// - C3, no holes on the move: through a zoom or a flight, the ground within sight is covered.
// - C4, no ping-pong: held still, no tile drawn, let go and drawn again.
// - C5, the saved views fit in together: what each holds once settled fits the byte budget (the
//   base level outside it), and jumping between them builds few tiles again (at most 2 % of
//   those they hold).
// - C6, the base level first and for good: every tile of it is asked for before any other, and
//   none is ever let go.
// - C7, the finest in: no square is ever drawn from an ancestor while a tile between the two is
//   in.
//
// Heavy (the demo reliefs' tiles are built for real): `npm run test:heavy`. Needs the demo
// reliefs (`npm run generate-relief`). Logs what choosing what to draw costs the main thread.

import { beforeAll, describe, expect, it } from 'vitest';
import { tileDepth } from '../src/sdk/tiles/tile-keys';
import { DataTileHarness, type DataFrameRecord } from './data-tile-harness';
import { HAS_RELIEF_DATA } from './relief-frame-harness';
import { pingPongs, runSession, V1 } from './relief-session';

// The p-th share of `values`, sorted.
const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
};

describe.skipIf(!HAS_RELIEF_DATA)(
  'data tiles over a session (contracts)',
  { tags: ['heavy'] },
  () => {
    const h = new DataTileHarness();
    let run: Awaited<ReturnType<typeof runSession<DataFrameRecord>>> & {
      h: DataTileHarness;
    };
    beforeAll(async () => {
      run = { h, ...(await runSession(h)) };
      const chosen = run.records.filter(r => r.baseReady).map(r => r.chooseMs);
      const main = run.records.map(r => r.ms);
      const ms = (v: number) => v.toFixed(2);
      console.info(
        `what to draw, chosen on the main thread over ${chosen.length} frames: median ${ms(percentile(chosen, 0.5))} ms, p95 ${ms(percentile(chosen, 0.95))}, most ${ms(Math.max(...chosen))}; ` +
          `the main thread's tile work: median ${ms(percentile(main, 0.5))}, p95 ${ms(percentile(main, 0.95))}, most ${ms(Math.max(...main))}`,
      );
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
      const fresh = new DataTileHarness();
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

    it('C5: the three views fit in together, and jumping between them builds few tiles again', () => {
      // The base level is held outside the budget (TileStore).
      let bytes = 0;
      for (const key of run.held)
        if (tileDepth(key) > run.h.store.baseDepth)
          bytes += run.h.bytesOf.get(key) ?? 0;
      const mb = (b: number) => Math.round(b / 2 ** 20);
      const rebuilt = run.records
        .filter(r => r.phase.startsWith('jump') && r.rebuilt > 0)
        .reduce((sum, r) => sum + r.rebuilt, 0);
      // Relaxed (2026-12-07): the budget may let go of a few of the views' tiles on the flights
      // between them, at most 2 % of those they hold.
      const few = rebuilt <= Math.ceil(0.02 * run.held.size);
      expect(
        { fits: bytes <= run.h.budget, few },
        `the views hold ${run.held.size} tiles, ${mb(bytes)} MB of ${mb(run.h.budget)}; ${rebuilt} built again in the jumps`,
      ).toEqual({ fits: true, few: true });
    });

    it('C6: the base level is asked for before any other tile, and never let go', () => {
      const { asked, baseEvicted, store } = run.h;
      const isBase = (key: number) => tileDepth(key) <= store.baseDepth;
      const firstOther = asked.findIndex(key => !isBase(key));
      const base = new Set(store.baseKeys);
      const askedFirst = new Set(
        asked.slice(0, firstOther < 0 ? asked.length : firstOther),
      );
      const late = [...base].filter(key => !askedFirst.has(key));
      expect(
        { late: late.length, evicted: baseEvicted.length },
        `${late.length} of the base level's ${base.size} tiles asked for after the first other (at ${firstOther}); ${baseEvicted.length} let go`,
      ).toEqual({ late: 0, evicted: 0 });
    });

    it('C7: no square is drawn from an ancestor while a tile between the two is in', () => {
      const coarser = run.records
        .filter(r => r.coarser.length > 0)
        .map(
          r =>
            `${r.phase} frame ${r.frame}: ${r.coarser.slice(0, 3).join('; ')}`,
        );
      expect(
        coarser.slice(0, 12),
        `${coarser.length} frames drew a square coarser than the tiles in`,
      ).toEqual([]);
    });
  },
);
