import { Vector2, type Vector4 } from 'three';
import { describe, expect, it } from 'vitest';
import { WaterMaterial } from '../src/components/Water/water-material';
import { seaHexTiles } from '../src/sdk/weather/sea-hex';

const f = Math.fround;
const SCALE = f(3.4641016);

/**
 * A layer's tile read at `at` from the material's anchor, as sea-layers.glsl and sea-hex.glsl have
 * it, each operation rounded to a 32-bit float: the tile point, its hex cell, and its place there.
 */
function shaderRead(material: WaterMaterial, layer: number, at: Vector2) {
  const { uSeaLayers, uSeaDetailLayer, uSeaAnchors, uSeaAnchorCells } =
    material.uniforms;
  const layers = uSeaLayers.value as Vector4[];
  const { x: k, y: c, z: s } = layers[layer] ?? uSeaDetailLayer.value;
  const within = (uSeaAnchors.value as Vector4[])[layer];
  const cell = (uSeaAnchorCells.value as Vector2[])[layer];
  const [x, z] = [f(at.x), f(at.y)];
  const u = f(f(f(f(c) * x) + f(f(s) * z)) * f(k));
  const v = f(f(f(-f(s) * x) + f(f(c) * z)) * f(k));
  const a = f(u * SCALE);
  const b = f(f(f(-0.57735027) * a) + f(f(1.15470054) * f(v * SCALE)));
  const skewed = [f(a + f(within.z)), f(b + f(within.w))];
  const base = skewed.map(Math.floor);
  return {
    uv: [f(u + f(within.x)), f(v + f(within.y))],
    cell: [base[0] + f(cell.x), base[1] + f(cell.y)],
    part: [skewed[0] - base[0], skewed[1] - base[1]],
  };
}

/** The same at the point itself, in 64 bits. */
function exactRead(material: WaterMaterial, layer: number, p: Vector2) {
  const { uSeaLayers, uSeaDetailLayer } = material.uniforms;
  const {
    x: k,
    y: c,
    z: s,
  } = (uSeaLayers.value as Vector4[])[layer] ?? uSeaDetailLayer.value;
  const u = (c * p.x + s * p.y) * k;
  const v = (-s * p.x + c * p.y) * k;
  const a = u * 3.4641016;
  const b = -0.57735027 * a + 1.15470054 * v * 3.4641016;
  return { u, v, skewed: [a, b] };
}

// How far apart two tile points are, whole tiles aside.
const tilesApart = (a: number, b: number) =>
  Math.abs(a - b - Math.round(a - b));

describe('the sea’s anchor', () => {
  it('leaves every layer’s waves where they are, to a millimetre, a thousand kilometres out', () => {
    const material = new WaterMaterial({ quality: 'medium' });
    const layers = material.uniforms.uSeaLayers.value as Vector4[];
    const anchor = new Vector2(-91 * 8192, 53 * 8192);
    material.setAnchor(anchor.x, anchor.y);
    let worst = 0;
    let where = '';
    for (let layer = 0; layer <= layers.length; layer++) {
      const size =
        1 / (layers[layer] ?? material.uniforms.uSeaDetailLayer.value).x;
      for (let i = 0; i < 400; i++) {
        const at = new Vector2(
          ((i * 0.618) % 1) * 300 - 150,
          ((i * 0.414) % 1) * 300 - 150,
        );
        const read = shaderRead(material, layer, at);
        const p = new Vector2(f(at.x), f(at.y)).add(anchor);
        const exact = exactRead(material, layer, p);
        // Its place in the skewed grid, whichever side of a cell's edge rounding puts it.
        const off = Math.max(
          tilesApart(read.uv[0], exact.u) * size,
          tilesApart(read.uv[1], exact.v) * size,
          Math.abs(read.cell[0] + read.part[0] - exact.skewed[0]) * size,
          Math.abs(read.cell[1] + read.part[1] - exact.skewed[1]) * size,
        );
        if (off > worst) {
          worst = off;
          where = `layer ${layer} at ${at.x.toFixed(1)}, ${at.y.toFixed(1)}`;
        }
      }
    }
    expect(worst, where).toBeLessThan(1e-3);
    material.dispose();
  });

  it('blends the same copies as the sea’s heights on the CPU', () => {
    const material = new WaterMaterial({ quality: 'medium' });
    material.setAnchor(640 * 1024, -512 * 1024);
    const p = new Vector2(640 * 1024 + 12.25, -512 * 1024 - 7.5);
    for (let layer = 0; layer < 4; layer++) {
      const { u, v, skewed } = exactRead(material, layer, p);
      const read = shaderRead(material, layer, new Vector2(12.25, -7.5));
      expect(read.cell).toEqual(skewed.map(Math.floor));
      const { weights } = seaHexTiles(u, v, layer);
      const [x, y] = read.part;
      const s = 1 - x - y < 0 ? 1 : 0;
      expect(s - y * (2 * s - 1)).toBeCloseTo(weights[1], 3);
      expect(s - x * (2 * s - 1)).toBeCloseTo(weights[2], 3);
    }
    material.dispose();
  });

  it('is nothing at the plane’s origin: the field’s sea as it was', () => {
    const material = new WaterMaterial({ quality: 'medium' });
    const zero = () =>
      [
        ...(material.uniforms.uSeaAnchors.value as Vector4[]),
        ...(material.uniforms.uSeaAnchorCells.value as Vector2[]),
      ].every(v => v.toArray().every(n => n === 0));
    expect(zero()).toBe(true);
    material.setAnchor(8192, 0);
    expect(zero()).toBe(false);
    material.setAnchor(0, 0);
    expect(zero()).toBe(true);
    material.dispose();
  });
});
