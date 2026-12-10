// The stories' companion worker (documents/companion.md): the library's companion tasks.
import { LIBRARY_COMPANION_TASKS } from '../../../generators/companion-tasks';
import { exposeCompanion } from '../../../sdk/companion/companion-task';

exposeCompanion(LIBRARY_COMPANION_TASKS);
