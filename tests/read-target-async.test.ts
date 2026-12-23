import {
  Camera,
  type Texture,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnchorOcclusion } from '../src/rendering/anchor-occlusion';
import {
  readFloatTargetAsync,
  readTargetAsync,
} from '../src/sdk/utils/read-target-async';

// A renderer whose context can be lost, and whose reads end as the test says. three rejects a
// read cut short by a lost context with no reason, as here.
function fakeRenderer() {
  let lost = false;
  let settle: {
    resolve: (read: unknown) => void;
    reject: (e?: unknown) => void;
  };
  const read = vi.fn<() => Promise<unknown>>(
    () =>
      new Promise((resolve, reject) => {
        settle = { resolve, reject };
      }),
  );
  const renderer = {
    getContext: () => ({ isContextLost: () => lost }),
    readRenderTargetPixelsAsync: read,
    setRenderTarget: () => {},
    render: () => {},
  } as unknown as WebGLRenderer;
  return {
    renderer,
    read,
    lose: () => {
      lost = true;
    },
    resolve: (value: unknown) => settle.resolve(value),
    reject: (error?: unknown) => settle.reject(error),
  };
}

const target = new WebGLRenderTarget(4, 1);

describe('readTargetAsync', () => {
  it('hands over the buffer once read', async () => {
    const { renderer, resolve } = fakeRenderer();
    const buffer = new Uint8Array(4);
    const reading = readTargetAsync(renderer, target, 4, 1, buffer);
    resolve(buffer);
    expect(await reading).toBe(buffer);
  });

  it('is null, not an error, where the context goes while the read waits', async () => {
    const { renderer, lose, reject } = fakeRenderer();
    const reading = readTargetAsync(renderer, target, 4, 1, new Uint8Array(4));
    lose();
    reject();
    expect(await reading).toBeNull();
  });

  it('asks nothing of a context lost already', async () => {
    const { renderer, read, lose } = fakeRenderer();
    lose();
    const buffer = new Uint8Array(4);
    expect(await readTargetAsync(renderer, target, 4, 1, buffer)).toBeNull();
    expect(await readFloatTargetAsync(renderer, target)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects with an error where a read fails with the context alive', async () => {
    const { renderer, reject } = fakeRenderer();
    const reading = readTargetAsync(renderer, target, 4, 1, new Uint8Array(4));
    reject();
    await expect(reading).rejects.toThrow('did not finish');
  });
});

describe('readFloatTargetAsync', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is null where the context goes while its fence is waited for', async () => {
    vi.useFakeTimers();
    let lost = false;
    const deleted = vi.fn<() => void>();
    const gl = new Proxy(
      {
        isContextLost: () => lost,
        createBuffer: () => ({}),
        fenceSync: () => ({}),
        getSyncParameter: () => 'unsignalled',
        deleteBuffer: deleted,
        deleteSync: deleted,
      } as Record<string, unknown>,
      { get: (o, key: string) => o[key] ?? (() => {}) },
    );
    const renderer = {
      getContext: () => gl,
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: () => {},
      info: {},
      shadowMap: {},
    } as unknown as WebGLRenderer;
    const reading = readFloatTargetAsync(renderer, target);
    await vi.advanceTimersByTimeAsync(20);
    lost = true;
    await vi.advanceTimersByTimeAsync(20);
    expect(await reading).toBeNull();
    // What it held went with the context.
    expect(deleted).not.toHaveBeenCalled();
  });
});

describe('AnchorOcclusion', () => {
  const start = () => {
    const fake = fakeRenderer();
    const occlusion = new AnchorOcclusion(new Camera());
    occlusion.setAnchors(new Float32Array(8), 2);
    const test = () =>
      occlusion.test(fake.renderer, new Camera(), {} as Texture, 10, 10);
    return { ...fake, occlusion, test };
  };

  it('ends a test cut short by a lost context with nothing, and is free again', async () => {
    const { occlusion, test, lose, reject } = start();
    const testing = test();
    expect(occlusion.busy).toBe(true);
    lose();
    reject();
    expect(await testing).toBeNull();
    expect(occlusion.busy).toBe(false);
  });

  it.each([
    ['comes back', (fake: ReturnType<typeof start>) => fake.resolve({})],
    ['fails', (fake: ReturnType<typeof start>) => fake.reject()],
  ])('gives nothing once disposed of, where its read %s', async (_, end) => {
    const fake = start();
    const testing = fake.test();
    fake.occlusion.dispose();
    end(fake);
    expect(await testing).toBeNull();
  });

  it('tests again where it is drawn with after all', async () => {
    const { occlusion, test, resolve } = start();
    occlusion.dispose();
    const testing = test();
    resolve({});
    expect(await testing).toBeInstanceOf(Uint8Array);
  });

  it('tells of a read that fails while it is drawn with', async () => {
    const { occlusion, test, reject } = start();
    const testing = test();
    reject();
    await expect(testing).rejects.toThrow('did not finish');
    expect(occlusion.busy).toBe(false);
  });
});
