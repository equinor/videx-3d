import { Color, type ColorRepresentation, Fog, type Scene } from 'three';

/**
 * The priorities of the library's own claims on a scene's fog ({@link SceneFog}): the higher
 * wins. A host's claims take any number, before, between or after these.
 */
export const SCENE_FOG_PRIORITY = {
  /** the subsurface under a `Scenery`'s seabed (`ScenerySubsurfaceProps.fog`) */
  void: 0,
  /** a sea whose water the scene's fog stands for, while the camera is in it (its `tintBy` `'surface'`) */
  water: 5,
  /** a medium the camera is inside: a zone stack's water or rock (`useMediumFog`) */
  medium: 10,
} as const;

/**
 * A claim on a scene's fog ({@link SceneFog.claim}): what its holder wants fogged, while it
 * wants any. The fog draws the highest priority claim wanting one.
 */
export type SceneFogClaim = {
  /** Which claim is used where there are several: the highest. */
  readonly priority: number;
  /**
   * Fog toward `color`, from `near` to `far` from the camera, along its view (three's linear
   * fog: smoothstep(near, far, depth), none nearer than `near`, all of it past `far`). `near`
   * may lie behind the camera (negative): then what is at the camera is fogged already.
   */
  set(color: ColorRepresentation, near: number, far: number): void;
  /** No fog wanted, for now. */
  clear(): void;
  /** Whether its fog is the one drawn. */
  readonly shown: boolean;
  /** Let go of the fog; its last holder letting go removes it. */
  release(): void;
};

type ClaimState = {
  priority: number;
  color: Color;
  near: number;
  far: number;
  active: boolean;
};

// Distances that fog nothing: the fog's while no claim wants any.
const OUT_OF_REACH = 1e20;

const sceneFogs = new WeakMap<Scene, SceneFog>();

/**
 * One fog for a scene, shared by everything that wants the scene fogged at times (claims, each
 * with a priority): a zone stack's water or rock about the camera, the subsurface under a `Scenery`'s
 * seabed, the host's own. The fog drawn is the highest priority claim wanting one; with none,
 * its distances are out of reach.
 *
 * ⭐ Why one fog, of one kind: three compiles every material that takes fog for whether the
 * scene has one and of which kind (`FogExp2` or not). Installing, removing or swapping the
 * scene's fog recompiles them all, a hitch each time. So the fog is installed as the first
 * claim is taken and removed as the last is released, and what changes between the claims is
 * only its colour and distances: uniforms.
 *
 * ⚠️ Linear (three's `Fog`), so a claim may keep what is near clear. An exponential fog is
 * followed closely by one from 0 to √(ln 20) / density: within a few percent, all of it where
 * `FogExp2` reaches 95%.
 *
 * ⚠️ A fog the host set on the scene itself is left alone: the claims then draw nothing.
 *
 * @example
 * const claim = SceneFog.of(scene).claim(SCENE_FOG_PRIORITY.void + 1);
 * claim.set('#000000', 50000, 100000);
 * // …
 * claim.release();
 */
export class SceneFog {
  /** The fog the claims share, the scene's while any is held. */
  readonly fog = new Fog(0x000000, OUT_OF_REACH, 2 * OUT_OF_REACH);
  private readonly claims = new Set<ClaimState>();
  private drawn: ClaimState | null = null;

  private constructor(private readonly scene: Scene) {}

  /** The scene's shared fog, made on first use. */
  static of(scene: Scene): SceneFog {
    let sceneFog = sceneFogs.get(scene);
    if (!sceneFog) {
      sceneFog = new SceneFog(scene);
      sceneFogs.set(scene, sceneFog);
    }
    return sceneFog;
  }

  /** Whether its fog is the scene's: not while nothing claims it, nor where the host set its own. */
  get installed(): boolean {
    return this.scene.fog === this.fog;
  }

  /** A claim on the fog, at `priority` (see {@link SCENE_FOG_PRIORITY}); it wants none until set. */
  claim(priority: number): SceneFogClaim {
    const state: ClaimState = {
      priority,
      color: new Color(),
      near: OUT_OF_REACH,
      far: 2 * OUT_OF_REACH,
      active: false,
    };
    this.claims.add(state);
    this.resolve();
    let released = false;
    const shown = () => !released && this.installed && this.drawn === state;
    return {
      priority,
      set: (color, near, far) => {
        if (released) return;
        state.color.set(color);
        state.near = near;
        state.far = far;
        state.active = true;
        this.resolve();
      },
      clear: () => {
        if (released || !state.active) return;
        state.active = false;
        this.resolve();
      },
      get shown() {
        return shown();
      },
      release: () => {
        if (released) return;
        released = true;
        this.claims.delete(state);
        if (this.claims.size === 0 && this.installed) this.scene.fog = null;
        this.resolve();
      },
    };
  }

  // Installed while claimed where the scene has no fog of its own, drawing the highest priority
  // claim wanting fog; the first taken of equals.
  private resolve() {
    if (this.claims.size > 0 && !this.scene.fog) this.scene.fog = this.fog;
    let best: ClaimState | null = null;
    for (const claim of this.claims)
      if (claim.active && (!best || claim.priority > best.priority))
        best = claim;
    this.drawn = best;
    if (best) {
      this.fog.color.copy(best.color);
      // Behind the camera too: what is at the camera is then fogged already (a dimmed view).
      this.fog.near = best.near;
      // smoothstep is undefined with its edges equal: kept apart in 32-bit floats too.
      this.fog.far = Math.max(
        best.far,
        best.near + Math.max(Math.abs(best.near) * 1e-4, 1e-3),
      );
    } else {
      this.fog.near = OUT_OF_REACH;
      this.fog.far = 2 * OUT_OF_REACH;
    }
  }
}
