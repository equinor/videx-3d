import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  type Group,
  InstancedBufferGeometry,
  Float32BufferAttribute,
  Matrix3,
  ShaderMaterial,
  Uniform,
  Vector2,
  Vector4,
} from 'three';
import {
  type ColorRampRef,
  colorRampTexture,
  colorRampVector,
} from '../../common/color-ramps';
import { useCameraSite } from '../../hooks/useCameraSite';
import { useSharedTextures } from '../../hooks/useSharedTextures';
import { createLayers, LAYERS } from '../../layers/layers';
import { precompile } from '../../rendering/precompile';
import type { LayerVisibility } from '../../sdk/layers/layer-visibility';
import { WindTrails, type WindTrailsView } from '../../sdk/layers/wind-trails';
import { earthMapScene } from '../../sdk/materials/earth-map';
import type { GeoFrame } from '../../sdk/projection/geo-frame';
import type { Globe } from '../../sdk/projection/globe';
import type { WeatherWindAt } from '../../sdk/weather/weather';
import {
  acquireWindMapGenerator,
  releaseWindMapGenerator,
} from '../../sdk/weather/wind-map';
import { WindMapSeries } from '../../sdk/weather/wind-map-series';
import { earthFrame } from '../Scenery/scenery-ground';
import { useHiddenCompile } from '../Scenery/useHiddenCompile';
import { useWeather, useWeatherWindField } from '../Weather/weather-context';
import { layerShownAt, useLayerGlobe } from './layer-globe';
import fragmentShader from './shaders/geo-wind-fragment.glsl';
import vertexShader from './shaders/geo-wind-vertex.glsl';

/**
 * GeoWind props
 * @expand
 */
export type GeoWindProps = LayerVisibility & {
  /** how many trails, were the whole view filled with them. Default 6000 */
  count?: number;
  /** pixels across. Default 2.5 */
  width?: number;
  /** how many seconds of its way each trail shows: longer trails where it blows harder. Default 2 */
  trail?: number;
  /**
   * how fast they travel: at 1, three pixels a second for each m/s of wind, from any height (from
   * space, the real wind would stand still). They keep to it whatever the weather's `timeScale`,
   * paused too. Default 1
   */
  speed?: number;
  /** the colours of the wind's speed: a ramp's name, or a ramp of your own (keep it stable). Default 'portland' */
  colorRamp?: ColorRampRef;
  /** the speed at the ramp's low end, m/s. Default 0 */
  rampMin?: number;
  /** and at its high end. Default 25 */
  rampMax?: number;
  /** run the ramp the other way */
  reverseRamp?: boolean;
  /** how solid they are, 0 to 1. Default 0.9 */
  opacity?: number;
  /**
   * metres over the sea they are drawn at: over the mountains from afar. With the camera less than
   * four times as high, a quarter of its height. Default 12000
   */
  height?: number;
  /**
   * the order among see-through objects drawn without an `OITRenderPass`: 999 puts them under a
   * `SceneryClouds`. Default over it
   */
  renderOrder?: number;
  /** where the scene lies on the Earth, without a `World` or `Scenery` to say */
  frame?: GeoFrame;
};

const LAYERS_WIND = createLayers(LAYERS.OVERLAY, LAYERS.NOT_EMITTER);
// After a Scenery's clouds, which follow its sea (its `renderOrder`, 1e9, and 2).
const OVER_CLOUDS_ORDER = 1e9 + 3;
// The pieces a trail bends in.
const TRAIL_PIECES = 8;
// Pixels a second for each m/s, at `speed` 1.
const PACE = 3;
const DEG = Math.PI / 180;

function createTrailGeometry(trails: WindTrails): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= TRAIL_PIECES; i++) {
    const along = i / TRAIL_PIECES;
    positions.push(-1, along, 0, 1, along, 0);
    const at = 2 * i;
    if (i < TRAIL_PIECES)
      index.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
  }
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.setAttribute('trailStart', trails.starts);
  geometry.setAttribute('trailLook', trails.looks);
  geometry.instanceCount = trails.count;
  return geometry;
}

function createWindMaterial(
  globe: Globe,
  trails: WindTrails,
  maps: WindMapSeries,
) {
  return new ShaderMaterial({
    name: 'geo-wind',
    vertexShader,
    fragmentShader,
    uniforms: {
      ...globe.uniforms,
      ...trails.uniforms,
      ...maps.uniforms,
      uWindStatic: new Uniform(new Vector2()),
      resolution: new Uniform(new Vector2(1, 1)),
      uTrailWidth: new Uniform(2),
      uTrailOpacity: new Uniform(1),
      uWindRamps: new Uniform(colorRampTexture),
      uWindRamp: new Uniform(new Vector4()),
    },
    transparent: true,
    depthWrite: false,
  });
}

/**
 * The weather's wind as short trails that run along it, coloured by its speed: over the whole Earth
 * from space, and as dense on screen from any height. Inside a `Weather`: its wind the same
 * everywhere, or about its weather systems, going with a `SceneryClouds`' clouds and changing with
 * the weather's clock (`WeatherState.windField`). Without a wind it draws nothing.
 *
 * It is the wind near the surface, some 80 km to a detail, and over land what it would be over open
 * sea: neither mountains nor gusts show. Drawn over the sea, the clouds and all else see-through, behind
 * what is solid, as a map's layer.
 *
 * ⚠️ One camera at a time: the trails lie where the camera drawing looks.
 *
 * See [Geographic layers](/videx-3d/docs/documents/layers.html).
 *
 * @example
 * <World frame={frame}>
 *   <Weather weather={{ windField: 'simulated', systems: { seed: 3 } }}>
 *     <Scenery>
 *       <ScenerySea />
 *       <SceneryClouds />
 *     </Scenery>
 *     <GeoWind />
 *   </Weather>
 * </World>
 *
 * @group Components
 */
export const GeoWind = ({
  count = 6000,
  width = 2.5,
  trail = 2,
  speed = 1,
  colorRamp = 'portland',
  rampMin = 0,
  rampMax = 25,
  reverseRamp,
  opacity = 0.9,
  height = 12000,
  renderOrder = OVER_CLOUDS_ORDER,
  frame,
  visible = true,
  minHeight,
  maxHeight,
  fade,
}: GeoWindProps) => {
  useSharedTextures();
  const globe = useLayerGlobe(frame)?.globe ?? null;
  const cameraSite = useCameraSite();
  const field = useWeatherWindField();
  // A new weather may take its wind from elsewhere: the field is the same object.
  const simulated = useWeather()?.windField === 'simulated';
  const gl = useThree(state => state.gl);
  const camera = useThree(state => state.camera);

  const trails = useMemo(
    () => new WindTrails(Math.max(Math.round(count), 1)),
    [count],
  );
  const geometry = useMemo(() => createTrailGeometry(trails), [trails]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const maps = useMemo(() => new WindMapSeries(), []);
  useEffect(() => () => maps.clear(), [maps]);
  const material = useMemo(
    () => (globe ? createWindMaterial(globe, trails, maps) : null),
    [globe, trails, maps],
  );
  useEffect(() => () => material?.dispose(), [material]);

  // What draws the maps, compiled before the first is drawn: the browser would wait for it.
  const [compiled, setCompiled] = useState(false);
  useEffect(() => {
    if (!simulated) return;
    let current = true;
    const generator = acquireWindMapGenerator(gl, 'surface');
    const done = () => {
      if (current) setCompiled(true);
    };
    const wait = precompile(gl, generator, camera, earthMapScene, 'offscreen');
    if (wait) void wait.then(done);
    else done();
    return () => {
      current = false;
      setCompiled(false);
      releaseWindMapGenerator(gl, 'surface');
    };
  }, [gl, camera, simulated]);

  useLayoutEffect(() => {
    trails.pace = PACE * speed;
    trails.trail = trail;
    trails.height = height;
  }, [trails, speed, trail, height]);
  useLayoutEffect(() => {
    if (!material) return;
    const { uTrailWidth, uWindRamp } = material.uniforms;
    uTrailWidth.value = width;
    uWindRamp.value.fromArray(
      colorRampVector(
        colorRamp,
        rampMin,
        rampMax,
        reverseRamp,
        [0, 25],
        [0, 0, 0, 0],
      ),
    );
  }, [material, width, colorRamp, rampMin, rampMax, reverseRamp]);

  const group = useRef<Group>(null);
  useHiddenCompile(group);

  // Kept between frames: nothing is made in one.
  const kept = useRef({
    visibility: {} as LayerVisibility,
    wind: { speed: 0, from: 0 } as WeatherWindAt,
    toEarth: new Matrix3(),
    globe: null as Globe | null,
    version: -1,
    view: null as WindTrailsView | null,
  });
  kept.current.visibility = { visible, minHeight, maxHeight, fade };

  useFrame((state, delta) => {
    if (!group.current) return;
    const { wind, toEarth, visibility } = kept.current;
    const blows = field?.seed != null ? compiled : !!field?.at(0, 0, wind);
    const shown =
      globe && material && blows
        ? layerShownAt(cameraSite.get(state.camera), globe, visibility, height)
        : 0;
    if (!globe || !material || !field || shown <= 0) {
      group.current.visible = false;
      trails.restart();
      return;
    }
    if (
      kept.current.globe !== globe ||
      kept.current.version !== globe.version
    ) {
      earthFrame(globe, toEarth);
      kept.current.globe = globe;
      kept.current.version = globe.version;
    }
    const { uniforms } = material;
    if (field.seed !== null)
      maps.update(state.gl, field.seed, field.clock.time);
    else {
      maps.clear();
      uniforms.uWindStatic.value.set(
        -wind.speed * Math.sin(wind.from * DEG),
        -wind.speed * Math.cos(wind.from * DEG),
      );
    }
    uniforms.uTrailOpacity.value = opacity * shown;
    uniforms.resolution.value.set(state.size.width, state.size.height);
    const view = (kept.current.view ??= {
      camera: state.camera,
      delta,
      height: 1,
      globe,
      toEarth,
    });
    view.camera = state.camera;
    view.delta = delta;
    view.height = state.size.height;
    view.globe = globe;
    group.current.visible = trails.update(view);
  });

  if (!material) return null;
  return (
    <group ref={group} visible={false}>
      <mesh
        geometry={geometry}
        material={material}
        layers={LAYERS_WIND}
        renderOrder={renderOrder}
        frustumCulled={false}
      />
    </group>
  );
};
