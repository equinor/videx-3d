// The stories' companion worker (documents/companion.md): the library's companion tasks.
import { LIBRARY_COMPANION_TASKS } from '../../../generators/companion-tasks';
import { exposeCompanion } from '../../../sdk/companion/companion-task';
import { dataTileFrameTask } from '../../../sdk/tiles/data-tile-frame';

// With the data tiles prototype's frame (documents/tiles-redesign.md).
exposeCompanion([...LIBRARY_COMPANION_TASKS, dataTileFrameTask]);
