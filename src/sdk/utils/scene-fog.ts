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
 * wants any. The fog draws the highest priority claim wanting one, and where that is only part of
 * the way in (its `share`), what is left of the next under it.
 */
export type SceneFogClaim = {
  /** Which claim is used where there are several: the highest. */
  readonly priority: number;
  /**
   * Fog toward `color`, from `near` to `far` from the camera, along its view (three's linear
   * fog: smoothstep(near, far, depth), none nearer than `near`, all of it past `far`). `near`
   * may lie behind the camera (negative): then what is at the camera is fogged already.
   * `share` (0 to 1, default 1) is how far in it is, for one coming or going: the rest is the next
   * claim's under it, so a medium left for another fades into that one's fog, not into clear view.
   */
  set(
    color: ColorRepresentation,
    near: number,
    far: number,
    share?: number,
  ): void;
  /** No fog wanted, for now. */
  clear(): void;
  /** Whether its fog is the one drawn: the highest priority one wanting any. */
  readonly shown: boolean;
  /** Let go of the fog; its last holder letting go removes it. */
  release(): void;
};

type ClaimState = {
  priority: number;
  color: Color;
  near: number;
  far: number;
  share: number;
  active: boolean;
};

// Distances that fog nothing: the fog's while no claim wants any.
const OUT_OF_REACH = 1e20;

const sceneFogs = new WeakMap<Scene, SceneFog>();

/**
 * One fog for a scene, shared by everything that wants the scene fogged at times (claims, each
 * with a priority): a zone stack's water or rock about the camera, the subsurface under a `Scenery`'s
 * seabed, the host's own. The fog drawn is the highest priority claim wanting one, over the next
 * where it is only part of the way in; with none, its distances are out of reach.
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
  // The highest priority first; of equals, the first taken.
  private readonly claims: ClaimState[] = [];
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
      share: 1,
      active: false,
    };
    const after = this.claims.findIndex(c => c.priority < priority);
    this.claims.splice(after < 0 ? this.claims.length : after, 0, state);
    this.resolve();
    let released = false;
    const shown = () => !released && this.installed && this.drawn === state;
    return {
      priority,
      set: (color, near, far, share = 1) => {
        if (released) return;
        state.color.set(color);
        state.near = near;
        state.far = far;
        state.share = Math.min(Math.max(share, 0), 1);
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
        this.claims.splice(this.claims.indexOf(state), 1);
        if (this.claims.length === 0 && this.installed) this.scene.fog = null;
        this.resolve();
      },
    };
  }

  // Installed while claimed where the scene has no fog of its own, drawing the highest priority
  // claim wanting fog, over what is left of the ones under it. Allocates nothing: it runs as
  // each claim is set, each frame.
  private resolve() {
    const { claims, fog } = this;
    if (claims.length > 0 && !this.scene.fog) this.scene.fog = fog;
    this.drawn = null;
    let left = 1;
    // Each one's part by how dense it is (one over how far off it hides all) and its share, as
    // two media in the way of a view add up: a thin one fading out of a dense one barely shows.
    let dense = 0;
    let near = 0;
    let far = 0;
    for (const claim of claims) {
      if (!claim.active || left < 1e-3) continue;
      if (!this.drawn) {
        this.drawn = claim;
        fog.color.copy(claim.color);
        near = claim.near;
        far = claim.far;
        dense = claim.share / Math.max(claim.far, 1e-3);
      } else {
        const part = (left * claim.share) / Math.max(claim.far, 1e-3);
        if (part > 0) {
          const t = part / (dense + part);
          fog.color.lerp(claim.color, t);
          near += (claim.near - near) * t;
          dense += part;
        }
      }
      left *= 1 - claim.share;
    }
    if (this.drawn) {
      // All the way in, as it was set; else as dense as the parts add up to.
      if (this.drawn.share < 1) far = dense > 0 ? 1 / dense : 2 * OUT_OF_REACH;
      // Behind the camera too: what is at the camera is then fogged already (a dimmed view).
      fog.near = near;
      // smoothstep is undefined with its edges equal: kept apart in 32-bit floats too.
      fog.far = Math.max(far, near + Math.max(Math.abs(near) * 1e-4, 1e-3));
    } else {
      fog.near = OUT_OF_REACH;
      fog.far = 2 * OUT_OF_REACH;
    }
  }
}
