import { DataTexture, FloatType, RGBAFormat, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { uploadTextureSpans } from '../src/sdk/utils/texture-spans';

// A renderer of the parts the upload reads, recording what it is asked to do.
function recorder(onGpu: (texture: DataTexture) => boolean) {
  const calls: { args: unknown[]; name: string }[] = [];
  const gl = new Proxy(
    {},
    {
      get: (_, name: string) =>
        /^[A-Z_]+$/.test(name)
          ? name
          : (...args: unknown[]) => calls.push({ name, args }),
    },
  );
  const properties = new Map<object, object>();
  const renderer = {
    getContext: () => gl,
    state: { bindTexture: () => {} },
    properties: {
      get: (texture: DataTexture) => {
        if (!properties.has(texture))
          properties.set(
            texture,
            onGpu(texture)
              ? { __webglTexture: {}, __version: texture.version }
              : {},
          );
        return properties.get(texture)!;
      },
    },
  } as unknown as WebGLRenderer;
  return { renderer, calls };
}

describe('uploadTextureSpans', () => {
  const texture = () =>
    new DataTexture(new Float32Array(8 * 3 * 4), 8, 3, RGBAFormat, FloatType);

  it('uploads each span a row at a time, from the texture’s own array, reading nothing back', () => {
    const t = texture();
    const { renderer, calls } = recorder(() => true);
    expect(uploadTextureSpans(renderer, t, [[6, 17]])).toBe(true);
    const uploads = calls
      .filter(call => call.name === 'texSubImage2D')
      .map(({ args }) => [args[2], args[3], args[4], args[9]]);
    // x, y, width and the offset in floats: 6–7 on row 0, all of row 1, 16–17 on row 2.
    expect(uploads).toEqual([
      [6, 0, 2, 24],
      [0, 1, 8, 32],
      [0, 2, 2, 64],
    ]);
    expect(calls.some(call => call.name === 'getParameter')).toBe(false);
  });

  it('leaves a texture not on the GPU to three, whole', () => {
    const t = texture();
    const version = t.version;
    const { renderer, calls } = recorder(() => false);
    expect(uploadTextureSpans(renderer, t, [[0, 3]])).toBe(false);
    expect(t.version).toBe(version + 1);
    expect(calls.length).toBe(0);
  });
});
