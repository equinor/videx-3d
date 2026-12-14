import {
  FloatType,
  HalfFloatType,
  RedFormat,
  RGBAFormat,
  RGFormat,
  UnsignedByteType,
  type DataTexture,
  type WebGLRenderer,
} from 'three';

// The formats and types uploaded in spans, as WebGL2 names them (RED, RG, RGBA; FLOAT,
// HALF_FLOAT, UNSIGNED_BYTE), and channels a texel. Numbers: no WebGL outside a browser.
const FORMATS: Record<number, [number, number]> = {
  [RedFormat]: [0x1903, 1],
  [RGFormat]: [0x8227, 2],
  [RGBAFormat]: [0x1908, 4],
};
const TYPES: Record<number, number> = {
  [FloatType]: 0x1406,
  [HalfFloatType]: 0x140b,
  [UnsignedByteType]: 0x1401,
};

/**
 * Upload texels `first`…`last` of each span (counted along the rows, from the first texel) of a
 * 2D `texture` in `renderer`, straight from its array at an offset (`texSubImage2D`). Three's own
 * partial upload (`addUpdateRange`) reads three pixel-store values back each time it uploads,
 * each a synchronous round trip to the GPU process, that waits on what the GPU has queued
 * (2026-12-14: 0.6 s of a 15 s orbit with pipelines on, in spikes); this sets them instead.
 * Not on the GPU yet, made anew since, or of a format or type it does not upload: the whole
 * texture at the next draw (`needsUpdate`), and false.
 */
export function uploadTextureSpans(
  renderer: WebGLRenderer,
  texture: DataTexture,
  spans: Iterable<readonly [number, number]>,
): boolean {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const properties = renderer.properties.get(texture) as {
    __webglTexture?: WebGLTexture;
    __version?: number;
  };
  const format = FORMATS[texture.format];
  const type = TYPES[texture.type];
  const image = texture.image as { width: number; data: ArrayBufferView };
  if (
    !properties.__webglTexture ||
    properties.__version !== texture.version ||
    !format ||
    type === undefined
  ) {
    texture.needsUpdate = true;
    return false;
  }
  const [glFormat, channels] = format;
  const { width, data } = image;
  renderer.state.bindTexture(gl.TEXTURE_2D, properties.__webglTexture);
  // What three sets as it uploads, and leaves: set, never read back.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  for (const [first, last] of spans) {
    // A row at a time: a span may run on into the next.
    for (let at = first; at <= last; ) {
      const row = Math.floor(at / width);
      const end = Math.min(last, row * width + width - 1);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        at - row * width,
        row,
        end - at + 1,
        1,
        glFormat,
        type,
        data,
        at * channels,
      );
      at = end + 1;
    }
  }
  return true;
}
