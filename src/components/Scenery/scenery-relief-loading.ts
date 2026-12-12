import type { DataTile } from '../../sdk/geometries/data-tile';
import { PINNED_TILE_PRIORITY } from '../../sdk/tiles/quadtree';
import { tileDepth, tileNearestIn } from '../../sdk/tiles/tile-keys';
import type { TileStore } from '../../sdk/tiles/tile-store';
import type { TileWant } from '../../sdk/tiles/tile-streamer';
import type { SceneryReliefLoading } from './scenery-progress';

// ⚠️ Free of React and three.js: what the relief's progress display is told, from one frame's
// wants and what is in.

/** The tiles a progress display waits for, from frame to frame: see {@link reliefLoading}. */
export type ReliefAwaited = { keys: Set<number>; settled: number };

/**
 * What a progress display waits for: the tiles wanted with nothing drawn in their place
 * (neither they nor a tile above them in), prefetches aside — or, with `levels`, with nothing
 * drawn there within that many levels above them. A tile under one that is in only sharpens
 * what is drawn: moving about ground already loaded waits for none. Until 2026-11-18 every tile
 * loaded counted, and each move showed a run. One counts as settled once something there is in
 * (within `levels`); one no longer wanted, or back without a tile (neither loading nor queued),
 * is let go uncounted. Updates `awaited`.
 */
export function reliefLoading(
  wanted: readonly TileWant[],
  isIn: (key: number) => boolean,
  pending: (key: number) => 'loading' | 'queued' | null,
  awaited: ReliefAwaited,
  levels = Infinity,
): SceneryReliefLoading {
  // Nothing drawn over it, or only a tile more than `levels` above it.
  const bare = (key: number) => {
    const over = tileNearestIn(key, isIn);
    return over === null || tileDepth(key) - tileDepth(over) > levels;
  };
  const holes = new Set<number>();
  for (const { key, priority } of wanted)
    if (priority >= 0 && bare(key)) holes.add(key);
  for (const key of awaited.keys) {
    if (!bare(key)) {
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

/**
 * What the data tiles' progress display waits for (`GeoRelief`'s `onProgress`): their base level
 * first, nothing drawn before all of it is in, each of its tiles not back yet loading or queued
 * (asked for or not); then the tiles the view wants (`wanted`, the frame's answer) where what is
 * drawn over them is two levels coarser or more ({@link reliefLoading} at `levels` 1): after the
 * first load or a long jump, not about ground already loaded, where each drawn tile's parent and
 * its siblings are held (fetched ahead) and a fill is a level coarse at most. Past the base
 * level the ground has no holes: waiting only for those, the first run ended with the view drawn
 * from tiles 22.5° across. The pinned (under what is placed on the ground, not drawn) and the base
 * level's own are left out. `drawnFrom`: whether a tile in can be drawn from (its meshes in).
 * Updates `awaited`.
 */
export function dataTileLoading(
  store: Pick<
    TileStore<DataTile>,
    'baseKeys' | 'baseDepth' | 'baseSettledCount' | 'streamer'
  >,
  wanted: readonly TileWant[],
  drawnFrom: (key: number) => boolean,
  awaited: ReliefAwaited,
): SceneryReliefLoading {
  const { baseKeys, baseDepth, streamer } = store;
  const unsettled = baseKeys.length - store.baseSettledCount;
  let baseLoading = 0;
  if (unsettled > 0)
    for (const key of baseKeys)
      if (streamer.pending(key) === 'loading') baseLoading++;
  baseLoading = Math.min(baseLoading, unsettled);
  const viewWants = wanted.filter(
    ({ key, priority }) =>
      priority < PINNED_TILE_PRIORITY && tileDepth(key) > baseDepth,
  );
  const view = reliefLoading(
    viewWants,
    drawnFrom,
    key => streamer.pending(key),
    awaited,
    1,
  );
  return {
    settled: store.baseSettledCount + view.settled,
    loading: baseLoading + view.loading,
    queued: unsettled - baseLoading + view.queued,
  };
}
