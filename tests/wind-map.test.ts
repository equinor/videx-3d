import {
  CubeTexture,
  type Mesh,
  type ShaderMaterial,
  type WebGLRenderer,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  acquireCloudMap,
  bakeCloudMap,
  CLOUD_MAP_STRIPS,
  releaseCloudMap,
} from '../src/components/Scenery/scenery-cloud-map';
import {
  acquireWindMap,
  acquireWindMapGenerator,
  bakeWindMap,
  releaseWindMap,
  releaseWindMapGenerator,
  WIND_MAP_FACES,
} from '../src/sdk/weather/wind-map';

/** A renderer that notes what is drawn, and into which face. */
function mockRenderer() {
  let face = 0;
  const drawn: string[] = [];
  const renderer = {
    autoClear: true,
    info: { autoReset: true },
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget: (_: unknown, next = 0) => {
      face = next;
    },
    render: (scene: { children: Mesh[] }) => {
      const material = scene.children[0].material as ShaderMaterial;
      drawn.push(`${material.name} ${face}`);
    },
  };
  return { renderer: renderer as unknown as WebGLRenderer, drawn };
}

const windOf = (drawn: string[]) => drawn.filter(d => d.startsWith('wind-map'));

describe('wind maps', () => {
  it('are shared by seed, time and ground', () => {
    const { renderer } = mockRenderer();
    const texture = new CubeTexture();
    const map = acquireWindMap(renderer, 1, null, 3600);
    expect(acquireWindMap(renderer, 1, null, 3600)).toBe(map);
    const others = [
      acquireWindMap(renderer, 2, null, 3600),
      acquireWindMap(renderer, 1, null, 7200),
      acquireWindMap(renderer, 1, { texture, version: 1 }, 3600),
      acquireWindMap(renderer, 1, { texture, version: 2 }, 3600),
    ];
    expect(new Set([map, ...others]).size).toBe(5);
  });

  it('of the surface are maps of their own, drawn by their own program', () => {
    const { renderer, drawn } = mockRenderer();
    const clouds = acquireWindMap(renderer, 1);
    const surface = acquireWindMap(renderer, 1, null, 0, 'surface');
    expect(surface).not.toBe(clouds);
    bakeWindMap(renderer, surface);
    expect(clouds.ready).toBe(false);
    expect(new Set(drawn.map(d => d.split(' ')[0]))).toEqual(
      new Set(['wind-map-surface']),
    );
  });

  it('are drawn a face at a time, each once', () => {
    const { renderer, drawn } = mockRenderer();
    const map = acquireWindMap(renderer, 0);
    expect(bakeWindMap(renderer, map, 4)).toBe(false);
    expect(bakeWindMap(renderer, map, 4)).toBe(true);
    expect(bakeWindMap(renderer, map)).toBe(true);
    expect(drawn).toEqual([0, 1, 2, 3, 4, 5].map(f => `wind-map-clouds ${f}`));
  });

  it('go with their last user, and what draws them once nothing holds it', () => {
    const { renderer } = mockRenderer();
    const generator = acquireWindMapGenerator(renderer);
    const freed = vi.fn<() => void>();
    (generator.material as ShaderMaterial).addEventListener('dispose', freed);
    const map = acquireWindMap(renderer, 0);
    acquireWindMap(renderer, 0);
    const gone = vi.fn<() => void>();
    map.target.addEventListener('dispose', gone);
    releaseWindMap(renderer, map);
    expect(gone).not.toHaveBeenCalled();
    releaseWindMap(renderer, map);
    expect(gone).toHaveBeenCalledOnce();
    expect(freed).not.toHaveBeenCalled();
    releaseWindMapGenerator(renderer);
    expect(freed).toHaveBeenCalledOnce();
  });
});

describe('the clouds on a wind map', () => {
  const weather = { seed: 0, cover: 1, decks: 1 };

  it('draw it before their own, a face a strip, and share it between covers', () => {
    const { renderer, drawn } = mockRenderer();
    const map = acquireCloudMap(renderer, weather);
    bakeCloudMap(renderer, map, 4);
    expect(drawn).toHaveLength(4);
    expect(windOf(drawn)).toHaveLength(4);
    bakeCloudMap(renderer, map, 4);
    // Two faces left, then two strips of its own, each with the types' beside it.
    expect(windOf(drawn)).toHaveLength(WIND_MAP_FACES);
    expect(map.strips).toBe(2);
    expect(bakeCloudMap(renderer, map, CLOUD_MAP_STRIPS)).toBe(true);

    const lighter = acquireCloudMap(renderer, { ...weather, cover: 0.35 });
    expect(lighter.wind).toBe(map.wind);
    expect(bakeCloudMap(renderer, lighter, CLOUD_MAP_STRIPS)).toBe(true);
    expect(windOf(drawn)).toHaveLength(WIND_MAP_FACES);
  });

  it('let go of it with the last of them', () => {
    const { renderer } = mockRenderer();
    const map = acquireCloudMap(renderer, weather);
    const lighter = acquireCloudMap(renderer, { ...weather, cover: 0.35 });
    const gone = vi.fn<() => void>();
    map.wind.target.addEventListener('dispose', gone);
    releaseCloudMap(renderer, map);
    expect(gone).not.toHaveBeenCalled();
    releaseCloudMap(renderer, lighter);
    expect(gone).toHaveBeenCalledOnce();
  });
});
