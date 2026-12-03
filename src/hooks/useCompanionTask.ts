import { useContext, useEffect, useRef, useState } from 'react';
import { LIBRARY_COMPANION_TASKS } from '../generators/companion-tasks';
import { CompanionContext } from '../contexts/CompanionContext';
import {
  Companion,
  type CompanionInstance,
  type CompanionOpenOptions,
} from '../sdk/companion/companion';
import type { CompanionTask } from '../sdk/companion/companion-task';

// Without a provider: the library's tasks, on the main thread, shared by every owner.
let shared: Companion | null = null;
const sharedCompanion = () =>
  (shared ??= new Companion({ tasks: LIBRARY_COMPANION_TASKS }));

/**
 * An instance of `task` on the nearest `CompanionProvider`'s companion, its state made from
 * `init` (on the main thread without a provider): opened on mount, closed on unmount, and
 * started over (`reset`) when `init` changes — keep it the same object while it holds. Mark
 * it `due` whenever there is something new, and `take` what came back in the frame loop;
 * `build` makes the next input when it goes. Null until it is open.
 *
 * @see [Companion](/videx-3d/docs/documents/companion.html)
 *
 * @group Hooks
 */
export function useCompanionTask<Init, Input, Output>(
  task: CompanionTask<Init, Input, Output, any>,
  init: Init,
  build: () => Input,
  options: Omit<CompanionOpenOptions<Input>, 'build'> = {},
): CompanionInstance<Init, Input, Output> | null {
  const provided = useContext(CompanionContext);
  const companion = provided === undefined ? sharedCompanion() : provided;
  // What the instance calls back: this render's, whenever it calls.
  const latest = useRef({ init, build, options });
  useEffect(() => {
    latest.current.build = build;
    latest.current.options = options;
  });
  const [instance, setInstance] = useState<CompanionInstance<
    Init,
    Input,
    Output
  > | null>(null);
  useEffect(() => {
    if (!companion) return;
    const opened = companion.open(task, latest.current.init, {
      build: () => latest.current.build(),
      transfer: input => latest.current.options.transfer?.(input) ?? [],
      onError: (message, seq) => latest.current.options.onError?.(message, seq),
    });
    setInstance(opened);
    return () => {
      setInstance(null);
      opened.close();
    };
  }, [companion, task]);
  useEffect(() => {
    if (latest.current.init === init) return;
    latest.current.init = init;
    instance?.reset(init);
  }, [instance, init]);
  return instance;
}
