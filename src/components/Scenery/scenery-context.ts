import { createContext, useContext } from 'react';
import { Color, Object3D, Vector3 } from 'three';
import type { SceneryMaterial } from './scenery-material';
import type { WorldReliefHeights } from '../World/world-relief-heights';

/**
 * What a {@link Scenery} shares with its children.
 */
export type SceneryState = {
  /** world-space direction toward the sun, normalised */
  sunDirection: Vector3;
  /** The sun's colour now, reddened near the horizon. */
  sunColor: Color;
  /** 0 (night) to 1 (day) */
  daylight: number;
  /** 0 to 1 about sunrise and sunset: how much the horizon glows (`skyTwilight`) */
  twilight: number;
  /** world-space direction toward the moon, normalised: opposite the sun, or where an observer sees it */
  moonDirection: Vector3;
  /** 0 (day, and dusk) to 1 (night): how much the moon lights the scene — with an observer, as its phase and height allow */
  moonlight: number;
  /** share of the moon's disc lit, 0 (new) to 1 (full); always 1 without an observer */
  moonPhase: number;
  /** the moon's elevation over the level, degrees: below 0 under the horizon */
  moonElevation: number;
};

export const SceneryContext = createContext<SceneryState | null>(null);

/**
 * The sun of the enclosing {@link Scenery}, or `null` when there is none: with its `sky` off, the
 * steady sun it lights the scene by. The sky is optional: a consumer must fall back to its own
 * settings without one.
 */
export function useScenery() {
  return useContext(SceneryContext);
}

/**
 * The sea of the enclosing {@link Scenery}, which a stage draws on real geometry.
 */
export type ScenerySeaState = {
  /** the sky's material: its uniforms are the sea's */
  material: SceneryMaterial;
  /** the sky's `renderOrder`; its sea surface layer draws at the next one */
  renderOrder: number;
  /** the sea has water; without it the seabed lies dry */
  water: boolean;
  /** the sea has a seabed (the `World`'s shown `GeoRelief`); without it the subsurface lies below the water */
  seabed: boolean;
  /** how much of what lies beyond the seabed it hides, 0 to 1 (the relief's `fieldOpacity`) */
  seabedOpacity: number;
  /**
   * what a stage and its relief compile with from the sky (`scenerySeaDefines`: the
   * seabed's detail, the waves), as a key: a new one recompiles them
   */
  definesKey: string;
  /** height of the sea surface along `up` */
  level: number;
  /** depth of the seabed below the surface */
  depth: number;
  /** the sky is drawn (its `background`): a stage is drawn with it */
  visible: boolean;
  /**
   * the sky's own shaders are compiled: until then none of it is drawn, nor a stage. A stage's
   * own parts wait on theirs too (`stage`'s `onCompiled`)
   */
  ready: boolean;
  /**
   * Hand the sky a stage's parts (no lights among them), compiled with its own; again whenever
   * they change. `onCompiled` is told, on each compile, whether they are (false while a new
   * program compiles, true once it has): until they are, the stage draws nothing, and the sky
   * is drawn without waiting for it. Returns the release.
   */
  stage: (
    parts: Object3D,
    onCompiled?: (compiled: boolean) => void,
  ) => () => void;
  /**
   * the relief's heights where its tiles are in, for what reads the ground (see
   * `WorldReliefHeights`) — inside a `World`, the World's (`WorldReliefState.heights`). Stable.
   */
  reliefHeights: WorldReliefHeights;
};

export const ScenerySeaContext = createContext<ScenerySeaState | null>(null);

/** The sea of the enclosing {@link Scenery}, or `null` when it has none. */
export function useScenerySea() {
  return useContext(ScenerySeaContext);
}
