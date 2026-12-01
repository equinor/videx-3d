import { Remote, wrap } from 'comlink';
import { ReactNode } from 'react';
import { GeneratorsProvider } from '../../contexts/GeneratorsContextProvider';
import { GeneratorRegistry } from '../../sdk/data/GeneratorRegistry';

// Workers in the pool: half the cores, 1 to 3 (the story's own worker, and a zone stack's
// refinement pool, run beside them).
const POOL_SIZE = Math.max(
  1,
  Math.min(3, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 4) / 2)),
);

// Made on first use: a story without a sky starts no worker.
let workers: Worker[] = [];
let registries: Remote<GeneratorRegistry>[] | null = null;

function sceneryRegistries() {
  if (!registries) {
    workers = Array.from(
      { length: POOL_SIZE },
      () =>
        new Worker(
          new URL(
            'workers/remote-scenery-generator-registry.ts',
            import.meta.url,
          ),
          { type: 'module' },
        ),
    );
    registries = workers.map(worker => wrap<GeneratorRegistry>(worker));
  }
  return registries;
}

// ⚠️ A hot update re-executes this module: its workers would be orphaned.
import.meta.hot?.dispose(() => workers.forEach(worker => worker.terminate()));

/**
 * The sky's generators on a pool of workers of their own (`POOL_SIZE`): wrap a `Scenery` in
 * it, inside the story's `GeneratorsProvider` and `DataProvider`. The nearest provider
 * answers `useGenerator`, so the relief's tiles (and the stage's seabed and single-texture
 * relief) are built there, side by side, and stream while a column builds on the story's
 * own worker. All read the same store.
 */
export const SceneryGenerators = ({ children }: { children: ReactNode }) => (
  <GeneratorsProvider registry={sceneryRegistries()}>
    {children}
  </GeneratorsProvider>
);
