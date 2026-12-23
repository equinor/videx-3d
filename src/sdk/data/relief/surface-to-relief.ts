import type { ReliefData } from '../types/ReliefMeta';
import type { SurfaceMeta } from '../types/SurfaceMeta';
import { gridToRelief } from './grid-to-relief';
import { reprojectRelief } from './reproject-relief';

// ⚠️ Free of three.js: it runs where a store runs.

/**
 * What {@link surfaceToRelief} names the relief, and where its map is.
 *
 * @group Data
 */
export type SurfaceToReliefOptions = {
  /** Default the surface's */
  id?: string;
  /** Default the surface's */
  name?: string;
  /** A description to show for it. */
  description?: string;
  /** The credit the source asks for. */
  attribution?: string;
  /**
   * The map the surface's grid is laid out in: a proj4 definition, or a name proj4
   * knows. Default `meta.projection`, which must then be one.
   */
  crs?: string;
  /**
   * The map to lay the relief out in, if not the surface's (`reprojectRelief`): its grid
   * resampled into one of that map. `RELIEF_TILES_CRS` (longitude and latitude on WGS84) for a
   * `GeoRelief` layer, which must be in it. Default none: the surface's own grid
   */
  targetCrs?: string;
  /** the value the store marks a node with no data with. Default -1 */
  nullValue?: number;
};

/**
 * A surface from the store — its `surface-meta` record and its `surface-values` — as a
 * relief: the store's encoding (`max − depth`, row-major from the north, `nullValue` for
 * none) turned into heights above mean sea level, on the surface's own grid, placed by its
 * origin, cells and rotation as the surface itself is drawn; or, with `targetCrs`, laid out
 * again in that map.
 *
 * @throws with `targetCrs`, where `reprojectRelief` does
 *
 * @group Data
 */
export function surfaceToRelief(
  meta: SurfaceMeta,
  values: ArrayLike<number>,
  options: SurfaceToReliefOptions = {},
): ReliefData {
  const { header } = meta;
  const nullValue = options.nullValue ?? -1;
  const relief = gridToRelief(
    {
      values,
      size: [header.nx, header.ny],
      origin: [header.xori, header.yori],
      cell: [header.xinc, header.yinc],
      rotation: header.rot,
      crs: options.crs ?? meta.projection,
      rows: 'north',
    },
    {
      id: options.id ?? meta.id,
      name: options.name ?? meta.name,
      description: options.description ?? meta.description,
      attribution: options.attribution,
      noData: nullValue,
      // depth = max − value, so height = value − max.
      offset: -meta.max,
    },
  );
  const { targetCrs } = options;
  return targetCrs && targetCrs !== relief.meta.crs
    ? reprojectRelief(relief, targetCrs)
    : relief;
}
