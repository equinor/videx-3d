import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GreaterDepth, Group, Ray, Vector3 } from 'three';
import { createLayers, LAYERS } from '../../layers/layers';
import type { CameraNavigationBindingsInput } from '../../sdk/managers/camera-bindings';
import {
  CameraNavigator,
  type CameraNavigatorOptions,
  type CameraNavigatorState,
  navigableControls,
} from '../../sdk/managers/CameraNavigator';
import {
  earthView,
  northAt,
  overlookView,
  traceGlobeSurface,
  type GroundHeightAt,
} from '../../sdk/projection/globe-views';
import { cameraPixelSize, type CameraView } from '../../sdk/utils/camera';
import { sceneEmitter } from '../EventEmitter/scene-emitter';
import { sceneWorld } from '../World/world-scene';
import { NavigationUi } from './navigation-ui';
import { registerSceneNavigator } from './scene-navigator';

/**
 * Props for {@link CameraNavigation}.
 *
 * @expand
 */
export type CameraNavigationProps = {
  /** Changes to the default keys (`DEFAULT_CAMERA_BINDINGS`): an action's keys, or `false` to turn it off. */
  bindings?: CameraNavigationBindingsInput;
  /** Metres a second at speed 1; + and - double and halve it. Default 800. */
  speed?: number;
  /** How many times faster while Shift is held. Default 4. */
  sprint?: number;
  /** How many times slower while Alt is held, for fine placement. Default 4. */
  crawl?: number;
  /** Metres ahead the target is kept while moving, and placed at in target mode. Default 1000. */
  distance?: number;
  /** Degrees the view turns per pixel the mouse moves in fly mode. Default 0.15. */
  lookSpeed?: number;
  /** Seconds the mouse's turn in fly mode eases out over; 0 turns at once. Default 0.05. */
  lookSmoothing?: number;
  /**
   * Over a `World`, turn the camera's up to the globe's where it moves to, as it moves, so the
   * horizon stays level far off; `false` keeps its up while moving (L levels it). Default true.
   */
  followUp?: boolean;
  /** The view Home flies to without a curved globe. Default: the view at the first frame. */
  home?: CameraView;
  /** Listen to the keys and the pointer. Default true. */
  enabled?: boolean;
  /** Show the keys from the start. Default false. */
  help?: boolean;
};

const SCENE_UP = new Vector3(0, 1, 0);
const SCENE_NORTH = new Vector3(0, 0, -1);
// The target marker's radius, as a share of `distance` (20 m at 1 km): a size in metres, so it
// shrinks as it moves away and grows as it comes near.
const MARKER_SIZE = 0.02;
// Never smaller on screen than this radius, in pixels, so it stays in sight far off.
const MARKER_MIN_PIXELS = 3;
const MARKER_COLOR = '#ffd54f';

/**
 * Keyboard and mouse navigation for the scene's camera, on top of its orbit controls:
 *
 * - W/A/S/D move, E/Q and ↑/↓ go up and down, Shift held moves faster and Alt slower, + and -
 *   double and halve the speed;
 * - F: fly mode, the mouse turns the view where the camera is (Esc or F leaves it);
 * - T: target mode, the same keys move the target itself, the camera staying where it is and the
 *   view following it, while the mouse orbits, pans and zooms about it (and in fly mode swings
 *   it about the camera); T again keeps it, Esc puts it back;
 * - Shift+click: over a `World`, fly to the ground or the sea where you click, Shift+Ctrl+click
 *   to go there at once; a click on an object the scene picks (an `EventEmitter`'s) is left to
 *   it;
 * - Home: fly over a curved globe to the whole Earth, otherwise to `home` or the view it
 *   started in; Ctrl+Home goes at once. Backspace goes back to the view before a jump;
 * - Shift+0–9 keeps the view on a number key, 0–9 goes back to it;
 * - L levels the horizon, N faces north, ? shows the keys.
 *
 * Every key can be changed (`bindings`). It needs drei's `CameraControls` as the default
 * controls (`makeDefault`); with other controls, or none, it does nothing. Over a `World`, up,
 * north and the camera's up are the globe's where the camera is. Keys are taken only while
 * nothing else has the focus (a field, a button, a control of its own), so a click in the view
 * gives them back.
 *
 * @example
 * <Canvas>
 *   <CameraControls makeDefault />
 *   <CameraNavigation help />
 * </Canvas>
 *
 * @see [Camera navigation](/videx-3d/docs/documents/camera-navigation.html)
 * @see {@link CameraNavigator}
 *
 * @group Components
 */
export const CameraNavigation = ({
  bindings,
  speed,
  sprint,
  crawl,
  distance,
  lookSpeed,
  lookSmoothing,
  followUp,
  home,
  enabled = true,
  help = false,
}: CameraNavigationProps) => {
  const camera = useThree(state => state.camera);
  const controls = useThree(state => state.controls);
  const gl = useThree(state => state.gl);
  const scene = useThree(state => state.scene);
  const height = useThree(state => state.size.height);
  const [navigator, setNavigator] = useState<CameraNavigator | null>(null);
  const marker = useRef<Group>(null);
  const markerLayers = useMemo(() => createLayers(LAYERS.OVERLAY), []);
  // What shows the navigator's state, made with it.
  const show = useRef<((state: CameraNavigatorState) => void) | null>(null);

  // The props as last given, for what the navigator asks between renders.
  const props = useRef({ home, distance });
  useLayoutEffect(() => {
    props.current = { home, distance };
  });

  const options = useMemo<CameraNavigatorOptions>(
    () => ({
      bindings,
      speed,
      sprint,
      crawl,
      distance,
      lookSpeed,
      lookSmoothing,
      followUp,
      upAt: (point, out) => {
        const world = sceneWorld(scene);
        return world ? world.globe.upAt(point, out) : out.copy(SCENE_UP);
      },
      northAt: (point, out) => {
        const world = sceneWorld(scene);
        return world ? northAt(world.globe, point, out) : out.copy(SCENE_NORTH);
      },
      home: () => {
        const world = sceneWorld(scene);
        if (world?.globe.enabled)
          return earthView(world.globe, camera.position);
        return props.current.home ?? null;
      },
      goThere: (ray: Ray) => {
        // A click that reaches one of the scene's objects is theirs (a wellbore, a surface).
        if (sceneEmitter(scene)?.pointerOverClickable()) return null;
        const world = sceneWorld(scene);
        if (!world) return null;
        const { heights } = world;
        const heightAt: GroundHeightAt | null = heights.present
          ? (longitude, latitude) => heights.heightAt(longitude, latitude)
          : null;
        const point = traceGlobeSurface(
          world.globe,
          ray,
          heightAt,
          heights.highest,
        );
        if (!point) return null;
        // Facing the way the click looks; looking steeply down, the way the top of the view
        // faces, so the flight there barely rolls (a click straight down has no way of its own).
        const heading = new Vector3(0, 1, 0)
          .applyQuaternion(camera.quaternion)
          .add(ray.direction);
        return overlookView(
          world.globe,
          heightAt,
          point,
          heading,
          props.current.distance ?? 1000,
        );
      },
    }),
    [
      bindings,
      speed,
      sprint,
      crawl,
      distance,
      lookSpeed,
      lookSmoothing,
      followUp,
      scene,
      camera,
    ],
  );

  useEffect(() => {
    const navigable = enabled ? navigableControls(controls) : null;
    const parent = gl.domElement.parentElement;
    if (!navigable || !parent) return;
    const ui = new NavigationUi(parent);
    const created = new CameraNavigator(camera, navigable, {});
    show.current = state =>
      ui.update(state, created.keyBindings, !!sceneWorld(scene));
    const detach = created.attach(gl.domElement);
    const release = registerSceneNavigator(scene, created);
    setNavigator(created);
    return () => {
      detach();
      release();
      ui.dispose();
      show.current = null;
      setNavigator(null);
    };
  }, [camera, controls, gl, scene, enabled]);

  // The props reach it without starting it again.
  useLayoutEffect(() => {
    navigator?.setOptions({
      ...options,
      onChange: state => show.current?.(state),
    });
  }, [navigator, options]);

  // Show the keys from the start, as `help` asks.
  useEffect(() => {
    if (navigator && help && !navigator.help) navigator.toggleHelp();
  }, [navigator, help]);

  // Before the controls' own frame (-1), so a move shows in the frame it is made.
  useFrame((_, delta) => {
    if (!navigator) return;
    navigator.update(delta);
    const shown = marker.current;
    if (!shown) return;
    shown.visible = navigator.targeting;
    if (shown.visible) {
      shown.position.copy(navigator.marker);
      const reach = camera.position.distanceTo(navigator.marker);
      shown.scale.setScalar(
        Math.max(
          (distance ?? 1000) * MARKER_SIZE,
          cameraPixelSize(camera, height, reach) * MARKER_MIN_PIXELS,
        ),
      );
    }
  }, -2);

  // In sight, and fainter where something in front hides it: so it shows how deep it lies.
  return (
    <group ref={marker} visible={false}>
      <mesh layers={markerLayers} renderOrder={1000} frustumCulled={false}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial
          color={MARKER_COLOR}
          transparent
          opacity={0.9}
          depthWrite={false}
        />
      </mesh>
      <mesh layers={markerLayers} renderOrder={1000} frustumCulled={false}>
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial
          color={MARKER_COLOR}
          transparent
          opacity={0.25}
          depthFunc={GreaterDepth}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};
