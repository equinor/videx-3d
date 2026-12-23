import { createContext, useContext } from 'react';
import type { Boundary } from '../../sdk/geometries/boundary';
import type { HeightFieldClip } from '../../sdk/materials/height-field-clip';
import type { ScenerySeaState } from '../Scenery/scenery-context';
import type { ReliefSeabed } from '../Scenery/scenery-relief-look';
import type { WorldReliefHeights } from './world-relief-heights';
import type { SceneryReliefTileOccupants } from '../Scenery/scenery-relief-tiles';

/**
 * A region of world X/Z, `[minX, minZ, maxX, maxZ]`, the relief hands out its ground over as
 * drawn (a stage's occupant, say): told it as a `HeightFieldClip`, and null once there is none.
 */
export type WorldReliefGroundRequest = {
  /** The region, in world X/Z: `[minX, minZ, maxX, maxZ]`. */
  bounds: [number, number, number, number];
  /** Called with the ground, or null while there is none. */
  onGround: (clip: HeightFieldClip | null) => void;
};

/**
 * What the anchored stage (a `SceneryStage`) asks of the relief: what only a stage has.
 */
export type WorldReliefStage = {
  /** the stage's area, world X/Z: see-through over it with `seeThrough`; null for a stage with none */
  boundary: Boundary | null;
  /** the relief's seabed is see-through over the fields (its `fieldOpacity` below 1): so is it over `boundary` */
  seeThrough: boolean;
  /** the occupants' outlines, and the cut of one of them (see `SceneryReliefTileOccupants`) */
  occupants?: SceneryReliefTileOccupants;
  /** the ground handed out over each occupant that asks for it */
  grounds: WorldReliefGroundRequest[];
  /** the ground is drawn for the occupants: the clips are live only while it is */
  groundLive: boolean;
};

/**
 * The ground a `GeoRelief` gives the {@link World}, flat where it has no data: what a `Scenery`
 * takes its seabed from. None while the relief is hidden (`visible` false) or absent: then the
 * subsurface lies below the sea's water.
 */
export type WorldReliefGround = {
  /** the seabed's look, as given (`GeoRelief`'s `seabed`; defaults `sceneryDefaults.relief.seabed`) */
  seabed: ReliefSeabed;
  /** how much of what lies beneath it over the fields it hides, 0 to 1 (`GeoRelief`'s `fieldOpacity`) */
  fieldOpacity: number;
};

/**
 * The relief of a {@link World}: Earth data, drawn by a `GeoRelief` anywhere inside it, with or
 * without a `Scenery`, and what it shares with what lies on it and around it.
 */
export type WorldReliefState = {
  /** the relief's heights where its tiles are in, for what reads the ground (see `WorldReliefHeights`). Stable */
  heights: WorldReliefHeights;
  /** a `GeoRelief` draws tiles in the world (it has a `GeneratorsProvider` to make them with) */
  present: boolean;
  /**
   * a shown `GeoRelief`'s ground is still to come — its base level loading, or under a `Scenery`
   * its program compiling: there is no ground to draw yet, and a
   * `Scenery`'s sea draws its own flat seabed meanwhile, its stage stepping aside (claiming and
   * drawing nothing) so the sea covers its area too
   */
  groundPending: boolean;
  /** the ground of the world's `GeoRelief` while it is shown, null without one */
  ground: WorldReliefGround | null;
  /** the sky that shades it, a `Scenery`'s ocean: null without one */
  scenery: ScenerySeaState | null;
  /** the anchored stage's part, null without a `SceneryStage` */
  stage: WorldReliefStage | null;
  /** A `GeoRelief` that draws tiles tells it is there; returns the release. */
  addRelief: () => () => void;
  /** A `GeoRelief` tells whether its ground is still to come (shown, its base level loading). */
  reportGroundPending: (pending: boolean) => void;
  /** A shown `GeoRelief` hands over its ground; again whenever it changes. Returns the release. */
  provideGround: (ground: WorldReliefGround) => () => void;
  /** A `Scenery` with a sea offers it to shade the relief with; returns the release. */
  provideScenery: (scenery: ScenerySeaState) => () => void;
  /** A `SceneryStage` hands over its part; again whenever it changes. Returns the release. */
  provideStage: (stage: WorldReliefStage) => () => void;
};

export const WorldReliefContext = createContext<WorldReliefState | null>(null);

/** The relief of the enclosing {@link World}, or `null` outside one. */
export function useWorldRelief() {
  return useContext(WorldReliefContext);
}
