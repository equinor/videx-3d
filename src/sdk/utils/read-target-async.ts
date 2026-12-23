import { TypedArray, WebGLRenderer, WebGLRenderTarget } from 'three';
import { renderAside } from './render-aside';

/**
 * Read a render target back into `buffer` without stalling the page: `width` x `height` pixels
 * from its first, in its own format, with three's `readRenderTargetPixelsAsync`. Use it for every
 * such read, never three's own.
 *
 * Resolves `null` where there is nothing left to read for: the context is lost, already or while
 * the read waits. R3F loses it as a Canvas unmounts (at once since 9.8, half a second later
 * before), with what the last frame asked for still on its way, and three rejects that with no
 * reason: unhandled, an `Uncaught (in promise) undefined`. three tells of a lost context itself.
 * Rejects with an `Error` for anything else.
 *
 * @group SDK
 */
export async function readTargetAsync<T extends TypedArray>(
  renderer: WebGLRenderer,
  target: WebGLRenderTarget,
  width: number,
  height: number,
  buffer: T,
): Promise<T | null> {
  const gl = renderer.getContext();
  if (gl.isContextLost()) return null;
  try {
    const read = await renderer.readRenderTargetPixelsAsync(
      target,
      0,
      0,
      width,
      height,
      buffer,
    );
    // Nothing for a target never drawn into.
    return read ? buffer : null;
  } catch (error) {
    if (gl.isContextLost()) return null;
    throw error instanceof Error
      ? error
      : new Error('the GPU did not finish what was to be read');
  }
}

/**
 * Read a float or half-float render target back without stalling the page: its pixels as
 * RGBA floats, read on the GPU into a buffer of their own and handed over once a fence says the
 * GPU is done, a few milliseconds later. `faces` are a cube target's faces to read (0–5), one
 * after another in the result; default the one face a 2D target has.
 *
 * ⚠️ three's `readRenderTargetPixelsAsync` asks first whether the target's format and type can be
 * read (`IMPLEMENTATION_COLOR_READ_FORMAT`/`_TYPE`), and that question is a synchronous round
 * trip to the browser's GPU process: it waits for every command queued before it to run. Asked
 * once for each of a light probe's six faces, a frame's work behind it each time, the page stood
 * 59 ms (Iris Xe, 2026-11-10). RGBA/FLOAT needs no asking: a float colour buffer can always be read
 * so (WebGL 2, with `EXT_color_buffer_float`, which three enables).
 *
 * Resolves `null` where the context is lost, already or meanwhile (see {@link readTargetAsync}).
 *
 * @group SDK
 */
export function readFloatTargetAsync(
  renderer: WebGLRenderer,
  target: WebGLRenderTarget,
  faces: readonly number[] = [0],
): Promise<Float32Array | null> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  if (gl.isContextLost()) return Promise.resolve(null);
  const { width, height } = target;
  const floats = width * height * 4;
  const buffer = gl.createBuffer();
  if (!buffer) return Promise.reject(new Error('no buffer to read into'));
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(
    gl.PIXEL_PACK_BUFFER,
    floats * 4 * faces.length,
    gl.STREAM_READ,
  );
  renderAside(renderer, () =>
    faces.forEach((face, k) => {
      renderer.setRenderTarget(target, face);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, k * floats * 4);
    }),
  );
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();

  return new Promise((resolve, reject) => {
    const poll = () => {
      // Its buffer and its fence went with it.
      if (gl.isContextLost()) return resolve(null);
      if (!sync) {
        gl.deleteBuffer(buffer);
        return reject(new Error('no fence to wait for'));
      }
      // Not blocking: the status is the one last seen between tasks.
      if (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) {
        setTimeout(poll, 4);
        return;
      }
      const pixels = new Float32Array(floats * faces.length);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteSync(sync);
      gl.deleteBuffer(buffer);
      resolve(pixels);
    };
    setTimeout(poll, 4);
  });
}
