import type { Mesh, ShaderMaterial, WebGLRenderer } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { WindMapSeries } from '../src/sdk/weather/wind-map-series';

const SPAN = 1800;

function mockRenderer() {
  const drawn: number[] = [];
  const renderer = {
    autoClear: true,
    info: { autoReset: true },
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: vi.fn<() => void>(),
    render: (scene: { children: Mesh[] }) => {
      const { uniforms } = scene.children[0].material as ShaderMaterial;
      drawn.push(uniforms.uMapFace.value as number);
    },
  };
  return { renderer: renderer as unknown as WebGLRenderer, drawn };
}

describe('WindMapSeries', () => {
  it('has a wind from the first frame, and draws the later maps a face a frame', () => {
    const { renderer, drawn } = mockRenderer();
    const series = new WindMapSeries();
    const { uWindMap, uWindMapNext, uWindMix } = series.uniforms;
    series.update(renderer, 1, 1000);
    expect(uWindMap.value).not.toBeNull();
    expect(uWindMapNext.value).toBe(uWindMap.value);
    expect(uWindMix.value.toArray()).toEqual([0, 1]);
    expect(drawn).toHaveLength(7);
    for (let i = 0; i < 5; i++) series.update(renderer, 1, 1000);
    expect(uWindMapNext.value).not.toBe(uWindMap.value);
    // The one after it from then on; held still, no more than those three.
    for (let i = 0; i < 60; i++) series.update(renderer, 1, 1000);
    expect(drawn).toHaveLength(18);
    series.clear();
  });

  it('goes from one to the next with the clock, without a jump', () => {
    const { renderer } = mockRenderer();
    const series = new WindMapSeries();
    const { uWindMap, uWindMapNext, uWindMix } = series.uniforms;
    for (let i = 0; i < 20; i++) series.update(renderer, 1, 0);
    series.update(renderer, 1, SPAN / 4);
    expect(uWindMix.value.x).toBeCloseTo(0.25, 6);
    const later = uWindMapNext.value;
    series.update(renderer, 1, SPAN * 1.1);
    expect(uWindMap.value).toBe(later);
    expect(uWindMap.value).not.toBe(uWindMapNext.value);
    expect(uWindMix.value.x).toBeCloseTo(0.1, 6);
    series.clear();
  });

  it('keeps up with a fast clock: the wind is never held for want of a map', () => {
    const { renderer } = mockRenderer();
    const series = new WindMapSeries();
    const { uWindMix } = series.uniforms;
    // Two hours a second at 60 frames, then ten.
    let time = 0;
    let held = 0;
    for (const rate of [7200, 36000])
      for (let i = 0; i < 200; i++) {
        time += rate / 60;
        series.update(renderer, 1, time);
        if (i > 60 && uWindMix.value.x >= 1) held++;
      }
    expect(held).toBeLessThan(6);
    series.clear();
  });

  it('starts anew for another weather or a jump, and lets go of every map', () => {
    const { renderer } = mockRenderer();
    const series = new WindMapSeries();
    const { uWindMap, uWindMix } = series.uniforms;
    const gone = vi.fn<() => void>();
    const seen = new Set<unknown>();
    const watch = () => {
      const texture = uWindMap.value;
      if (texture && !seen.has(texture)) {
        seen.add(texture);
        texture.addEventListener('dispose', gone);
      }
    };
    for (const [seed, time] of [
      [1, 0],
      [2, 0],
      [2, 90000],
      [2, 50],
    ]) {
      series.update(renderer, seed, time);
      watch();
      expect(uWindMix.value.toArray()).toEqual([0, 1]);
    }
    expect(seen.size).toBe(4);
    series.clear();
    expect(uWindMap.value).toBeNull();
    expect(uWindMix.value.y).toBe(0);
  });
});
