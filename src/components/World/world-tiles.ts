import { useFrame, type RootState } from '@react-three/fiber';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import {
  TileRegistry,
  type TilePhase,
  type TileSelectionLike,
} from '../../sdk/tiles/tile-registry';
import type { TileStoreLike } from '../../sdk/tiles/tile-store';

/**
 * Where a `World` runs its tiles' frame (`TileRegistry.frame`): after the camera's controls
 * have moved it (drei's at -1) and its site is known (`useCameraSite`, -0.5), before every
 * frame task at the default 0, which then reads this frame's tiles. Negative, so the host keeps
 * its render loop.
 */
export const TILES_FRAME_PRIORITY = -0.25;

/** The relief's store in a `World`'s tiles: the data tiles' (`DataTilesRelief`). */
export const RELIEF_TILES = 'relief';
/** The relief's main selection: the camera's view of {@link RELIEF_TILES}. */
export const RELIEF_TILES_MAIN = 'relief/main';

/** The tiles of the enclosing `World` (documents/tiles-redesign.md, "Tiles as a service"). */
export const WorldTilesContext = createContext<TileRegistry<RootState> | null>(
  null,
);

/** The enclosing `World`'s tiles, or null outside one. */
export function useWorldTiles() {
  return useContext(WorldTilesContext);
}

/** Runs `registry`'s frame each frame, at {@link TILES_FRAME_PRIORITY}: inside a canvas only. */
export function useWorldTilesFrame(registry: TileRegistry<RootState>) {
  useFrame(state => registry.frame(state), TILES_FRAME_PRIORITY);
}

/**
 * Runs `fn` in `phase` of the enclosing `World`'s tiles' frame, as given at the last render;
 * nothing while it is null or outside a `World`.
 */
export function useTilesPhase(
  phase: TilePhase,
  fn: ((state: RootState) => void) | null,
) {
  const registry = useWorldTiles();
  const latest = useRef(fn);
  latest.current = fn;
  const active = fn !== null;
  useEffect(() => {
    if (!registry || !active) return;
    return registry.on(phase, state => latest.current?.(state));
  }, [registry, phase, active]);
}

/** The store of the enclosing `World`'s tiles under `name`, or null: again as one comes or goes. */
export function useTileStore<T extends TileStoreLike = TileStoreLike>(
  name: string,
): T | null {
  const registry = useWorldTiles();
  const subscribe = useCallback(
    (listener: () => void) => registry?.subscribe(listener) ?? (() => {}),
    [registry],
  );
  return useSyncExternalStore(
    subscribe,
    () => registry?.store<T>(name) ?? null,
  );
}

/** The selection of the enclosing `World`'s tiles under `name`, or null: again as one comes or goes. */
export function useTileSelection<
  T extends TileSelectionLike = TileSelectionLike,
>(name: string): T | null {
  const registry = useWorldTiles();
  const subscribe = useCallback(
    (listener: () => void) => registry?.subscribe(listener) ?? (() => {}),
    [registry],
  );
  return useSyncExternalStore(
    subscribe,
    () => registry?.selection<T>(name) ?? null,
  );
}
