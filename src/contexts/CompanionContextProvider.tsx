import { ReactNode, useEffect, useState } from 'react';
import { LIBRARY_COMPANION_TASKS } from '../generators/companion-tasks';
import { Companion, type CompanionWorker } from '../sdk/companion/companion';
import type { AnyCompanionTask } from '../sdk/companion/companion-task';
import { CompanionContext } from './CompanionContext';

/**
 * CompanionProvider props
 * @expand
 */
export type CompanionProviderProps = {
  /**
   * a new worker running `exposeCompanion` (the host's worker file): called once, and again
   * should it fail. Without one, the tasks run on the main thread. Pass the same function
   * every render
   */
  worker?: () => CompanionWorker;
  /**
   * the tasks, to run them on the main thread without a worker or once it has failed for good:
   * those the worker registers. Pass the same array every render
   */
  tasks?: readonly AnyCompanionTask[];
  /** What uses the companion. */
  children: ReactNode;
};

/**
 * A companion worker for the components under it: work they do off the main thread, each its
 * own state there (`useCompanionTask`). Made when it mounts and stopped when it unmounts.
 *
 * @example
 * const companionWorker = () =>
 *   new Worker(new URL('./companion-worker.ts', import.meta.url), { type: 'module' });
 *
 * <CompanionProvider worker={companionWorker}>
 *   { ... }
 * </CompanionProvider>
 *
 * @see [Companion](/videx-3d/docs/documents/companion.html)
 *
 * @group Components
 */
export const CompanionProvider = ({
  worker,
  tasks = LIBRARY_COMPANION_TASKS,
  children,
}: CompanionProviderProps) => {
  const [companion, setCompanion] = useState<Companion | null>(null);
  useEffect(() => {
    const made = new Companion({ worker, tasks });
    setCompanion(made);
    return () => {
      setCompanion(null);
      made.dispose();
    };
  }, [worker, tasks]);
  return (
    <CompanionContext.Provider value={companion}>
      {children}
    </CompanionContext.Provider>
  );
};
