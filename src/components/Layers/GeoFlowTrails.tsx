import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Float32BufferAttribute,
  type Group,
  InstancedBufferGeometry,
  Matrix3,
  ShaderMaterial,
  Uniform,
  Vector2,
  Vector4,
  type WebGLRenderer,
} from 'three';
import {
  type ColorRampRef,
  colorRampTexture,
  colorRampVector,
} from '../../common/color-ramps';
import { useCameraSite } from '../../hooks/useCameraSite';
import { useSharedTextures } from '../../hooks/useSharedTextures';
import { createLayers, LAYERS } from '../../layers/layers';
import type { FlowField } from '../../sdk/layers/flow-field';
import { FlowTrails, type FlowTrailsView } from '../../sdk/layers/flow-trails';
import type { LayerVisibility } from '../../sdk/layers/layer-visibility';
import type { GeoFrame } from '../../sdk/projection/geo-frame';
import type { Globe } from '../../sdk/projection/globe';
import { earthFrame } from '../Scenery/scenery-ground';
import { useHiddenCompile } from '../Scenery/useHiddenCompile';
import { layerShownAt, useLayerGlobe } from './layer-globe';
import fragmentShader from './shaders/geo-flow-fragment.glsl';
import vertexShader from './shaders/geo-flow-vertex.glsl';

/**
 * How trails along a flow are drawn, whichever it is ({@link GeoFlow}, {@link GeoWind}).
 *
 * @expand
 * @group Layers
 */
export type GeoFlowTrailsProps = LayerVisibility & {
  /** how many trails, were the whole view filled with them: fewer, and thinner ones, are cheaper to draw. Default 6000 */
  count?: number;
  /** pixels across. Default 2.5 */
  width?: number;
  /** how many seconds of its way each trail shows: longer trails where it runs faster. Default 2 */
  trail?: number;
  /** the colours of the flow's speed: a ramp's name, or a ramp of your own (keep it stable). Default 'portland' */
  colorRamp?: ColorRampRef;
  /** the speed at the ramp's low end. Default 0 */
  rampMin?: number;
  /** run the ramp the other way */
  reverseRamp?: boolean;
  /** how solid they are, 0 to 1. Default 0.9 */
  opacity?: number;
  /** where the scene lies on the Earth, without a `World` or `Scenery` to say */
  frame?: GeoFrame;
};

const LAYERS_FLOW = createLayers(LAYERS.OVERLAY, LAYERS.NOT_EMITTER);
// The pieces a trail bends in.
const TRAIL_PIECES = 8;

function createTrailGeometry(trails: FlowTrails): InstancedBufferGeometry {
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
  geometry.setAttribute('trailPlace', trails.places);
  geometry.setAttribute('trailLook', trails.looks);
  geometry.instanceCount = trails.count;
  return geometry;
}

function createFlowMaterial(globe: Globe, trails: FlowTrails, flow: FlowField) {
  return new ShaderMaterial({
    name: 'geo-flow',
    vertexShader,
    fragmentShader,
    defines: { ...flow.defines },
    uniforms: {
      ...globe.uniforms,
      ...trails.uniforms,
      ...flow.uniforms,
      resolution: new Uniform(new Vector2(1, 1)),
      uTrailWidth: new Uniform(2),
      uTrailOpacity: new Uniform(1),
      uFlowRamps: new Uniform(colorRampTexture),
      uFlowRamp: new Uniform(new Vector4()),
    },
    transparent: true,
    depthWrite: false,
  });
}

/**
 * @internal
 * Trails along `flow`, coloured by its speed up to `rampMax`; `top` runs at full pace. They lie at
 * `height`, or between two, or come down with the camera (`lowers`, `FlowTrails`). `onFrame`,
 * before they are drawn in a frame they show in, sets the flow for it, and says whether there is any.
 */
export const GeoFlowTrails = ({
  flow,
  top,
  onFrame,
  count = 6000,
  width = 2.5,
  trail = 2,
  speed = 1,
  colorRamp = 'portland',
  rampMin = 0,
  rampMax,
  reverseRamp,
  opacity = 0.9,
  height,
  lowers = false,
  renderOrder,
  frame,
  visible = true,
  minHeight,
  maxHeight,
  fade,
}: GeoFlowTrailsProps & {
  flow: FlowField;
  top: number;
  onFrame?: (renderer: WebGLRenderer) => boolean;
  speed?: number;
  rampMax: number;
  height: number | readonly [number, number];
  lowers?: boolean;
  renderOrder: number;
}) => {
  useSharedTextures();
  const globe = useLayerGlobe(frame)?.globe ?? null;
  const cameraSite = useCameraSite();
  const gl = useThree(state => state.gl);
  const [from, to] = typeof height === 'number' ? [height, height] : height;
  const low = Math.min(from, to);
  const high = Math.max(from, to);

  const trails = useMemo(
    () => new FlowTrails(Math.max(Math.round(count), 1)),
    [count],
  );
  const geometry = useMemo(() => createTrailGeometry(trails), [trails]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useMemo(
    () => (globe ? createFlowMaterial(globe, trails, flow) : null),
    [globe, trails, flow],
  );
  useEffect(() => () => material?.dispose(), [material]);

  useLayoutEffect(() => {
    trails.top = top;
    trails.speed = speed;
    trails.trail = trail;
  }, [trails, top, speed, trail]);
  useLayoutEffect(() => {
    trails.low = low;
    trails.high = high;
    trails.lowers = lowers;
    // Those at the heights before: at the new ones at once.
    return () => trails.restart();
  }, [trails, low, high, lowers]);
  useLayoutEffect(() => {
    if (!material) return;
    const { uTrailWidth, uFlowRamp } = material.uniforms;
    uTrailWidth.value = width;
    uFlowRamp.value.fromArray(
      colorRampVector(
        colorRamp,
        rampMin,
        rampMax,
        reverseRamp,
        [0, 1],
        [0, 0, 0, 0],
      ),
    );
  }, [material, width, colorRamp, rampMin, rampMax, reverseRamp]);

  const group = useRef<Group>(null);
  useHiddenCompile(group);

  // Kept between frames: nothing is made in one.
  const kept = useRef({
    visibility: {} as LayerVisibility,
    toEarth: new Matrix3(),
    globe: null as Globe | null,
    version: -1,
    flow: null as FlowField | null,
    view: null as FlowTrailsView | null,
  });
  kept.current.visibility = { visible, minHeight, maxHeight, fade };

  useFrame((state, delta) => {
    if (!group.current) return;
    const { toEarth, visibility } = kept.current;
    const shown =
      globe?.frame && material
        ? layerShownAt(cameraSite.get(state.camera), globe, visibility, high)
        : 0;
    if (!globe || !material || shown <= 0 || (onFrame && !onFrame(gl))) {
      group.current.visible = false;
      trails.restart();
      return;
    }
    if (
      kept.current.globe !== globe ||
      kept.current.version !== globe.version ||
      kept.current.flow !== flow
    ) {
      earthFrame(globe, toEarth);
      kept.current.globe = globe;
      kept.current.version = globe.version;
      kept.current.flow = flow;
      // Where they are in the world, or what they run along, is another now.
      trails.restart();
    }
    const { uniforms } = material;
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
    view.flow = flow;
    group.current.visible = trails.update(view);
  });

  if (!material) return null;
  return (
    <group ref={group} visible={false}>
      <mesh
        geometry={geometry}
        material={material}
        layers={LAYERS_FLOW}
        renderOrder={renderOrder}
        frustumCulled={false}
      />
    </group>
  );
};
