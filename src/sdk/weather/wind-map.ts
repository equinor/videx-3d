import {
  type BufferGeometry,
  type CubeTexture,
  HalfFloatType,
  LinearFilter,
  type Mesh,
  RGBAFormat,
  type ShaderMaterial,
  type Texture,
  Uniform,
  Vector4,
  WebGLCubeRenderTarget,
  type WebGLRenderer,
} from 'three';
import {
  createEarthMapGenerator,
  earthMapCamera,
  earthMapScene,
  type EarthMapTerrain,
  earthMapTerrainKey,
} from '../materials/earth-map';
import windMapShader from '../materials/shaders/wind-map.glsl';
import { renderAside } from '../utils/render-aside';
import {
  WEATHER_SYSTEM_COUNT,
  type WeatherSystemCentre,
  weatherSystemCentresAt,
} from './weather-systems';

// Texels along a side of each face: some 80 km to a texel.
const WIND_MAP_SIZE = 128;
/** The faces a wind map is drawn in ({@link bakeWindMap}), each whole. */
export const WIND_MAP_FACES = 6;
const DEG = Math.PI / 180;
const EARTH_KM = 6371;

/**
 * Which of the weather systems' winds a map holds, of the same pressure:
 *
 * - `'clouds'`: what the clouds trace their air through, along the isobars, in radians a trace
 *   step, and limited for that;
 * - `'surface'`: the wind near the surface, in metres a second, turned toward the lows
 *   (`systems-wind.ts` is its twin on the CPU, over the sea).
 *
 * See `documents/working/wind.md`, "Speeds".
 */
export type WindMapKind = 'clouds' | 'surface';

/**
 * The weather systems' wind over the whole Earth (`wind-map.glsl`): a cube map, in the frame fixed
 * to it. Drawn on the GPU a face at a time ({@link bakeWindMap}), once per renderer, kind, seed,
 * time and ground, and shared by everything that reads it.
 */
export type WindMap = {
  readonly target: WebGLCubeRenderTarget;
  /** the wind (xyz, fixed on the Earth, in its {@link kind}'s measure) and the pressure (w) */
  readonly texture: CubeTexture;
  readonly kind: WindMapKind;
  /** which weather systems (`WeatherSystems.seed`) */
  readonly seed: number;
  /** the weather's time it is drawn at (seconds): the systems as they are then (`weatherSystemCentresAt`) */
  readonly time: number;
  /** the ground that steers it: slower over land, turned along the ridges it would blow up. Null for none */
  readonly terrain: Texture | null;
  /** its seed, its ground and its time: what it is shared by */
  readonly key: string;
  /** the weather systems it is drawn about */
  readonly systems: readonly WeatherSystemCentre[];
  /** faces drawn so far */
  faces: number;
  /** whether all of it is drawn */
  readonly ready: boolean;
};

type Shared = {
  generator: Mesh<BufferGeometry, ShaderMaterial>;
  maps: Map<string, WindMap & { users: number }>;
  // What holds the generator without a map (acquireWindMapGenerator).
  holders: number;
};

const shared: Record<WindMapKind, WeakMap<WebGLRenderer, Shared>> = {
  clouds: new WeakMap(),
  surface: new WeakMap(),
};

// `renderer`'s generator and maps of `kind`, the generator made the first time.
function sharedOf(renderer: WebGLRenderer, kind: WindMapKind): Shared {
  let own = shared[kind].get(renderer);
  if (!own) {
    own = {
      generator: createEarthMapGenerator(
        `wind-map-${kind}`,
        windMapShader,
        {
          uMapSystems: new Uniform(
            Array.from({ length: WEATHER_SYSTEM_COUNT }, () => new Vector4()),
          ),
          uMapSystemCount: new Uniform(0),
          uMapTerrain: new Uniform<Texture | null>(null),
          uMapTerrainOn: new Uniform(0),
        },
        {
          MAP_SYSTEMS: WEATHER_SYSTEM_COUNT,
          ...(kind === 'surface' ? { WIND_MAP_SURFACE: 1 } : {}),
        },
      ),
      maps: new Map(),
      holders: 0,
    };
    shared[kind].set(renderer, own);
  }
  return own;
}

/**
 * What draws `renderer`'s wind maps of `kind`, made the first time and kept, compiled, while
 * held, maps or none. Let go with {@link releaseWindMapGenerator}.
 */
export function acquireWindMapGenerator(
  renderer: WebGLRenderer,
  kind: WindMapKind = 'clouds',
): Mesh {
  const own = sharedOf(renderer, kind);
  own.holders++;
  return own.generator;
}

/** Let go of `renderer`'s wind map generator: disposed of once no map nor anything else holds it. */
export function releaseWindMapGenerator(
  renderer: WebGLRenderer,
  kind: WindMapKind = 'clouds',
) {
  const own = shared[kind].get(renderer);
  if (!own || own.holders === 0) return;
  own.holders--;
  disposeUnheld(renderer, kind, own);
}

/**
 * `renderer`'s map of the wind of the weather systems of `seed` over `terrain` at the weather's
 * `time`, made (not drawn yet) the first time: let go with {@link releaseWindMap}.
 */
export function acquireWindMap(
  renderer: WebGLRenderer,
  seed: number,
  terrain: EarthMapTerrain | null = null,
  time = 0,
  kind: WindMapKind = 'clouds',
): WindMap {
  const own = sharedOf(renderer, kind);
  const ground = terrain ? `:${earthMapTerrainKey(terrain)}` : '';
  const key = `${seed}${ground}@${time}`;
  let map = own.maps.get(key);
  if (!map) {
    const target = new WebGLCubeRenderTarget(WIND_MAP_SIZE, {
      format: RGBAFormat,
      type: HalfFloatType,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    });
    map = {
      target,
      texture: target.texture,
      kind,
      seed,
      time,
      terrain: terrain?.texture ?? null,
      key,
      systems: weatherSystemCentresAt(seed, time),
      faces: 0,
      get ready() {
        return this.faces >= WIND_MAP_FACES;
      },
      users: 0,
    };
    own.maps.set(key, map);
  }
  map.users++;
  return map;
}

/** Let go of `map`: disposed of once nothing else holds it, and the generator with the last. */
export function releaseWindMap(renderer: WebGLRenderer, map: WindMap) {
  const own = shared[map.kind].get(renderer);
  const held = own?.maps.get(map.key);
  if (!own || !held || --held.users > 0) return;
  own.maps.delete(map.key);
  held.target.dispose();
  disposeUnheld(renderer, map.kind, own);
}

// The generator disposed of once neither a map nor anything else holds it.
function disposeUnheld(
  renderer: WebGLRenderer,
  kind: WindMapKind,
  own: Shared,
) {
  if (own.maps.size > 0 || own.holders > 0) return;
  shared[kind].delete(renderer);
  own.generator.geometry.dispose();
  own.generator.material.dispose();
}

// The systems as the shader takes them: each one's centre (unit, fixed on the Earth) times its
// radius (radians), and its pressure.
function setSystems(
  uniforms: ShaderMaterial['uniforms'],
  systems: readonly WeatherSystemCentre[],
) {
  const values = uniforms.uMapSystems.value as Vector4[];
  const count = Math.min(systems.length, values.length);
  for (let i = 0; i < count; i++) {
    const { latitude, longitude, pressure, radius } = systems[i];
    const r = radius / EARTH_KM;
    values[i].set(
      Math.cos(latitude * DEG) * Math.cos(longitude * DEG) * r,
      Math.cos(latitude * DEG) * Math.sin(longitude * DEG) * r,
      Math.sin(latitude * DEG) * r,
      pressure,
    );
  }
  uniforms.uMapSystemCount.value = count;
}

/**
 * Draw up to `faces` more faces of `map` with `renderer`. Whether it is all drawn. May be called
 * while `renderer` draws a scene: its target and settings are left as they were.
 */
export function bakeWindMap(
  renderer: WebGLRenderer,
  map: WindMap,
  faces = WIND_MAP_FACES,
): boolean {
  if (map.ready || faces <= 0) return map.ready;
  const { generator } = sharedOf(renderer, map.kind);
  const { uniforms } = generator.material;
  uniforms.uMapSeed.value = map.seed;
  uniforms.uMapSize.value = WIND_MAP_SIZE;
  uniforms.uMapTerrain.value = map.terrain;
  uniforms.uMapTerrainOn.value = map.terrain ? 1 : 0;
  setSystems(uniforms, map.systems);
  renderAside(renderer, () => {
    earthMapScene.add(generator);
    for (let n = 0; n < faces && !map.ready; n++, map.faces++) {
      uniforms.uMapFace.value = map.faces;
      renderer.setRenderTarget(map.target, map.faces);
      renderer.render(earthMapScene, earthMapCamera);
    }
    earthMapScene.remove(generator);
  });
  return map.ready;
}
