import { RefObject, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Color, Group, Matrix4, type Scene, Vector3 } from 'three';
import { useCameraSite } from './useCameraSite';
import type { CameraMedium } from '../sdk/utils/camera-site';
import {
  SCENE_FOG_PRIORITY,
  SceneFog,
  type SceneFogClaim,
} from '../sdk/utils/scene-fog';

// A medium's fog follows exp(−(density·d)²): the shared linear fog (smoothstep from 0) follows it
// within a few percent out to √(ln 20) / density, where that reaches 95% and this all of it.
const MEDIUM_FOG_REACH = Math.sqrt(Math.log(20));

/** What the camera is standing in, as {@link useMediumFog} needs it. */
export type FogMedium = CameraMedium;

// The host's background while the fog has taken it over, whether it can be faded from, and the
// colour to fade from.
type HostBackground = {
  background: Scene['background'];
  lerpable: boolean;
  base: Color;
};

// Whose background each fog's own colour stands in for, while it is the scene's: a fog taking over
// from another (from a sea straight into the rock below it) takes the host's, not the other's.
const STANDS_FOR = new WeakMap<Color, HostBackground>();

/** {@link useMediumFog} options. */
export type MediumFogOptions = {
  /**
   * What the camera is inside of, in `frame`'s space, or `null` for open air.
   * Called once per frame. Omit to take the camera site's (`CameraSite.medium`), which
   * the owners of the scene's media (a `ZoneStack`'s `interiorFog`) work out. What it gives may
   * be one object, kept and changed each frame.
   */
  medium?: (x: number, y: number, z: number) => FogMedium | null;
  /**
   * The frame `medium` takes its coordinates in. Omit when that is world space.
   *
   * ⚠️ A `ZoneStack` may carry a vertical exaggeration, which moves everything in
   * world space while leaving the stack's own coordinates unchanged.
   */
  frame?: RefObject<Group | null>;
  /**
   * Take the scene's background to the medium's colour as well. Default true.
   *
   * ⚠️ Fogged geometry against an unfogged background is the classic mismatch —
   * the fog colour and the background have to agree or the fog reads as a haze
   * hanging in the room. Turning this off means setting your background yourself.
   */
  background?: boolean;
  /** Fog the scene; off, only the {@link background} is taken. Default true */
  fog?: boolean;
  /**
   * Seconds the fog takes to thin after a step change: leaving a medium, or into a thinner
   * one. It thickens at once. Default 0.12
   */
  settle?: number;
  /** its claim's priority on the scene's fog ({@link SceneFog}). Default `SCENE_FOG_PRIORITY.medium` */
  priority?: number;
};

/**
 * Fog everything the camera sees while it is INSIDE something — water, or a
 * sediment volume.
 *
 * ⭐ The problem it solves: a sea, and a zone, are made of SURFACES rather than of
 * a medium. From outside, every sightline into one crosses a surface and picks up
 * its attenuation, which is why looking in through the sea's lid or its walls both
 * read correctly. From INSIDE there is no surface in the path at all, so everything
 * is drawn at full clarity however far away it is.
 *
 * ⭐ Scene fog is the cheap answer because it attenuates by DISTANCE FROM THE
 * CAMERA, which is the quantity that matters inside a volume and the one nothing
 * else here measures. A depth-driven tint cannot stand in for it: that is a
 * function of the fragment's own height, which is right for looking down through a
 * water column and wrong for looking sideways through it. It also reaches host
 * geometry — vessels, facilities, pipelines — that no material of ours could.
 *
 * ⚠️ Only materials with `fog` enabled are affected. Stock three materials have it
 * on by default; a `ShaderMaterial` does NOT, so a library material must both set
 * `fog = true` and include the fog shader chunks. ⚠️⚠️ And a `ShaderMaterial` whose
 * uniforms are hand-built rather than merged from a `ShaderLib` entry must add
 * `UniformsLib.fog`, or three throws inside `refreshFogUniforms`.
 *
 * ⭐ The scene's fog is shared ({@link SceneFog}): this holds a claim on it at
 * `SCENE_FOG_PRIORITY.medium`, so inside a medium it wins over the subsurface's under a
 * `Scenery`'s seabed, and outside one leaves the fog to it. Part of the way in or out it
 * fades into the claim under it (its `share`): out of rock into water, the water's fog closes in as
 * the rock's goes, with no clear view between. The medium's density is
 * drawn by the shared linear fog, from 0 out to √(ln 20) / density, within a few
 * percent of `exp(−(density·d)²)`.
 *
 * ⚠️ Mount this only while the effect is wanted. Installing `scene.fog` at all
 * changes every material's program cache key, so an always-mounted "disabled"
 * version would not be free.
 */
export function useMediumFog({
  medium,
  frame,
  background = true,
  fog = true,
  settle = 0.12,
  priority = SCENE_FOG_PRIORITY.medium,
}: MediumFogOptions) {
  const scene = useThree(state => state.scene);
  const gl = useThree(state => state.gl);
  const cameraSite = useCameraSite();
  // The medium's colour, eased toward it as the fog is (the fog's own is the shared one's).
  const color = useMemo(() => new Color(0x000000), []);
  const claim = useRef<SceneFogClaim | null>(null);
  const eye = useMemo(() => new Vector3(), []);
  const inverse = useMemo(() => new Matrix4(), []);
  const target = useMemo(() => new Color(), []);
  // The background this fades out of: the host's own colour, or the clear colour
  // when it had none, as it is when the fog takes the background over (the host may set
  // its own after this mounts: a `BackgroundGradient`, say). ⚠️ A texture or cube map cannot
  // be interpolated, so that case stays a swap.
  const blended = useMemo(() => new Color(), []);
  const host = useRef<HostBackground | null>(null);
  const owns = useRef(false);
  const presence = useRef(0);
  const density = useRef(0);

  useEffect(() => {
    const held = fog ? SceneFog.of(scene).claim(priority) : null;
    claim.current = held;
    const current: HostBackground = {
      background: null,
      lerpable: true,
      base: new Color(),
    };
    host.current = current;
    return () => {
      held?.release();
      claim.current = null;
      // Unless the host has set a background of its own meanwhile.
      if (owns.current && scene.background === blended)
        scene.background = current.background;
      STANDS_FOR.delete(blended);
      host.current = null;
      owns.current = false;
      presence.current = 0;
      density.current = 0;
    };
  }, [scene, blended, priority, fog]);

  useFrame(({ camera }, delta) => {
    if (!host.current) return;

    let inside: FogMedium | null;
    if (medium) {
      camera.getWorldPosition(eye);
      const root = frame?.current;
      if (root) {
        root.updateWorldMatrix(true, false);
        eye.applyMatrix4(inverse.copy(root.matrixWorld).invert());
      }
      inside = medium(eye.x, eye.y, eye.z);
    } else inside = cameraSite.get(camera).medium;

    // ⚠️ Thickening at once, thinning damped. Leaving a medium sideways — past the
    // edge of the drawn footprint, or through a section plane — is a hard boundary
    // with no distance to ramp over, and the fog snapping away there pops: it eases
    // out over `settle`. Entering through one, eased in the same way, showed the
    // interior almost unfogged for a few frames before the fog closed in, a flash
    // brighter than the wall just passed (through a zone's side, deep under its top,
    // where its `transition` ramp never applies): it comes in at once. Through a
    // medium's own boundaries its `amount` ramps it either way.
    const k = 1 - Math.exp(-delta / Math.max(settle, 1e-3));
    const fresh = presence.current < 1e-3;
    const ease = (from: number, to: number) =>
      to >= from ? to : from + (to - from) * k;
    presence.current = ease(presence.current, inside ? inside.amount : 0);
    // Its colour and density at once, entering from no medium; eased from one medium into another,
    // and kept going out of one, which fades by its share alone.
    if (inside) {
      density.current = fresh
        ? inside.density
        : ease(density.current, inside.density);
      if (fresh) color.set(inside.color);
      else color.lerp(target.set(inside.color), k);
    }

    const p = presence.current < 1e-3 ? 0 : presence.current;
    // Out of the medium, left to a lesser claim (a sea's, the subsurface's) as it fades.
    if (p > 0 && density.current > 0)
      claim.current?.set(color, 0, MEDIUM_FOG_REACH / density.current, p);
    else claim.current?.clear();

    if (!background) return;
    if (p <= 0) {
      if (owns.current) {
        // Unless the host has set a background of its own meanwhile.
        if (scene.background === blended)
          scene.background = host.current.background;
        STANDS_FOR.delete(blended);
        owns.current = false;
      }
      return;
    }
    if (!owns.current) {
      const current = scene.background;
      const own = host.current;
      const other =
        current instanceof Color ? STANDS_FOR.get(current) : undefined;
      if (other) {
        own.background = other.background;
        own.lerpable = other.lerpable;
        own.base.copy(other.base);
      } else {
        own.background = current;
        own.lerpable = current === null || current instanceof Color;
        if (current instanceof Color) own.base.copy(current);
        else gl.getClearColor(own.base);
      }
      STANDS_FOR.set(blended, own);
      scene.background = blended;
      owns.current = true;
    }
    // ⭐ Interpolated, so leaving a medium fades the background out with the fog
    // instead of snapping once the density crosses zero.
    if (host.current.lerpable) blended.copy(host.current.base).lerp(color, p);
    else blended.copy(color);
  });
}
