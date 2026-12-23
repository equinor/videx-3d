import type { AnyCompanionTask } from '../sdk/companion/companion-task';
import { dataTileFrameTask } from '../sdk/tiles/data-tile-frame';

/**
 * The library's own companion tasks: register them in the host's companion worker, with any of
 * the host's, and give the same to a `CompanionProvider` without one (see [The companion
 * worker](/videx-3d/docs/documents/companion.html)).
 *
 * @example
 * // companion-worker.ts
 * import { exposeCompanion } from '@equinor/videx-3d/sdk';
 * import { LIBRARY_COMPANION_TASKS } from '@equinor/videx-3d/generators';
 * exposeCompanion(LIBRARY_COMPANION_TASKS);
 *
 * @group Companion
 */
export const LIBRARY_COMPANION_TASKS: readonly AnyCompanionTask[] = [
  dataTileFrameTask,
];
