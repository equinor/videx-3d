import { sceneryReliefFrame } from '../components/Scenery/scenery-relief-frame';
import type { AnyCompanionTask } from '../sdk/companion/companion-task';
import { dataTileFrameTask } from '../sdk/tiles/data-tile-frame';

/**
 * The library's own companion tasks: register them in the host's companion worker, with any
 * of the host's, and give the same to a `CompanionProvider` without one (documents/companion.md).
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
  sceneryReliefFrame,
  dataTileFrameTask,
];
