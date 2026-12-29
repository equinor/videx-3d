import {
  CubeTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RGBAFormat,
  ShaderMaterial,
  Texture,
  Uniform,
  UnsignedByteType,
  Vector4,
  WebGLCubeRenderTarget,
  WebGLRenderer,
} from 'three';
import {
  createEarthMapGenerator,
  earthMapCamera,
  earthMapScene,
  type EarthMapTerrain,
  earthMapTerrainKey,
} from '../../sdk/materials/earth-map';
import { renderAside } from '../../sdk/utils/render-aside';
import {
  acquireWindMap,
  acquireWindMapGenerator,
  bakeWindMap,
  releaseWindMap,
  releaseWindMapGenerator,
  WIND_MAP_FACES,
  type WindMap,
} from '../../sdk/weather/wind-map';
import fragmentShader from './shaders/cloud-map.glsl';

/** Texels along a side of each of the cloud map's faces: some 10 km to a texel. */
export const CLOUD_MAP_SIZE = 1024;
/**
 * Texels along a side of each of the type map's faces (`CloudMap.types`): some 20 km to a
 * texel. The types change over the weather systems' breadth, not their edges'.
 */
const CLOUD_TYPE_MAP_SIZE = 512;
// Rows of a face of the cloud map drawn at a time (bakeCloudMap): some 1–2 ms of a mid-range
// GPU's time.
const STRIP_ROWS = 32;
const STRIPS = 6 * (CLOUD_MAP_SIZE / STRIP_ROWS);

/**
 * The 3D clouds' weather far off (`cloud-map.glsl`): a cube map over the whole Earth, in the
 * frame fixed to it, of the share of the ground the weather systems lay low cloud over (r) and
 * how thick it is (g), and cloud at the middle level (b) and the high (a), traced back along
 * their wind (the `wind`'s map, shared with whatever else reads it), and lifted and dried by the
 * ground they cross (`terrain`, a `CloudTerrain`'s Earth map). Drawn on the GPU a strip at a
 * time ({@link bakeCloudMap}), once per renderer, weather ({@link CloudMapWeather}) and terrain,
 * and shared by everything drawing with them.
 */
export type CloudMap = {
  readonly target: WebGLCubeRenderTarget;
  readonly texture: CubeTexture;
  /**
   * the same weather's types (`cloud-map.glsl`, `CLOUD_MAP_TYPES`): where each level's cloud
   * lies along its chain of types, low (r, over 2), middle (g) and high (b), at
   * {@link CLOUD_TYPE_MAP_SIZE}
   */
  readonly typesTarget: WebGLCubeRenderTarget;
  readonly types: CubeTexture;
  /** the weather systems' wind and pressure it is traced back along, drawn before it */
  readonly wind: WindMap;
  readonly seed: number;
  /** the share of the full weather's cloud it lays (`WeatherSystems.cover`) */
  readonly cover: number;
  /** how much of its cloud lies in decks and sheets (`WeatherSystems.decks`) */
  readonly decks: number;
  /**
   * how much each level's lift is lowered for its {@link cover} (x low, y middle, z high), and
   * the share of the cells' and the trades' weight cut (w): {@link cloudMapLiftOf}
   */
  readonly lift: Vector4;
  /** the weather's time it is drawn at (seconds): the systems as they are then */
  readonly time: number;
  /** the ground's height and slopes over the Earth (`CloudTerrain`), null for none */
  readonly terrain: Texture | null;
  /** its weather's, its terrain's and its time: what it is shared by */
  readonly key: string;
  /** its weather's and its terrain's: maps of the same weather at other times share it */
  readonly base: string;
  /** what draws it: compile them first (`precompile`), then {@link bakeCloudMap} */
  readonly generators: readonly Mesh[];
  /** strips drawn so far, its wind's faces not counted */
  strips: number;
  /** whether all of it is drawn, with its mipmaps */
  readonly ready: boolean;
};

/** The weather a cloud map is drawn of: its systems' seed, cover and decks (`WeatherSystems`). */
export type CloudMapWeather = {
  seed: number;
  cover: number;
  decks: number;
};

/** The key the cloud maps of `weather` over `terrain` share, at any time. */
export const cloudMapKey = (
  { seed, cover, decks }: CloudMapWeather,
  terrain: EarthMapTerrain | null,
) => {
  const own = `${seed}/${cover}/${decks}`;
  return terrain ? `${own}:${earthMapTerrainKey(terrain)}` : own;
};

// How far each level's lift (cloud-map.glsl) is lowered for a cover (WeatherSystems.cover): rows
// of the cover, then the low, middle and high level's, measured (2026-11-17, seed 0 over the
// demo's relief) so each level's mean cover over the Earth is that share of the full weather's
// (1: 23 % low, 12 % middle, 13 % high), with the cells' and the trades' weight cut by as much.
// Another seed at another time keeps within some 0.03 of the share from 0.25 up, the high level
// a little over and the others under.
const COVER_LIFT: readonly (readonly [number, number, number, number])[] = [
  [0, 6, 6, 6],
  [0.02, 2.55, 1.23, 1.38],
  [0.0625, 1.89, 0.94, 1.11],
  [0.125, 1.48, 0.73, 0.93],
  [0.25, 1.02, 0.48, 0.71],
  [0.375, 0.73, 0.33, 0.55],
  [0.5, 0.52, 0.23, 0.4],
  [0.625, 0.35, 0.16, 0.27],
  [0.75, 0.21, 0.1, 0.17],
  [0.875, 0.1, 0.05, 0.08],
  [1, 0, 0, 0],
];

/**
 * Into `target`: how far the cloud map lowers each level's lift (x low, y middle, z high) for
 * `cover`, a share of the full weather's cloud (`COVER_LIFT`), and the share of the
 * cells' and the trades' weight it cuts (w), so they cover about that share too.
 */
function cloudMapLiftOf(cover: number, target = new Vector4()): Vector4 {
  const c = Math.min(Math.max(cover, 0), 1);
  let i = 0;
  while (i < COVER_LIFT.length - 2 && COVER_LIFT[i + 1][0] < c) i++;
  const [c0, ...a] = COVER_LIFT[i];
  const [c1, ...b] = COVER_LIFT[i + 1];
  const t = c1 > c0 ? (c - c0) / (c1 - c0) : 0;
  return target.set(
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    1 - c,
  );
}

/**
 * The most strips a cloud map is drawn in (`bakeCloudMap`): the wind's six faces, unless they
 * are drawn already, then the cloud's.
 */
export const CLOUD_MAP_STRIPS = WIND_MAP_FACES + STRIPS;

type Shared = {
  windGenerator: Mesh;
  generator: Mesh;
  typesGenerator: Mesh;
  maps: Map<string, CloudMap & { users: number }>;
  // What holds the generators without a map (acquireCloudMapGenerators).
  holders: number;
};

const shared = new WeakMap<WebGLRenderer, Shared>();

function createMap(
  renderer: WebGLRenderer,
  weather: CloudMapWeather,
  terrain: EarthMapTerrain | null,
  time: number,
  own: Shared,
) {
  const target = new WebGLCubeRenderTarget(CLOUD_MAP_SIZE, {
    format: RGBAFormat,
    type: UnsignedByteType,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  const typesTarget = new WebGLCubeRenderTarget(CLOUD_TYPE_MAP_SIZE, {
    format: RGBAFormat,
    type: UnsignedByteType,
    depthBuffer: false,
    generateMipmaps: false,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  });
  return {
    target,
    texture: target.texture,
    typesTarget,
    types: typesTarget.texture,
    wind: acquireWindMap(renderer, weather.seed, terrain, time),
    seed: weather.seed,
    cover: weather.cover,
    decks: weather.decks,
    lift: cloudMapLiftOf(weather.cover),
    time,
    terrain: terrain?.texture ?? null,
    key: `${cloudMapKey(weather, terrain)}@${time}`,
    base: cloudMapKey(weather, terrain),
    generators: [own.windGenerator, own.generator, own.typesGenerator],
    strips: 0,
    get ready() {
      return this.strips >= STRIPS;
    },
    users: 0,
  };
}

// `renderer`'s generators and maps, the generators made the first time.
function sharedOf(renderer: WebGLRenderer): Shared {
  let own = shared.get(renderer);
  if (!own) {
    own = {
      windGenerator: acquireWindMapGenerator(renderer),
      generator: createEarthMapGenerator('scenery-cloud-map', fragmentShader, {
        uMapFlow: new Uniform<CubeTexture | null>(null),
        uMapTerrain: new Uniform<Texture | null>(null),
        uMapTerrainOn: new Uniform(0),
        uMapLift: new Uniform(new Vector4()),
        uMapDecks: new Uniform(1),
      }),
      typesGenerator: createEarthMapGenerator(
        'scenery-cloud-map-types',
        fragmentShader,
        {
          uMapFlow: new Uniform<CubeTexture | null>(null),
          uMapTerrain: new Uniform<Texture | null>(null),
          uMapTerrainOn: new Uniform(0),
          uMapLift: new Uniform(new Vector4()),
          uMapDecks: new Uniform(1),
        },
        { CLOUD_MAP_TYPES: 1 },
      ),
      maps: new Map(),
      holders: 0,
    };
    shared.set(renderer, own);
  }
  return own;
}

/**
 * What draws `renderer`'s cloud maps (`CloudMap.generators`), made the first time and kept,
 * compiled, while held, maps or none: a weather turning global again draws its maps without
 * compiling them anew. Let go with {@link releaseCloudMapGenerators}.
 */
export function acquireCloudMapGenerators(
  renderer: WebGLRenderer,
): readonly Mesh[] {
  const own = sharedOf(renderer);
  own.holders++;
  return [own.windGenerator, own.generator, own.typesGenerator];
}

/** Let go of `renderer`'s cloud map generators: disposed of once no map nor anything else holds them. */
export function releaseCloudMapGenerators(renderer: WebGLRenderer) {
  const own = shared.get(renderer);
  if (!own || own.holders === 0) return;
  own.holders--;
  disposeUnheld(renderer, own);
}

/**
 * `renderer`'s cloud map of `weather` over `terrain` at the weather's `time`, made (not drawn
 * yet) the first time: let go with {@link releaseCloudMap}.
 */
export function acquireCloudMap(
  renderer: WebGLRenderer,
  weather: CloudMapWeather,
  terrain: EarthMapTerrain | null = null,
  time = 0,
): CloudMap {
  const own = sharedOf(renderer);
  const key = `${cloudMapKey(weather, terrain)}@${time}`;
  let map = own.maps.get(key);
  if (!map) {
    map = createMap(renderer, weather, terrain, time, own);
    own.maps.set(key, map);
  }
  map.users++;
  return map;
}

/**
 * Let go of `map`: disposed of once nothing else holds it, and the generators with the last
 * unless they are held ({@link acquireCloudMapGenerators}).
 */
export function releaseCloudMap(renderer: WebGLRenderer, map: CloudMap) {
  const own = shared.get(renderer);
  const held = own?.maps.get(map.key);
  if (!own || !held || --held.users > 0) return;
  own.maps.delete(map.key);
  held.target.dispose();
  held.typesTarget.dispose();
  releaseWindMap(renderer, held.wind);
  disposeUnheld(renderer, own);
}

// The generators disposed of once neither a map nor anything else holds them.
function disposeUnheld(renderer: WebGLRenderer, own: Shared) {
  if (own.maps.size > 0 || own.holders > 0) return;
  shared.delete(renderer);
  releaseWindMapGenerator(renderer);
  for (const generator of [own.generator, own.typesGenerator]) {
    generator.geometry.dispose();
    (generator.material as ShaderMaterial).dispose();
  }
}

/**
 * Draw up to `strips` more strips of `map` with `renderer`: its wind's faces first, a face a
 * strip, those not drawn yet, then the cloud map's a face's rows at a time, and its mipmaps after
 * the last. Whether it is all drawn. May be called while `renderer` draws a scene: its target and
 * settings are left as they were.
 */
export function bakeCloudMap(
  renderer: WebGLRenderer,
  map: CloudMap,
  strips = 1,
): boolean {
  if (map.ready) return true;
  const faces = Math.min(strips, WIND_MAP_FACES - map.wind.faces);
  if (!bakeWindMap(renderer, map.wind, faces) || strips <= faces) return false;
  renderAside(renderer, () =>
    drawCloudMapStrips(renderer, map, strips - faces),
  );
  return map.ready;
}

// `strips` more of `map`'s strips, its wind drawn: the cloud map's and the type map's rows
// (bakeCloudMap).
function drawCloudMapStrips(
  renderer: WebGLRenderer,
  map: CloudMap,
  strips: number,
) {
  const [, generator, typesGenerator] = map.generators;
  const uniforms = (generator.material as ShaderMaterial).uniforms;
  const typesUniforms = (typesGenerator.material as ShaderMaterial).uniforms;
  for (const [u, size] of [
    [uniforms, CLOUD_MAP_SIZE],
    [typesUniforms, CLOUD_TYPE_MAP_SIZE],
  ] as const) {
    u.uMapSeed.value = map.seed;
    u.uMapSize.value = size;
    u.uMapFlow.value = map.wind.texture;
    u.uMapTerrain.value = map.terrain;
    u.uMapTerrainOn.value = map.terrain ? 1 : 0;
    (u.uMapLift.value as Vector4).copy(map.lift);
    u.uMapDecks.value = map.decks;
  }
  const { target, typesTarget } = map;
  const perFace = CLOUD_MAP_SIZE / STRIP_ROWS;
  // The type map's rows a strip of the cloud map's spans.
  const typeRows = (STRIP_ROWS * CLOUD_TYPE_MAP_SIZE) / CLOUD_MAP_SIZE;
  for (let n = 0; n < strips && map.strips < STRIPS; n++, map.strips++) {
    const strip = map.strips;
    const face = Math.floor(strip / perFace);
    const row = (strip % perFace) * STRIP_ROWS;
    // Their mipmaps once, after the last strip.
    const last = map.strips === STRIPS - 1;
    uniforms.uMapFace.value = face;
    target.scissor.set(0, row, CLOUD_MAP_SIZE, STRIP_ROWS);
    target.scissorTest = true;
    target.texture.generateMipmaps = last;
    earthMapScene.add(generator);
    renderer.setRenderTarget(target, face);
    renderer.render(earthMapScene, earthMapCamera);
    earthMapScene.remove(generator);
    // The same rows of the type map.
    typesUniforms.uMapFace.value = face;
    typesTarget.scissor.set(
      0,
      (row * CLOUD_TYPE_MAP_SIZE) / CLOUD_MAP_SIZE,
      CLOUD_TYPE_MAP_SIZE,
      typeRows,
    );
    typesTarget.scissorTest = true;
    typesTarget.texture.generateMipmaps = last;
    earthMapScene.add(typesGenerator);
    renderer.setRenderTarget(typesTarget, face);
    renderer.render(earthMapScene, earthMapCamera);
    earthMapScene.remove(typesGenerator);
  }
  target.texture.generateMipmaps = false;
  target.scissorTest = false;
  typesTarget.texture.generateMipmaps = false;
  typesTarget.scissorTest = false;
}
