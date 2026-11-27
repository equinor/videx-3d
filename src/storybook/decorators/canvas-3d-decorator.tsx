import { CameraControls, Environment } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Color } from 'three';
import { CameraNavigation } from '../../components/CameraNavigation';
import { PI2, type Vec3 } from '../../sdk';
import { CameraManager } from '../../sdk/managers/CameraManager';
import { videx3dGlobe } from '../debug/globe';
import { profileFrames } from '../debug/profile';
import { createSeamAudit } from '../debug/seam-audit';
import {
  getStoryArgs,
  registerVidex3d,
  sceneBounds,
  setStoryArgs,
  waitForStableScene,
} from '../debug/videx3d';

/**
 * Publishes `window.videx3d` for Storybook-driven inspection.
 *
 * ⚠️ Must live INSIDE the canvas — the scene only exists here, and `ready()` and
 * `bounds()` are both about the scene rather than the camera.
 */
const Videx3dBridge = ({ manager }: { manager: CameraManager }) => {
  const scene = useThree(state => state.scene);
  const gl = useThree(state => state.gl);
  useEffect(
    () =>
      registerVidex3d({
        camera: manager,
        scene,
        ready: options => waitForStableScene(scene, options),
        bounds: () => sceneBounds(scene),
        setArgs: setStoryArgs,
        getArgs: getStoryArgs,
        profile: options => profileFrames(gl, scene, options),
        globe: videx3dGlobe(scene, manager),
        seamAudit: createSeamAudit(gl, scene),
      }),
    [scene, gl, manager],
  );
  return null;
};

export const Canvas3dDecorator = (Story: any, { parameters, args }: any) => {
  const scale = parameters.scale || 100;
  // `parameters.ownLighting(args)`: the story lights itself (a `<Scenery>`), so add none here.
  const defaultLighting = !parameters.ownLighting?.(args);
  // `parameters.pixelRatio`: a number, or `(args) => number` for a story that sets it.
  const pixelRatio =
    typeof parameters.pixelRatio === 'function'
      ? parameters.pixelRatio(args)
      : parameters.pixelRatio;
  // Lazy initialiser, NOT `useRef(new CameraManager())` — that argument is
  // evaluated on every render and only the first result is ever kept.
  const [cameraManager] = useState(() => new CameraManager());
  // Where the camera starts, and where Home goes back to without a curved globe.
  const startPosition: Vec3 = parameters.cameraPosition || [
    -1 * scale,
    1 * scale,
    -1 * scale,
  ];
  const startTarget: Vec3 = parameters.cameraTarget || [0, 0, 0];
  const startKey = JSON.stringify([startPosition, startTarget]);
  const home = useMemo(
    () => ({ position: startPosition, target: startTarget }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content
    [startKey],
  );

  const initControls = useCallback(
    (controls: CameraControls | null) => {
      cameraManager.setControls(controls);
      if (controls && parameters.cameraTarget)
        cameraManager.setTarget(parameters.cameraTarget);
    },
    [cameraManager, parameters.cameraTarget],
  );

  useEffect(() => {
    if (cameraManager.controls && parameters.cameraTarget) {
      cameraManager.setTarget(parameters.cameraTarget);
    }
  }, [cameraManager, parameters.cameraTarget]);

  useEffect(() => () => cameraManager.dispose(), [cameraManager]);

  return (
    <Canvas
      camera={{
        near: 0.1,
        far: parameters.far ?? 500 * scale,
        position: startPosition,
        fov: Number.isFinite(parameters.fov) ? parameters.fov : 60,
      }}
      dpr={Math.min(2, pixelRatio || devicePixelRatio)}
      // No tone mapping, set once: as a `gl` prop it would undo a story's own on every re-render.
      flat
      gl={{
        logarithmicDepthBuffer: parameters.logDepth ?? true,
        autoClear: !!parameters.autoClear,
        antialias: !parameters.msaaDisabled,
      }}
      style={{
        backgroundColor: parameters.background || '#000',
        position: 'absolute',
        height: 'auto',
        bottom: 0,
        top: 0,
        left: 0,
        right: 0,
      }}
      onCreated={({ scene }) => {
        if (parameters.background) {
          scene.background = new Color(parameters.background);
        }
      }}
    >
      {defaultLighting && (
        <>
          <ambientLight intensity={0.5} />
          <directionalLight position={[-1, 2, -3]} intensity={1.2} />
          {/* ⚠️ Served from `public/`, NOT drei's `preset`. A preset fetches its HDR
              from raw.githubusercontent.com at runtime, and a 429 or an offline
              machine throws inside <Canvas>, replacing every 3D story with an error
              boundary. In a boundary of its own: loading it must not suspend the story,
              which would tear down its layout effects (a story turning its own lighting
              off, its Scenery, would lose what they set up). */}
          <Suspense fallback={null}>
            <Environment
              files="/hdri/studio_small_03_1k.hdr"
              environmentIntensity={0.5}
              backgroundRotation={[0, PI2, 0]}
            />
          </Suspense>
        </>
      )}

      <Story />
      {/* <axesHelper args={[1000]} /> */}
      <Videx3dBridge manager={cameraManager} />
      <CameraControls ref={initControls} makeDefault />
      {/* `parameters.cameraNavigation: false` for a story that navigates its own way. */}
      {parameters.cameraNavigation !== false && (
        <CameraNavigation home={home} />
      )}
    </Canvas>
  );
};
