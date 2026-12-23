import {
  exposeCompanion,
  type AnyCompanionTask,
  type CompanionReply,
  type CompanionRequest,
  type CompanionTask,
} from './companion-task';

/**
 * What a {@link Companion} needs of a worker: a `Worker` running {@link exposeCompanion}, or
 * anything that posts and answers the same way.
 *
 * @group Companion
 */
export type CompanionWorker = {
  /** Send a message to the worker. */
  postMessage: (message: unknown, transfer: Transferable[]) => void;
  /** Listen for its messages and errors. */
  addEventListener: (
    type: 'message' | 'error' | 'messageerror',
    listener: (event: Event) => void,
  ) => void;
  /** Stop it. */
  terminate: () => void;
};

/** @group Companion */
/**
 * Options for a `Companion`.
 *
 * @group Companion
 */
export type CompanionOptions = {
  /** a new worker running {@link exposeCompanion}; without one, the tasks run here */
  worker?: () => CompanionWorker;
  /**
   * the tasks, to run here: without a worker, or once the worker has failed
   * {@link COMPANION_RESTARTS} times
   */
  tasks?: readonly AnyCompanionTask[];
};

/** @group Companion */
/**
 * Options for opening a task.
 *
 * @group Companion
 */
export type CompanionOpenOptions<Input> = {
  /**
   * the next input, built when the instance is due and has nothing in flight: from the
   * owner's state as it is then, so what was due meanwhile is one run
   */
  build: () => Input;
  /** what of an input is moved to the worker rather than copied (buffers handed back, say) */
  transfer?: (input: Input) => Transferable[];
  /** a run, or opening the instance (`seq` -1), failed */
  onError?: (message: string, seq: number) => void;
};

/** A run's output, as an instance hands it over ({@link CompanionInstance.take}). */
export type CompanionResult<Output> = {
  /** What the task returned. */
  output: Output;
  /** the run, counted from 1 per instance */
  seq: number;
  /** when its input was built, and when its output came back (`performance.now()`) */
  sentAt: number;
  /** When it came back (`performance.now()`). */
  arrivedAt: number;
  /** ms it ran in the worker */
  ms: number;
};

/**
 * Times a worker may fail before a companion runs its tasks here instead (with `tasks`), or
 * gives up (without).
 *
 * @group Companion
 */
export const COMPANION_RESTARTS = 3;

/**
 * An owner's instance of a task on a {@link Companion}: state in the worker, inputs sent one at
 * a time. Mark it {@link due} as often as there is something new; take what came back with
 * {@link take}, in the owner's own frame loop, so a result lands on a frame boundary.
 *
 * @group Companion
 */
export class CompanionInstance<Init, Input, Output> {
  /** the last error told it, cleared by a result */
  error: string | null = null;
  private epoch = 0;
  private seq = 0;
  private inFlight = false;
  private wanted = false;
  private sentAt = 0;
  private latest: CompanionResult<Output> | null = null;
  private done = false;

  /** @internal */
  constructor(
    private readonly companion: Companion,
    /** Its number. */
    readonly id: number,
    /** The name of its task. */
    readonly task: string,
    private init: Init,
    private readonly options: CompanionOpenOptions<Input>,
  ) {}

  /** whether a run is under way */
  get busy() {
    return this.inFlight;
  }

  /** whether it was closed */
  get closed() {
    return this.done;
  }

  /**
   * Counts each time its state was made anew: by {@link reset}, or on a new worker after one
   * failed. An owner that sends its state in pieces (what changed since) sends all of it again
   * when this changes.
   */
  get generation() {
    return this.epoch;
  }

  /** There is something new: run once more, now if nothing is in flight, else after it. */
  due() {
    if (this.done) return;
    this.wanted = true;
    this.pump();
  }

  /** The newest output not yet taken, once; null when none came back since. */
  take(): CompanionResult<Output> | null {
    const latest = this.latest;
    this.latest = null;
    return latest;
  }

  /**
   * Start over from `init`: the state is made anew, and whatever the old one answers is
   * dropped, the output not yet taken too.
   */
  reset(init: Init) {
    if (this.done) return;
    this.init = init;
    this.epoch++;
    this.latest = null;
    this.error = null;
    this.companion.send({
      type: 'reset',
      id: this.id,
      init,
      epoch: this.epoch,
    });
  }

  /** Let it go: its state is disposed in the worker, and nothing it answers is taken. */
  close() {
    if (this.done) return;
    this.done = true;
    this.latest = null;
    this.companion.forget(this);
    this.companion.send({ type: 'close', id: this.id });
  }

  /** @internal Open it on a (new) worker. */
  open() {
    this.inFlight = false;
    this.companion.send({
      type: 'open',
      id: this.id,
      task: this.task,
      init: this.init,
      epoch: this.epoch,
    });
  }

  /** @internal After a worker failed: open it anew there, and run what was due or under way. */
  reopen() {
    const wasBusy = this.inFlight;
    this.epoch++;
    this.open();
    if (wasBusy) this.wanted = true;
    this.pump();
  }

  /** @internal No worker is left to run it. */
  fail(message: string) {
    this.inFlight = false;
    this.error = message;
    this.options.onError?.(message, -1);
  }

  /** @internal */
  receive(reply: CompanionReply) {
    if (reply.seq >= 0 && reply.seq === this.seq) this.inFlight = false;
    if (reply.epoch !== this.epoch) {
      this.pump();
      return;
    }
    if (reply.type === 'result') {
      this.error = null;
      this.latest = {
        output: reply.output as Output,
        seq: reply.seq,
        sentAt: this.sentAt,
        arrivedAt: performance.now(),
        ms: reply.ms,
      };
      this.pump();
    } else {
      this.error = reply.message;
      this.options.onError?.(reply.message, reply.seq);
    }
  }

  private pump() {
    if (this.done || this.inFlight || !this.wanted) return;
    this.wanted = false;
    const input = this.options.build();
    this.seq++;
    this.inFlight = true;
    this.sentAt = performance.now();
    this.companion.send(
      { type: 'run', id: this.id, epoch: this.epoch, seq: this.seq, input },
      this.options.transfer?.(input) ?? [],
    );
  }
}

/**
 * A companion to the main thread: tasks run in a worker of their own, each owner's with its own
 * state, inputs sent one at a time and built when they go (see [The companion
 * worker](/videx-3d/docs/documents/companion.html)). Without a worker, the same tasks run here,
 * as asynchronously.
 *
 * @group Companion
 */
export class Companion {
  private worker: CompanionWorker | null = null;
  private readonly instances = new Map<
    number,
    CompanionInstance<any, any, any>
  >();
  private nextId = 1;
  private failures = 0;
  private disposed = false;

  constructor(private readonly options: CompanionOptions = {}) {
    this.start();
  }

  /** whether its tasks run here, on the main thread */
  get local() {
    return !this.options.worker || this.failures >= COMPANION_RESTARTS;
  }

  /** Open an instance of `task` (by name, or the task itself), its state made from `init`. */
  open<Init, Input, Output>(
    task: CompanionTask<Init, Input, Output, any> | string,
    init: NoInfer<Init>,
    options: CompanionOpenOptions<Input>,
  ): CompanionInstance<Init, Input, Output> {
    const instance = new CompanionInstance<Init, Input, Output>(
      this,
      this.nextId++,
      typeof task === 'string' ? task : task.name,
      init,
      options,
    );
    this.instances.set(instance.id, instance);
    if (!this.disposed) instance.open();
    return instance;
  }

  /** Close every instance and stop the worker. */
  dispose() {
    if (this.disposed) return;
    for (const instance of [...this.instances.values()]) instance.close();
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
  }

  /** @internal */
  send(request: CompanionRequest, transfer: Transferable[] = []) {
    if (this.disposed || !this.worker) return;
    this.worker.postMessage(request, transfer);
  }

  /** @internal */
  forget(instance: CompanionInstance<any, any, any>) {
    this.instances.delete(instance.id);
  }

  private start() {
    const worker = this.local ? this.localWorker() : this.options.worker!();
    if (!worker) return;
    this.worker = worker;
    worker.addEventListener('message', event => {
      if (this.worker !== worker) return;
      const reply = (event as MessageEvent).data as CompanionReply;
      this.instances.get(reply.id)?.receive(reply);
    });
    const failed = () => {
      if (this.worker !== worker || this.disposed) return;
      worker.terminate();
      this.worker = null;
      this.failures++;
      this.start();
      for (const instance of this.instances.values()) {
        if (this.worker) instance.reopen();
        else instance.fail('the companion worker failed');
      }
    };
    worker.addEventListener('error', failed);
    worker.addEventListener('messageerror', failed);
  }

  // The tasks here, through a channel: as asynchronous as a worker, and its messages cloned
  // and moved the same way.
  private localWorker(): CompanionWorker | null {
    if (!this.options.tasks) return null;
    const { port1, port2 } = new MessageChannel();
    exposeCompanion(this.options.tasks, port2 as never);
    port1.start();
    port2.start();
    return {
      postMessage: (message, transfer) => port1.postMessage(message, transfer),
      addEventListener: (type, listener) =>
        port1.addEventListener(type as 'message', listener),
      terminate: () => {
        port1.close();
        port2.close();
      },
    };
  }
}
