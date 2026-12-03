// The hollow's shape, for what needs it off the main thread too (the relief's tiles inside it,
// scenery-relief-frame): free of its look, its shaders and textures.
import { Vector2, Vector3 } from 'three';
import type { Globe } from '../../sdk/projection/globe';
import { geoTileRegion } from '../../sdk/tiles/geo-tile-keys';
import { SCENERY_HOLLOW_RIM, SCENERY_HOLLOW_RIM_WEIGHT } from './scenery-model';

const offset = new Vector3();

/**
 * The hollow's rim's radius at `turn` radians round its axis (from true east toward true
 * north), as a share of its radius, for a rim that wanders by `wander` at most (a share of it):
 * {@link SCENERY_HOLLOW_RIM}'s waves. hollow.glsl's `hollowRimScale`.
 */
export function sceneryHollowRimScale(turn: number, wander: number) {
  let sum = 0;
  for (const [k, weight, p] of SCENERY_HOLLOW_RIM)
    sum += weight * Math.sin(k * turn + p);
  return 1 + (wander * sum) / SCENERY_HOLLOW_RIM_WEIGHT;
}

/**
 * How far inside the hollow's rim `point` lies, across its axis at the point's own height:
 * positive inside, in world units. The twin of `hollowInside` (hollow.glsl), for `radius`
 * along the sea about `globe`'s disc centre, the rim wandering by `wander` at most (a share of
 * it; SceneryHollow.rimWander); with `scale`, as if the rim stood at that share of its radius
 * all round.
 */
export function sceneryHollowInside(
  globe: Globe,
  radius: number,
  point: Vector3,
  wander: number,
  scale?: number,
): number {
  const up = globe.up;
  offset.subVectors(point, globe.discCentre);
  const h = offset.dot(up);
  offset.addScaledVector(up, -h);
  const rimScale =
    scale ??
    sceneryHollowRimScale(
      Math.atan2(
        offset.dot(globe.uniforms.uGlobeNorth.value),
        offset.dot(globe.uniforms.uGlobeEast.value),
      ),
      wander,
    );
  const limit = globe.enabled
    ? Math.tan(Math.min(radius / globe.radius, 1.5) * rimScale) *
      (h + globe.centreDepth)
    : radius * rimScale;
  return limit - offset.length();
}

/**
 * Whether the geographic tile `key` lies wholly inside the hollow's rim on `globe`, for a
 * hollow of `radius` whose rim wanders by `wander` (a share of it), a couple of km in from
 * where the rim reaches in furthest: all its ground is peeled away while the hollow is open.
 * Its corners suffice, its sides bulging out from the axis by far less than that margin.
 */
export function sceneryHollowHoldsTile(
  globe: Globe,
  radius: number,
  wander: number,
  key: number,
): boolean {
  if (!globe.enabled || !globe.frame) return false;
  const [west, north, span] = geoTileRegion(key);
  for (let corner = 0; corner < 4; corner++) {
    globe.sphereOffset(
      north - (corner >> 1) * span,
      west + (corner & 1) * span,
      tileOffset,
    );
    globe.sphereAt(tileOffset, 0, tilePoint);
    if (
      sceneryHollowInside(globe, radius, tilePoint, wander, 1 - wander) <
      HOLLOW_TILE_MARGIN
    )
      return false;
  }
  return true;
}

// How far inside the rim's furthest reach a tile's corners must lie (sceneryHollowHoldsTile).
const HOLLOW_TILE_MARGIN = 2000;
const tileOffset = new Vector2();
const tilePoint = new Vector3();
