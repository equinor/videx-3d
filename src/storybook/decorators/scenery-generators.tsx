import { Remote, wrap } from 'comlink';
import { ReactNode } from 'react';
import { CompanionProvider } from '../../contexts/CompanionContextProvider';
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

// The companion's worker (documents/companion.md): one per CompanionProvider, made when it
// mounts and again should it fail, stopped by it when it unmounts.
const companionWorkers = new Set<Worker>();
const companionWorker = () => {
  const worker = new Worker(
    new URL('workers/remote-companion.ts', import.meta.url),
    { type: 'module' },
  );
  companionWorkers.add(worker);
  return {
    postMessage: (message: unknown, transfer: Transferable[]) =>
      worker.postMessage(message, transfer),
    addEventListener: (
      type: 'message' | 'error' | 'messageerror',
      listener: (event: Event) => void,
    ) => worker.addEventListener(type, listener),
    terminate: () => {
      companionWorkers.delete(worker);
      worker.terminate();
    },
  };
};

// ⚠️ A hot update re-executes this module: its workers would be orphaned.
import.meta.hot?.dispose(() => {
  workers.forEach(worker => worker.terminate());
  companionWorkers.forEach(worker => worker.terminate());
});

/**
 * The sky's generators on a pool of workers of their own (`POOL_SIZE`): wrap a `Scenery` in
 * it, inside the story's `GeneratorsProvider` and `DataProvider`. The nearest provider
 * answers `useGenerator`, so the relief's tiles (and the stage's seabed and single-texture
 * relief) are built there, side by side, and stream while a column builds on the story's
 * own worker. All read the same store. Its per-frame work runs on a companion worker beside
 * them (`CompanionProvider`).
 */
export const SceneryGenerators = ({ children }: { children: ReactNode }) => (
  <GeneratorsProvider registry={sceneryRegistries()}>
    <CompanionProvider worker={companionWorker}>{children}</CompanionProvider>
  </GeneratorsProvider>
);
