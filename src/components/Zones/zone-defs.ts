import { ColorRepresentation, Plane, Texture } from 'three';
import {
  PackedBufferGeometry,
  PlanarPolygonCoordinates,
  StackRelief,
  SurfaceClipHeader,
  SurfaceMeta,
  Vec2,
  WellboreOutlineCoordinates,
} from '../../sdk';
import { FenceField, WellboreFence } from '../../sdk/geometries/wellbore-fence';
import { FenceSegmentIndex } from '../../sdk/geometries/fence-segments';
import { FenceSideName } from '../../sdk/utils/one-sided-offset';
import { PackedSurfaceZone } from '../../sdk/geometries/surface-zone-packing';
import { ReliefSource } from '../../sdk/geometries/relief-tiles';
import { SealMode } from '../../sdk/geometries/surface-seal';
import { StackCarrier } from '../../sdk/geometries/surface-stack';
import { StackSectionSource } from '../../sdk/geometries/surface-section';
import { SurfaceZoneMetrics } from '../../sdk/geometries/surface-zone';
import { SurfaceZonePhase } from '../../sdk/geometries/surface-zone-streaming';
import { WaterBodyProps, WaterSettings } from '../Water/water-settings';
import { ZoneDetail } from './zone-detail';
import type { WellboreCutoutOptions } from './cutout';

/** Generator key for the {@link Zone} geometry generator. */
export const surfaceZone = 'surfaceZone';

/** Generator key for a wellbore-derived zone boundary (`generateWellboreOutline`). */
export const wellboreOutline = 'wellboreOutline';

/** Generator key for the `ZoneStack` sea geometry generator. */
export const stackSea = 'stackSea';

/** Generator key for releasing the cached column (see `releaseStackResources`). */
export const stackRelease = 'stackRelease';

/** Generator key for the generator-side resource report (see `generatorStats`). */
export const generatorStatsKey = 'generatorStats';

/**
 * The id the column's floor claims in the seam registry.
 *
 * ⭐ The floor is ONE plane, so two zones whose footprints overlap must not both
 * draw it — the same problem as a shared horizon, and answered the same way. It is
 * nobody's top layer, so `resolveSeam` falls back to area order: the widest draws
 * it and the others cut around it.
 *
 * ⚠️ Not a surface id, and deliberately not shaped like one.
 */
export const CARRIER_SEAM_ID = '@carrier';

/**
 * What the `stackSea` generator needs to build the sea: the footprint it covers,
 * its level, and the column its BED comes from.
 */
export type StackSeaSpec = {
  /** the stack boundary (scene XZ) the sea is drawn over */
  polygon: {
    coordinates: PlanarPolygonCoordinates;
    offset: Vec2;
  };
  /** sea level, metres below datum (POSITIVE-DOWN, as surfaces are given) */
  depth: number;
  /**
   * Target triangle edge length for the lid, in world units. Omit (or 0) for the
   * fewest triangles that fill the boundary.
   */
  resolution?: number;
  rimSpacing?: number;
  maxError?: number;
  /**
   * The column the sea's bed comes from, taken from the very channels the zones
   * are built on, so the water body meets the bed they draw rather than a second
   * opinion about where it is.
   */
  stack: SurfaceZoneStackSpec;
  /** the sea bed's surface id, one of the column's layers (see `ZoneStackProps.seabed`) */
  bed: string;
  resolve?: ZoneResolveOptions;
  /**
   * Also return the channels a cut FACE is built from, so a section or a fence can
   * close the water body instead of leaving it open. Requested up front (see
   * `ZoneStackProps.prepareCuts`), so switching a cut on or off does not rebuild
   * the sea.
   */
  section?: boolean;
};

/** What the `stackSea` generator returns: the sea's lid and the body under it. */
export type StackSeaResponse = {
  /** the sea surface over the whole boundary */
  lid: PackedBufferGeometry | null;
  /** the water body's walls — the boundary rim and the shoreline */
  body: PackedBufferGeometry | null;
  /**
   * The level and the bed as channels, when {@link StackSeaSpec.section} asked
   * for them — what a cut face is swept over. Flat typed arrays, so it crosses the
   * worker boundary as it is.
   */
  section?: StackSectionSource;
  /** the bed the water stands on, as the column is built on it, for its tint */
  bed?: StackBedGrid;
};

/**
 * A column's sea bed on its common grid, as every zone and the sea are built on it:
 * sealed and resolved, and the relief where the column is built on one
 * (`ZoneStackProps.relief`). What the water's tint reads (`buildChannelDepthMap`).
 */
export type StackBedGrid = {
  /** the common grid's geometry */
  header: SurfaceClipHeader;
  /** scene X/Z of the grid's origin */
  worldPosition: Vec2;
  /** scene Y at every node, filled where the bed has no data */
  heights: Float32Array;
  /** 1 where the bed has data, or coverage the column bought for it */
  valid: Uint8Array;
};

/**
 * What the `wellboreOutline` generator needs: which wells, the depth intervals to
 * cut their trajectories to, and how to place both in the scene. Plain data — the
 * grids and the trajectories are fetched in the worker.
 */
export type WellboreOutlineSpec = {
  wellbores: string[];
  /** the bounding surfaces, each listed once however many intervals share it */
  surfaces: SurfaceZoneLayerSpec[];
  /** depth intervals; bounds index `surfaces`, `null` = unbounded on that side */
  intervals: { top: number | null; base: number | null; radius: number }[];
  /** UTM -> scene, row-major 3x4: `[x, y, z] = M * [easting, northing, altitude, 1]` */
  utmToScene: number[];
  /** the cut options without `onMetrics`, which cannot cross to the worker */
  options?: Omit<WellboreCutoutOptions, 'onMetrics'>;
};

/** What the `wellboreOutline` generator returns. */
export type WellboreOutlineResponse = WellboreOutlineCoordinates;

/**
 * One layer of a {@link SurfaceZoneSpec} backed by a surface: a reference plus how
 * to place it. The (heavy) grid values are NOT included — the generator fetches
 * `surface-values` for `id` inside the worker so the raw grids never cross to the
 * main thread.
 */
export type SurfaceZoneLayerSpec = {
  /** surface id (the worker fetches `surface-values` for this id) */
  id: string;
  /** grid geometry needed to place/clip the surface (from `SurfaceMeta.header`) */
  header: SurfaceClipHeader;
  /** depth-normalization reference (`SurfaceMeta.max`) */
  referenceDepth: number;
  /** scene XZ of the surface origin (`utmToArea(xori, yori, 0)` -> `[x, z]`) */
  worldPosition: Vec2;
  /**
   * Build this layer on the relief instead of on the surface's own values: sampled onto
   * the column's common grid, covering all of it. The header still plans that grid. Set
   * on the column's sea bed while the stack has a `relief` (see `ZoneStackProps.relief`);
   * honoured by the shared column only.
   */
  reliefSource?: ReliefSource;
};

export type SurfaceZoneSpecLayer = (
  | SurfaceZoneLayerSpec
  | SurfaceZoneSyntheticLayer
) & {
  /**
   * Draw the interval between this surface and the next one down. Default false —
   * a zone is a run of horizons, and a volume between two of them is something
   * the caller asks for.
   */
  fill?: boolean;
  /**
   * This layer is the COLUMN's carrier (see `SurfaceZoneStackSpec.carrier`) —
   * the flat floor the whole stack terminates against, rather than a horizon of
   * this zone's own.
   */
  carrier?: boolean;
  /**
   * Draw this layer's cap. Default true; `false` keeps the layer in the stack but
   * draws no surface, because a neighbouring zone covers this whole footprint and
   * draws that horizon instead. INFERRED by `ZoneStack` from the zones'
   * footprints — not something the caller declares.
   */
  cap?: boolean;
  /**
   * Indices into {@link SurfaceZoneSpec.cuts} of the neighbours that draw this
   * layer's cap where they reach. The partial-overlap case of the same decision:
   * this zone draws its own footprint minus theirs.
   */
  capCuts?: number[];
};

/** A synthetic (data-free) horizon in a {@link SurfaceZoneSpec}. */
export type SurfaceZoneSyntheticLayer = {
  /** metres below sea level (positive-down), matching how surfaces are given */
  depth?: number;
  /** metres below the layer ABOVE this one */
  offset?: number;
  /** optional procedural perturbation of the base plane */
  relief?: StackRelief;
};

/** Whether a spec layer is synthetic rather than backed by a surface. */
export function isSyntheticSpecLayer(
  layer: SurfaceZoneSpecLayer,
): layer is SurfaceZoneSyntheticLayer & { fill?: boolean } {
  return (layer as SurfaceZoneLayerSpec).id === undefined;
}

/** Whether a spec layer draws the column's carrier. */
export function isCarrierSpecLayer(layer: SurfaceZoneSpecLayer): boolean {
  return layer.carrier === true;
}

/**
 * Where a zone is in its build, for a host that wants a busy indicator.
 *
 * `'building'` covers everything before the geometry exists — resolving the
 * boundary, waiting for a neighbour, and the worker build itself — because from the
 * outside they are the same thing: not ready yet. `'empty'` is a real outcome, not
 * a failure: a zone whose boundary resolves to nothing, or whose footprint is cut
 * away entirely because no surface is mapped there, has nothing to draw.
 *
 * @group Components
 */
export type ZoneBuildState = 'building' | 'ready' | 'empty' | 'failed';

/**
 * The step a building zone is on: `done` of `total` units of `phase` (layers,
 * pairs, tiles or caps). A step with nothing to count reports `0` of `1`.
 *
 * @group Components
 */
export type ZoneBuildProgress = {
  /** What is being done. */
  phase: SurfaceZonePhase;
  /** How much of it is done. */
  done: number;
  /** How much there is. */
  total: number;
  /** an estimate of how far this zone's whole build has come, 0 to 1 */
  estimate: number;
};

/**
 * One zone in {@link ZoneStackProgress.zones}.
 *
 * @group Components
 */
export type ZoneProgressEntry = {
  /** the zone's key in its stack, stable while it is mounted */
  key: string;
  /** its position among the stack's zones, in mount order */
  index: number;
  /** `ZoneProps.name`, when given */
  name?: string;
  /** How the zone is going. */
  state: ZoneBuildState;
  /** the step it is on, while building and once it has reported one */
  step?: ZoneBuildProgress;
  /** 1 once it is done, else its step's estimate (0 before the first step) */
  estimate: number;
  /**
   * The last `total` each step of the latest build reported: surfaces fetched,
   * layers refined, pinch-out pairs, tiles, caps. Kept once the build is done.
   * ⚠️ The shared column's steps (`fetch`, `resolve`, `refine`) appear only when
   * this build ran them, not when the column came from cache.
   */
  counts?: Partial<Record<SurfaceZonePhase, number>>;
  /** the latest build's metrics, once it is `ready` (timings need `diagnostics`) */
  metrics?: SurfaceZoneMetrics;
  /** `performance.now()` when the latest build started */
  startedAt?: number;
  /** `performance.now()` when the latest build reached a terminal state */
  finishedAt?: number;
};

/**
 * How far a {@link ZoneStack} is through building its zones.
 *
 * `fraction` counts ZONES, not work: the first zone of a shared column pays for
 * the fetch, the resample and the resolve (~half the wall clock on the demo
 * field), so it moves in uneven steps. What moves within a zone is reported as
 * `current`, in the units that step actually counts. `estimate` is the smooth
 * number, weighted by a fixed guess at each step's cost.
 *
 * @group Components
 */
export type ZoneStackProgress = {
  /** zones mounted in the stack */
  total: number;
  /** zones still working */
  building: number;
  /** zones that reached a terminal state (ready, empty or failed) */
  completed: number;
  /** zones whose build failed, counted in `completed` too */
  failed: number;
  /** `completed / total`, or 1 for an empty stack */
  fraction: number;
  /**
   * Mean over the zones of {@link ZoneBuildProgress.estimate}: 1 for a zone
   * that is done, 0 for one that has not reported a step yet. An ESTIMATE, and
   * it drops when a zone mounts.
   */
  estimate: number;
  /**
   * The latest step reported by a zone still building, in real units of work
   * rather than an estimate. Absent before the first report and once none is
   * building.
   */
  current?: ZoneBuildProgress;
  /** every zone, in mount order */
  zones: ZoneProgressEntry[];
};

/**
 * One horizon of a `Zone`: a surface, plus whether the interval BELOW it is
 * filled with a volume.
 *
 * A zone is a run of horizons in stratigraphic order. The wall between two of
 * them exists only because the caller asked for it — which is how a group, a gap
 * between groups, and a bare surface with no volume at all are all expressed with
 * one concept instead of three.
 *
 * @group Components
 */
export type ZoneLayer = {
  /**
   * The surface itself (callers provide `SurfaceMeta`, as with `Surface`). Omit it
   * and give {@link ZoneLayer.depth} or {@link ZoneLayer.offset} for a synthetic
   * horizon — water, a procedural sea bed, a basement floor.
   */
  surface?: SurfaceMeta;
  /**
   * Synthetic horizon: metres below sea level (POSITIVE-DOWN, the same convention
   * surfaces are given in). `0` is sea level.
   */
  depth?: number;
  /**
   * Synthetic horizon: metres below the layer ABOVE this one — a floor that
   * follows whatever it hangs from. Meaningless on the first layer.
   */
  offset?: number;
  /** optional procedural perturbation of a synthetic horizon */
  relief?: StackRelief;
  /**
   * The cap's colour. Omit for the built-in palette, cycled by layer order.
   */
  material?: string;
  /**
   * The volume between this surface and the next one down: a colour, or `true` to
   * reuse this layer's own {@link ZoneLayer.material}.
   *
   * Omitted / `null` / `false` means NO volume — which is how a gap between groups
   * and a bare surface with no thickness are both expressed.
   *
   * ⭐ On the LAST layer it means the block is open at the bottom, and the column's
   * carrier closes it (see `ZoneStackProps.carrier`) — a volume has to end
   * somewhere, and the only thing that can say where is the column.
   */
  fill?: string | boolean | null;
  /**
   * Procedural surface relief for this layer's cap AND the volume below it — a
   * {@link ZoneDetail} preset such as `'sand'` or `'shale'`, adding subtle
   * texture-free detail once the camera is close. OFF when omitted. Under
   * `OITRenderPass` only the front transparent layer is detailed.
   */
  detail?: ZoneDetail;
  /**
   * Opacity for this layer's cap AND the volume below it, OVERRIDING the zone's
   * `surfaceOpacity` / `wallOpacity`.
   *
   * ⭐ Opacity is a property of the UNIT, not of the zone that happens to contain
   * it: water at 0.45 over an opaque sea bed is one zone, not two.
   *
   * ⚠️ An override, not a multiplier, so an explicit value WINS — which also means
   * the zone-level sliders no longer reach this layer. Leave it unset on the layers
   * a global transparency control should sweep along.
   */
  opacity?: number;
  /**
   * Opacity for this layer's CAP alone, overriding `opacity` (and the zone's
   * `surfaceOpacity`) there. The volume below keeps `opacity` — a see-through
   * sea bed over solid rock, say.
   */
  capOpacity?: number;
  /**
   * Leave this layer's CAP whole under the section and the fence, while the unit below
   * it is cut as usual: the cap stays as a sheet over the removed half. What
   * `ZoneStackSea.keepBed` does for the sea bed, without needing a sea. Default false.
   */
  keepCap?: boolean;
  /**
   * Draw this layer's cap. Default true. `false` leaves it to someone else — a
   * `SceneryStage` whose relief is the ground over the column, say — while the layer stays
   * in the build: walls, cuts and hidden-cap culling go on as if it were drawn.
   *
   * ⚠️ Culling still counts it as covering what lies under it, so whatever draws it
   * instead must draw it opaque, and whole or cut as the stack cuts it (`onCut`).
   */
  drawCap?: boolean;
  /**
   * Let the stack's section cut this unit. Default true; `false` keeps it WHOLE
   * while everything around it is cut away — a slab standing proud of the section,
   * which is how you single out a reservoir, a seal or the sea bed.
   *
   * ⭐ It keeps the whole UNIT, not one surface: this layer's cap, the volume below
   * it, AND the cap of the layer that floors that volume. The floor is INFERRED —
   * a cap is left uncut whenever the unit above OR below it is kept — because a
   * unit whose top survives the cut but whose base does not is not a slab, it is a
   * lid over open space, which is the hollow shell the section exists to avoid.
   *
   * ⚠️ So keeping two adjacent units keeps the cap between them, once. And keeping
   * the LAST unit keeps the column's floor with it, exactly as
   * {@link ZoneSection.carrier} would.
   *
   * ⚠️ No cut face is drawn for a kept unit — there is nothing to close, and a face
   * there would sit inside solid material.
   */
  section?: boolean;
  /**
   * Which of the stack's contacts draw on this unit, by id. Omit for ALL of them
   * (the default), `false` for none.
   *
   * ⚠️ Purely optional masking. A contact is drawn wherever its grid says it is,
   * so an unrestricted one will also cross units that hold no fluid — restricting
   * it is the HOST's interpretation, and the library will not infer it.
   */
  contacts?: string[] | false;
};

/**
 * How a water body tints whatever lies UNDER it, as if seen through the water
 * column: faded by the water over it, by its `optics`, as the `Water` component's bed is.
 *
 * ⭐ Depth-dependent, because a zone's sea bed is ordinary geology and can rise
 * THROUGH the water. Absorption that fades
 * to nothing at the waterline leaves a coast or an island untinted without
 * anything having to know where the shoreline runs.
 *
 * ⭐ The depth is read from the BED's own grid — the column's bed channel, exactly
 * as the sea and the zones are built on it — rather than from each fragment's
 * height, so the gradient follows the bathymetry instead of the tessellation.
 * ⚠️ Where that grid is unmapped it falls back to the fragment's own depth.
 *
 * ⚠️ Applies to the cap of the SHALLOWEST solid layer, and to that one only: it
 * stands for looking down through the water at the bed, not for making the whole
 * column blue. The rim WALL is not tinted either — the water body ends at the
 * footprint, so there is none between the eye and the flank.
 *
 * @expand
 * @group Components
 */
export type ZoneWaterTint = {
  /**
   * Depth of the WET band just below the waterline, in metres. 0 (the default)
   * is off.
   *
   * ⭐ Wet ground is darker, and this is what stops a shore reading as a hard
   * colour boundary between dry land and tinted bed. It fades out a little above
   * the waterline as well — the splash zone — rather than ending on a step there.
   */
  wetBand?: number;
  /** How much `wetBand` darkens the ground, 0..1. Default 0.4. */
  wetStrength?: number;
};

/**
 * Open water over a whole column, declared once on the `ZoneStack`.
 *
 * ⭐ It is a property of the COLUMN, not of a zone — the same reasoning as
 * `ZoneStackProps.carrier`, and for one more: a fluid lid covers its whole
 * footprint by design, so two zones each drawing part of the sea would draw two
 * coplanar lids wherever their footprints overlap. The stack draws it once.
 *
 * @expand
 * @group Components
 */
export type ZoneStackSea = WaterSettings &
  WaterBodyProps &
  ZoneWaterTint & {
    /** sea level, metres below datum (POSITIVE-DOWN, as surfaces are given). Default 0. */
    depth?: number;
    /**
     * Master opacity multiplier for the sea, 0..1: fades the lid, the walls and the body
     * together. Default 1. At 0 the sea is not drawn. How far one sees through the water is
     * its `optics`.
     */
    opacity?: number;
    /**
     * Target triangle edge length for the lid, in metres. Omit for the fewest
     * triangles that fill the boundary — all a flat surface needs, since its waves
     * are shaded per pixel.
     *
     * ⚠️ Only worth setting when vertex displacement is on, and then no finer than
     * the swells being displaced need: it applies over the whole footprint, so the
     * triangle count grows with the square of the field size.
     */
    resolution?: number;
    /**
     * Leave the sea bed's CAP whole when a cut takes the sea (`ZoneSection.sea`
     * / `ZoneFence.sea`), while the unit below it is cut as usual. A sea the cut
     * leaves whole keeps its bed anyway. Default false.
     */
    keepBed?: boolean;
  };

/**
 * Fog the view while the camera is INSIDE the block the stack draws; and how its sea's water is
 * fogged, which it is without asking (`tintBy` `'surface'`).
 *
 * ⭐ Both are made of SURFACES rather than of a medium, so from outside every
 * sightline crosses one and picks up its attenuation, and from inside there is
 * nothing in the path at all. Scene fog supplies what is missing: attenuation by
 * distance from the CAMERA, which also reaches host geometry (vessels, facilities,
 * pipelines) that no material of this library could.
 *
 * ⚠️ The block's is OFF unless declared, and has to be: installing `scene.fog` at all changes
 * every material's program cache key, so there is no free "disabled" state. Absent, and without a
 * sea of its own, nothing subscribes to the frame loop and no shader differs.
 *
 * @expand
 * @group Components
 */
export type ZoneStackInteriorFog = {
  /**
   * Fog inside the sea, in the water's own colour, lit by the daylight left at the camera's
   * depth, closing in as far as one sees through it (its `optics`). Default true, also without
   * an `interiorFog`, while the stack draws its sea and its `tintBy` is `'surface'`
   */
  water?: boolean;
  /** fog inside the block's rock. Default true */
  rock?: boolean;
  /**
   * Colour inside the block's rock. Default a near-black brown.
   *
   * ⚠️ One colour for the whole block, not per unit: the fills live in the
   * appearance layer and the stack does not know them. Per-unit colour would mean
   * every zone publishing its palette upward.
   */
  rockColor?: ColorRepresentation;
  /**
   * Roughly how far you can see inside the block, in metres. Default 400.
   *
   * ⭐ The point of this effect is a positional CUE — telling a user who has flown
   * the camera into the ground that they have — not occlusion. Dimming that still
   * leaves wellbores and other geometry readable is more useful than the blackout
   * physical realism would ask for.
   *
   * ⚠️ The fog follows `exp(−(d / visibility)²)` (the scene's shared linear fog
   * drawn to match it, `SceneFog`): ~62% fogged at this distance and all of it at
   * twice it. So the only control over how much you can see is this number.
   */
  visibility?: number;
  /**
   * Take the scene's background to the medium's colour too. Default true.
   *
   * ⚠️ Fogged geometry against an unfogged background is the classic mismatch, and
   * it is worse on a BRIGHT background than a dark one: fog reads as a haze hanging
   * in the room rather than as a medium. Off means setting your background
   * yourself. ⚠️ Interpolated where the host's background is a colour, swapped
   * where it is a texture or a cube map — those cannot be blended.
   */
  background?: boolean;
  /** metres over which the rock's fades in at the block's boundaries, from open air: under water it takes over at once. Default 5 */
  transition?: number;
  /**
   * Seconds for the fog to thin after a step change: leaving a medium, or into a
   * thinner one. It thickens at once. Default 0.12.
   *
   * ⚠️ Needed at all because a medium's own boundaries ramp smoothly but leaving
   * one SIDEWAYS — past the edge of the drawn footprint, or through a section plane
   * — has no distance to ramp over. Keep it short: this is a cue, and a slow one
   * reads as a bug. Not on the way in: eased in through a zone's side wall, the
   * interior flashed unfogged for a few frames.
   */
  settle?: number;
};

/**
 * The flat floor a whole column terminates against, as a `ZoneStack` declares it:
 * a `StackCarrier` plus how it is drawn.
 *
 * @group Components
 */
export type ZoneCarrier = StackCarrier & {
  /**
   * The floor's own cap colour.
   *
   * Omit it and the floor is drawn with the fill of the unit resting ON it, which
   * is the only side of it ever seen; give it one to let the floor read as its own
   * thing (a datum rather than the underside of the deepest unit).
   */
  material?: string;
  /**
   * The floor's procedural detail, as a layer's `detail`. Only used with
   * `material`: without one the floor is drawn as the fill of the unit
   * resting on it, detail included.
   */
  detail?: ZoneDetail;
};

/**
 * A clip plane through a whole `ZoneStack`, whose cut face is FILLED per interval
 * so the block reads as a geological section rather than a hollow shell.
 *
 * ⭐ Declared on the stack, but each zone builds its own cut faces from its own
 * channels — the plane is one decision, the geometry is per zone.
 *
 * ⚠️⚠️ It cuts what the STACK draws and nothing else: the zones, and the sea if
 * `water` allows. Wellbores, vessels, facilities, pipelines, annotations and host
 * meshes all keep drawing whole, because the cut is a branch in the stack's own
 * shaders rather than a renderer-wide clip. So an object resting on the sea bed
 * stays put while the ground under it is cut away.
 *
 * @group Components
 */
export type ZoneSection = {
  /**
   * The cutting plane, in the STACK's own object space. Points where
   * `plane.distanceToPoint(p) > 0` are cut away, so the normal points at what is
   * removed — which is also the cut face's outward normal. Flipping the section is
   * `plane.negate()`.
   *
   * ⭐ Read every frame and never through React, so MUTATING it animates the
   * section at no render cost. ⚠️ Object space, not world: the stack may carry a
   * vertical exaggeration, and the shader tests the raw vertex position for
   * exactly this reason.
   *
   * Ignored when {@link ZoneSection.cameraDistance} or
   * {@link ZoneSection.lockToTarget} is set.
   */
  plane?: Plane;
  /**
   * Lock the plane to the CAMERA, this many metres in front of it and facing it,
   * so everything NEARER than that is cut away.
   *
   * ⭐ Moving the camera is then the interaction: orbit to choose the angle, dolly
   * in to drive the cut through the block. It needs no gizmo, no pointer handling
   * and no widget to hit, which is what makes it better than a draggable plane.
   *
   * The plane is built in world space and transformed into the stack's frame, so
   * it is exact under a vertical exaggeration. `plane` is ignored while this is
   * set, but the stack still publishes the resulting plane, so the debug view (and
   * anything else) sees the same one.
   *
   * ⚠️ Ignored while {@link ZoneSection.lockToTarget} is on, which anchors the
   * plane on the camera TARGET instead of at a distance from the eye.
   */
  cameraDistance?: number;
  /**
   * Anchor the camera-locked plane on the camera TARGET — the orbit pivot — so it
   * passes through that point, still facing the camera. Default false.
   *
   * ⭐ Orbiting then swings the cut about the pivot and dollying does NOT move it:
   * you can zoom right into the cut face to read it without the cut running away
   * through the block, which is what makes {@link ZoneSection.cameraDistance}
   * hard to inspect closely. Flying to a point puts the cut on that point.
   *
   * ⚠️ The target comes from the default camera controls (`state.controls`), so
   * this needs controls with `makeDefault` that expose a target (`CameraControls`,
   * `OrbitControls`). Without them it falls back to `cameraDistance` in front of
   * the eye, silently.
   */
  lockToTarget?: boolean;
  /**
   * Keep a camera-locked plane VERTICAL: it takes the camera's heading but never
   * its dip. Default true, and only meaningful together with
   * {@link ZoneSection.cameraDistance} or {@link ZoneSection.lockToTarget}.
   *
   * ⭐ A section is conventionally drawn on a vertical plane, and a cut that tilts
   * with the camera makes the block appear to shear as you orbit — the geology
   * stops being readable, which is the whole point of the view. Off gives the
   * literal view-aligned cut, which is worth having but is an effect rather than a
   * tool.
   *
   * ⚠️ `cameraDistance` is then a HORIZONTAL distance, measured in plan. Under
   * {@link ZoneSection.lockToTarget} the plane still passes through the target,
   * standing vertically on it.
   */
  vertical?: boolean;
  /**
   * Draw the section. Default true. Toggling it is free — the build payload the
   * cut face needs does not follow it (see `ZoneStackProps.prepareCuts`), so
   * switching it off does not throw the geometry away.
   */
  enabled?: boolean;
  /**
   * Metres to move the cut face toward the KEPT side. Default -0.05, i.e. it sits
   * slightly PROUD of the cut.
   *
   * ⚠️⚠️ The sign matters, and the obvious one is wrong. The block survives right
   * up to the plane, so a face nudged into the kept half leaves a slab of block —
   * slivers of near-horizontal caps, brightest of all — standing in FRONT of the
   * face that is meant to close it. Proud of it, the faces tile the whole
   * cross-section nearer than anything they close, and nothing can show through.
   */
  offset?: number;
  /**
   * Cut the sea too (see `ZoneStackProps.sea`). Default FALSE.
   *
   * ⭐ Off by default because the sea FRAMES the block: an intact water surface
   * over an opened column reads immediately as a field seen in section, while a
   * sea cut in half alongside it mostly reads as missing. Turn it on when the
   * water column itself is the subject.
   *
   * ⭐ The sea is treated as the unit ABOVE the sea bed. Cut, it is closed along the
   * cut by a water face. Left whole, the bed cap is kept whole as its floor and no
   * water face is drawn, the same as for a kept unit.
   *
   * ⚠️ Changing it rebuilds the two ocean materials (the cut is a define).
   */
  sea?: boolean;
  /**
   * Cut the column's floor too (see `ZoneStackProps.carrier`). Default FALSE, so
   * the block stands on an intact base plate — which is the other half of the
   * frame, and what stops the cut reading as a hole.
   */
  carrier?: boolean;
  /**
   * Draw where the plane is: its outline through the stack's bounds, and its
   * centre. Always on top, and never an event emitter.
   */
  debug?: boolean;
};

/** Default {@link ZoneSection.offset} — negative, so the face sits proud. @group Components */
export const DEFAULT_SECTION_OFFSET = -0.05;

/** A zone's interior simplification error, in metres, when none is given (`maxError`). */
export const DEFAULT_ZONE_MAX_ERROR = 5;

/** Default {@link ZoneFence.tolerance}, in metres. @group Components */
export const DEFAULT_FENCE_TOLERANCE = 0.1;

/** Default {@link ZoneFence.maxSpacing}, in metres. @group Components */
export const DEFAULT_FENCE_MAX_SPACING = 25;

/** Default {@link ZoneFence.margin}, in metres. @group Components */
export const DEFAULT_FENCE_MARGIN = 0.1;

/** Floor for {@link ZoneFence.autoDeadband}, in metres. @group Components */
export const DEFAULT_FENCE_AUTO_DEADBAND = 50;

/** Default {@link ZoneFence.autoSettle}, in seconds. @group Components */
export const DEFAULT_FENCE_AUTO_SETTLE = 0.2;

/**
 * Values laid on one side of a fence's cut face. See {@link ZoneFenceOverlay}.
 *
 * @group Components
 */
export type FenceOverlayTexture = {
  /**
   * Single-channel values (`.r`), coloured through {@link ZoneFenceOverlay.palette} AFTER
   * filtering — so a magnified view interpolates the data rather than its colours.
   *
   * The caller owns it, and picks its filtering: nearest for categorical data, mipmaps against
   * shimmer in a distant view.
   */
  values: Texture;
  /** face `uv.x` — metres along {@link FenceSideInfo.curve} — at the texture's u = 0 and u = 1 edges */
  along: Vec2;
  /** scene Y at the texture's v = 0 and v = 1 edges */
  y: Vec2;
};

/**
 * How a {@link ZoneFenceOverlay} is shaded.
 * - `'lit'`: lit by the scene like the rock, mixed into its albedo
 * - `'flat'`: the palette colour as is, untouched by the lights
 * - `'facing'`: the palette colour darkened as the face turns from the view, as
 *   `WellboreSeismicSection` shades it — keeps a sense of depth without the lights
 *
 * @group Components
 */
export type ZoneFenceOverlayShading = 'lit' | 'flat' | 'facing';

/**
 * Data drawn on a fence's cut face — seismic, or any other property sampled along the cut —
 * mixed into the formation colours.
 *
 * ⭐ The fence knows nothing about the data. A host learns where each side's face runs from
 * `ZoneStackProps.onFenceSide`, builds a texture for it however it likes, and hands it back
 * here. `useFenceSeismicOverlay` is a ready-made one for seismic.
 *
 * ⭐ One texture PER SIDE: the two sides cut along different curves. A side with none, or none
 * yet, shows the formations alone.
 *
 * @group Components
 */
export type ZoneFenceOverlay = {
  /** What to draw while the left side is removed. */
  left?: FenceOverlayTexture | null;
  /** What to draw while the right side is removed. */
  right?: FenceOverlayTexture | null;
  /** 1-row colour lookup the values are mapped through, e.g. `colorRampPalette(6)`. Caller-owned. */
  palette: Texture;
  /** the values at the palette's left and right end; `[max, min]` reverses it */
  range: Vec2;
  /** 0 shows the formations only, 1 the overlay only. Default 1. */
  mix?: number;
  /** Default `'lit'`. */
  shading?: ZoneFenceOverlayShading;
  /**
   * Also draw the overlay across intervals left unfilled by `ZoneLayer.fill` — the gaps
   * between groups — where the face otherwise stops. At full strength, since there is no
   * formation to mix with, and only where the overlay has data. Default false.
   */
  gaps?: boolean;
  /**
   * The same inside the cavities `sealMode: 'void'` opens. A void directly under a gap
   * is part of that gap and follows {@link ZoneFenceOverlay.gaps}. Default false.
   */
  voids?: boolean;
};

/**
 * Where one side of a fence's cut face runs, as `ZoneStackProps.onFenceSide` reports it — what
 * a host needs to build a {@link FenceOverlayTexture} for it.
 *
 * @group Components
 */
export type FenceSideInfo = {
  /** the built fence; a new one means everything built for the last is stale */
  fence: WellboreFence;
  /** the side shown, i.e. the half removed */
  side: FenceSideName;
  /** the side's cut curve in scene XZ, exactly as its face is built: face `uv.x` is arc length along it */
  curve: Vec2[];
  /** the boundary rings the fence was planned over, in scene XZ */
  rings: Vec2[][];
  /** `[lowest, highest]` scene Y the fence was cut for, when bounded */
  verticalRange?: Vec2;
  /** scene XZ to UTM `[easting, northing]` */
  toUtm: (x: number, z: number) => Vec2;
};

/**
 * Open a stack along a **fence** — a vertical surface swept along a curve in plan,
 * normally a wellbore's trajectory, run out past both ends of the well so it
 * reaches clear of the block.
 *
 * ⭐ Mutually exclusive with {@link ZoneSection}: both cut, and two cuts at once
 * say less than one.
 *
 * ⭐⭐ Why it is cheap enough to drive from a selection: a fence is VERTICAL, so
 * what it removes depends on XZ alone. That is one number per vertex, which the
 * shader reads as a varying and the CPU contours to build the cut face — no
 * rebuild, no worker, and nothing per frame once it has settled.
 *
 * ⭐ Only the stretch of the well through the block shapes the cut: outside the
 * footprint, and above or below the units it may take (see
 * {@link ZoneLayer.section}), the trajectory is left out. A well that never
 * enters the block gets no fence at all.
 *
 * @group Components
 */
export type ZoneFence = {
  /** Wellbore to follow. */
  wellbore?: string;
  /**
   * Which half is taken AWAY, named for where the cut curve lies walking the well from
   * head to terminal depth in a plan view from above.
   *
   * ⭐ Free to flip. Both halves are built up front, so this swaps a texture and a
   * curve rather than rebuilding anything.
   *
   * ⭐⭐ `'auto'` keeps the CAMERA in the open half, which is the only half the cut
   * face can be seen from — orbit past the fence and the block changes sides so the
   * section stays readable. See {@link ZoneFence.autoDeadband}.
   */
  side?: FenceSideName | 'auto';
  /**
   * Metres the camera must clear the cut by before `side: 'auto'` flips, in the
   * stack's own frame. Default `max(margin, 50)`.
   *
   * ⚠️ Anti-flicker only. An orbit crosses the fence exactly where the two halves
   * are equally good, and a plan view looks straight down it, so without a little
   * slack a jitter there would toggle the whole block.
   */
  autoDeadband?: number;
  /**
   * Seconds the camera must stay clear before `side: 'auto'` acts on it. Default
   * 0.2 — long enough to ignore a fly-through, short enough to feel immediate.
   */
  autoSettle?: number;
  /**
   * Metres of clearance kept between the trajectory and the cut. Default
   * {@link DEFAULT_FENCE_MARGIN}.
   *
   * ⭐ Raise it to leave room for what is drawn IN the hole — casings, completion,
   * logs — which a cut through the trajectory would slice in half.
   *
   * ⚠️ MUST be > 0, and a build THROWS below the minimum. The cut is an offset of the
   * trajectory, so with no clearance it has no room to route past the well's own folds.
   *
   * ⚠️ Baked into the curve, so changing it rebuilds the fence (not the zones).
   */
  margin?: number;
  /**
   * How stiffly the cut bends round the well's folds and its head: the batten's bending length
   * as a multiple of the obstacle ring's diameter. Larger leaves the trace earlier and rounds every
   * corner over a longer stretch; 0 is a taut string. Default 1.
   *
   * ⚠️ Baked into the curve, so changing it rebuilds the fence (not the zones).
   */
  stiffness?: number;
  /**
   * Which way the head arm leaves: exactly opposite the TD arm (default), or `'free'` — through
   * the head, at least {@link ZoneFence.headMinTdAngle} off the TD arm.
   * See `FenceArmsOptions.headBearing`.
   *
   * ⚠️ Baked into the curve, so changing it rebuilds the fence (not the zones).
   */
  headBearing?: 'opposite-td' | 'free';
  /** The least angle between a `'free'` head arm and the TD arm, in degrees. Default 90. */
  headMinTdAngle?: number;
  /**
   * What the cut reaches: `'stack'` (default) splits the stack's whole boundary; `'touched'` cuts
   * only the boundary's islands (its polygons) the well's trace passes through, and leaves the
   * rest whole — the fence is planned over those islands alone, and masked to them.
   *
   * ⚠️ The mask is as fine as the fence field's cell (10–50 m): an untouched island within about
   * two cells of a touched one may be cut along its edge.
   *
   * ⚠️ Baked into the curve, so changing it rebuilds the fence (not the zones).
   */
  scope?: 'stack' | 'touched';
  /** Draw the cut. Default true. */
  enabled?: boolean;
  /**
   * Metres to move the cut face toward the KEPT side. Default 0.
   *
   * ⚠️ Normally leave at 0: a fence's face is drawn with a material that is NOT
   * cut, so it needs no nudge to escape its own test. A small NEGATIVE value pushes
   * it slightly proud, which is the way to hide a seam if one shows.
   */
  offset?: number;
  /**
   * Metres the cut face may depart from the cut the shader tests. Default
   * {@link DEFAULT_FENCE_TOLERANCE}.
   *
   * ⭐⭐ A DEVIATION, not a spacing — and the deviation IS the seam gap, so this is the knob
   * that decides whether the block meets the face. The face is simplified to it, which spends
   * vertices only where the cut actually turns: a fixed spacing put thousands along a
   * kilometres-long straight run-out and was still too coarse through a margin-scale turn.
   */
  tolerance?: number;
  /**
   * Metres between face samples at most. Default {@link DEFAULT_FENCE_MAX_SPACING}.
   *
   * ⚠️ Nothing to do with the plan shape — the ribbon reads each layer's HEIGHT per sample, so
   * this is what stops a long straight run chording across the surfaces it has to meet.
   */
  maxSpacing?: number;
  /**
   * Cut the sea too. Default FALSE — see {@link ZoneSection.sea}, which this
   * mirrors: the intact sea is what makes an opened column read as a section. Left
   * whole, the sea keeps its bed cap whole too, like any kept unit.
   */
  sea?: boolean;
  /** Cut the column's floor too. Default FALSE — see {@link ZoneSection.carrier}. */
  carrier?: boolean;
  /**
   * Draw the cut face as a bright wireframe instead of as rock, so the ribbon the
   * fence actually generated can be seen on its own.
   */
  debug?: boolean;
  /**
   * Data to draw on the cut face — see {@link ZoneFenceOverlay}. Adding or removing it rebuilds
   * the zones' materials; changing its contents does not.
   */
  overlay?: ZoneFenceOverlay;
};

/**
 * The live fence, as a `ZoneStack` publishes it to its zones.
 *
 * ⭐ Stable identity for the same reason {@link ZoneSectionState} has one: the
 * context's identity is what every zone's build spec derives from.
 *
 * ⭐⭐ The CURVE lives here, not in each zone. It is the same for every zone of
 * the stack, and deriving it per zone meant repeating the most expensive step of
 * the whole feature once per zone with identical inputs.
 */
export type ZoneFenceState = {
  /** the cut curve for the current side, simplified to {@link ZoneFence.tolerance} */
  curve: Vec2[] | null;
  /** arc length at the curve's first vertex, for the face's `u` */
  alongOffset: number;
  /** the field the shader cuts by, or `null` until the trajectory has resolved */
  field: FenceField | null;
  /**
   * The EXACT boundary lookup, paired with `field`.
   *
   * ⭐ What the interior fog asks whether the camera is standing in the half that
   * was taken away. The field alone would answer a fraction of a cell out, which is
   * metres — enough for the fog to switch on before the cut visually reaches you.
   */
  index: FenceSegmentIndex | null;
  /** where the cut reaches, exactly, for the faces — `null` everywhere ({@link ZoneFence.scope}) */
  inside: ((x: number, z: number) => boolean) | null;
  side: FenceSideName;
  offset: number;
  enabled: boolean;
  debug: boolean;
  /** faces across unfilled intervals, for the overlay ({@link ZoneFenceOverlay.gaps}) */
  gaps: boolean;
  /** faces across void cavities ({@link ZoneFenceOverlay.voids}) */
  voids: boolean;
};

/**
 * The live section, as a `ZoneStack` publishes it to its zones: a STABLE object
 * the stack refreshes from the props once per frame.
 *
 * ⭐ Stable identity is the point. The caller naturally writes
 * `section={{ plane, enabled }}`, which is a new object every render, and the
 * stack context's identity is what every zone's build spec derives from — so
 * publishing the prop itself would rebuild every zone on any parent render.
 * Nothing here is read during React rendering; it is all read from `useFrame`.
 *
 * @group Components
 */
export type ZoneSectionState = {
  /** the stack's own copy of {@link ZoneSection.plane} */
  plane: Plane;
  enabled: boolean;
  offset: number;
  /**
   * Run by the stack right after it moves the plane each frame. The cut faces rebuild
   * here rather than in a frame callback of their own, which runs BEFORE the stack's
   * whenever it subscribed first, and so would cut a frame behind the shader.
   */
  listeners?: Set<() => void>;
};

/**
 * Depth below the water level over which the bed's tint builds up. Shallow enough
 * that a shoreline reads as one.
 *
 * @group Components
 */
export const DEFAULT_BED_TINT_DEPTH = 80;

/**
 * Target lid resolution (metres) used when the sea displaces its vertices and
 * names no {@link ZoneStackSea.resolution} of its own. Coarse enough that a
 * field-sized footprint stays affordable, fine enough for the long swells that
 * are the only ones displaced.
 *
 * @group Components
 */
export const DEFAULT_WATER_RESOLUTION = 100;

/** Whether a {@link ZoneLayer.fill} asks for a volume at all. */
function hasFill(fill: ZoneLayer['fill']): boolean {
  return fill !== undefined && fill !== null && fill !== false;
}

/** Whether a layer holds a volume below it. */
export function zoneLayerFill(layer: ZoneLayer): boolean {
  return hasFill(layer.fill);
}

/**
 * The depth range, in metres POSITIVE-DOWN, of the units a zone lets a cut take — every layer
 * but those with `section: false`, each from its own horizon to the one flooring it.
 *
 * ⚠️ From `SurfaceMeta.min`/`.max`, which span a surface's whole grid, so it can only be WIDER
 * than the block — the fence is never trimmed where the block has rock.
 *
 * @group Components
 */
export type ZoneCutDepths = {
  top: number;
  bottom: number;
  /** the last unit is cut and rests on the column's carrier, which is then its floor */
  floor: boolean;
};

/**
 * {@link ZoneCutDepths} of a zone's layers.
 *
 * @param drawsCarrier the zone's last unit rests on the column's carrier
 * @returns null when every unit is kept whole; unbounded (±Infinity) when a cut unit's bounding horizon
 *   has no depth to read
 */
export function zoneCutDepths(
  layers: ZoneLayer[],
  drawsCarrier: boolean,
): ZoneCutDepths | null {
  const ranges: ([number, number] | null)[] = [];
  let above: [number, number] | null = null;
  for (const layer of layers) {
    const swing = Math.abs(layer.relief?.amplitude ?? 0);
    let range: [number, number] | null = null;
    if (layer.surface) range = [layer.surface.min, layer.surface.max];
    else if (layer.depth !== undefined) range = [layer.depth, layer.depth];
    else if (layer.offset !== undefined && above) {
      range = [above[0] + layer.offset, above[1] + layer.offset];
    }
    if (range && swing > 0) range = [range[0] - swing, range[1] + swing];
    ranges.push(range);
    above = range;
  }
  let top = Infinity;
  let bottom = -Infinity;
  let floor = false;
  let any = false;
  for (let i = 0; i < layers.length; i++) {
    if (layers[i].section === false) continue;
    any = true;
    const own = ranges[i];
    const next = i + 1 < layers.length ? ranges[i + 1] : null;
    top = Math.min(top, own ? own[0] : -Infinity);
    bottom = Math.max(bottom, own ? own[1] : Infinity);
    if (i + 1 < layers.length)
      bottom = Math.max(bottom, next ? next[1] : Infinity);
    else if (drawsCarrier) floor = true;
  }
  return any ? { top, bottom, floor } : null;
}

/**
 * Fallback per-layer colour, cycled by layer order.
 *
 * ⚠️ Lives here rather than in `ZoneMeshes` because a zone drawing a horizon on
 * a NEIGHBOUR's behalf has to resolve that neighbour's colour the same way.
 */
export const DEFAULT_PALETTE = [
  '#4e79a7',
  '#f28e2c',
  '#59a14f',
  '#e15759',
  '#af7aa1',
  '#76b7b2',
  '#edc949',
  '#9c755f',
];

/**
 * Turn the grouped form (each inner array a group, walls only within a group) into
 * the ordered layer list `Zone` takes: every layer fills down to the next, except
 * the last of each group, which leaves the gap to the next group open.
 *
 * @group Components
 */
export function layersFromGroups(groups: SurfaceMeta[][]): ZoneLayer[] {
  return groups.flatMap(group =>
    group.map((surface, i) => ({ surface, fill: i + 1 < group.length })),
  );
}

/**
 * How much of a zone to peel away, exposing what is under it.
 *
 * A plain number peels that many UNITS off the TOP — a prefix of the depth-ordered
 * `layers`. That keeps the block sealed, because the first survivor's own cap
 * closes the new top.
 *
 * The object form adds a bottom bound, opening a WINDOW onto the middle of the
 * stack: `from` is the first visible unit (units above are peeled), `count` is how
 * many units the window spans (units below are peeled). The exposed base is sealed
 * by the next surface's cap, which already exists — so a window is still exact and
 * free. Isolate one unit with `{ from, count: 1 }`.
 *
 * ⚠️ A falsy `count` (0 or omitted) means "to the bottom" — i.e. NOT windowed,
 * exactly the plain-number behaviour. Only `count >= 1` opens a window.
 *
 * @group Components
 */
export type ZonePeel = number | { from?: number; count?: number };

/**
 * Resolve a {@link ZonePeel} to the two gating indices the renderer needs.
 *
 * @param peel the peel amount, or `undefined` for none
 * @param layerCount the zone's declared layer count
 * @returns `top` — caps/units with a smaller layer index are hidden (the first
 *   survivor's cap becomes the new top); `base` — the floor cap's layer: walls at
 *   or below it and caps below it are hidden. `base === layerCount` draws the block
 *   down to its natural base (a real surface or the carrier) — the un-windowed case.
 *
 * @group Components
 */
export function resolvePeel(
  peel: ZonePeel | undefined,
  layerCount: number,
): { top: number; base: number } {
  const clamp = (v: number) => Math.max(0, Math.min(Math.round(v), layerCount));
  if (peel === undefined) return { top: 0, base: layerCount };
  if (typeof peel === 'number') return { top: clamp(peel), base: layerCount };
  const top = clamp(peel.from ?? 0);
  // Falsy count is "to the bottom"; only a positive count draws a bottom bound.
  const base =
    peel.count && peel.count >= 1
      ? Math.min(top + Math.round(peel.count), layerCount)
      : layerCount;
  return { top, base };
}

/**
 * How a zone's stack is made monotone, and what is dropped where a unit is not
 * present. Omit `ZoneResolveOptions` entirely to skip the pass.
 *
 * @group Components
 */
export type ZoneResolveOptions = {
  /**
   * `'truncate'` (default) marks a unit ABSENT wherever it had to be pushed down,
   * so the (now redundant) welded surface is dropped rather than drawn.
   * `'clamp'` keeps it, which is only useful for comparison.
   */
  mode?: 'clamp' | 'truncate';
  /**
   * Minimum separation kept between adjacent surfaces, in world units. Default 0
   * — on a shared tessellation zero is safe, and a positive gap gives every
   * pinch-out an artificial thickness.
   */
  minGap?: number;
  /**
   * Thickness below which a unit counts as absent and its triangles are dropped.
   * Default 0.5; `0` disables the thickness test.
   */
  collapseThreshold?: number;
  /**
   * Drop triangles where a layer has no data of its own (a surface mapped over a
   * smaller area than the zone is ABSENT out there, not flat). Default true.
   */
  coverageAbsence?: boolean;
  /**
   * Refine the tessellation along the lines where a unit wedges out, so the
   * dropped area follows the pinch-out instead of the nearest edges the height
   * refinement happened to leave there. Default: on only when
   * `constrainTerminations` is off, which puts the line itself into the mesh.
   */
  refineTerminations?: boolean;
  /**
   * Constrain each layer's DATA boundary into the shared tessellation, so a
   * triangle is either wholly inside a layer's survey or wholly outside it.
   * Default false.
   *
   * ⭐ Without it the boundary is only a per-vertex mask, so a triangle spanning
   * it has to be resolved one way or the other: the rule keeps the drawn area
   * inside the mapped one, which leaves a bite up to a triangle deep, and a comb
   * of slivers where the edge runs at an angle to the mesh.
   *
   * ⚠️ Costs vertices along every partly-mapped layer's boundary, and the
   * tessellation is shared by the whole stack.
   */
  constrainCoverage?: boolean;
  /**
   * Constrain the lines where a unit wedges out into the shared tessellation,
   * simplified to within half a grid cell, instead of refining the grid nodes
   * either side of them (`refineTerminations`, which this turns off). Default
   * true.
   */
  constrainTerminations?: boolean;
  /**
   * Triangulate the zone in square tiles of this many reference-grid cells,
   * joined along their seams. Omitted = one triangulation. The tile layout is
   * what LOD will switch detail by; `debugTiles` on the zone shows it.
   */
  tileCells?: number;
  /**
   * Also build coarser levels of detail over the same vertices: level `k`
   * simplified to `maxError × factor^k`, keeping the rim, cuts, data edges and
   * tile seams and thinning the pinch-out lines (see `SurfaceStackOptions.lod`).
   * Omitted, or `levels` 0 = off.
   */
  lod?: { levels: number; factor: number };
  /**
   * Node budget for the stack's common grid — the ⭐ **quality/speed dial** for
   * the whole build. Default `DEFAULT_STACK_MAX_NODES` (4,000,000).
   *
   * Every layer is resampled onto one grid derived from the finest layer's — with
   * square cells of its finer spacing — cropped to the boundary; when that window
   * exceeds this budget it is decimated by an integer step. Fetching aside, essentially all of the build's cost —
   * resample, seal, depth-order resolve and the per-layer refinement — is linear
   * in the node count, so halving the budget quarters it.
   *
   * ⚠️ What it costs is RESOLUTION, and unevenly. Heights barely suffer (the TIN
   * is error-bounded by `maxError` either way, and a horizon is smooth at field
   * scale), but the coverage MASKS coarsen with it, so data edges, interior holes
   * and pinch-out contours are resolved to the coarser cell. Reported as
   * `referenceNodes` / `referenceStep` in the build diagnostics — a step above 1
   * means the trade is active.
   *
   * ⚠️ It is part of the shared column's cache key, so changing it rebuilds every
   * zone of the stack.
   */
  maxNodes?: number;
  /**
   * How far a layer counts as covered past its own data, in METRES. Default
   * {@link DEFAULT_ZONE_MAX_FILL}; `0` counts only real data.
   *
   * A grid is incomplete in two ways: it has interior holes, and the area it was
   * actually mapped over is smaller than its rectangle. Both are filled from the
   * nearest real sample so the surface stays continuous, and this decides how far
   * that fill is trusted. Below the threshold a hole is bridged and the zone
   * carries on across it; beyond it the layer stays absent there, so its
   * triangles are dropped or the boundary is cut back, as before.
   *
   * It behaves as an EROSION RADIUS rather than a size test — a hole of radius `r`
   * disappears at `maxFill = r`, and a larger one merely loses a rim of that width
   * — which is what lets one value cope with holes spanning orders of magnitude.
   *
   * ⚠️ Coverage bought this way IS fill — a plausible extrapolation, not
   * knowledge. It is reported per layer in the build diagnostics so the trade
   * stays visible.
   */
  maxFill?: number;
  /**
   * Close the block where a surface is not mapped, by tapering it toward its
   * neighbours. Default `true`.
   *
   * Without it, every interval bounded by an unmapped surface simply disappears
   * while the surfaces above and below it are still drawn — a cap left floating
   * over a floor with open space between. Sealing asserts something about that
   * space, which is unavoidable: the alternative is a block with holes in it.
   *
   * ⚠️ Sealing invents geometry, so it overrides `coverageAbsence` (which would
   * drop the wedge again) and the coverage trim (which would cut the boundary back
   * to the very area the wedge covers). The inferred share is reported per layer.
   */
  seal?: boolean;
  /**
   * How the space an unmapped surface cannot account for is closed —
   * `'proportional'` (default) keeps its relative depth between its neighbours,
   * `'void'` splits it in two and leaves the space between EMPTY. See `SealMode`.
   */
  sealMode?: SealMode;
  /**
   * How much of a neighbouring unit a seal must leave standing, in metres.
   * Default `TAPER_MIN_THICKNESS`.
   *
   * This is the only setting the shape of a seal has: how far it reaches is
   * derived from the size of the gap it is closing, inside the zone's own
   * footprint. Raise it to hold the taper further off its neighbours.
   *
   * ⚠️ Keep it above `collapseThreshold`, or the sliver the seal leaves is
   * dropped for having no thickness and the hole it closed comes back.
   */
  minThickness?: number;
};

/**
 * Default {@link ZoneResolveOptions.maxFill}, in metres.
 *
 * Large enough to bridge the small holes a mapped surface often has (a radius of 140–270 m),
 * small enough to leave the large ones alone. It is one dataset, so treat it as a starting point
 * rather than a constant of nature.
 *
 * ⚠️ Applies even when `resolve` is omitted — the common grid is built either
 * way, and how far its fill is trusted is a property of that grid rather than of
 * the depth-order pass.
 *
 * @group Components
 */
export const DEFAULT_ZONE_MAX_FILL = 250;

/**
 * The COLUMN a zone belongs to. When given, the generator builds the common grid,
 * fetches and resolves **once for the whole stack** and caches it, so every zone
 * cut from the same column shares that work — and, more importantly, agrees with
 * the others about depth order.
 *
 * Without it a zone resolves only its own layers, so two zones can still cross
 * each other where their footprints overlap.
 *
 * @group Components
 */
export type SurfaceZoneStackSpec = {
  /** every layer of the column, shallowest first (the zone's own layers included) */
  layers: SurfaceZoneLayerSpec[];
  /**
   * The stack's ENVELOPE footprint — it must contain every zone's boundary, since
   * it defines the common grid they all sample. Plain coordinates + offset.
   */
  polygon: { coordinates: PlanarPolygonCoordinates; offset: Vec2 };
  /**
   * A flat floor closing the whole column, appended below its deepest surface.
   * Nothing pierces it: anything that would is truncated at it.
   *
   * ⭐ Declared on the COLUMN rather than per zone so that a horizon and the
   * floor beneath it are resolved against each other ONCE — which is also what
   * gives the column's deepest surface a neighbour below it, so sealing it no
   * longer falls back to the one-neighbour rule.
   */
  carrier?: StackCarrier;
  /** identity of the stack, so zones of the same column hit the same cache entry */
  key: string;
};

/**
 * Serializable input to the {@link surfaceZone} generator — everything needed to
 * build a `SurfaceZone` in a worker except the grid values (fetched by the worker
 * from the surface ids). `PlanarPolygonGeometry` is passed as plain coordinates +
 * offset and reconstructed in the worker.
 */
export type SurfaceZoneSpec = {
  /**
   * The zone's horizons in stratigraphic order (shallowest first). Each also
   * says whether the interval BELOW it is filled.
   */
  layers: SurfaceZoneSpecLayer[];
  /** shared mask polygon (scene XZ) as plain coordinates + offset */
  polygon: { coordinates: PlanarPolygonCoordinates; offset: Vec2 };
  /**
   * Boundary of whatever is drawn directly ABOVE this zone (the neighbouring
   * zone that draws the surface this zone's top layer was truncated against).
   * Where it does not reach, the truncated-away top fragments are kept rather than
   * dropped — there is nothing above to hide them behind, so dropping them would
   * open a hole into the block. Only meaningful together with `stack`.
   */
  coverAbove?: { coordinates: PlanarPolygonCoordinates; offset: Vec2 };
  /**
   * Footprints of neighbouring zones this one only PARTLY overlaps, referenced
   * per layer by {@link SurfaceZoneSpecLayer.capCuts}. Each carries the rim
   * spacing its owner densified it with — ⚠️ densifying it differently would put
   * the two boundaries on different points of the reference grid, and the seam
   * would open a hairline crack.
   */
  cuts?: SurfaceZoneCut[];
  /** the column this zone is cut from (see {@link SurfaceZoneStackSpec}) */
  stack?: SurfaceZoneStackSpec;
  /**
   * The column's sea, given to the zone that draws its bed (`bed`, a column
   * surface id) at its level (`depth`, metres below the scene's zero, as
   * `ZoneStackSea.depth`). The bed's coastline is then constrained into the build
   * (`SurfaceStackOptions.levelLines`), so its cap meets the sea's flat lid where
   * the grid puts the shore. Column builds only.
   */
  sea?: { bed: string; depth: number };
  /**
   * The column's carrier plane, repeated here so a zone built WITHOUT a shared
   * column can still terminate against it. Same declaration as
   * {@link SurfaceZoneStackSpec.carrier}.
   */
  carrier?: StackCarrier;
  /** rim densification spacing (world units) */
  rimSpacing?: number;
  /** interior simplification error (grid height units) */
  maxError?: number;
  /** see {@link ZoneResolveOptions} — omit to skip the depth-order pass */
  resolve?: ZoneResolveOptions;
  /**
   * Also return the channels a clip plane's cut face is built from (see
   * `SurfaceZone.section`). Requested up front by the enclosing `ZoneStack`
   * (`ZoneStackProps.prepareCuts`), NOT by whether a cut is currently drawing —
   * the payload is part of the build, so making it follow a toggle would rebuild
   * the geometry every time a section or fence is switched on or off.
   */
  section?: boolean;
  /**
   * Also return the fragments each cap gave up to the layer above it (see
   * `SurfaceZoneMesh.patchIndex`). Requested when the zone can PEEL or the stack
   * has a section — both hide a covering layer, and the collapse dropped
   * fragments on the strength of that cover.
   */
  peelable?: boolean;
  /** measure and return `SurfaceZoneMetrics.diagnostics`. Default false. */
  diagnostics?: boolean;
  /**
   * When streamed, send a coarse build of the whole zone first (a
   * `SurfaceZonePreviewPacket`). Column builds only. Default true.
   */
  preview?: boolean;
  /**
   * Identifies the requesting zone and the ordinal of this request, so a build
   * the caller has already superseded can give up instead of running to
   * completion. Set by `Zone`; a request whose `token` is not the newest for its
   * `key` returns `null` at the first opportunity.
   */
  build?: { key: string; token: number };
};

/**
 * A neighbouring zone's footprint, carried into the build so this zone's cap can
 * stop exactly where that zone's begins.
 */
export type SurfaceZoneCut = {
  coordinates: PlanarPolygonCoordinates;
  offset: Vec2;
  /** the spacing its OWNER densified it with */
  rimSpacing?: number;
};

/** Response from the {@link surfaceZone} generator (packed for transfer). */
export type SurfaceZoneResponse = PackedSurfaceZone;
