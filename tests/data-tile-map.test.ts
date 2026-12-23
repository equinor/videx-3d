// A minimap beside the main view, on the same store (documents/working/tiles-redesign.md, "Tiles as a
// service"): the contracts' session (relief-session) with a minimap following the camera
// (`TopDownTileSelection`, as `GeoMap` draws from the World's data tiles) against the same
// session without one. The tiles only the map draws are built with their relief alone, in a
// lane of their own a load at a time, and meshed only once the main view wants them; the main
// view still holds its contracts, and settles at the saved views about as fast.
//
// Heavy (the demo reliefs' tiles are built for real): `npm run test:heavy`. Needs the demo
// reliefs (`npm run generate-relief`). Logs the builds, their real time, and the frames to
// settle at each saved view.

import { beforeAll, describe, expect, it } from 'vitest';
import { tileDepth } from '../src/sdk/tiles/tile-keys';
import {
  buildTimes,
  DataTileHarness,
  type DataFrameRecord,
} from './data-tile-harness';
import { HAS_RELIEF_DATA } from './relief-demo-harness';
import { pingPongs, runSession, type Tagged } from './relief-session';

type Run = Awaited<ReturnType<typeof runSession<DataFrameRecord>>> & {
  h: DataTileHarness;
};

// The phases held at a saved view until settled.
const VIEWS = ['view 1', 'view 2', 'view 3', 'view 1 at last'];

// Frames a phase took for the main view's drawing to stop changing: its last frame drawing
// other squares, or other tiles over them, than the frame before.
function settledAfter(records: Tagged<DataFrameRecord>[], phase: string) {
  const held = records.filter(r => r.phase === phase);
  let last = 0;
  for (let i = 1; i < held.length; i++) {
    const [a, b] = [held[i - 1].drawn, held[i].drawn];
    let same = a.size === b.size;
    if (same)
      for (const [key, data] of b) if (a.get(key) !== data) same = false;
    if (!same || held[i].blending > 0) last = i;
  }
  return last;
}

const mean = (values: number[]) =>
  values.reduce((sum, v) => sum + v, 0) / Math.max(values.length, 1);

describe.skipIf(!HAS_RELIEF_DATA)(
  'a minimap beside the main view, on the same store',
  { tags: ['heavy'] },
  () => {
    let alone: Run;
    let withMap: Run;
    beforeAll(async () => {
      const a = new DataTileHarness();
      alone = { h: a, ...(await runSession(a)) };
      const m = new DataTileHarness(undefined, undefined, { map: true });
      withMap = { h: m, ...(await runSession(m)) };
      const settles = VIEWS.map(
        phase =>
          `${phase} ${settledAfter(alone.records, phase)} → ${settledAfter(withMap.records, phase)}`,
      );
      console.info(
        `builds alone ${JSON.stringify(alone.h.builds)}, with the map ${JSON.stringify(withMap.h.builds)}; ` +
          `real ms a build: relief ${mean(buildTimes.relief).toFixed(1)} (${buildTimes.relief.length}), meshes ${mean(buildTimes.meshes).toFixed(1)} (${buildTimes.meshes.length}); ` +
          `frames to settle, alone → with the map: ${settles.join(', ')}`,
      );
    }, 900_000);

    it('the main view holds its contracts beside it (C1, C3, C4, C6, C7)', () => {
      const { h, records, settled } = withMap;
      const unsettled = h.unsettled().length;
      const holes = records.filter(r => r.kind === 'move' && r.holes > 0);
      const pongs = pingPongs(records);
      const isBase = (key: number) => tileDepth(key) <= h.store.baseDepth;
      const firstOther = h.asked.findIndex(key => !isBase(key));
      const askedFirst = new Set(h.asked.slice(0, firstOther));
      const late = h.store.baseKeys.filter(key => !askedFirst.has(key));
      const coarser = records.filter(r => r.coarser.length > 0);
      expect({
        settled,
        unsettled,
        holes: holes.length,
        pongs: pongs.length,
        late: late.length,
        evicted: h.baseEvicted.length,
        coarser: coarser.length,
      }).toEqual({
        settled: true,
        unsettled: 0,
        holes: 0,
        pongs: 0,
        late: 0,
        evicted: 0,
        coarser: 0,
      });
    });

    it('builds what only the map draws with its relief alone, and meshes onto it as the main view wants it', () => {
      const { builds } = withMap.h;
      expect(alone.h.builds.relief + alone.h.builds.meshes).toBe(0);
      expect(builds.relief).toBeGreaterThan(0);
      // No tile is built whole twice: those the main view wants of the map's are meshed onto
      // the relief in.
      expect(builds.whole + builds.meshes).toBeLessThanOrEqual(
        alone.h.builds.whole + builds.meshes,
      );
    });

    it('the main view settles at the saved views about as fast beside it', () => {
      const slower = VIEWS.map(phase => {
        const without = settledAfter(alone.records, phase);
        const beside = settledAfter(withMap.records, phase);
        return { phase, without, beside };
      }).filter(
        ({ without, beside }) => beside > Math.max(without * 1.15, without + 6),
      );
      expect(slower).toEqual([]);
    });

    it('the map is drawn as deep as it asks once settled', () => {
      const last = withMap.records[withMap.records.length - 1].map!;
      expect(last.drawn).toBeGreaterThan(0);
      expect(last.sharp).toBe(last.drawn);
    });
  },
);
