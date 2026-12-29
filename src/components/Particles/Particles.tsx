import { useFrame, useThree } from '@react-three/fiber';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import {
  type BufferGeometry,
  type Camera,
  type ColorRepresentation,
  type Group,
  type Material,
  type Mesh,
  Vector3,
} from 'three';
import type { CommonComponentProps } from '../../common/types';
import { createLayers, LAYERS } from '../../layers/layers';
import { isOitCapable, makeOitCompatible } from '../../rendering/oit-material';
import { applyParticles } from '../../sdk/materials/apply-particles';
import {
  PARTICLE_DENSITY_DEFAULTS,
  type ParticleDensity,
  ParticleField,
  type ParticleView,
} from '../../sdk/particles/particle-field';
import { readCameraTarget } from '../../sdk/utils/camera';
import { useScenerySea } from '../Scenery/scenery-context';
import { useHiddenCompile } from '../Scenery/useHiddenCompile';
import { useWorld } from '../World/world-context';
import {
  createDustMaterial,
  type ParticleMantle,
  setDustMantle,
} from './dust-material';

/**
 * Particles props
 * @expand
 */
export type ParticlesProps = Pick<
  CommonComponentProps,
  'name' | 'userData' | 'visible' | 'renderOrder' | 'layers'
> & {
  /** How many there are, in all. A few in a hundred are in view at a time. Default 24000. */
  count?: number;
  /** The same seed gives the same particles. Default 1. */
  seed?: number;
  /** Their colour, with their own look. Default '#b8b2a8', a neutral grey. */
  color?: ColorRepresentation;
  /** How solid the most solid of them are, 0 to 1, with their own look. Default 0.12. */
  opacity?: number;
  /**
   * How large they are: pixels across, at the distance the camera looks at (nearer ones are
   * larger, those farther off smaller); with an `extent`, metres. Default 2.5.
   */
  size?: number;
  /** The least they are drawn across, in pixels: smaller ones grow fainter instead. Default 1.5. */
  minPixels?: number;
  /** The most they are drawn across, in pixels. Default 16. */
  maxPixels?: number;
  /**
   * How fast they rise: the share of the distance the camera looks at each second; with an
   * `extent`, metres a second. Negative, they fall. Default 0.01.
   */
  speed?: number;
  /** How far they stray sideways for each metre they rise: 0, straight up. Default 0.3. */
  disturbance?: number;
  /** How much their opacity comes and goes, as if they tumbled: 0 (steady) to 1. Default 0.3. */
  flicker?: number;
  /**
   * The edge, in metres, of a box about the camera they are in, for particles of a real size and
   * speed, such as rain: seen as far as half of it. Default none: they follow how far the camera
   * looks, and are seen at any scale.
   */
  extent?: number;
  /**
   * How far off the camera looks, in metres. Default the distance to its controls' target
   * (`makeDefault`), or 1000 without one.
   */
  distance?: number;
  /** How many show by how deep they are. Default all of them, everywhere. */
  density?: ParticleDensity;
  /**
   * With their own look: deep down they take on the glow of the Earth's mantle, by how deep each is
   * under the `density`'s `top` (the sea's level without one). `true` for its defaults. Default
   * false.
   */
  mantle?: boolean | ParticleMantle;
  /** The shape of each, a unit across. Default a square facing the camera. */
  geometry?: BufferGeometry;
  /**
   * A material to draw them with instead of their own look: any mesh material of three.js, or a
   * `ShaderMaterial` (see `applyParticles`). It is made ready for the particles and, where it is
   * see-through, for an `OITRenderPass`, so give each `Particles` one of its own. Set
   * `transparent`, and turn `depthWrite` off. It is not disposed of.
   */
  material?: Material;
  /**
   * With a `material`: turn each particle to face the camera. Default true with the default shape;
   * with a `geometry`, false: they stand upright.
   */
  billboard?: boolean;
  /**
   * Called each frame before the particles are placed: change the field's settings here, without
   * a render. Keep it stable (`useCallback`).
   */
  onFrame?: (field: ParticleField, camera: Camera, delta: number) => void;
};

const DEFAULT_LAYERS = createLayers(0, LAYERS.NOT_EMITTER);
const DEFAULT_DISTANCE = 1000;
const target = new Vector3();
const eye = new Vector3();

/**
 * Faint particles all about the camera, wherever it goes, rising slowly away from the Earth's
 * centre with slight disturbances: something to see which way is up by, and how one moves, where
 * there is nothing else to go by. At any scale: they are sized by how far off the camera looks.
 * With an `extent` they are of a real size and speed instead: rain, snow.
 *
 * One draw call, and next to no work on the CPU, however many there are: nothing is simulated
 * (see {@link ParticleField}). For the subsurface, use {@link SubsurfaceParticles}.
 *
 * Inside a `World` or a `Scenery` they follow its globe; elsewhere, up is +Y. Drawn as see-through
 * by an `OITRenderPass`, and without one.
 *
 * ⚠️ For a perspective camera.
 *
 * @example
 * <Particles speed={0.02} opacity={0.2} />
 *
 * @example
 * // Rain
 * <Particles extent={200} size={0.03} speed={-9} disturbance={0} flicker={0} color="#9ab" />
 *
 * @example
 * // A texture for each
 * const material = useMemo(
 *   () => new MeshBasicMaterial({ map: flake, transparent: true, depthWrite: false }),
 *   [flake],
 * );
 * <Particles material={material} size={12} />
 *
 * @group Components
 */
export const Particles = forwardRef<Mesh, ParticlesProps>(
  (
    {
      name,
      userData,
      visible = true,
      renderOrder,
      layers = DEFAULT_LAYERS,
      count = 24000,
      seed = 1,
      color = '#b8b2a8',
      opacity = 0.12,
      size = 2.5,
      minPixels = 1.5,
      maxPixels = 16,
      speed = 0.01,
      disturbance = 0.3,
      flicker = 0.3,
      extent,
      distance,
      density,
      mantle = false,
      geometry: shape,
      material: given,
      billboard = !shape,
      onFrame,
    },
    ref,
  ) => {
    const world = useWorld();
    const scenerySea = useScenerySea();
    const globe = world?.globe ?? scenerySea?.material.globe ?? null;
    const controls = useThree(state => state.controls);

    const field = useMemo(() => new ParticleField(count, seed), [count, seed]);
    const geometry = useMemo(() => field.createGeometry(shape), [field, shape]);
    useEffect(() => () => geometry.dispose(), [geometry]);

    const own = useMemo(
      () => (given ? null : createDustMaterial(field)),
      [given, field],
    );
    useEffect(() => () => own?.dispose(), [own]);
    const material = useMemo(() => {
      if (!given) return own!;
      if (given.transparent && !isOitCapable(given))
        makeOitCompatible(given, { blendOnly: true });
      return applyParticles(given, field, { billboard });
    }, [given, own, field, billboard]);

    useLayoutEffect(() => {
      if (!own) return;
      own.uniforms.diffuse.value.set(color);
      // Under 1: an OITRenderPass takes what is all opaque for solid.
      own.uniforms.opacity.value = Math.min(opacity, 0.999);
    }, [own, color, opacity]);

    const glows = mantle !== false;
    const glow = typeof mantle === 'object' ? mantle : undefined;
    const { color: glowColor, opacity: glowOpacity } = glow ?? {};
    const { from: glowFrom, to: glowTo } = glow ?? {};
    useLayoutEffect(() => {
      if (!own) return;
      setDustMantle(
        own,
        glows
          ? {
              color: glowColor,
              opacity: glowOpacity,
              from: glowFrom,
              to: glowTo,
            }
          : null,
      );
    }, [own, glows, glowColor, glowOpacity, glowFrom, glowTo]);

    const { top, fade, sparse, from, to } = density ?? {};
    const byDepth = density !== undefined;
    useLayoutEffect(() => {
      const asked = { top, fade, sparse, from, to };
      const full = { ...PARTICLE_DENSITY_DEFAULTS };
      for (const key of Object.keys(full) as (keyof typeof full)[])
        full[key] = asked[key] ?? full[key];
      field.density = byDepth ? full : null;
    }, [field, byDepth, top, fade, sparse, from, to]);
    useLayoutEffect(() => {
      Object.assign(field, { size, minPixels, maxPixels, speed });
      Object.assign(field, { disturbance, flicker, extent: extent ?? null });
    }, [
      field,
      size,
      minPixels,
      maxPixels,
      speed,
      disturbance,
      flicker,
      extent,
    ]);

    const group = useRef<Group>(null);
    const mesh = useRef<Mesh>(null);
    useImperativeHandle(ref, () => mesh.current!);
    // Hidden until they are to be seen: compiled by then.
    useHiddenCompile(group);

    // Kept between frames: nothing is made in one.
    const view = useRef<ParticleView | null>(null);
    useFrame((state, delta) => {
      if (!group.current) return;
      const { camera } = state;
      onFrame?.(field, camera, delta);
      let looks = distance ?? DEFAULT_DISTANCE;
      if (distance === undefined && readCameraTarget(controls, target))
        looks = target.distanceTo(
          eye.setFromMatrixPosition(camera.matrixWorld),
        );
      const now = (view.current ??= {
        camera,
        delta,
        height: 1,
        distance: looks,
        globe,
      });
      now.camera = camera;
      now.delta = delta;
      now.height = state.size.height;
      now.distance = looks;
      now.globe = globe;
      const drawn = field.update(now);
      geometry.instanceCount = drawn;
      group.current.visible = visible && drawn > 0;
    });

    return (
      <group ref={group} name={name} userData={userData} visible={false}>
        <mesh
          ref={mesh}
          geometry={geometry}
          material={material}
          layers={layers}
          renderOrder={renderOrder}
          frustumCulled={false}
        />
      </group>
    );
  },
);
