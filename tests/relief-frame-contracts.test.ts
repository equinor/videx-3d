// Contracts of the relief's tiles over time, on the stage's frame loop (relief-frame-harness):
// a session as a user has it — in from space to the skerries off Stavanger, over to
// Lysefjorden, three views saved and jumped between at random, a fast zoom out — then:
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
import {
  HAS_RELIEF_DATA,
  ReliefFrameHarness,
  type FrameRecord,
  type Pose,
} from './relief-frame-harness';

const SPACE: Pose = { lat: 58.95, lon: 5.52, altitude: 2_000_000 };
// Over the skerries off Stavanger, looking in toward the coast.
const SKERRIES: Pose = {
  lat: 58.95,
  lon: 5.45,
  altitude: 3_000,
  look: [58.98, 5.58],
};
// View 1: 1 km over Lysefjorden's eastern part, looking up the fjord to Lysebotn.
const V1: Pose = {
  lat: 59.015,
  lon: 6.42,
  altitude: 1_000,
  look: [59.055, 6.64],
};
// View 2: 55 km over it, nearly straight down.
const V2: Pose = {
  lat: 59.0,
  lon: 6.45,
  altitude: 55_000,
  look: [59.05, 6.45],
};
// View 3: as high, further north.
const V3: Pose = {
  lat: 60.0,
  lon: 6.3,
  altitude: 55_000,
  look: [60.05, 6.3],
};
const JUMPS = 30;
// Another order of jumps and waits: RELIEF_SESSION_SEED=<n>.
const SEED = Number(process.env.RELIEF_SESSION_SEED ?? 20261204);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// Between two poses: evenly in the log of the altitude, as a wheel zooms.
function between(a: Pose, b: Pose, s: number): Pose {
  const look =
    a.look && b.look
      ? ([lerp(a.look[0], b.look[0], s), lerp(a.look[1], b.look[1], s)] as [
          number,
          number,
        ])
      : (b.look ?? a.look);
  return {
    lat: lerp(a.lat, b.lat, s),
    lon: lerp(a.lon, b.lon, s),
    altitude: Math.exp(lerp(Math.log(a.altitude), Math.log(b.altitude), s)),
    look,
  };
}

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Tagged = FrameRecord & { phase: string; kind: 'move' | 'hold' };
// A tile drawn, let go and drawn again while the camera held still.
type PingPong = { phase: string; frame: number; key: number; depth: number };

async function session() {
  const h = new ReliefFrameHarness();
  const records: Tagged[] = [];
  const move = async (
    phase: string,
    a: Pose,
    b: Pose,
    frames: number,
    ease = false,
  ) => {
    for (let f = 1; f <= frames; f++) {
      const s = f / frames;
      const r = await h.step(between(a, b, ease ? 1 - (1 - s) ** 3 : s));
      records.push({ ...r, phase, kind: 'move' });
    }
  };
  const hold = async (phase: string, pose: Pose, frames: number) => {
    for (let f = 0; f < frames; f++)
      records.push({ ...(await h.step(pose)), phase, kind: 'hold' });
  };
  const settle = async (phase: string, pose: Pose, maxMs = 12_000) => {
    const { settled, records: held } = await h.settle(pose, maxMs);
    for (const r of held) records.push({ ...r, phase, kind: 'hold' });
    return settled;
  };

  await settle('space', SPACE, 4_000);
  await move('zoom in to the skerries', SPACE, SKERRIES, 180);
  await settle('skerries', SKERRIES);
  // What each saved view holds once settled there: together, what the jumps need in.
  const held = new Set<number>();
  const hold1 = async (phase: string, pose: Pose) => {
    await settle(phase, pose);
    for (const key of h.shown?.keep ?? []) held.add(key);
  };
  await move('fly to view 1', SKERRIES, V1, 180);
  await hold1('view 1', V1);
  await move('out and tilting to view 2', V1, V2, 90);
  await hold1('view 2', V2);
  await move('north to view 3', V2, V3, 120);
  await hold1('view 3', V3);
  // Jumps between the saved views, each held from a frame to settled.
  const rand = random(SEED);
  const views = [V1, V2, V3];
  let at = 2;
  for (let j = 0; j < JUMPS; j++) {
    const next = (at + 1 + Math.floor(rand() * 2)) % 3;
    at = next;
    const u = rand();
    const phase = `jump ${j + 1} to view ${next + 1}`;
    if (u < 0.35) await hold(phase, views[next], 1 + Math.floor(rand() * 5));
    else if (u < 0.7)
      await hold(phase, views[next], 6 + Math.floor(rand() * 90));
    else await settle(phase, views[next], 8_000);
  }
  // Back to view 1, a fast zoom out as a wheel eases, held there.
  await settle('back to view 1', V1, 8_000);
  await move('fast zoom out', V1, { ...V1, altitude: 55_000 }, 40, true);
  await hold('zoomed out', { ...V1, altitude: 55_000 }, 240);
  // View 1 once more, held until settled.
  const settled = await settle('view 1 at last', V1, 30_000);
  return { h, records, settled, held };
}

function pingPongs(records: Tagged[]): PingPong[] {
  const found: PingPong[] = [];
  let phase = '';
  let before = new Set<number>();
  let gone = new Set<number>();
  for (const r of records) {
    if (r.kind !== 'hold') {
      phase = '';
      continue;
    }
    const now = new Set(r.drawn.keys());
    if (r.phase !== phase) {
      phase = r.phase;
      gone = new Set();
    } else {
      for (const key of before) if (!now.has(key)) gone.add(key);
      for (const key of now)
        if (!before.has(key) && gone.has(key)) {
          found.push({ phase, frame: r.frame, key, depth: tileDepth(key) });
          gone.delete(key);
        }
    }
    before = now;
  }
  return found;
}

describe.skipIf(!HAS_RELIEF_DATA)(
  'relief tiles over a session (contracts)',
  { tags: ['heavy'] },
  () => {
    let run: Awaited<ReturnType<typeof session>>;
    beforeAll(async () => {
      run = await session();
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
