import type { MapView } from '../projection/map-view';
import { GEO_TILE_ROOT_SPAN } from '../tiles/geo-tile-keys';
import type { Vec2 } from '../types/common';
import type { Rect2 } from '../utils/clip-2d';
import type { MapPathSink } from './map-draw';

// ⚠️ Free of three.js: a map's polygons, lines and points on a 2D canvas, drawn as the scene's
// vector layers draw them per pixel (geo-vector-sample.glsl): the same styles, resolved to CSS.

const METRES_PER_DEGREE = (6371008.8 * Math.PI) / 180;
// The most lines or rows of dots a pattern draws over a polygon: past it, it is left out.
const MAX_PATTERN_LINES = 2048;
// A dot of a pattern: a dash this long, its round caps making it round.
const DOT = 0.01;
const NO_DASH: number[] = [];
// Set and handed to `setLineDash`, which copies it.
const DASH = [0, 0];

/**
 * A polygon's fill pattern on a map, resolved: lines across it, lines both ways, or dots.
 *
 * @group Layers
 */
export type MapPatternPaint = {
  kind: 'hatch' | 'crosshatch' | 'dots';
  color: string;
  opacity: number;
  /** the lines' direction in 45° steps anticlockwise from east, 0 to 3; dots: odd turns their grid */
  angle: number;
  /** pixels between lines or dots, kept within a factor of two as the map zooms */
  spacing: number;
  /** the lines' width, or the dots' diameter, pixels */
  width: number;
};

/**
 * How a polygon is painted on a map, in CSS colours and pixels: a `GeoPolygonStyle` resolved.
 *
 * @group Layers
 */
export type MapPolygonPaint = {
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeOpacity: number;
  /** pixels */
  strokeWidth: number;
  strokeAlign: 'inside' | 'center' | 'outside';
  /** over the fill; null for none */
  pattern: MapPatternPaint | null;
};

/**
 * How a line is painted on a map, in CSS colours and pixels: a `GeoLineStyle` resolved.
 *
 * @group Layers
 */
export type MapLinePaint = {
  color: string;
  opacity: number;
  /** pixels */
  width: number;
  casing: string;
  casingOpacity: number;
  /** pixels either side of the line; 0 for none */
  casingWidth: number;
  /** dashes and gaps, pixels, kept within a factor of two as the map zooms; null for solid */
  dash: readonly [number, number] | null;
  cap: CanvasLineCap;
};

/**
 * A point's shape on a map (`GeoPointShape`).
 *
 * @group Layers
 */
export type MapPointShape =
  | 'circle'
  | 'square'
  | 'diamond'
  | 'triangle'
  | 'cross';

/**
 * How a point is painted on a map, in CSS colours and pixels: a `GeoPointStyle` resolved.
 *
 * @group Layers
 */
export type MapPointPaint = {
  shape: MapPointShape;
  color: string;
  opacity: number;
  /** from its middle to its edge, pixels */
  size: number;
  outline: string;
  outlineOpacity: number;
  /** pixels, outside `size` */
  outlineWidth: number;
  /** radians clockwise on the screen */
  rotation: number;
};

/**
 * Where a shape is traced: a canvas's 2D context, or a `Path2D`.
 *
 * @group Layers
 */
export type MapShapeSink = MapPathSink & Pick<CanvasPath, 'arc'>;

// A run's kind (`MapPixelPaths.runs`, its third value).
const LINE = 0;
const RING = 1;
const POINTS = 2;
// Degrees a point on the map's edge is moved in from it, so the projection places it on its side.
const EDGE_IN = 1e-9;
// The most degrees between the points of an edge a cut makes (along the map's edge, a pole).
const CUT_STEP = 0.5;

// `degrees` within half a turn of 0: (-180, 180].
const halfTurn = (degrees: number) =>
  degrees - 360 * Math.ceil((degrees - 180) / 360);

/**
 * A map layer's paths in pixels, cut to the map, kept flat from one drawing to the next and
 * reused: what it fills and strokes, drawn again in passes (fills, outlines, lines), and what the
 * pointer is tested against. Runs of points, each a ring, a line's run in view, or the points of
 * a feature; a feature's runs are those added for it, one after another. Its arrays grow and are
 * never made again while they suffice: a drawing allocates nothing but what a projection's
 * plane does (`MapPlane.fromLonLat`).
 *
 * In a projection of the whole world, a ring or a line across the map's edge — the antimeridian
 * of the longitude the view places its points about (`MapPlane.near`, else its meridian) — is cut
 * there, each part on its side: a line in a run each side, a ring closed along the edge (a ring
 * round a pole, over it), its cut marked (`edges`) so it is filled but not outlined.
 *
 * @group Layers
 */
export class MapPixelPaths {
  /** the points' x and y, in pairs */
  xy = new Float64Array(4096);
  /**
   * per point: 1 where the edge from it to the next (a ring's last to its first) lies along a
   * cut — the map's edge, or a pole, where a feature across it is cut — rather than being the
   * feature's own: filled, but not outlined (`trace`'s `outline`) nor hit as an outline
   */
  edges = new Uint8Array(2048);
  /** per run: its first point, its points, and its kind (0 a line, 1 a ring, 2 points) */
  runs = new Int32Array(768);
  /** per run: how far along its line, in pixels, its first point lies (for dashes) */
  along = new Float64Array(256);
  /** points kept */
  points = 0;
  /** runs kept */
  count = 0;

  // A path in pixels before it is cut to the map, and its edges' marks.
  private staged = new Float64Array(1024);
  private stagedEdges = new Uint8Array(512);
  // A path in longitude (unwrapped about `centre`, from `west` to `east`) and latitude, and its
  // marks; and the part of it on one side of the map's edge.
  private geo = new Float64Array(1024);
  private geoEdges = new Uint8Array(512);
  private part = new Float64Array(1024);
  private partEdges = new Uint8Array(512);
  private centre = 0;
  private west = 0;
  private east = 0;
  // The two halves of a ring's cut, and their marks.
  private halves = [new Float64Array(1024), new Float64Array(1024)];
  private halfEdges = [new Uint8Array(512), new Uint8Array(512)];
  private open = -1;

  clear() {
    this.points = 0;
    this.count = 0;
    this.open = -1;
  }

  /** A ring of the Earth (`lonLat`, and its scene X/Z `xz`), cut to `clip`. */
  addRing(
    view: MapView,
    lonLat: readonly Vec2[],
    xz: readonly Vec2[],
    clip: Rect2,
  ) {
    const n = this.unwrap(view, lonLat, true);
    if (n < 0) {
      this.ringToMap(this.stage(view, lonLat, xz), clip);
      return;
    }
    // Across the map's edge: the part on each turn of the Earth it spans, moved onto the map.
    const c = this.centre;
    const first = Math.ceil((this.west - c - 180) / 360);
    const last = Math.floor((this.east - c + 180) / 360);
    for (let turn = first; turn <= last; turn++) {
      const west = c - 180 + 360 * turn;
      let m = this.clipHalf(this.geo, this.geoEdges, n, 0, west, true, 0, 1);
      if (m < 3) continue;
      m = this.clipHalf(
        this.halves[0],
        this.halfEdges[0],
        m,
        0,
        west + 360,
        false,
        1,
        1,
      );
      if (m < 3) continue;
      const k = this.toSide(this.halves[1], this.halfEdges[1], m, 360 * turn);
      if (k >= 3) this.ringToMap(this.stageGeo(view, k), clip);
    }
  }

  /** A line of the Earth, cut to `clip`: a run for each part of it in view. */
  addLine(
    view: MapView,
    lonLat: readonly Vec2[],
    xz: readonly Vec2[],
    clip: Rect2,
  ) {
    const n = this.unwrap(view, lonLat, false);
    if (n < 0) {
      this.lineToMap(this.stage(view, lonLat, xz), clip, 0);
      return;
    }
    // Across the map's edge: a run each side, ending and starting where it crosses, its dashes
    // going on.
    const c = this.centre;
    const geo = this.geo;
    let turn = Math.ceil((geo[0] - c - 180) / 360);
    let k = this.partPoint(0, geo[0] - 360 * turn, geo[1]);
    let along = 0;
    for (let i = 1; i < n; i++) {
      const u = geo[2 * i];
      const lat = geo[2 * i + 1];
      const next = Math.ceil((u - c - 180) / 360);
      if (next !== turn) {
        const pu = geo[2 * i - 2];
        const plat = geo[2 * i - 1];
        const edge = c + 180 + 360 * Math.min(turn, next);
        const at = plat + ((lat - plat) * (edge - pu)) / (u - pu);
        k = this.partPoint(k, edge - 360 * turn, at);
        along += this.lineToMap(this.stageGeo(view, k), clip, along);
        k = this.partPoint(0, edge - 360 * next, at);
        turn = next;
      }
      k = this.partPoint(k, u - 360 * turn, lat);
    }
    this.lineToMap(this.stageGeo(view, k), clip, along);
  }

  /** Begin a feature's points: add them (`addPoint`), then `endPoints`. */
  beginPoints() {
    this.begin(POINTS, 0);
  }

  /** A point of the Earth, kept if it lies within `pad` pixels of the map. */
  addPoint(view: MapView, lonLat: Vec2, xz: Vec2, pad: number) {
    const [x, y] = this.pixel(view, lonLat, xz);
    if (
      x < -pad ||
      y < -pad ||
      x > view.size[0] + pad ||
      y > view.size[1] + pad
    )
      return;
    this.push(x, y);
  }

  endPoints() {
    this.end(1);
  }

  /**
   * Trace runs `first` to `first + count` (points aside) on `sink`; with `outline`, the rings'
   * edges along a cut (`edges`) left out, for their outlines.
   */
  trace(sink: MapPathSink, first: number, count: number, outline = false) {
    const { runs, xy, edges } = this;
    for (let r = first; r < first + count; r++) {
      const kind = runs[3 * r + 2];
      if (kind === POINTS) continue;
      const start = runs[3 * r];
      const n = runs[3 * r + 1];
      sink.moveTo(xy[2 * start], xy[2 * start + 1]);
      if (kind === LINE || !outline) {
        for (let k = start + 1; k < start + n; k++)
          sink.lineTo(xy[2 * k], xy[2 * k + 1]);
        if (kind === RING) sink.closePath();
        continue;
      }
      let cut = false;
      for (let e = 0; e < n; e++) {
        const b = e + 1 < n ? start + e + 1 : start;
        if (edges[start + e]) {
          cut = true;
          sink.moveTo(xy[2 * b], xy[2 * b + 1]);
        } else if (e + 1 < n || cut) sink.lineTo(xy[2 * b], xy[2 * b + 1]);
        else sink.closePath();
      }
    }
  }

  /** Whether a ring of runs `first` to `first + count` has an edge along a cut (`edges`). */
  hasCuts(first: number, count: number): boolean {
    const { runs, edges } = this;
    for (let r = first; r < first + count; r++) {
      if (runs[3 * r + 2] !== RING) continue;
      const start = runs[3 * r];
      for (let k = start; k < start + runs[3 * r + 1]; k++)
        if (edges[k]) return true;
    }
    return false;
  }

  /**
   * The least distance, in pixels, from `x`, `y` to the edges of runs `first` to `first + count`
   * (a ring's closing edge too; with `skipCuts`, none along a cut); points aside. Infinity for
   * none.
   */
  distanceTo(
    first: number,
    count: number,
    x: number,
    y: number,
    skipCuts = false,
  ): number {
    const { runs, xy, edges } = this;
    let least2 = Infinity;
    for (let r = first; r < first + count; r++) {
      const kind = runs[3 * r + 2];
      if (kind === POINTS) continue;
      const start = runs[3 * r];
      const n = runs[3 * r + 1];
      const edgeCount = kind === RING ? n : n - 1;
      for (let e = 0; e < edgeCount; e++) {
        const a = start + e;
        if (skipCuts && edges[a]) continue;
        const b = start + ((e + 1) % n);
        const ax = xy[2 * a];
        const ay = xy[2 * a + 1];
        const dx = xy[2 * b] - ax;
        const dy = xy[2 * b + 1] - ay;
        const length2 = dx * dx + dy * dy;
        const t =
          length2 > 0
            ? Math.min(
                Math.max(((x - ax) * dx + (y - ay) * dy) / length2, 0),
                1,
              )
            : 0;
        const ex = ax + t * dx - x;
        const ey = ay + t * dy - y;
        const d2 = ex * ex + ey * ey;
        if (d2 < least2) least2 = d2;
      }
    }
    return Math.sqrt(least2);
  }

  /** Whether `x`, `y` lies inside the rings of runs `first` to `first + count`, by the even-odd rule. */
  contains(first: number, count: number, x: number, y: number): boolean {
    const { runs, xy } = this;
    let inside = false;
    for (let r = first; r < first + count; r++) {
      if (runs[3 * r + 2] !== RING) continue;
      const start = runs[3 * r];
      const n = runs[3 * r + 1];
      for (let e = 0, p = n - 1; e < n; p = e++) {
        const ay = xy[2 * (start + e) + 1];
        const by = xy[2 * (start + p) + 1];
        if (ay > y === by > y) continue;
        const ax = xy[2 * (start + e)];
        const bx = xy[2 * (start + p)];
        if (x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
      }
    }
    return inside;
  }

  /** The box round runs `first` to `first + count`, `[minX, minY, maxX, maxY]`, into `out`. */
  boundsInto(first: number, count: number, out: Rect2): Rect2 {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const { runs, xy } = this;
    for (let r = first; r < first + count; r++) {
      const start = runs[3 * r];
      const end = start + runs[3 * r + 1];
      for (let k = start; k < end; k++) {
        const x = xy[2 * k];
        const y = xy[2 * k + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    out[0] = x0;
    out[1] = y0;
    out[2] = x1;
    out[3] = y1;
    return out;
  }

  // A point of the Earth in pixels: by its scene X/Z in the scene's map (a turn and a scale),
  // through the projection's plane in a projected view.
  private pixel(view: MapView, lonLat: Vec2, xz: Vec2): Vec2 {
    const projected = view.projected;
    let u = xz[0];
    let v = xz[1];
    if (projected) [u, v] = projected.plane.fromLonLat(lonLat[0], lonLat[1]);
    return this.toPixel(view, u, v, PIXEL);
  }

  private toPixel(view: MapView, u: number, v: number, out: Vec2): Vec2 {
    const projected = view.projected;
    const centre = projected?.center ?? view.center;
    const step = view.metresPerPixel * (projected?.scale ?? 1);
    const dx = u - centre[0];
    const dz = v - centre[1];
    const [ux, uz] = view.up;
    out[0] = view.size[0] / 2 + (-dx * uz + dz * ux) / step;
    out[1] = view.size[1] / 2 - (dx * ux + dz * uz) / step;
    return out;
  }

  // In a projection, `lonLat`'s longitudes unwrapped about where the view places them, each step
  // the short way round, into `geo`: its points, or -1 where it lies within the map's edges (and
  // in the scene's map, which has none). A ring round a pole is closed over the pole on its side
  // (by its mean latitude), along cuts.
  private unwrap(
    view: MapView,
    lonLat: readonly Vec2[],
    closed: boolean,
  ): number {
    const plane = view.projected?.plane;
    const n = lonLat.length;
    if (!plane || n === 0) return -1;
    const c = plane.near ?? plane.meridian;
    if (this.geoEdges.length < n + 3) {
      this.geo = new Float64Array(2 * n + 512);
      this.geoEdges = new Uint8Array(n + 256);
    }
    const { geo, geoEdges } = this;
    let u = c + halfTurn(lonLat[0][0] - c);
    let west = u;
    let east = u;
    let latitudes = 0;
    for (let k = 0; k < n; k++) {
      const lonLatK = lonLat[k];
      if (k > 0) u += halfTurn(lonLatK[0] - lonLat[k - 1][0]);
      geo[2 * k] = u;
      geo[2 * k + 1] = lonLatK[1];
      geoEdges[k] = 0;
      if (u < west) west = u;
      if (u > east) east = u;
      latitudes += lonLatK[1];
    }
    let m = n;
    if (closed) {
      const end = u + halfTurn(lonLat[0][0] - lonLat[n - 1][0]);
      if (Math.abs(end - geo[0]) > 180) {
        const pole = latitudes < 0 ? -90 : 90;
        if (end !== u || lonLat[0][1] !== lonLat[n - 1][1]) {
          geo[2 * m] = end;
          geo[2 * m + 1] = lonLat[0][1];
          geoEdges[m++] = 1;
        } else geoEdges[m - 1] = 1;
        geo[2 * m] = end;
        geo[2 * m + 1] = pole;
        geoEdges[m++] = 1;
        geo[2 * m] = geo[0];
        geo[2 * m + 1] = pole;
        geoEdges[m++] = 1;
        if (end < west) west = end;
        if (end > east) east = end;
      }
    }
    if (west > c - 180 + EDGE_IN && east < c + 180 - EDGE_IN) return -1;
    this.centre = c;
    this.west = west;
    this.east = east;
    return m;
  }

  // A ring's part on a turn of the Earth (`geo` clipped to it, in `src`) moved onto the map,
  // into `part`: `shift` degrees west, its points on the edge moved in from it, and each long
  // edge along a cut given points every CUT_STEP degrees, so it follows a curved edge. 0 for a
  // part with no width: one that only touches the turn's edge.
  private toSide(
    src: Float64Array,
    srcEdges: Uint8Array,
    n: number,
    shift: number,
  ): number {
    const west = this.centre - 180 + EDGE_IN;
    const east = this.centre + 180 - EDGE_IN;
    const onMap = (u: number) => Math.min(Math.max(u - shift, west), east);
    let k = 0;
    let least = Infinity;
    let most = -Infinity;
    for (let i = 0; i < n; i++) {
      const u = onMap(src[2 * i]);
      const lat = src[2 * i + 1];
      if (u < least) least = u;
      if (u > most) most = u;
      const cut = srcEdges[i];
      const j = i + 1 < n ? i + 1 : 0;
      const du = onMap(src[2 * j]) - u;
      const dLat = src[2 * j + 1] - lat;
      const steps = cut
        ? Math.max(
            Math.ceil(Math.max(Math.abs(du), Math.abs(dLat)) / CUT_STEP),
            1,
          )
        : 1;
      for (let s = 0; s < steps; s++)
        k = this.partPoint(
          k,
          u + (du * s) / steps,
          lat + (dLat * s) / steps,
          cut,
        );
    }
    return most - least > 1e-7 ? k : 0;
  }

  // A point of a part on the map (its longitude kept within the map's edges), at `k`: k + 1.
  private partPoint(k: number, u: number, lat: number, cut = 0): number {
    if (this.partEdges.length < k + 1) {
      const part = new Float64Array(2 * this.part.length);
      part.set(this.part);
      this.part = part;
      const edges = new Uint8Array(2 * this.partEdges.length);
      edges.set(this.partEdges);
      this.partEdges = edges;
    }
    const c = this.centre;
    this.part[2 * k] = Math.min(
      Math.max(u, c - 180 + EDGE_IN),
      c + 180 - EDGE_IN,
    );
    this.part[2 * k + 1] = lat;
    this.partEdges[k] = cut;
    return k + 1;
  }

  // A path in pixels, staged: a vertex closer than a pixel to the last one kept dropped, the
  // last always kept (as `mapViewGeoLine`); the points staged.
  private stage(
    view: MapView,
    lonLat: readonly Vec2[],
    xz: readonly Vec2[],
  ): number {
    const n = lonLat.length;
    this.reserveStaged(n);
    const out = this.staged;
    const outEdges = this.stagedEdges;
    const projected = view.projected;
    const degreesPerPixel =
      (view.metresPerPixel / 111195) * (projected ? 0.5 : 1);
    const metresPerPixel2 = view.metresPerPixel * view.metresPerPixel;
    let lastLon = Infinity;
    let lastLat = Infinity;
    let lastX = Infinity;
    let lastZ = Infinity;
    let kept = 0;
    for (let k = 0; k < n; k++) {
      const [lon, lat] = lonLat[k];
      const [x, z] = xz[k];
      if (k < n - 1 && kept > 0) {
        if (projected) {
          const cosLat = Math.cos((lat * Math.PI) / 180);
          if (
            Math.abs(lat - lastLat) < degreesPerPixel &&
            Math.abs(lon - lastLon) * cosLat < degreesPerPixel
          )
            continue;
        } else if ((x - lastX) ** 2 + (z - lastZ) ** 2 < metresPerPixel2)
          continue;
      }
      const [px, py] = this.pixel(view, lonLat[k], xz[k]);
      out[2 * kept] = px;
      out[2 * kept + 1] = py;
      outEdges[kept] = 0;
      kept++;
      lastLon = lon;
      lastLat = lat;
      lastX = x;
      lastZ = z;
    }
    return kept;
  }

  // `part`'s first `n` points in pixels, staged as `stage` does, an edge made of edges dropped
  // marked as a cut only where all of them are.
  private stageGeo(view: MapView, n: number): number {
    this.reserveStaged(n);
    const { part, partEdges } = this;
    const out = this.staged;
    const outEdges = this.stagedEdges;
    const plane = view.projected!.plane;
    const degreesPerPixel = (view.metresPerPixel / 111195) * 0.5;
    let lastLon = Infinity;
    let lastLat = Infinity;
    let kept = 0;
    for (let k = 0; k < n; k++) {
      const lon = part[2 * k];
      const lat = part[2 * k + 1];
      if (k < n - 1 && kept > 0) {
        const cosLat = Math.cos((lat * Math.PI) / 180);
        if (
          Math.abs(lat - lastLat) < degreesPerPixel &&
          Math.abs(lon - lastLon) * cosLat < degreesPerPixel
        ) {
          outEdges[kept - 1] &= partEdges[k];
          continue;
        }
      }
      const [u, v] = plane.fromLonLat(lon, lat);
      this.toPixel(view, u, v, PIXEL);
      out[2 * kept] = PIXEL[0];
      out[2 * kept + 1] = PIXEL[1];
      outEdges[kept] = partEdges[k];
      kept++;
      lastLon = lon;
      lastLat = lat;
    }
    return kept;
  }

  private reserveStaged(n: number) {
    if (this.stagedEdges.length >= n) return;
    this.staged = new Float64Array(2 * n + 512);
    this.stagedEdges = new Uint8Array(n + 256);
  }

  // The staged ring cut to `clip` (Sutherland–Hodgman, side by side), kept.
  private ringToMap(n: number, clip: Rect2) {
    if (n < 3) return;
    if (this.within(this.staged, n, clip)) {
      this.copyRun(this.staged, this.stagedEdges, n, RING, 0);
      return;
    }
    let from = this.staged;
    let fromEdges = this.stagedEdges;
    let m = n;
    for (let side = 0, into = 0; side < 4 && m >= 3; side++, into = 1 - into) {
      const bound = clip[side === 0 ? 0 : side === 1 ? 2 : side === 2 ? 1 : 3];
      m = this.clipHalf(
        from,
        fromEdges,
        m,
        side >> 1,
        bound,
        side % 2 === 0,
        into,
        0,
      );
      from = this.halves[into];
      fromEdges = this.halfEdges[into];
    }
    if (m >= 3) this.copyRun(from, fromEdges, m, RING, 0);
  }

  // A ring (`src`, `n` points) cut to one side of `bound` on `axis` (x or y; at or over it if
  // `above`), into half `into`: its points. Its edges keep their marks; one the cut makes, along
  // the bound, is marked `mark`.
  private clipHalf(
    src: Float64Array,
    srcEdges: Uint8Array,
    n: number,
    axis: number,
    bound: number,
    above: boolean,
    into: number,
    mark: number,
  ): number {
    const room = 2 * n + 2;
    if (this.halfEdges[into].length < room) {
      this.halves[into] = new Float64Array(2 * room + 512);
      this.halfEdges[into] = new Uint8Array(room + 256);
    }
    const out = this.halves[into];
    const outEdges = this.halfEdges[into];
    let m = 0;
    let p = n - 1;
    let pv = src[2 * p + axis];
    let pIn = above ? pv >= bound : pv <= bound;
    for (let i = 0; i < n; i++) {
      const v = src[2 * i + axis];
      const hereIn = above ? v >= bound : v <= bound;
      if (hereIn !== pIn) {
        const t = (bound - pv) / (v - pv);
        out[2 * m] = src[2 * p] + (src[2 * i] - src[2 * p]) * t;
        out[2 * m + 1] = src[2 * p + 1] + (src[2 * i + 1] - src[2 * p + 1]) * t;
        out[2 * m + axis] = bound;
        // Leaving, on along the bound to where it comes back; coming in, on along its edge.
        outEdges[m++] = pIn ? mark : srcEdges[p];
      }
      if (hereIn) {
        out[2 * m] = src[2 * i];
        out[2 * m + 1] = src[2 * i + 1];
        outEdges[m++] = srcEdges[i];
      }
      p = i;
      pv = v;
      pIn = hereIn;
    }
    return m;
  }

  // The staged line cut to `clip` (Liang–Barsky, segment by segment, a run kept open while the
  // line stays in), its runs `along0` pixels on along it: its length staged, in pixels.
  private lineToMap(n: number, clip: Rect2, along0: number): number {
    if (n < 2) return 0;
    const xy = this.staged;
    if (this.within(xy, n, clip)) {
      this.copyRun(xy, this.stagedEdges, n, LINE, along0);
      let length = 0;
      for (let i = 0; i + 1 < n; i++)
        length += Math.hypot(
          xy[2 * i + 2] - xy[2 * i],
          xy[2 * i + 3] - xy[2 * i + 1],
        );
      return length;
    }
    let along = along0;
    let open = false;
    for (let i = 0; i + 1 < n; i++) {
      const ax = xy[2 * i];
      const ay = xy[2 * i + 1];
      const dx = xy[2 * i + 2] - ax;
      const dy = xy[2 * i + 3] - ay;
      const length = Math.sqrt(dx * dx + dy * dy);
      let t0 = 0;
      let t1 = 1;
      let inside = true;
      for (let side = 0; side < 4 && inside; side++) {
        const p = side === 0 ? -dx : side === 1 ? dx : side === 2 ? -dy : dy;
        const q =
          side === 0
            ? ax - clip[0]
            : side === 1
              ? clip[2] - ax
              : side === 2
                ? ay - clip[1]
                : clip[3] - ay;
        if (p === 0) {
          if (q < 0) inside = false;
          continue;
        }
        const t = q / p;
        if (p < 0) {
          if (t > t1) inside = false;
          else if (t > t0) t0 = t;
        } else if (t < t0) inside = false;
        else if (t < t1) t1 = t;
      }
      if (!inside) {
        if (open) this.end(2);
        open = false;
        along += length;
        continue;
      }
      if (!open || t0 > 0) {
        if (open) this.end(2);
        this.begin(LINE, along + t0 * length);
        this.push(ax + dx * t0, ay + dy * t0);
        open = true;
      }
      this.push(ax + dx * t1, ay + dy * t1);
      if (t1 < 1) {
        this.end(2);
        open = false;
      }
      along += length;
    }
    if (open) this.end(2);
    return along - along0;
  }

  private within(xy: Float64Array, n: number, clip: Rect2) {
    for (let k = 0; k < n; k++) {
      const x = xy[2 * k];
      const y = xy[2 * k + 1];
      if (x < clip[0] || x > clip[2] || y < clip[1] || y > clip[3])
        return false;
    }
    return true;
  }

  private copyRun(
    xy: Float64Array,
    edges: Uint8Array,
    n: number,
    kind: number,
    along: number,
  ) {
    this.begin(kind, along);
    this.reserve(n);
    this.xy.set(xy.subarray(0, 2 * n), 2 * this.points);
    this.edges.set(edges.subarray(0, n), this.points);
    this.points += n;
    this.end(kind === RING ? 3 : 2);
  }

  private begin(kind: number, along: number) {
    if (3 * this.count + 3 > this.runs.length) {
      const runs = new Int32Array(2 * this.runs.length);
      runs.set(this.runs);
      this.runs = runs;
    }
    if (this.count + 1 > this.along.length) {
      const next = new Float64Array(2 * this.along.length);
      next.set(this.along);
      this.along = next;
    }
    const r = this.count;
    this.runs[3 * r] = this.points;
    this.runs[3 * r + 1] = 0;
    this.runs[3 * r + 2] = kind;
    this.along[r] = along;
    this.open = r;
  }

  private push(x: number, y: number) {
    this.reserve(1);
    this.xy[2 * this.points] = x;
    this.xy[2 * this.points + 1] = y;
    this.edges[this.points] = 0;
    this.points++;
  }

  private reserve(n: number) {
    if (this.points + n <= this.edges.length) return;
    const size = Math.max(2 * this.edges.length, this.points + n);
    const xy = new Float64Array(2 * size);
    xy.set(this.xy.subarray(0, 2 * this.points));
    this.xy = xy;
    const edges = new Uint8Array(size);
    edges.set(this.edges.subarray(0, this.points));
    this.edges = edges;
  }

  // The open run ended: kept with at least `least` points, else its points let go.
  private end(least: number) {
    const r = this.open;
    if (r < 0) return;
    this.open = -1;
    const start = this.runs[3 * r];
    const n = this.points - start;
    if (n < least) {
      this.points = start;
      return;
    }
    this.runs[3 * r + 1] = n;
    this.count = r + 1;
  }
}

const PIXEL: Vec2 = [0, 0];
// Pixels from a map's origin to a rectangle round every path drawn on it, far out of sight.
const MAP_FAR = 1e5;

/**
 * Stroke the path traced on `ctx` as a polygon's outline: `width` pixels astride its edge, or
 * within it or round it (by the even-odd rule), drawn twice as wide and the other half clipped
 * away; outside, a rectangle far out of sight added to the path to clip by.
 *
 * @group Layers
 */
export function strokeMapOutline(
  ctx: CanvasRenderingContext2D,
  color: string,
  opacity: number,
  width: number,
  align: 'inside' | 'center' | 'outside',
  dash: readonly number[] = NO_DASH,
) {
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash(dash as number[]);
  if (align === 'center') {
    ctx.lineWidth = width;
    ctx.stroke();
    return;
  }
  ctx.save();
  if (align === 'outside')
    ctx.rect(-MAP_FAR, -MAP_FAR, 2 * MAP_FAR, 2 * MAP_FAR);
  ctx.clip('evenodd');
  ctx.lineWidth = 2 * width;
  ctx.stroke();
  ctx.restore();
}

/**
 * Outline the rings of runs `first` to `first + count` of `paths` as {@link strokeMapOutline}
 * does, their edges along a cut (`MapPixelPaths.edges`: the map's edge, where a polygon across
 * it is cut in two) left out; an outline within or round them still clipped by the rings whole.
 *
 * @group Layers
 */
export function strokeMapRings(
  ctx: CanvasRenderingContext2D,
  paths: MapPixelPaths,
  first: number,
  count: number,
  color: string,
  opacity: number,
  width: number,
  align: 'inside' | 'center' | 'outside',
) {
  const cuts = paths.hasCuts(first, count);
  ctx.beginPath();
  paths.trace(ctx, first, count, cuts && align === 'center');
  if (!cuts || align === 'center') {
    strokeMapOutline(ctx, color, opacity, width, align);
    return;
  }
  ctx.save();
  if (align === 'outside')
    ctx.rect(-MAP_FAR, -MAP_FAR, 2 * MAP_FAR, 2 * MAP_FAR);
  ctx.clip('evenodd');
  ctx.beginPath();
  paths.trace(ctx, first, count, true);
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash(NO_DASH);
  ctx.lineWidth = 2 * width;
  ctx.stroke();
  ctx.restore();
}

/**
 * A pattern's period on the map at a scale, as the scene's patterns and dashes take it: the
 * largest power of two of the map's units no longer than `pixels` at `perPixel` units a pixel, so
 * it stays put as the map moves, and how far it is to the next one up (0 to 1). Draw every other
 * period's lines whole and fade those between out by it: the lines drawn then lie `pixels` to
 * twice it apart, those between coming in as the map zooms in.
 *
 * @returns the period, in the map's units, and the fade, into `out`
 *
 * @group Layers
 */
export function mapPatternPeriodInto(
  pixels: number,
  perPixel: number,
  out: Vec2,
): Vec2 {
  const level = Math.log2(Math.max(pixels * perPixel, 1e-30));
  const floor = Math.floor(level);
  out[0] = 2 ** floor;
  out[1] = level - floor;
  return out;
}

// A hatch's normal, east and north, by its angle: north for lines along east, and so on round.
const NORMALS: readonly Vec2[] = [
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];
const PERIOD: Vec2 = [0, 0];

/**
 * Paint `pattern` over the region clipped on `ctx`, in the box `[x0, y0, x1, y1]` (pixels), laid
 * on the map from `origin`, the pixel of a point of the Earth the pattern is laid from (a node of
 * its lattice: the scene's origin, say), in the view's plane's east and north (the scene's X and
 * -Z in its own map) — so it stays put as the map pans: exactly in the scene's map and Web
 * Mercator, about `origin` in another projection — its spacing a power of two of the map's units
 * within a factor of two of `pattern.spacing`, the next one up faded in as it zooms (as
 * geo-vector-sample.glsl lays it).
 *
 * @group Layers
 */
export function paintMapPattern(
  ctx: CanvasRenderingContext2D,
  view: MapView,
  box: Rect2,
  pattern: MapPatternPaint,
  alpha: number,
  origin: Vec2,
) {
  const [x0, y0, x1, y1] = box;
  if (!(x1 > x0 && y1 > y0) || pattern.spacing <= 0 || pattern.width <= 0)
    return;
  const projected = view.projected;
  const step = view.metresPerPixel * (projected?.scale ?? 1);
  const [ux, uz] = view.up;
  // The pattern's place is 0 at `origin`; a pixel's offset from it takes it by `step` times
  // N = [[-uz, -ux], [-ux, uz]] (its own inverse), east and north.
  const ox = origin[0];
  const oy = origin[1];
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const w = x1 - x0;
  const h = y1 - y0;
  const reach = Math.hypot(w, h) / 2 + pattern.width;
  ctx.strokeStyle = pattern.color;
  ctx.lineWidth = pattern.width;
  ctx.lineJoin = 'miter';
  if (pattern.kind === 'dots') {
    paintMapDots(ctx, pattern, alpha, step, ux, uz, ox, oy, cx, cy, w, h);
    return;
  }
  ctx.lineCap = 'butt';
  ctx.setLineDash(NO_DASH);
  const angle = pattern.angle & 3;
  // The period from the first family: both are as long, their normals as long.
  const [ne, nn] = NORMALS[angle];
  const perPixel = step * Math.hypot(ne, nn);
  const [period, fade] = mapPatternPeriodInto(
    pattern.spacing,
    perPixel,
    PERIOD,
  );
  // The lines every other period first, then those between, fading out as the period doubles.
  for (let odd = 0; odd < 2; odd++) {
    const shown = odd
      ? alpha * pattern.opacity * (1 - fade)
      : alpha * pattern.opacity;
    if (shown <= 0.004) continue;
    ctx.beginPath();
    for (
      let family = 0;
      family < (pattern.kind === 'crosshatch' ? 2 : 1);
      family++
    ) {
      const [e, n] = NORMALS[(angle + 2 * family) & 3];
      // The place's change along the normal by a pixel, each way: step N n.
      const gx = step * (-uz * e - ux * n);
      const gy = step * (-ux * e + uz * n);
      const g2 = gx * gx + gy * gy;
      if (!(g2 > 0)) continue;
      const g = Math.sqrt(g2);
      const at = gx * (cx - ox) + gy * (cy - oy);
      const half = (Math.abs(gx) * w + Math.abs(gy) * h) / 2;
      const first = Math.ceil((at - half) / period);
      const last = Math.floor((at + half) / period);
      if (last - first > MAX_PATTERN_LINES) return;
      const dx = -gy / g;
      const dy = gx / g;
      for (let k = first; k <= last; k++) {
        if ((Math.abs(k) % 2 === 1) !== (odd === 1)) continue;
        const t = (k * period - at) / g2;
        const bx = cx + t * gx;
        const by = cy + t * gy;
        ctx.moveTo(bx - reach * dx, by - reach * dy);
        ctx.lineTo(bx + reach * dx, by + reach * dy);
      }
    }
    ctx.globalAlpha = shown;
    ctx.stroke();
  }
}

// A pattern's dots: rows of a lattice on the map, each a dashed line of dashes a dot long, their
// round caps making them round. The lattice in the place itself, or turned 45° (w = T q, T =
// [[1, 1], [1, -1]]), as geo-vector-sample.glsl's geoVectorDots.
function paintMapDots(
  ctx: CanvasRenderingContext2D,
  pattern: MapPatternPaint,
  alpha: number,
  step: number,
  ux: number,
  uz: number,
  ox: number,
  oy: number,
  cx: number,
  cy: number,
  w: number,
  h: number,
) {
  const turned = (pattern.angle & 1) === 1;
  // B = step T N: the lattice's place's change by a pixel, each way; 0 at `ox`, `oy`.
  let b00 = -uz;
  let b01 = -ux;
  let b10 = -ux;
  let b11 = uz;
  if (turned)
    [b00, b01, b10, b11] = [b00 + b10, b01 + b11, b00 - b10, b01 - b11];
  b00 *= step;
  b01 *= step;
  b10 *= step;
  b11 *= step;
  const det = b00 * b11 - b01 * b10;
  if (!(Math.abs(det) > 0)) return;
  const perPixel = step * (turned ? Math.SQRT2 : 1);
  const [period, fade] = mapPatternPeriodInto(
    pattern.spacing,
    perPixel,
    PERIOD,
  );
  // The lattice's place at the box's middle, and how far it reaches either way across the box.
  const a = b00 * (cx - ox) + b01 * (cy - oy);
  const b = b10 * (cx - ox) + b11 * (cy - oy);
  const halfA = (Math.abs(b00) * w + Math.abs(b01) * h) / 2;
  const halfB = (Math.abs(b10) * w + Math.abs(b11) * h) / 2;
  const firstA = Math.floor((a - halfA) / period) - 1;
  const lastA = Math.ceil((a + halfA) / period) + 1;
  const firstB = Math.floor((b - halfB) / period) - 1;
  const lastB = Math.ceil((b + halfB) / period) + 1;
  if (lastB - firstB > MAX_PATTERN_LINES || lastA - firstA > MAX_PATTERN_LINES)
    return;
  // A step along a row, in pixels: B⁻¹ (period, 0).
  const sx = (b11 * period) / det;
  const sy = (-b10 * period) / det;
  const spacing = Math.hypot(sx, sy);
  ctx.lineCap = 'round';
  ctx.lineDashOffset = 0;
  // Every other row's every other dot, then the rest of those rows', then the rows between,
  // those fading out as the period doubles.
  for (let set = 0; set < 3; set++) {
    const shown =
      set === 0
        ? alpha * pattern.opacity
        : alpha * pattern.opacity * (1 - fade);
    if (shown <= 0.004) continue;
    const every = set === 2 ? 1 : 2;
    DASH[0] = DOT;
    DASH[1] = every * spacing - DOT;
    ctx.setLineDash(DASH);
    ctx.beginPath();
    for (let row = firstB; row <= lastB; row++) {
      const evenRow = Math.abs(row) % 2 === 0;
      if (evenRow === (set === 2)) continue;
      // The row's first dot: on an even column for the first set, odd for the second.
      let col = firstA;
      if (set < 2 && (Math.abs(col) % 2 === 1) !== (set === 1)) col++;
      const da = col * period;
      const db = row * period;
      // B⁻¹ (da, db), from the origin.
      const px = ox + (b11 * da - b01 * db) / det;
      const py = oy + (-b10 * da + b00 * db) / det;
      const dots = Math.floor((lastA - col) / every);
      ctx.moveTo(px, py);
      ctx.lineTo(
        px + sx * (dots * every + DOT / spacing),
        py + sy * (dots * every + DOT / spacing),
      );
    }
    ctx.globalAlpha = shown;
    ctx.stroke();
  }
  ctx.setLineDash(NO_DASH);
}

/**
 * Paint a line's runs `first` to `first + count` of `paths`: its casing under it, then the line,
 * dashed as the scene dashes it — its period a power of two of metres within a factor of two of
 * `paint.dash`'s, laid along the line from its start so it stays put as the map pans, the next one
 * up faded in as it zooms.
 *
 * @group Layers
 */
export function paintMapLine(
  ctx: CanvasRenderingContext2D,
  paths: MapPixelPaths,
  first: number,
  count: number,
  paint: MapLinePaint,
  alpha: number,
  metresPerPixel: number,
) {
  ctx.lineJoin = 'round';
  if (paint.casingWidth > 0 && paint.casingOpacity > 0) {
    ctx.beginPath();
    paths.trace(ctx, first, count);
    ctx.setLineDash(NO_DASH);
    ctx.lineCap = paint.cap;
    ctx.lineWidth = paint.width + 2 * paint.casingWidth;
    ctx.globalAlpha = paint.casingOpacity * alpha;
    ctx.strokeStyle = paint.casing;
    ctx.stroke();
  }
  if (paint.width <= 0 || paint.opacity <= 0) return;
  ctx.lineWidth = paint.width;
  ctx.strokeStyle = paint.color;
  const dash = paint.dash;
  if (!dash || dash[0] <= 0 || dash[1] <= 0) {
    ctx.beginPath();
    paths.trace(ctx, first, count);
    ctx.setLineDash(NO_DASH);
    ctx.lineCap = paint.cap;
    ctx.globalAlpha = paint.opacity * alpha;
    ctx.stroke();
    return;
  }
  // Dashes cut square, as the scene's are: a cap is the line's own ends'.
  ctx.lineCap = 'butt';
  const [period, fade] = mapPatternPeriodInto(
    dash[0] + dash[1],
    metresPerPixel,
    PERIOD,
  );
  const share = dash[0] / (dash[0] + dash[1]);
  for (let level = 0; level < 2; level++) {
    const shown = paint.opacity * alpha * (level ? fade : 1 - fade);
    if (shown <= 0.004) continue;
    const pixels = ((level ? 2 : 1) * period) / metresPerPixel;
    DASH[0] = share * pixels;
    DASH[1] = pixels - DASH[0];
    ctx.setLineDash(DASH);
    ctx.globalAlpha = shown;
    // A run at a time, its dashes from how far along the line it starts.
    for (let r = first; r < first + count; r++) {
      ctx.lineDashOffset = paths.along[r] % pixels;
      ctx.beginPath();
      paths.trace(ctx, r, 1);
      ctx.stroke();
    }
  }
  ctx.lineDashOffset = 0;
  ctx.setLineDash(NO_DASH);
}

/**
 * Trace a point's shape on `sink`: `shape` at `radius` pixels about `x`, `y` (a square's side's
 * middle, a triangle's corners), turned clockwise by the angle whose cosine and sine are `cos` and
 * `sin`, and drawn `inset` pixels inside its edge (its fill within its outline); backwards with
 * `reverse`, so a shape traced over another cuts it out under the non-zero rule.
 *
 * @returns false where nothing is left inside `inset`
 *
 * @group Layers
 */
export function traceMapPointShape(
  sink: MapShapeSink,
  shape: MapPointShape,
  x: number,
  y: number,
  radius: number,
  inset: number,
  cos: number,
  sin: number,
  reverse = false,
): boolean {
  if (shape === 'circle') {
    const r = radius - inset;
    if (r <= 0) return false;
    sink.moveTo(x + r, y);
    sink.arc(x, y, r, 0, 2 * Math.PI, reverse);
    sink.closePath();
    return true;
  }
  let n: number;
  if (shape === 'square') {
    const s = 0.85 * radius - inset;
    if (s <= 0) return false;
    n = corners(SQUARE, s, s);
  } else if (shape === 'diamond') {
    const r = radius - inset * Math.SQRT2;
    if (r <= 0) return false;
    n = corners(DIAMOND, r, r);
  } else if (shape === 'triangle') {
    const r = radius - 2 * inset;
    if (r <= 0) return false;
    n = corners(TRIANGLE, r, r);
  } else {
    const r = radius - inset;
    const arm = 0.3 * radius - inset;
    if (r <= 0 || arm <= 0) return false;
    n = corners(CROSS, r, arm);
  }
  for (let i = 0; i < n; i++) {
    const k = reverse ? n - 1 - i : i;
    const vx = SHAPE[2 * k];
    const vy = SHAPE[2 * k + 1];
    const px = x + vx * cos - vy * sin;
    const py = y + vx * sin + vy * cos;
    if (i === 0) sink.moveTo(px, py);
    else sink.lineTo(px, py);
  }
  sink.closePath();
  return true;
}

// The shapes' corners, y down the screen, as multiples of their radius (`r`) and arm (`a`): a
// corner's pair of codes, 1 for r, 2 for a, their sign the corner's.
const SQUARE = [-1, -1, 1, -1, 1, 1, -1, 1];
const DIAMOND = [0, -1, 1, 0, 0, 1, -1, 0];
const TRIANGLE = [0, -1, Math.sqrt(3) / 2, 0.5, -Math.sqrt(3) / 2, 0.5];
const CROSS = [
  -2, -1, 2, -1, 2, -2, 1, -2, 1, 2, 2, 2, 2, 1, -2, 1, -2, 2, -1, 2, -1, -2,
  -2, -2,
];
const SHAPE = new Float64Array(24);

// The corners of `codes` at radius `r` and arm `a`, into SHAPE.
function corners(codes: readonly number[], r: number, a: number): number {
  const cross = codes === CROSS;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    SHAPE[i] = cross ? Math.sign(c) * (Math.abs(c) === 1 ? r : a) : c * r;
  }
  return codes.length / 2;
}

/**
 * The distance, in pixels, from `x`, `y` (from a point's middle; `y` down the screen) to its
 * upright `shape` of `radius` (a square's side's middle, a triangle's corners), signed, negative
 * inside: geo-vector-sample.glsl's geoVectorShape.
 *
 * @group Layers
 */
export function mapPointShapeDistance(
  shape: MapPointShape,
  x: number,
  y: number,
  radius: number,
): number {
  // Up the screen, as the shader has it.
  const up = -y;
  if (shape === 'square')
    return boxDistance(x, up, 0.85 * radius, 0.85 * radius);
  if (shape === 'diamond')
    return (Math.abs(x) + Math.abs(up) - radius) * Math.SQRT1_2;
  if (shape === 'triangle') {
    // Equilateral, pointing up, `radius` from its middle to its corners (Quilez's distance).
    const k = Math.sqrt(3);
    const r = (radius * k) / 2;
    let px = Math.abs(x) - r;
    let py = up + r / k;
    if (px + k * py > 0) [px, py] = [(px - k * py) / 2, (-k * px - py) / 2];
    px -= Math.min(Math.max(px, -2 * r), 0);
    return -Math.hypot(px, py) * Math.sign(py);
  }
  if (shape === 'cross') {
    const arm = 0.3 * radius;
    return Math.min(
      boxDistance(x, up, radius, arm),
      boxDistance(x, up, arm, radius),
    );
  }
  return Math.hypot(x, y) - radius;
}

// The distance from `x`, `y` to a box `sx`, `sy` either way of its middle, signed.
function boxDistance(x: number, y: number, sx: number, sy: number) {
  const dx = Math.abs(x) - sx;
  const dy = Math.abs(y) - sy;
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0)
  );
}

/**
 * Whether one of the points of runs `first` to `first + count`, painted as `paint`, is drawn
 * within `slack` pixels of `x`, `y` (its outline counted).
 *
 * @group Layers
 */
export function mapPointsHit(
  paths: MapPixelPaths,
  first: number,
  count: number,
  paint: MapPointPaint,
  x: number,
  y: number,
  slack: number,
): boolean {
  const radius = paint.size + paint.outlineWidth;
  if (radius <= 0) return false;
  const cos = Math.cos(paint.rotation);
  const sin = Math.sin(paint.rotation);
  // The farthest a shape reaches from its middle: a square's corner, 0.85 √2 of its radius.
  const reach = 1.21 * radius + slack;
  const { runs, xy } = paths;
  for (let r = first; r < first + count; r++) {
    const start = runs[3 * r];
    const end = start + runs[3 * r + 1];
    for (let k = start; k < end; k++) {
      const dx = x - xy[2 * k];
      const dy = y - xy[2 * k + 1];
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
      // Turned back by the shape's own turn, clockwise on the screen.
      const sx = dx * cos + dy * sin;
      const sy = -dx * sin + dy * cos;
      if (mapPointShapeDistance(paint.shape, sx, sy, radius) <= slack)
        return true;
    }
  }
  return false;
}

/**
 * Paint the points of runs `first` to `first + count` of `paths`: each its shape, filled within
 * its outline, the outline round it.
 *
 * @group Layers
 */
export function paintMapPoints(
  ctx: CanvasRenderingContext2D,
  paths: MapPixelPaths,
  first: number,
  count: number,
  paint: MapPointPaint,
  alpha: number,
) {
  const radius = paint.size + paint.outlineWidth;
  if (radius <= 0) return;
  const cos = Math.cos(paint.rotation);
  const sin = Math.sin(paint.rotation);
  const { runs, xy } = paths;
  const outline = paint.outlineWidth > 0 && paint.outlineOpacity > 0;
  for (let pass = outline ? 0 : 1; pass < 2; pass++) {
    ctx.beginPath();
    for (let r = first; r < first + count; r++) {
      const start = runs[3 * r];
      const end = start + runs[3 * r + 1];
      for (let k = start; k < end; k++) {
        const x = xy[2 * k];
        const y = xy[2 * k + 1];
        // The outline: the shape less its inside, traced backwards; then the inside.
        if (pass === 0) {
          traceMapPointShape(ctx, paint.shape, x, y, radius, 0, cos, sin);
          traceMapPointShape(
            ctx,
            paint.shape,
            x,
            y,
            radius,
            paint.outlineWidth,
            cos,
            sin,
            true,
          );
        } else
          traceMapPointShape(
            ctx,
            paint.shape,
            x,
            y,
            radius,
            paint.outlineWidth,
            cos,
            sin,
          );
      }
    }
    ctx.globalAlpha =
      (pass === 0 ? paint.outlineOpacity : paint.opacity) * alpha;
    ctx.fillStyle = pass === 0 ? paint.outline : paint.color;
    ctx.fill('nonzero');
  }
}

/**
 * The depth of the geographic squares whose points a map drawn at `metresPerPixel` shows, as
 * points thinned by `geoPointLevels` (at `pixels` across a square) are drawn: the shallowest
 * square no more than `pixels` across, so the points drawn lie half to all of their spacing apart.
 *
 * @group Layers
 */
export function mapPointDepth(metresPerPixel: number, pixels = 512): number {
  const across =
    (GEO_TILE_ROOT_SPAN * METRES_PER_DEGREE) / (metresPerPixel * pixels);
  return Math.max(0, Math.ceil(Math.log2(Math.max(across, 1e-30))));
}
