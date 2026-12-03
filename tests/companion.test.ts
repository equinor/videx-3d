// The companion: instances opened, run one at a time and closed, over a MessageChannel the
// way a worker would run them.

import { describe, expect, it } from 'vitest';
import {
  Companion,
  COMPANION_RESTARTS,
  type CompanionWorker,
} from '../src/sdk/companion/companion';
import {
  exposeCompanion,
  type CompanionTask,
} from '../src/sdk/companion/companion-task';

// Long enough for a message to go and come back.
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
// Until `done`, or a second.
const until = async (done: () => boolean) => {
  for (let t = 0; t < 100 && !done(); t++) await settle();
};

// Adds its input to a running sum, and tells what it ran with.
type Sum = { total: number; runs: number[]; disposed: boolean[] };
const disposed: boolean[] = [];
const sum: CompanionTask<
  number,
  number,
  { total: number; input: number },
  Sum
> = {
  name: 'sum',
  create: start => ({ total: start, runs: [], disposed }),
  run: (state, input) => {
    if (input < 0) throw new Error('negative');
    state.total += input;
    state.runs.push(input);
    return { total: state.total, input };
  },
  dispose: state => state.disposed.push(true),
};
// Hands back a buffer, moved: what it keeps of it is detached.
const buffers: CompanionTask<
  null,
  null,
  ArrayBuffer,
  { last: ArrayBuffer | null }
> = {
  name: 'buffers',
  create: () => ({ last: null }),
  run: state => {
    const kept = state.last?.byteLength ?? -1;
    state.last = new Float32Array([kept, 2, 3]).buffer;
    return state.last;
  },
  transfer: output => [output],
};

// A worker over a channel, which can be made to fail.
function fakeWorker() {
  const { port1, port2 } = new MessageChannel();
  exposeCompanion([sum], port2 as never);
  port1.start();
  port2.start();
  const failures: ((event: Event) => void)[] = [];
  const worker: CompanionWorker = {
    postMessage: (message, transfer) => port1.postMessage(message, transfer),
    addEventListener: (type, listener) => {
      if (type === 'message') port1.addEventListener('message', listener);
      else if (type === 'error') failures.push(listener);
    },
    terminate: () => {
      port1.close();
      port2.close();
    },
  };
  return {
    worker,
    fail: () => failures.forEach(listener => listener(new Event('error'))),
  };
}

describe('Companion', () => {
  it('runs one input at a time, built when it goes: what was due meanwhile is one run', async () => {
    const companion = new Companion({ tasks: [sum] });
    let next = 1;
    const built: number[] = [];
    const instance = companion.open(sum, 100, {
      build: () => {
        built.push(next);
        return next;
      },
    });
    instance.due();
    next = 2;
    instance.due();
    next = 3;
    instance.due();
    expect(instance.busy).toBe(true);
    await until(() => built.length === 2 && !instance.busy);
    // The first went at once; the two due meanwhile went as one, with the latest input.
    expect(built).toEqual([1, 3]);
    const result = instance.take();
    expect(result?.output).toEqual({ total: 104, input: 3 });
    expect(result?.seq).toBe(2);
    expect(instance.take()).toBeNull();
    companion.dispose();
  });

  it('drops what a state reset or closed answers', async () => {
    const companion = new Companion({ tasks: [sum] });
    const instance = companion.open(sum, 0, { build: () => 5 });
    instance.due();
    instance.reset(1000);
    await until(() => !instance.busy);
    // The run under way answered from the old state: dropped.
    expect(instance.take()).toBeNull();
    instance.due();
    await until(() => !instance.busy);
    expect(instance.take()?.output).toEqual({ total: 1005, input: 5 });
    disposed.length = 0;
    instance.due();
    instance.close();
    await until(() => disposed.length > 0);
    expect(instance.take()).toBeNull();
    expect(disposed).toEqual([true]);
    companion.dispose();
  });

  it('keeps an error to its own instance', async () => {
    const companion = new Companion({ tasks: [sum] });
    const errors: string[] = [];
    let input = -1;
    const failing = companion.open(sum, 0, {
      build: () => input,
      onError: message => errors.push(message),
    });
    const fine = companion.open(sum, 0, { build: () => 7 });
    failing.due();
    fine.due();
    await until(() => !failing.busy && !fine.busy);
    expect(errors).toEqual(['negative']);
    expect(failing.error).toBe('negative');
    expect(fine.take()?.output.total).toBe(7);
    input = 2;
    failing.due();
    await until(() => !failing.busy);
    expect(failing.take()?.output.total).toBe(2);
    expect(failing.error).toBeNull();
    companion.dispose();
  });

  it('moves the buffers a task tells, detaching them where they were', async () => {
    const companion = new Companion({ tasks: [buffers] });
    const instance = companion.open(buffers, null, { build: () => null });
    instance.due();
    await until(() => !instance.busy);
    expect([...new Float32Array(instance.take()!.output)]).toEqual([-1, 2, 3]);
    instance.due();
    await until(() => !instance.busy);
    // What the task kept of the first was moved away: detached there.
    expect(new Float32Array(instance.take()!.output)[0]).toBe(0);
    companion.dispose();
  });

  it('opens its instances anew on a new worker when one fails, then runs here', async () => {
    const made: ReturnType<typeof fakeWorker>[] = [];
    const companion = new Companion({
      worker: () => {
        made.push(fakeWorker());
        return made[made.length - 1].worker;
      },
      tasks: [sum],
    });
    const instance = companion.open(sum, 10, { build: () => 1 });
    instance.due();
    made[0].fail();
    await until(() => !instance.busy);
    // The run under way was lost with the worker; on the new one, from its init again.
    expect(made.length).toBe(2);
    expect(instance.take()?.output.total).toBe(11);
    for (let k = 1; k < COMPANION_RESTARTS; k++) made[k].fail();
    expect(companion.local).toBe(true);
    instance.due();
    await until(() => !instance.busy);
    expect(instance.take()?.output.total).toBe(11);
    companion.dispose();
  });
});
