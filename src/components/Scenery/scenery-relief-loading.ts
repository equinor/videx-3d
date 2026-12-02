import { tileNearestIn } from '../../sdk/tiles/tile-keys';
import type { TileWant } from '../../sdk/tiles/tile-streamer';
import type { SceneryReliefLoading } from './scenery-progress';

// ⚠️ Free of React and three.js: what the relief's progress display is told, from one frame's
// wants and what is in.

/** The tiles a progress display waits for, from frame to frame: see {@link reliefLoading}. */
export type ReliefAwaited = { keys: Set<number>; settled: number };

/**
 * What a progress display waits for: the tiles wanted with nothing drawn in their place
 * (neither they nor a tile above them in), prefetches aside. A tile under one that is in only
 * sharpens what is drawn: moving about ground already loaded waits for none. Until 2026-11-18
 * every tile loaded counted, and each move showed a run. One counts as settled once something
 * there is in; one no longer wanted, or back without a tile (neither loading nor queued), is
 * let go uncounted. Updates `awaited`.
 */
export function reliefLoading(
  wanted: readonly TileWant[],
  isIn: (key: number) => boolean,
  pending: (key: number) => 'loading' | 'queued' | null,
  awaited: ReliefAwaited,
): SceneryReliefLoading {
  const holes = new Set<number>();
  for (const { key, priority } of wanted)
    if (priority >= 0 && tileNearestIn(key, isIn) === null) holes.add(key);
  for (const key of awaited.keys) {
    if (tileNearestIn(key, isIn) !== null) {
      awaited.keys.delete(key);
      awaited.settled++;
    } else if (!holes.has(key)) awaited.keys.delete(key);
  }
  let loading = 0;
  let queued = 0;
  for (const key of holes) {
    const state = pending(key);
    if (state === null) {
      awaited.keys.delete(key);
      continue;
    }
    awaited.keys.add(key);
    if (state === 'loading') loading++;
    else queued++;
  }
  return { settled: awaited.settled, loading, queued };
}
