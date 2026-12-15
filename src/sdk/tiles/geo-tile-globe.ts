import { Box3, Frustum, Vector2, Vector3 } from 'three';
import type { Globe } from '../projection/globe';
import {
  GEO_TILE_ROOT_SPAN,
  GEO_TILE_ROOTS,
  geoTileRegion,
} from './geo-tile-keys';
import type { QuadtreeLayout } from './quadtree';
import { tileColumn, tileDepth, tileRow } from './tile-keys';

// Geographic tiles (`geo-tile-keys`) on a globe with a frame (`Globe.setFrame`): their
// squares in the coordinates the quadtree, its finer regions and its pins take — longitude
// east and latitude south, in degrees — where they lie in the world, and how they are
// drawn. Shared by the relief's tiles and the overlays' (`GeoPolygons`).

const DEG = Math.PI / 180;

/**
 * A geographic tile's square: west longitude, minus its north latitude, and its span.
 *
 * @group Tiles
 */
export function geoTileSquare(key: number): [number, number, number] {
  return geoTileSquareInto(key, [0, 0, 0]);
}

/**
 * {@link geoTileSquare} into `out`, which it returns: for code run each frame.
 *
 * @group Tiles
 */
export function geoTileSquareInto<T extends { [index: number]: number }>(
  key: number,
  out: T,
): T {
  const span = GEO_TILE_ROOT_SPAN / 2 ** tileDepth(key);
  out[0] = -180 + tileColumn(key) * span;
  out[1] = -(90 - tileRow(key) * span);
  out[2] = span;
  return out;
}

const corner = new Vector3();
const at = new Vector3();
const where = { latitude: 0, longitude: 0 };

/**
 * The square (`geoTileSquare`'s coordinates) that holds a rectangle of world X/Z on the
 * level plane: its corners' and edges' latitudes and longitudes, and a little more.
 *
 * @group Tiles
 */
export function geoSquareOver(
  globe: Globe,
  bounds: [minX: number, minZ: number, maxX: number, maxZ: number],
): [number, number, number, number] {
  const [x0, z0, x1, z1] = bounds;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (let j = 0; j <= 2; j++) {
    for (let i = 0; i <= 2; i++) {
      globe.place(x0 + ((x1 - x0) * i) / 2, z0 + ((z1 - z0) * j) / 2, 0, at);
      const { latitude, longitude } = globe.geographic(at, where);
      minLon = Math.min(minLon, longitude);
      maxLon = Math.max(maxLon, longitude);
      minLat = Math.min(minLat, latitude);
      maxLat = Math.max(maxLat, latitude);
    }
  }
  const padLon = (maxLon - minLon) * 0.01;
  const padLat = (maxLat - minLat) * 0.01;
  return [minLon - padLon, -maxLat - padLat, maxLon + padLon, -minLat + padLat];
}

/**
 * How far along the ground a geographic tile is across, at its middle: the mean of its two sides.
 *
 * @group Tiles
 */
export function geoTileWidth(globe: Globe, key: number): number {
  const span = GEO_TILE_ROOT_SPAN / 2 ** tileDepth(key);
  const north = 90 - tileRow(key) * span;
  const along = span * DEG * globe.radius;
  return along * Math.sqrt(Math.max(Math.cos((north - span / 2) * DEG), 1e-3));
}

// What a tile's place on the globe gives that does not depend on the camera: its corners on
// the conformal sphere (and their latitudes' cosines and sines), its width (`geoTileWidth`)
// and its bounding box between two heights. Kept per globe while it does not change
// (`Globe.version`), for at most TILE_CACHE_LIMIT tiles. With its point nearest the eye
// (`geoTileNearest`), for the eye it was found for (`eyeStamp`), placed in the world at the
// sea with the way up there: the choice asks for it for the tile's distance, at whatever
// heights, and for the horizon test, each a few times a tile.
type TileGeometry = {
  chiNorth: number;
  lonWest: number;
  chiSouth: number;
  lonEast: number;
  cosNorth: number;
  sinNorth: number;
  cosSouth: number;
  sinSouth: number;
  width: number;
  box: Box3 | null;
  low: number;
  high: number;
  nearestStamp: number;
  nearestChi: number;
  nearestLon: number;
  // The nearest point at the sea (`Globe.sphereAt`, height 0), and up there.
  nearX: number;
  nearY: number;
  nearZ: number;
  upX: number;
  upY: number;
  upZ: number;
};
type GlobeTileCache = {
  version: number;
  tiles: Map<number, TileGeometry>;
  // The tile last asked: the choice asks for the same one several times in a row.
  lastKey: number;
  last: TileGeometry | null;
  // The eye's offset on the sphere, for the latitude and longitude it was found at; one more
  // each time they change.
  eyeLatitude: number;
  eyeLongitude: number;
  chiEye: number;
  lonEye: number;
  cosChiEye: number;
  sinChiEye: number;
  eyeStamp: number;
};
const TILE_CACHE_LIMIT = 16384;
const tileCaches = new WeakMap<Globe, GlobeTileCache>();

function tileCache(globe: Globe): GlobeTileCache {
  let cache = tileCaches.get(globe);
  if (!cache || cache.version !== globe.version) {
    cache = {
      version: globe.version,
      tiles: new Map(),
      lastKey: NaN,
      last: null,
      eyeLatitude: NaN,
      eyeLongitude: NaN,
      chiEye: 0,
      lonEye: 0,
      cosChiEye: 1,
      sinChiEye: 0,
      eyeStamp: 0,
    };
    tileCaches.set(globe, cache);
  }
  return cache;
}

function tileGeometry(
  globe: Globe,
  key: number,
  cache = tileCache(globe),
): TileGeometry {
  if (cache.lastKey === key) return cache.last!;
  let geometry = cache.tiles.get(key);
  if (!geometry) {
    const [west, north, span] = geoTileRegion(key);
    const chi0 = globe.sphereLatitude;
    globe.sphereOffset(north, west, offset);
    const chiNorth = chi0 + offset.x;
    const lonWest = offset.y;
    globe.sphereOffset(north - span, west + span, offset);
    const chiSouth = chi0 + offset.x;
    let lonEast = offset.y;
    if (lonEast <= lonWest) lonEast += 2 * Math.PI;
    if (cache.tiles.size >= TILE_CACHE_LIMIT) cache.tiles.clear();
    geometry = {
      chiNorth,
      lonWest,
      chiSouth,
      lonEast,
      cosNorth: Math.cos(chiNorth),
      sinNorth: Math.sin(chiNorth),
      cosSouth: Math.cos(chiSouth),
      sinSouth: Math.sin(chiSouth),
      width: NaN,
      box: null,
      low: NaN,
      high: NaN,
      nearestStamp: -1,
      nearestChi: 0,
      nearestLon: 0,
      nearX: 0,
      nearY: 0,
      nearZ: 0,
      upX: 0,
      upY: 0,
      upZ: 0,
    };
    cache.tiles.set(key, geometry);
  }
  cache.lastKey = key;
  cache.last = geometry;
  return geometry;
}

// A tile's width (`geoTileWidth`), kept with it.
function tileWidth(globe: Globe, key: number, cache: GlobeTileCache): number {
  const geometry = tileGeometry(globe, key, cache);
  if (Number.isNaN(geometry.width)) geometry.width = geoTileWidth(globe, key);
  return geometry.width;
}

// A tile's point nearest the eye at `eyeAt` (`geoTileNearest`), found once per eye and kept
// in its geometry with where it lies at the sea and up there.
function nearestOf(
  globe: Globe,
  key: number,
  eyeAt: { latitude: number; longitude: number },
  cache: GlobeTileCache,
): TileGeometry {
  const chi0 = globe.sphereLatitude;
  if (
    cache.eyeLatitude !== eyeAt.latitude ||
    cache.eyeLongitude !== eyeAt.longitude
  ) {
    globe.sphereOffset(eyeAt.latitude, eyeAt.longitude, offset);
    cache.eyeLatitude = eyeAt.latitude;
    cache.eyeLongitude = eyeAt.longitude;
    cache.chiEye = chi0 + offset.x;
    cache.lonEye = offset.y;
    cache.cosChiEye = Math.cos(cache.chiEye);
    cache.sinChiEye = Math.sin(cache.chiEye);
    cache.eyeStamp++;
  }
  const geometry = tileGeometry(globe, key, cache);
  if (geometry.nearestStamp === cache.eyeStamp) return geometry;
  const lonEye = cache.lonEye;
  const { chiNorth, lonWest, chiSouth, lonEast } = geometry;
  // East of the west side, and how far the tile spans.
  const along =
    (((lonEye - lonWest) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const width = lonEast - lonWest;
  let lon = lonEye;
  let apart = 0;
  if (along > width) {
    const pastEast = along - width;
    const toWest = 2 * Math.PI - along;
    lon = pastEast < toWest ? lonEast : lonWest;
    apart = Math.min(pastEast, toWest);
  }
  // Along a meridian `apart` from the eye's, cos χ cos χe cos Δ + sin χ sin χe is greatest
  // at one latitude; within the tile's, there or at a side (the first of them that is).
  const a = cache.cosChiEye * (apart === 0 ? 1 : Math.cos(apart));
  const b = cache.sinChiEye;
  const within = Math.min(Math.max(Math.atan2(b, a), chiSouth), chiNorth);
  let chi = within;
  let most =
    within === chiSouth
      ? a * geometry.cosSouth + b * geometry.sinSouth
      : within === chiNorth
        ? a * geometry.cosNorth + b * geometry.sinNorth
        : a * Math.cos(within) + b * Math.sin(within);
  const south = a * geometry.cosSouth + b * geometry.sinSouth;
  if (south > most) {
    most = south;
    chi = chiSouth;
  }
  if (a * geometry.cosNorth + b * geometry.sinNorth > most) chi = chiNorth;
  geometry.nearestStamp = cache.eyeStamp;
  geometry.nearestChi = chi;
  geometry.nearestLon = lon;
  globe.sphereAt(nearAt.set(chi - chi0, lon), 0, corner, upThere);
  geometry.nearX = corner.x;
  geometry.nearY = corner.y;
  geometry.nearZ = corner.z;
  geometry.upX = upThere.x;
  geometry.upY = upThere.y;
  geometry.upZ = upThere.z;
  return geometry;
}

/**
 * The point of a geographic tile nearest the eye over the globe, as an offset on the
 * conformal sphere from the disc's centre (`Globe.sphereOffset`). The tile is a rectangle
 * of latitude and longitude on that sphere too, so the point is exact there: on the eye's
 * meridian where the tile spans it, else on its nearer side's, at the latitude nearest the
 * eye along it — not where the eye's latitude is, which far east or west of the tile lies
 * tens of degrees off. The tile's corners, the eye's place, and the point itself are kept
 * while the globe and the eye hold.
 *
 * @group Tiles
 */
export function geoTileNearest(
  globe: Globe,
  key: number,
  eyeAt: { latitude: number; longitude: number },
  target: Vector2,
): Vector2 {
  const geometry = nearestOf(globe, key, eyeAt, tileCache(globe));
  return target.set(
    geometry.nearestChi - globe.sphereLatitude,
    geometry.nearestLon,
  );
}

/**
 * From `eye` to the nearest point of a geographic tile reaching from `low` to `high` over
 * the sea: its point nearest the eye over the globe (`geoTileNearest`), at the eye's
 * height clamped to the tile's.
 *
 * @group Tiles
 */
export function geoTileDistance(
  globe: Globe,
  key: number,
  eye: Vector3,
  eyeAt: { latitude: number; longitude: number },
  eyeHeight: number,
  low: number,
  high: number,
): number {
  return distanceOf(
    globe,
    key,
    eye,
    eyeAt,
    eyeHeight,
    low,
    high,
    tileCache(globe),
  );
}

// geoTileDistance, with the globe's cache: the nearest point at the sea raised along up there.
function distanceOf(
  globe: Globe,
  key: number,
  eye: Vector3,
  eyeAt: { latitude: number; longitude: number },
  eyeHeight: number,
  low: number,
  high: number,
  cache: GlobeTileCache,
): number {
  const height = Math.min(Math.max(eyeHeight, low), high);
  const g = nearestOf(globe, key, eyeAt, cache);
  const dx = g.nearX + g.upX * height - eye.x;
  const dy = g.nearY + g.upY * height - eye.y;
  const dz = g.nearZ + g.upZ * height - eye.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Whether a geographic tile reaching from `low` to `high` over the sea may be seen: some of
 * it in the frustum, and its nearest point to the eye (`geoTileNearest`) not past the
 * horizon from `eye` of the sphere `floor` over the sea — the lowest surface that hides
 * what lies past it: the sea where it is water (0), the deepest ground over a dry sea — as
 * far as ground `high` up shows over it. Bounded by points over it, more the larger it is,
 * and padded by the sphere's bulge between them.
 *
 * @group Tiles
 */
export function geoTileInView(
  globe: Globe,
  key: number,
  frustum: Frustum,
  eye: Vector3,
  eyeAt: { latitude: number; longitude: number },
  low: number,
  high: number,
  floor = 0,
): boolean {
  return inViewOf(
    globe,
    key,
    frustum,
    eye,
    eyeAt,
    low,
    high,
    floor,
    tileCache(globe),
  );
}

// geoTileInView, with the globe's cache.
function inViewOf(
  globe: Globe,
  key: number,
  frustum: Frustum,
  eye: Vector3,
  eyeAt: { latitude: number; longitude: number },
  low: number,
  high: number,
  floor: number,
  cache: GlobeTileCache,
): boolean {
  const centre = globe.centre;
  const base = globe.radius + floor;
  toEye.subVectors(eye, centre);
  const fromCentre = toEye.length();
  let geometry: TileGeometry;
  if (globe.enabled && fromCentre > base) {
    // Ground `top` over the floor is seen past its horizon as far as the angle from the
    // eye's foot at which its own horizon meets the eye's: acos(B / d) + acos(B / (B + top)).
    const top = Math.max(high, floor);
    geometry = nearestOf(globe, key, eyeAt, cache);
    corner.set(geometry.nearX, geometry.nearY, geometry.nearZ).sub(centre);
    const angle = corner.angleTo(toEye);
    if (
      angle >
      Math.acos(base / fromCentre) +
        Math.acos(base / (globe.radius + top)) +
        HORIZON_MARGIN
    )
      return false;
  } else geometry = tileGeometry(globe, key, cache);
  // Its box between these heights, kept while they and the globe hold.
  if (geometry.box && geometry.low === low && geometry.high === high)
    return frustum.intersectsBox(geometry.box);
  const [west, north, span] = geoTileRegion(key);
  const steps = span > 20 ? 6 : span > 2 ? 3 : 1;
  box.makeEmpty();
  for (let j = 0; j <= steps; j++) {
    for (let i = 0; i <= steps; i++) {
      const latitude = north - (span * j) / steps;
      const longitude = west + (span * i) / steps;
      box.expandByPoint(globe.geodetic(latitude, longitude, low, corner));
      // A flat tile (an overlay's) reaches no higher: its point there is the same one.
      if (high !== low)
        box.expandByPoint(globe.geodetic(latitude, longitude, high, corner));
    }
  }
  if (steps === 1)
    box.expandByPoint(
      globe.geodetic(north - span / 2, west + span / 2, high, corner),
    );
  // Between its points the sphere bulges out, most across a diagonal of their grid.
  const across = ((span / steps) * Math.SQRT2 * DEG) / 2;
  box.expandByScalar(
    (globe.radius + Math.max(high, 0)) * (1 - Math.cos(across)),
  );
  geometry.box = (geometry.box ?? new Box3()).copy(box);
  geometry.low = low;
  geometry.high = high;
  return frustum.intersectsBox(box);
}

// An angle on the sphere the horizon test leaves to spare: the disc's flat cap, and the
// ground drawn a hair off the sphere (about 600 m).
const HORIZON_MARGIN = 1e-4;
const box = new Box3();
const toEye = new Vector3();
const offset = new Vector2();
const nearAt = new Vector2();
const upThere = new Vector3();

/**
 * Where a geographic tile is drawn (the relief's `reliefTile` and `reliefTileChi`, an
 * overlay's `overlayTile` and `overlayTileChi`; see `geo-tile.glsl`): its west and east
 * edges' longitude and its north edge's, middle's and south edge's latitude on the
 * conformal sphere, from the disc's centre (`Globe.sphereOffset`), into `lon` and `chi`.
 *
 * @group Tiles
 */
export function geoTileOffsets(
  globe: Globe,
  key: number,
  lon: Float32Array,
  lonAt: number,
  chi: Float32Array,
  chiAt: number,
) {
  // geoTileRegion's, without the tuple: once a drawn tile, every frame.
  const span = GEO_TILE_ROOT_SPAN / 2 ** tileDepth(key);
  const west = -180 + tileColumn(key) * span;
  const north = 90 - tileRow(key) * span;
  const mid = north - span / 2;
  globe.sphereOffset(north, west, offset);
  const chiNorth = offset.x;
  const lonWest = offset.y;
  globe.sphereOffset(mid, west + span, offset);
  const chiMid = offset.x;
  // Across the meridian opposite the field the longitude wraps: the east edge lies past π.
  let lonEast = offset.y;
  if (lonEast <= lonWest) lonEast += 2 * Math.PI;
  globe.sphereOffset(north - span, west, offset);
  lon[lonAt] = lonWest;
  lon[lonAt + 1] = lonEast;
  chi[chiAt] = chiNorth;
  chi[chiAt + 1] = chiMid;
  chi[chiAt + 2] = offset.x;
}

/**
 * Where a point of world X/Z on the level plane lies, in latitude and longitude.
 *
 * @group Tiles
 */
export function geoAt(
  globe: Globe,
  x: number,
  z: number,
  target = { latitude: 0, longitude: 0 },
) {
  globe.place(x, z, 0, at);
  return globe.geographic(at, target);
}

/**
 * Where the camera is, for choosing geographic tiles on a globe ({@link geoTileLayout}).
 *
 * @group Tiles
 */
export type GeoTileView = {
  globe: Globe;
  /** the camera's position in the world */
  eye: Vector3;
  /** where it is over the Earth (`globe.geographic`) */
  eyeAt: { latitude: number; longitude: number };
  /** its height over the globe's sea (`globe.altitude`) */
  altitude: number;
  /** the frustum, from the camera's projection and its inverse world matrix */
  frustum: Frustum;
  /** tiles wholly farther than this are left out */
  seen: number;
  /** the sea's level: the world Y heights are measured from (usually `globe.level`) */
  level: number;
  /** the lowest surface that hides what lies past its horizon, metres over the sea: 0 (the default) where the sea is water, the deepest ground over a dry one (see `geoTileInView`) */
  floor?: number;
};

/**
 * How geographic tiles lie on a globe, for `selectQuadtreeTiles` (`layout`): each tile's
 * square in `geoTileSquare`'s coordinates, its distance from the eye, whether it may be
 * seen, and its width. Heights given to it (`minY`, `maxY`) are the world's: `level` is
 * taken off. `view` is read on each call, so it may be updated in place between frames.
 *
 * @group Tiles
 */
export function geoTileLayout(view: GeoTileView): QuadtreeLayout {
  // Each tile's distance from its nearest point, kept per eye with the tile's geometry
  // (`nearestOf`): a few multiplications a call, no map of distances to fill each choice.
  const distance = (key: number, minY: number, maxY: number) =>
    distanceOf(
      view.globe,
      key,
      view.eye,
      view.eyeAt,
      view.altitude,
      minY - view.level,
      maxY - view.level,
      tileCache(view.globe),
    );
  return {
    roots: GEO_TILE_ROOTS,
    square: geoTileSquare,
    squareInto: geoTileSquareInto,
    distance,
    shows: (key, minY, maxY) => {
      const globe = view.globe;
      const cache = tileCache(globe);
      return (
        distanceOf(
          globe,
          key,
          view.eye,
          view.eyeAt,
          view.altitude,
          minY - view.level,
          maxY - view.level,
          cache,
        ) <= view.seen &&
        inViewOf(
          globe,
          key,
          view.frustum,
          view.eye,
          view.eyeAt,
          // A little lower, for the ground drawn a hair off the sphere.
          minY - view.level - tileWidth(globe, key, cache) * 0.01,
          maxY - view.level,
          view.floor ?? 0,
          cache,
        )
      );
    },
    reaches: (key, minY, maxY) => distance(key, minY, maxY) <= view.seen,
    width: key => tileWidth(view.globe, key, tileCache(view.globe)),
  };
}
