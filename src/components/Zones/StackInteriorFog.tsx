import { RefObject, useMemo } from 'react';
import { Group, Matrix4, Plane, Vector3 } from 'three';
import { useCameraProbe } from '../../hooks/useCameraSite';
import {
  CAMERA_PROBE_ORDER,
  type CameraProbe,
} from '../../sdk/utils/camera-site';
import { fenceSideAt } from '../../sdk/geometries/fence-segments';
import {
  ZoneFenceState,
  ZoneSectionState,
  ZoneStackInteriorFog,
} from './zone-defs';
import { SurfaceSampler } from './surface-sampler';
import { FogMedium, useMediumFog } from '../../hooks/useMediumFog';

/** {@link StackInteriorFog} props. */
export type StackInteriorFogProps = {
  interiorFog: ZoneStackInteriorFog;
  /** the drawn caps, for the sea bed and the top of the block alike */
  sampler: SurfaceSampler | null;
  /** the block's base in the stack's own frame — the carrier is not sampleable */
  base: number | null;
  section: ZoneSectionState | null;
  /** the stack's live fence, which removes a whole half of the block */
  fence: ZoneFenceState | null;
  frame: RefObject<Group | null>;
};

/**
 * Decide what the camera is standing in, as the camera site's medium (CameraSite.medium,
 * a probe of CAMERA_PROBE_ORDER.medium), and fade by it with {@link useMediumFog}.
 *
 * ⚠️ Rendered ONLY when `ZoneStackProps.interiorFog` is declared. Installing
 * `scene.fog` at all changes every material's program cache key, so this cannot be
 * a hook that returns early — it has to not exist.
 *
 * ⚠️⚠️ "Below the ground" is not the test: sediment occupies the block. A camera outside
 * the footprint is nowhere near the field, and fogging it there is a show-stopper: looking at
 * formations from kilometres away, everything dark. The sea's water is fogged by itself
 * (`WaterFog`), and under it the rock's fog takes over at once: eased in over `transition`, as from
 * open air, the view cleared between the two, a flash of the block's inside at the seabed.
 */
export const StackInteriorFog = ({
  interiorFog,
  sampler,
  base,
  section,
  fence,
  frame,
}: StackInteriorFogProps) => {
  const rockColor = interiorFog.rockColor ?? '#0b0a08';
  // ⚠️ The fog follows exp(-(d * density)^2) (useMediumFog), so 1 / visibility puts ~63%
  // fog at that distance. Expressed as a distance because a useful density at field scale
  // is a number like 0.0025, which nobody can reason about.
  const rockDensity = 1 / Math.max(interiorFog.visibility ?? 400, 1e-3);
  const span = Math.max(interiorFog.transition ?? 5, 1e-3);
  const medium = useMemo(() => {
    const plane = new Plane();
    // Kept: asked each frame.
    const rock: FogMedium = {
      color: rockColor,
      density: rockDensity,
      amount: 1,
    };
    // `underWater`: whether water stands over the block's top (its height) here.
    return (
      x: number,
      y: number,
      z: number,
      underWater: (top: number) => boolean,
    ): FogMedium | null => {
      if (!sampler) return null;

      // Nothing where a cut took the block away: open air, or the sea it left whole.
      if (section?.enabled) {
        plane.copy(section.plane);
        if (
          plane.normal.x * x + plane.normal.y * y + plane.normal.z * z >
          -plane.constant
        ) {
          return null;
        }
      }

      // The same for a fence, which removes a whole half of the block.
      // ⭐ Asked EXACTLY, off the same segments the shader discards by, so the fog
      // switches at the cut rather than a few metres before or after it.
      if (fence?.enabled && fence.index && fence.field) {
        if (fenceSideAt(fence.index, fence.field, x, z) < 0) return null;
      }

      // ⭐ Asked per ZONE, not against one global top and base: zones with
      // different footprints leave open air between them, and a stack-wide extent
      // reads that as rock. `base` covers the carrier fill, which is deliberately
      // not sampleable (§5.3).
      const depth = sampler.solidAt(x, y, z, base ?? undefined);
      if (depth === null) return null;
      const top = depth < span ? sampler.getHeightAt(x, z) : null;
      rock.amount =
        depth >= span || (top !== null && underWater(top)) ? 1 : depth / span;
      return rock;
    };
  }, [sampler, section, fence, base, span, rockColor, rockDensity]);

  // In the stack's own frame: a vertical exaggeration moves everything in world space.
  const eye = useMemo(() => new Vector3(), []);
  const inverse = useMemo(() => new Matrix4(), []);
  const probe = useMemo<CameraProbe>(() => {
    const at = new Vector3();
    // The sea's surface over the camera, world height; -Infinity without one.
    let surface = -Infinity;
    const underWater = (top: number) => {
      at.set(eye.x, top, eye.z);
      const root = frame.current;
      if (root) at.applyMatrix4(root.matrixWorld);
      return at.y < surface;
    };
    return site => {
      if (site.medium) return;
      eye.copy(site.position);
      const root = frame.current;
      if (root) {
        root.updateWorldMatrix(true, false);
        eye.applyMatrix4(inverse.copy(root.matrixWorld).invert());
      }
      const { water } = site;
      surface = water?.over ? site.position.y + water.depth : -Infinity;
      site.medium = medium(eye.x, eye.y, eye.z, underWater);
    };
  }, [medium, frame, eye, inverse]);
  useCameraProbe(probe, CAMERA_PROBE_ORDER.medium);

  useMediumFog({
    background: interiorFog.background !== false,
    settle: interiorFog.settle,
  });

  return null;
};
