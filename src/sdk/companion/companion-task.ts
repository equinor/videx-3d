// ⚠️ Free of three.js and React: it runs in the host's companion worker (documents/companion.md).

/**
 * Work a {@link Companion} runs off the main thread, with state kept between runs: each owner
 * opens an instance of it (`create`), sends it inputs one at a time (`run`) and closes it
 * (`dispose`). Defined once, registered in the worker ({@link exposeCompanion}) and, for a
 * companion without one, on the main thread (the same code, run the same way).
 *
 * @group Companion
 */
export type CompanionTask<
  Init = unknown,
  Input = unknown,
  Output = unknown,
  State = unknown,
> = {
  /** unique among the tasks a companion runs */
  name: string;
  /** an instance's state, from what it was opened (or reset) with */
  create: (init: Init) => State;
  /** one input: what the owner takes as the run's output */
  run: (state: State, input: Input) => Output;
  /** what of an output is moved to the main thread rather than copied (its buffers) */
  transfer?: (output: Output) => Transferable[];
  /** an instance closed or reset: let go of what its state holds */
  dispose?: (state: State) => void;
};

// Any task, whatever it takes and gives.
/**
 * A task of any kind.
 *
 * @group Companion
 */
export type AnyCompanionTask = CompanionTask<any, any, any, any>;

/**
 * The messages from a {@link Companion} to its worker. Per instance (`id`): opened once, then
 * runs one at a time, each answered by a result or an error, until it is closed. A reset
 * starts a new `epoch`: what an older one answers is dropped on arrival.
 *
 * @group Companion
 */
export type CompanionRequest =
  | { type: 'open'; id: number; task: string; init: unknown; epoch: number }
  | { type: 'reset'; id: number; init: unknown; epoch: number }
  | { type: 'run'; id: number; epoch: number; seq: number; input: unknown }
  | { type: 'close'; id: number };

/**
 * The messages from a companion's worker: a run's output, or why it, or opening the instance
 * (`seq` -1), failed.
 *
 * @group Companion
 */
export type CompanionReply =
  | {
      type: 'result';
      id: number;
      epoch: number;
      seq: number;
      output: unknown;
      /** ms the run took in the worker */
      ms: number;
    }
  | {
      type: 'error';
      id: number;
      epoch: number;
      seq: number;
      message: string;
    };

/**
 * The worker's side of a companion: answers each request as it arrives, through `post`. An
 * error in a task is caught and told to its instance alone; the others go on.
 *
 * @group Companion
 */
export function createCompanionHost(
  tasks: readonly AnyCompanionTask[],
  post: (reply: CompanionReply, transfer: Transferable[]) => void,
) {
  const byName = new Map(tasks.map(task => [task.name, task]));
  const instances = new Map<
    number,
    { task: AnyCompanionTask; state: unknown; epoch: number; ok: boolean }
  >();
  const fail = (id: number, epoch: number, seq: number, error: unknown) =>
    post(
      {
        type: 'error',
        id,
        epoch,
        seq,
        message: error instanceof Error ? error.message : String(error),
      },
      [],
    );
  const start = (
    id: number,
    task: AnyCompanionTask,
    init: unknown,
    epoch: number,
  ) => {
    try {
      instances.set(id, { task, state: task.create(init), epoch, ok: true });
    } catch (error) {
      instances.set(id, { task, state: undefined, epoch, ok: false });
      fail(id, epoch, -1, error);
    }
  };
  const stop = (id: number) => {
    const instance = instances.get(id);
    if (!instance) return;
    instances.delete(id);
    if (!instance.ok) return;
    try {
      instance.task.dispose?.(instance.state);
    } catch {
      // Disposing is the last it does: there is no one left to tell.
    }
  };
  return {
    receive(request: CompanionRequest) {
      switch (request.type) {
        case 'open': {
          stop(request.id);
          const task = byName.get(request.task);
          if (task) start(request.id, task, request.init, request.epoch);
          else fail(request.id, request.epoch, -1, `no task ${request.task}`);
          return;
        }
        case 'reset': {
          const instance = instances.get(request.id);
          if (!instance) return;
          stop(request.id);
          start(request.id, instance.task, request.init, request.epoch);
          return;
        }
        case 'close':
          stop(request.id);
          return;
        case 'run': {
          const instance = instances.get(request.id);
          if (!instance) return;
          if (!instance.ok || instance.epoch !== request.epoch) {
            fail(request.id, request.epoch, request.seq, 'not open');
            return;
          }
          const t0 = performance.now();
          let output: unknown;
          try {
            output = instance.task.run(instance.state, request.input);
          } catch (error) {
            fail(request.id, request.epoch, request.seq, error);
            return;
          }
          post(
            {
              type: 'result',
              id: request.id,
              epoch: request.epoch,
              seq: request.seq,
              output,
              ms: performance.now() - t0,
            },
            instance.task.transfer?.(output) ?? [],
          );
        }
      }
    },
    /** how many instances are open */
    get size() {
      return instances.size;
    },
  };
}

/** Where a companion's host listens and answers: a worker's global scope, or a port. */
export type CompanionScope = {
  /** Send a message to the main thread. */
  postMessage: (message: unknown, transfer: Transferable[]) => void;
  /** Listen for messages from it. */
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent) => void,
  ) => void;
};

/**
 * Make this worker a companion running `tasks`: call it in the host's worker file (see [The
 * companion worker](/videx-3d/docs/documents/companion.html)), with the library's own
 * (`LIBRARY_COMPANION_TASKS`) and any of the host's.
 *
 * @group Companion
 */
export function exposeCompanion(
  tasks: readonly AnyCompanionTask[],
  scope: CompanionScope = globalThis as unknown as CompanionScope,
) {
  const host = createCompanionHost(tasks, (reply, transfer) =>
    scope.postMessage(reply, transfer),
  );
  scope.addEventListener('message', event =>
    host.receive(event.data as CompanionRequest),
  );
  return host;
}
