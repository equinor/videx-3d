import { createContext } from 'react';
import { Vec2, Vec3 } from '../../sdk';
import type { GeoFrame } from '../../sdk/projection/geo-frame';

/**
 * A place in map coordinates, in metres.
 */
export type UtmCoords = {
  /** Metres east. */
  easting: number;
  /** Metres north. */
  northing: number;
  /** Metres above mean sea level. */
  altitude: number;
};

/**
 * A place in longitude and latitude (WGS84, degrees), and its altitude in metres.
 */
export type Wgs84Coords = {
  /** Longitude. */
  lng: number;
  /** Latitude. */
  lat: number;
  /** Metres above mean sea level. */
  alt: number;
};

/**
 * UtmAreaContext props
 * @expand
 */
export type UtmAreaContextProps = {
  /** the area's `id`: which field it is, as the host named it */
  id?: string;
  /** The map coordinates at the area's origin. */
  originUtm: Vec2;
  /** The longitude and latitude at the area's origin. */
  originWgs84: Vec2;
  /** the area's map and origin on the Earth */
  frame: GeoFrame;
  /** Map coordinates to a position in the area. */
  utmToArea: (easting: number, northing: number, altitude?: number) => Vec3;
  /** Longitude and latitude to a position in the area. */
  wgs84ToArea: (longitude: number, latitude: number, altitude?: number) => Vec3;
  /** A position in the area to map coordinates. */
  areaToUtm: (x: number, y: number, z: number) => UtmCoords;
  /**
   * A world point in the area's own X/Y/Z (a pick's `position`, say): through its whole
   * transform, placed by a `World` or not.
   */
  worldToArea: (x: number, y: number, z: number) => Vec3;
  /** through the area's whole transform, placed by a `World` or not */
  worldToUtm: (x: number, y: number, z: number) => UtmCoords;
  /** A position in the area to longitude and latitude. */
  areaToWgs84: (x: number, y: number, z: number) => Wgs84Coords;
  /** through the area's whole transform, placed by a `World` or not */
  worldToWgs84: (x: number, y: number, z: number) => Wgs84Coords;
  /** ⚠️ The area's world position only: for an area a `World` turns, see `worldToUtm` */
  getUtmOrigin: () => Vec3;
  /** Where the area's origin is in the world. */
  getWorldPosition: () => Vec3;
};

/**
 * Utm Area context
 *
 * @remarks
 * The conversions are flat: an altitude is the area's Y. Far from the field, under a `Scenery`
 * with its `globe` on, a point on the curved sea or on the relief reads as below the sea
 * (about −3.1 km at 200 km out) and a little nearer the field than its map position (about
 * 100 m at 200 km). See {@link UtmPosition}.
 *
 * @group Contexts
 */
export const UtmAreaContext = createContext<UtmAreaContextProps>(null!);
