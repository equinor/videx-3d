// The session the relief's contracts replay (relief-frame-contracts, data-tile-contracts): in from
// space to the skerries off Stavanger, over to Lysefjorden, three views saved and jumped between
// at random (`RELIEF_SESSION_SEED` another order), a fast zoom out, view 1 once more. Run on any
// driver: a frame loop stepped a frame at a time on a simulated clock.

import { tileDepth } from '../src/sdk/tiles/tile-keys';
import type { Pose } from './relief-frame-harness';

export const SPACE: Pose = { lat: 58.95, lon: 5.52, altitude: 2_000_000 };
// Over the skerries off Stavanger, looking in toward the coast.
export const SKERRIES: Pose = {
  lat: 58.95,
  lon: 5.45,
  altitude: 3_000,
  look: [58.98, 5.58],
};
// View 1: 1 km over Lysefjorden's eastern part, looking up the fjord to Lysebotn.
export const V1: Pose = {
  lat: 59.015,
  lon: 6.42,
  altitude: 1_000,
  look: [59.055, 6.64],
};
// View 2: 55 km over it, nearly straight down.
export const V2: Pose = {
  lat: 59.0,
  lon: 6.45,
  altitude: 55_000,
  look: [59.05, 6.45],
};
// View 3: as high, further north.
export const V3: Pose = {
  lat: 60.0,
  lon: 6.3,
  altitude: 55_000,
  look: [60.05, 6.3],
};
const JUMPS = 30;
// Another order of jumps and waits: RELIEF_SESSION_SEED=<n>.
const SEED = Number(process.env.RELIEF_SESSION_SEED ?? 20261204);

/** What a frame of a driver tells the contracts. */
export type SessionRecord = {
  frame: number;
  /** each tile drawn, with the tile whose data it draws */
  drawn: Map<number, number>;
  /** screen samples on the ground within sight, and those nothing drawn covers */
  samples: number;
  holes: number;
  /** tiles come in this frame that were in once before and let go */
  rebuilt: number;
};

/** A frame loop the session drives. */
export type SessionDriver<R extends SessionRecord> = {
  step(pose: Pose): Promise<R>;
  /** held at `pose` until nothing loads or changes, or `maxMs` passed */
  settle(
    pose: Pose,
    maxMs?: number,
  ): Promise<{ settled: boolean; records: R[] }>;
  /** what it holds in now (drawn, swapped from, and on the way to them) */
  held(): Iterable<number>;
};

export type Tagged<R> = R & { phase: string; kind: 'move' | 'hold' };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// Between two poses: evenly in the log of the altitude, as a wheel zooms. A pose looking straight
// down (no `look`) looks, as it starts or ends a move, at the point just north of under it: the
// camera turns over the move, not at once in its first frame.
function between(a: Pose, b: Pose, s: number): Pose {
  const from = a.look ?? ([a.lat + 0.001, a.lon] as [number, number]);
  const to = b.look ?? ([b.lat + 0.001, b.lon] as [number, number]);
  const look =
    a.look || b.look
      ? ([lerp(from[0], to[0], s), lerp(from[1], to[1], s)] as [number, number])
      : undefined;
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

/** The session on `h`: every frame, tagged with its phase; whether it settled at the end; what the three views held together. */
export async function runSession<R extends SessionRecord>(h: SessionDriver<R>) {
  const records: Tagged<R>[] = [];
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
    for (const key of h.held()) held.add(key);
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
  return { records, settled, held };
}

/** A tile drawn, let go and drawn again while the camera held still. */
export type PingPong = {
  phase: string;
  frame: number;
  key: number;
  depth: number;
};

export function pingPongs(
  records: readonly Tagged<SessionRecord>[],
): PingPong[] {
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
