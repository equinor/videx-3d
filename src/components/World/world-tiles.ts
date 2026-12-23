import { useFrame, type RootState } from '@react-three/fiber';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  TileRegistry,
  type SharedTileStore,
  type TileSelectionLike,
} from '../../sdk/tiles/tile-registry';
import type { TileStoreLike } from '../../sdk/tiles/tile-store';

/**
 * Where a `World` runs its tiles' frame (`TileRegistry.frame`: its units, then its stores
 * flushed): after the camera's controls have moved it (drei's at -1) and its site is known
 * (`useCameraSite`, -0.5), before every frame task at the default 0, which then reads this
 * frame's tiles. Negative, so the host keeps its render loop.
 */
export const TILES_FRAME_PRIORITY = -0.25;

/** The relief's store in a `World`'s tiles: the data tiles' (`GeoRelief`). */
export const RELIEF_TILES = 'relief';
/**
 * The relief's main selection: the camera's view of {@link RELIEF_TILES}; and the unit that
 * chooses what it loads and draws, and lays it out to draw, which what reads its drawing reads.
 */
export const RELIEF_TILES_MAIN = 'relief/main';

/**
 * The selection a `GeoTileLayer` with an `id` publishes, and the unit it runs as: what another
 * layer follows (its `follow`).
 */
export function layerTilesName(id: string): string {
  return `layer/${id}`;
}

/** The tiles of the enclosing `World` (documents/working/tiles-redesign.md, "Tiles as a service"). */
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
 * Runs `fn` each frame as a unit of the enclosing `World`'s tiles (`TileRegistry.addUnit`), named
 * `name`, after the units named in `reads`: what it publishes and what it reads, the order
 * following from them. `fn` as given at the last render; nothing while it is null or outside a
 * `World`.
 */
export function useTilesUnit(
  name: string,
  reads: readonly string[],
  fn: ((state: RootState) => void) | null,
) {
  const registry = useWorldTiles();
  const latest = useRef(fn);
  latest.current = fn;
  const active = fn !== null;
  // By content: a list written inline is new each render.
  const readsKey = JSON.stringify(reads);
  useEffect(() => {
    if (!registry || !active) return;
    return registry.addUnit({
      name,
      reads: JSON.parse(readsKey) as string[],
      run: state => latest.current?.(state),
    });
  }, [registry, name, readsKey, active]);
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

/**
 * A store under `name` made by `create`: in a `World`, its tiles' store shared with every other
 * user of the name (`TileRegistry.shareStore`), within its budget and flushed in its frame; outside
 * one, a store of the caller's own (`own`), which the caller flushes. Null for no name or no
 * `create`, and until made: in an effect, so a remount takes another share. `create` is read
 * when the name changes; let go of on unmount, or for another name.
 */
export function useSharedTileStore<T extends SharedTileStore>(
  name: string | null,
  create: (() => T) | null,
): { store: T; own: boolean } | null {
  const registry = useWorldTiles();
  const latest = useRef(create);
  latest.current = create;
  const made = create !== null;
  const [held, setHeld] = useState<{
    name: string;
    store: T;
    own: boolean;
  } | null>(null);
  useEffect(() => {
    const make = latest.current;
    if (name === null || !make) return;
    const share = registry
      ? registry.shareStore(name, make)
      : (() => {
          const store = make();
          return { store, release: () => store.dispose() };
        })();
    const value = { name, store: share.store, own: !registry };
    setHeld(value);
    return () => {
      setHeld(was => (was === value ? null : was));
      share.release();
    };
  }, [registry, name, made]);
  return held && held.name === name ? held : null;
}
