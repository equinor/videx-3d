import type { DataTileOverviewSquare } from '../../sdk/tiles/data-tile-draws';
import {
  GEO_TILE_ROOT_SPAN,
  geoTileRegion,
} from '../../sdk/tiles/geo-tile-keys';
import { tileDepth, tileParent } from '../../sdk/tiles/tile-keys';

// ⚠️ Free of React and three.js: the relief's overview past the far plane as the data tiles
// choose and index it (DataTilesView).

/**
 * The deepest tile the overview past the tiles' reach draws: 180° / 2^14 / 32, about 38 m
 * cells north–south. A wide region is drawn coarser (see RELIEF_OVERVIEW_MAX_ENTRIES).
 */
export const RELIEF_OVERVIEW_MAX_DEPTH = 14;
/**
 * The most entries along a side of the overview's index (`SceneryReliefAtlas`): tiles no
 * narrower than an entry are drawn deeper than this allows over a wide region, so a region
 * that would need more is drawn from coarser tiles. 512 x 512 entries are 4 MB.
 */
export const RELIEF_OVERVIEW_MAX_ENTRIES = 512;
/**
 * The nearest the overview starts, as a share of the tiles' reach (its shader's
 * uReliefHandoverMin, the same): where the view meets the deepest ground past the reach, but
 * not nearer. From low over deep water that point comes near the camera, and the overview
 * chose every tile out to it at its own detail.
 */
export const RELIEF_OVERVIEW_HANDOVER_MIN = 0.8;
/**
 * {@link RELIEF_OVERVIEW_HANDOVER_MIN} over a dry sea: the views that pass over ground deeper
 * than the floor allows reach it past the tiles, and a gap showed between the two (0.70 wanted
 * from 13 km over 5.8 km, 2026-11-19); under water the sea hides it.
 */
export const RELIEF_OVERVIEW_HANDOVER_MIN_DRY = 0.25;

/**
 * How far past the far plane the relief's draws reach, and short of where the overview starts its
 * squares are listed, as a share of the far plane (`DataTileDrawView.overview.slack`); its draws are
 * chosen again once the camera has moved half of it. The hand-over lies at a fixed distance while
 * the choice is made again as the camera moves by a share of its height: from 4 900 km over a far
 * plane at 5 000 km, 340 km nearer took the ground inside it from 1 060 to 2 080 km out from under
 * the camera, none of the ring drawn, the overview leaving it to the tiles (2026-12-16: holes to the
 * sea's surface).
 */
export const RELIEF_OVERVIEW_SLACK = 0.05;

/**
 * Where the overview starts, metres from the camera: where a view from `altitude` (metres over
 * the sea) meets the deepest ground in view (`lowest`, metres over the sea, 0 or below) once it
 * has met the sea's level at `reach` (the tiles' reach), and no nearer than `handover` of it
 * (`RELIEF_OVERVIEW_HANDOVER_MIN`).
 */
export function reliefOverviewFrom(
  reach: number,
  altitude: number,
  lowest: number,
  handover: number,
): number {
  const above = Math.max(altitude, 1);
  return reach * Math.max(above / (above - Math.min(lowest, 0)), handover);
}

/**
 * The region the overview's tiles cover (min X, min Z, max X, max Z in `geoTileSquare`'s
 * coordinates), and the deepest tile its index holds over it: no narrower than an entry of
 * at most RELIEF_OVERVIEW_MAX_ENTRIES along a side.
 */
export function reliefOverviewRegion(draw: Iterable<number>) {
  let west = Infinity;
  let north = Infinity;
  let east = -Infinity;
  let south = -Infinity;
  for (const key of draw) {
    // As `geoTileSquare`'s: west longitude, minus the north latitude.
    const [a, north0, width] = geoTileRegion(key);
    const b = -north0;
    west = Math.min(west, a);
    north = Math.min(north, b);
    east = Math.max(east, a + width);
    south = Math.max(south, b + width);
  }
  const extent = Math.max(east - west, south - north);
  const depth =
    extent > 0 && Number.isFinite(extent)
      ? Math.max(
          Math.min(
            RELIEF_OVERVIEW_MAX_DEPTH,
            Math.floor(
              Math.log2(
                (RELIEF_OVERVIEW_MAX_ENTRIES * GEO_TILE_ROOT_SPAN) / extent,
              ),
            ),
          ),
          0,
        )
      : RELIEF_OVERVIEW_MAX_DEPTH;
  return {
    bounds: [west, north, east, south] as [number, number, number, number],
    depth,
  };
}

/**
 * The data tiles the overview's index holds for its squares (`DataTileDrawing.overview`): the
 * tile each is drawn from (its own, or a fill's ancestor), or that tile's ancestor at `depth`
 * (the region's, {@link reliefOverviewRegion}) where it is deeper: an ancestor of a tile in is
 * in. Each once, the finest first, as the index takes the first where they overlap.
 */
export function dataTileOverviewTiles(
  squares: readonly DataTileOverviewSquare[],
  depth: number,
): number[] {
  const tiles = new Set<number>();
  for (const { data } of squares) {
    let key = data;
    while (tileDepth(key) > depth) key = tileParent(key);
    tiles.add(key);
  }
  return [...tiles].sort((a, b) => tileDepth(b) - tileDepth(a));
}
