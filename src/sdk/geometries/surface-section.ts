import { Vec3 } from '../types/common';

/**
 * Everything a section needs from a built stack, kept as flat typed arrays so it
 * can cross a worker boundary by transfer and be cut on the main thread every
 * frame (see {@link sectionStackInterval}).
 *
 * ⭐ It carries the CHANNELS rather than the drawn meshes. An interval's bounding
 * heights exist for every layer over the whole footprint regardless of who draws
 * the cap, so seam ownership, a void's split copies and a cap dropped by the
 * collapse are all irrelevant here — which they would not be if the section were
 * derived from the emitted geometry.
 *
 * @group Geometries
 */
export type StackSectionSource = {
  /** scene XZ of every shared vertex, xz interleaved */
  positionsXZ: Float32Array;
  /** the shared triangle indices */
  indices: Uint32Array;
  /** per layer, vertex heights in scene Y (after the resolve) */
  heights: Float32Array[];
  /**
   * Per INTERVAL (`heights.length - 1` entries), one BIT per triangle (see
   * {@link triangleInMask}): set where that interval holds a volume. `null` where
   * the interval is unfilled — there is no material to show, so the cut face has
   * nothing to draw there.
   *
   * ⭐ Also set where the interval is thinner than the collapse threshold but not
   * zero, which the caps and walls treat as absent: the faces either side end on
   * their own layers, so leaving it out opens a slit as tall as the unit.
   *
   * ⭐ A bit rather than a byte because this is what SHIPS and what stays resident
   * for the life of the build: on a field-scale column it is 4.5 MB instead of 36.
   */
  intervals: (Uint8Array | null)[];
  /**
   * Per interval, the same bits for an UNFILLED interval that still has thickness —
   * a gap left by `fill`, or a void's cavity — where a cut face has no material to
   * show but can still carry data (see `FenceRibbonOptions.gaps`). `null` for a
   * filled interval and for one with no volume.
   */
  gaps?: (Uint8Array | null)[];
  /**
   * Per interval: it is a void's cavity (the interval below a void's ceiling copy).
   * `false` for a void under a gap — its ceiling closes nothing, so it is part of the gap.
   */
  voids?: boolean[];
  /**
   * Per layer, the invention weight at each vertex (see `sampleStackWeights`).
   * A cut vertex takes the LARGER of its two bounding layers', as a wall does.
   */
  inferred?: Float32Array[];
  /**
   * Per layer, the index of the CALLER's layer it came from, when the build
   * expanded the list (a surface split around a void becomes two layers, and a
   * column's floor is appended past the caller's last one).
   *
   * ⚠️ Without it a cut face cannot find its own material: the intervals here are
   * numbered in BUILD indices, and everything the caller declared — colour,
   * opacity, detail — is numbered in theirs. Filled in by `assembleZone`, which
   * is where the two index spaces meet.
   */
  layers?: number[];
  /**
   * The spatial index ({@link buildStackSectionIndex}), when it was built with the
   * source — in the worker, so the main thread does not pay for it on arrival.
   */
  index?: StackSectionIndex;
};

/**
 * The cutting plane, in the same OBJECT space as the stack's geometry.
 *
 * ⚠️ Object space, not world: the stack may carry a vertical exaggeration, and a
 * world-space plane would then disagree with the shader's own test (which reads
 * the raw `position` attribute for exactly this reason).
 *
 * Points where `dot(normal, p) + constant > 0` are REMOVED, so `normal` points out
 * of the solid that is kept — which is also the cut face's outward normal.
 *
 * @group Geometries
 */
export type StackSectionPlane = {
  /** unit normal, pointing at the half-space that is cut away */
  normal: Vec3;
  constant: number;
};

/**
 * Preallocated output buffers for {@link sectionStackInterval}. A section is
 * rebuilt every frame, so allocating a `BufferGeometry` per frame would make a
 * moving plane a garbage generator; the buffers are reused and only the draw range
 * moves.
 *
 * @group Geometries
 */
export type StackSectionTarget = {
  /** 3 per vertex */
  positions: Float32Array;
  /** 3 per vertex */
  normals: Float32Array;
  /** 2 per vertex — metres in the plane's own basis */
  uvs: Float32Array;
  /** 1 per vertex — 0 at the interval's base, 1 at its top (see `buildRingWalls`) */
  wallV: Float32Array;
  /** 1 per vertex, or `null` when the source carries no weights */
  inferred: Float32Array | null;
  /** vertices written by the last call, or 0 when it did not fit */
  count: number;
  /** vertices the buffers can hold */
  capacity: number;
};

/** Options for {@link sectionStackInterval}. */
export type StackSectionOptions = {
  /**
   * Metres to move the cut face toward the KEPT side, along `-normal`. Default 0,
   * which leaves the face exactly in the plane.
   *
   * ⚠️ A NEGATIVE value pushes it PROUD of the cut, which is what a renderer
   * wants: the block survives right up to the plane, so a face nudged the other way
   * has slivers of it standing in front. ⚠️⚠️ Either way the face is then on the
   * removed side of its own test by a hair, so draw it with a material that is NOT
   * cut.
   */
  offset?: number;
  /**
   * Spatial index over the shared triangles ({@link buildStackSectionIndex}). With
   * it the cut visits only the cells the plane can cross; without it every
   * triangle of the tessellation is expanded into a prism and rejected.
   *
   * Output is identical either way, though the triangles are written in a
   * different ORDER (by cell rather than by index).
   */
  index?: StackSectionIndex;
};

/**
 * A uniform XZ grid over a stack's shared triangles, plus each interval's height
 * range per cell — what lets a moving section skip the parts of the block its
 * plane cannot reach.
 *
 * ⭐ ONE index serves every interval: they share the tessellation's topology and
 * XZ positions, and only their heights differ. So the (heavy) triangle buckets are
 * built once and each interval adds two floats per cell. Building per-interval
 * triangle lists instead would cost tens of megabytes on a field-sized stack.
 *
 * ⚠️ The Y range is what makes a near-HORIZONTAL cut cheap; the XZ grid alone
 * prunes nothing for one. Between them the cost follows the band the plane
 * actually crosses, at any orientation.
 *
 * @group Geometries
 */
export type StackSectionIndex = {
  columns: number;
  rows: number;
  cell: number;
  minX: number;
  minZ: number;
  /** CSR row starts, `columns * rows + 1` long */
  starts: Uint32Array;
  /** triangle indices, bucketed by the cell their centroid falls in */
  items: Uint32Array;
  /** per cell, the XZ box its triangles actually cover (they overhang the cell) */
  boxX: Float32Array;
  boxZ: Float32Array;
  /** per interval, per cell: the prism's Y range, or `null` until first cut */
  boxY: (Float32Array | null)[];
};

/** triangles per cell to aim for: fine enough to prune, coarse enough to build fast */
const CELL_TRIANGLES = 64;

/**
 * Pack one flag per triangle into one BIT per triangle, for
 * {@link StackSectionSource.intervals}.
 *
 * @group Geometries
 */
export function packTriangleMask(flags: Uint8Array): Uint8Array {
  const mask = new Uint8Array((flags.length + 7) >> 3);
  for (let t = 0; t < flags.length; t++) {
    if (flags[t]) mask[t >> 3] |= 1 << (t & 7);
  }
  return mask;
}

/**
 * Read a bit written by {@link packTriangleMask}.
 *
 * @group Geometries
 */
export function triangleInMask(mask: Uint8Array, triangle: number): boolean {
  return (mask[triangle >> 3] & (1 << (triangle & 7))) !== 0;
}

/**
 * Build the spatial index a section uses to skip whole regions of a stack.
 *
 * Costs one pass over the triangles and is worth keeping for the life of the
 * build — the geometry never moves, only the plane does.
 *
 * @group Geometries
 */
export function buildStackSectionIndex(
  source: StackSectionSource,
): StackSectionIndex {
  const { positionsXZ, indices } = source;
  const triangles = indices.length / 3;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positionsXZ.length; i += 2) {
    const x = positionsXZ[i];
    const z = positionsXZ[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const width = Math.max(maxX - minX, 1e-6);
  const depth = Math.max(maxZ - minZ, 1e-6);
  const cell = Math.max(
    Math.sqrt((width * depth * CELL_TRIANGLES) / Math.max(1, triangles)),
    1e-6,
  );
  const columns = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(depth / cell));
  const cells = columns * rows;

  // Bucket by CENTROID, so a triangle lands in exactly one cell; the cell's box is
  // then grown to contain it. Bucketing by overlap would emit a triangle once per
  // cell it touches.
  const cellOf = (t: number) => {
    const a = indices[3 * t];
    const b = indices[3 * t + 1];
    const c = indices[3 * t + 2];
    const cx =
      (positionsXZ[2 * a] + positionsXZ[2 * b] + positionsXZ[2 * c]) / 3;
    const cz =
      (positionsXZ[2 * a + 1] +
        positionsXZ[2 * b + 1] +
        positionsXZ[2 * c + 1]) /
      3;
    const col = Math.min(columns - 1, Math.max(0, ((cx - minX) / cell) | 0));
    const row = Math.min(rows - 1, Math.max(0, ((cz - minZ) / cell) | 0));
    return row * columns + col;
  };

  const starts = new Uint32Array(cells + 1);
  for (let t = 0; t < triangles; t++) starts[cellOf(t) + 1]++;
  for (let i = 0; i < cells; i++) starts[i + 1] += starts[i];

  const items = new Uint32Array(triangles);
  const cursor = starts.slice(0, cells);
  const boxX = new Float32Array(cells * 2);
  const boxZ = new Float32Array(cells * 2);
  for (let i = 0; i < cells; i++) {
    boxX[2 * i] = Infinity;
    boxX[2 * i + 1] = -Infinity;
    boxZ[2 * i] = Infinity;
    boxZ[2 * i + 1] = -Infinity;
  }
  for (let t = 0; t < triangles; t++) {
    const at = cellOf(t);
    items[cursor[at]++] = t;
    for (let k = 0; k < 3; k++) {
      const v = indices[3 * t + k];
      const x = positionsXZ[2 * v];
      const z = positionsXZ[2 * v + 1];
      if (x < boxX[2 * at]) boxX[2 * at] = x;
      if (x > boxX[2 * at + 1]) boxX[2 * at + 1] = x;
      if (z < boxZ[2 * at]) boxZ[2 * at] = z;
      if (z > boxZ[2 * at + 1]) boxZ[2 * at + 1] = z;
    }
  }

  return {
    columns,
    rows,
    cell,
    minX,
    minZ,
    starts,
    items,
    boxX,
    boxZ,
    boxY: source.intervals.map(() => null),
  };
}

// Each cell's Y range for one interval: the prism spans the bottom layer's minimum
// to the top layer's maximum over the cell's member triangles. Empty cells keep an
// inverted range, which the plane test rejects.
function intervalHeights(
  source: StackSectionSource,
  index: StackSectionIndex,
  interval: number,
): Float32Array {
  const known = index.boxY[interval];
  if (known) return known;
  const cells = index.columns * index.rows;
  const range = new Float32Array(cells * 2);
  for (let i = 0; i < cells; i++) {
    range[2 * i] = Infinity;
    range[2 * i + 1] = -Infinity;
  }
  const members = source.intervals[interval];
  const top = source.heights[interval];
  const bottom = source.heights[interval + 1];
  if (members && top && bottom) {
    const { indices } = source;
    for (let at = 0; at < cells; at++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = index.starts[at]; i < index.starts[at + 1]; i++) {
        const t = index.items[i];
        if (!triangleInMask(members, t)) continue;
        for (let k = 0; k < 3; k++) {
          const v = indices[3 * t + k];
          const b = bottom[v];
          const a = top[v];
          if (b < lo) lo = b;
          if (a < lo) lo = a;
          if (b > hi) hi = b;
          if (a > hi) hi = a;
        }
      }
      range[2 * at] = lo;
      range[2 * at + 1] = hi;
    }
  }
  index.boxY[interval] = range;
  return range;
}

/**
 * Allocate section buffers for `capacity` vertices.
 *
 * @group Geometries
 */
export function createStackSectionTarget(
  capacity: number,
  inferred: boolean,
): StackSectionTarget {
  return {
    positions: new Float32Array(capacity * 3),
    normals: new Float32Array(capacity * 3),
    uvs: new Float32Array(capacity * 2),
    wallV: new Float32Array(capacity),
    inferred: inferred ? new Float32Array(capacity) : null,
    count: 0,
    capacity,
  };
}

/**
 * Grow a target to at least `capacity` vertices, in place. Contents are discarded
 * — the caller re-runs the cut rather than copying buffers it is about to
 * overwrite.
 *
 * @group Geometries
 */
export function growStackSectionTarget(
  target: StackSectionTarget,
  capacity: number,
) {
  const next = Math.max(capacity, target.capacity * 2);
  target.positions = new Float32Array(next * 3);
  target.normals = new Float32Array(next * 3);
  target.uvs = new Float32Array(next * 2);
  target.wallV = new Float32Array(next);
  if (target.inferred) target.inferred = new Float32Array(next);
  target.capacity = next;
  target.count = 0;
}

/** the six cell corners: 0-2 the top triangle, 3-5 the bottom one */
const EDGES: [number, number][] = [
  [0, 1],
  [1, 2],
  [0, 2],
  [3, 4],
  [4, 5],
  [3, 5],
  [0, 3],
  [1, 4],
  [2, 5],
];

// A plane cuts a triangular prism (five faces) in at most a pentagon.
const MAX_POLY = 6;

const px = new Float64Array(6);
const py = new Float64Array(6);
const pz = new Float64Array(6);
const pd = new Float64Array(6);
const pw = new Float64Array(6);
const pm = new Float64Array(6);
const pv = new Int32Array(6);
const cutX = new Float64Array(MAX_POLY);
const cutY = new Float64Array(MAX_POLY);
const cutZ = new Float64Array(MAX_POLY);
const cutV = new Float64Array(MAX_POLY);
const cutM = new Float64Array(MAX_POLY);
const cutA = new Float64Array(MAX_POLY);
const order = new Int32Array(MAX_POLY);

// What the cut under way writes with (`sectionStackInterval`): set once a call, read by
// `emitCut` for each polygon, and let go when the call returns.
const emitting = {
  target: null as StackSectionTarget | null,
  marks: null as Float32Array | null,
  nx: 0,
  ny: 0,
  nz: 0,
  ox: 0,
  oy: 0,
  oz: 0,
  ux: 0,
  uy: 0,
  uz: 0,
  vx: 0,
  vy: 0,
  vz: 0,
};

// The `m` crossings in `cutX`…: sorted CCW about their centroid in the plane's own basis (the
// polygon is convex, so an angular sort is its boundary order exactly) and written as a fan
// from vertex `needed`, when it fits. Returns the vertices the fan needs.
function emitCut(m: number, needed: number): number {
  const { target, marks, nx, ny, nz, ox, oy, oz, ux, uy, uz, vx, vy, vz } =
    emitting;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let k = 0; k < m; k++) {
    cx += cutX[k];
    cy += cutY[k];
    cz += cutZ[k];
  }
  cx /= m;
  cy /= m;
  cz /= m;
  for (let k = 0; k < m; k++) {
    const dx = cutX[k] - cx;
    const dy = cutY[k] - cy;
    const dz = cutZ[k] - cz;
    cutA[k] = Math.atan2(
      dx * vx + dy * vy + dz * vz,
      dx * ux + dy * uy + dz * uz,
    );
    order[k] = k;
  }
  for (let k = 1; k < m; k++) {
    const key = order[k];
    const angle = cutA[key];
    let j = k - 1;
    while (j >= 0 && cutA[order[j]] > angle) {
      order[j + 1] = order[j];
      j--;
    }
    order[j + 1] = key;
  }

  const fan = (m - 2) * 3;
  if (!target || needed + fan > target.capacity) return fan;
  for (let k = 1; k + 1 < m; k++) {
    for (let s = 0; s < 3; s++) {
      const p = s === 0 ? order[0] : order[k + s - 1];
      const at = needed + (k - 1) * 3 + s;
      target.positions[3 * at] = cutX[p] + ox;
      target.positions[3 * at + 1] = cutY[p] + oy;
      target.positions[3 * at + 2] = cutZ[p] + oz;
      target.normals[3 * at] = nx;
      target.normals[3 * at + 1] = ny;
      target.normals[3 * at + 2] = nz;
      target.uvs[2 * at] = cutX[p] * ux + cutY[p] * uy + cutZ[p] * uz;
      target.uvs[2 * at + 1] = cutX[p] * vx + cutY[p] * vy + cutZ[p] * vz;
      target.wallV[at] = cutV[p];
      if (marks) marks[at] = cutM[p];
    }
  }
  return fan;
}

// Where a vertical plane crosses the footprint edge from vertex `p` to `q` (`dp`, `dq` their
// distances, of opposite sides): its point on the top layer into cut slot `k`, and on the
// bottom one into slot `k + 2`, as the general cut finds them — from the lower vertex index,
// so the cells either side of the edge meet exactly.
function crossFootprint(
  k: number,
  p: number,
  q: number,
  dp: number,
  dq: number,
  positionsXZ: Float32Array,
  top: Float32Array,
  bottom: Float32Array,
  mp: number,
  mq: number,
) {
  if (p > q) {
    const v = p;
    p = q;
    q = v;
    const d = dp;
    dp = dq;
    dq = d;
    const mm = mp;
    mp = mq;
    mq = mm;
  }
  const s = dp / (dp - dq);
  const xp = positionsXZ[2 * p];
  const zp = positionsXZ[2 * p + 1];
  const x = xp + (positionsXZ[2 * q] - xp) * s;
  const z = zp + (positionsXZ[2 * q + 1] - zp) * s;
  const mark = mp + (mq - mp) * s;
  cutX[k] = x;
  cutZ[k] = z;
  cutY[k] = top[p] + (top[q] - top[p]) * s;
  cutV[k] = 1;
  cutM[k] = mark;
  cutX[k + 2] = x;
  cutZ[k + 2] = z;
  cutY[k + 2] = bottom[p] + (bottom[q] - bottom[p]) * s;
  cutV[k + 2] = 0;
  cutM[k + 2] = mark;
}

/**
 * Cut one filled interval of a stack with a plane, writing the resulting face into
 * preallocated buffers.
 *
 * ⭐ The unit of work is a CELL — one interval over one triangle of the shared
 * tessellation — and a cell is CONVEX: its top and bottom are planar triangles
 * (each layer is linear over the triangle) and each of its three sides lies in the
 * vertical plane through an XZ edge. So it is the intersection of five half-spaces,
 * a plane cuts it in a convex polygon of at most five vertices, and the face falls
 * out of intersecting the plane with the cell's nine edges. No ring chaining, no
 * polygon boolean, and therefore no robustness cliff: an interval that is open
 * contributes the cells it has and nothing more.
 *
 * ⭐⭐ It is watertight by CONSTRUCTION, not by tolerance — but only because every
 * edge is evaluated in a canonical direction (deeper layer last, lower vertex index
 * first). Two cells sharing a face take that face's crossing from the same two
 * endpoints in the same order, so the interpolation is bit-identical; evaluate one
 * of them the other way round and the two faces part by an ulp. The same holds
 * between intervals, whose shared boundary is one layer's heights read twice.
 *
 * @param source the stack's channels ({@link StackSectionSource})
 * @param interval which interval to cut (0 = between layers 0 and 1)
 * @param plane the cutting plane, in object space
 * @param target preallocated output ({@link createStackSectionTarget})
 * @param options see {@link StackSectionOptions}
 * @returns the number of vertices the face NEEDS. When that exceeds the target's
 *   capacity nothing usable was written (`target.count` is 0): grow the target
 *   ({@link growStackSectionTarget}) and call again.
 *
 * @group Geometries
 */
export function sectionStackInterval(
  source: StackSectionSource,
  interval: number,
  plane: StackSectionPlane,
  target: StackSectionTarget,
  options: StackSectionOptions = {},
): number {
  target.count = 0;
  const members = source.intervals[interval];
  const top = source.heights[interval];
  const bottom = source.heights[interval + 1];
  if (!members || !top || !bottom) return 0;

  const { positionsXZ, indices } = source;
  const [nx, ny, nz] = plane.normal;
  const constant = plane.constant;
  const offset = options.offset ?? 0;
  const ox = -nx * offset;
  const oy = -ny * offset;
  const oz = -nz * offset;

  // A right-handed basis on the plane, so a polygon wound CCW in (u, v) has the
  // plane normal as its geometric normal and needs no separate winding fix.
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  let ux = 0;
  let uy = 0;
  let uz = 0;
  if (ax <= ay && ax <= az) {
    uy = -nz;
    uz = ny;
  } else if (ay <= az) {
    ux = nz;
    uz = -nx;
  } else {
    ux = -ny;
    uy = nx;
  }
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  const markTop = source.inferred?.[interval];
  const markBottom = source.inferred?.[interval + 1];
  const marks =
    target.inferred && (markTop || markBottom) ? target.inferred : null;

  emitting.target = target;
  emitting.marks = marks;
  emitting.nx = nx;
  emitting.ny = ny;
  emitting.nz = nz;
  emitting.ox = ox;
  emitting.oy = oy;
  emitting.oz = oz;
  emitting.ux = ux;
  emitting.uy = uy;
  emitting.uz = uz;
  emitting.vx = vx;
  emitting.vy = vy;
  emitting.vz = vz;
  // ⭐ A vertical plane's distance is the same at a cell's top and bottom corners, so a cell it
  // crosses is cut in a quad between the two footprint edges it crosses (see crossFootprint).
  const vertical = ny === 0;

  let needed = 0;
  // ⚠️ From the INDICES: `members` is one bit per triangle, so its length is a
  // byte count.
  const triangles = indices.length / 3;

  // ⭐ With an index the unit of iteration is a CELL: reject the whole cell when
  // its box lies clear of the plane (|d| <= r is the standard box/plane test, and
  // is orientation-independent, so a tilted cut prunes as well as an upright one),
  // and only then expand its triangles into prisms.
  const index = options.index;
  const heights = index ? intervalHeights(source, index, interval) : null;
  const cells = index ? index.columns * index.rows : 1;
  for (let cellAt = 0; cellAt < cells; cellAt++) {
    let from = 0;
    let to = triangles;
    if (index && heights) {
      from = index.starts[cellAt];
      to = index.starts[cellAt + 1];
      if (from === to) continue;
      const loY = heights[2 * cellAt];
      const hiY = heights[2 * cellAt + 1];
      if (!(loY <= hiY)) continue;
      const loX = index.boxX[2 * cellAt];
      const hiX = index.boxX[2 * cellAt + 1];
      const loZ = index.boxZ[2 * cellAt];
      const hiZ = index.boxZ[2 * cellAt + 1];
      const d =
        nx * ((loX + hiX) / 2) +
        ny * ((loY + hiY) / 2) +
        nz * ((loZ + hiZ) / 2) +
        constant;
      const r =
        Math.abs(nx) * ((hiX - loX) / 2) +
        Math.abs(ny) * ((hiY - loY) / 2) +
        Math.abs(nz) * ((hiZ - loZ) / 2);
      if (d > r || d < -r) continue;
    }

    for (let i = from; i < to; i++) {
      const t = index ? index.items[i] : i;
      if (!triangleInMask(members, t)) continue;
      const a = indices[3 * t];
      const b = indices[3 * t + 1];
      const c = indices[3 * t + 2];

      const xa = positionsXZ[2 * a];
      const za = positionsXZ[2 * a + 1];
      const xb = positionsXZ[2 * b];
      const zb = positionsXZ[2 * b + 1];
      const xc = positionsXZ[2 * c];
      const zc = positionsXZ[2 * c + 1];
      // The six corners' distances from the plane, reckoned as the general cut below reckons
      // them, before anything is set up: in a cell the plane crosses, most of its triangles'
      // prisms still lie wholly on one side.
      const dta = nx * xa + ny * top[a] + nz * za + constant;
      const dtb = nx * xb + ny * top[b] + nz * zb + constant;
      const dtc = nx * xc + ny * top[c] + nz * zc + constant;
      const dba = nx * xa + ny * bottom[a] + nz * za + constant;
      const dbb = nx * xb + ny * bottom[b] + nz * zb + constant;
      const dbc = nx * xc + ny * bottom[c] + nz * zc + constant;
      // Wholly removed: no face, and the common case by a wide margin.
      if (
        !(dta < 0) &&
        !(dtb < 0) &&
        !(dtc < 0) &&
        !(dba < 0) &&
        !(dbb < 0) &&
        !(dbc < 0)
      )
        continue;
      // Wholly kept, with no corner on the plane: no face either.
      if (dta < 0 && dtb < 0 && dtc < 0 && dba < 0 && dbb < 0 && dbc < 0)
        continue;

      let ma = 0;
      let mb = 0;
      let mc = 0;
      if (marks) {
        // A volume is invented as soon as either surface that closes it was, which
        // is the rule the walls already use.
        ma = Math.max(markTop?.[a] ?? 0, markBottom?.[a] ?? 0);
        mb = Math.max(markTop?.[b] ?? 0, markBottom?.[b] ?? 0);
        mc = Math.max(markTop?.[c] ?? 0, markBottom?.[c] ?? 0);
      }

      if (
        vertical &&
        dta === dba &&
        dtb === dbb &&
        dtc === dbc &&
        dta !== 0 &&
        dtb !== 0 &&
        dtc !== 0
      ) {
        // Crossed, with no corner on the plane: two footprint edges, taken in the general
        // cut's edge order, so the face is the one it would give.
        let k = 0;
        if (dta < 0 !== dtb < 0)
          crossFootprint(k++, a, b, dta, dtb, positionsXZ, top, bottom, ma, mb);
        if (dtb < 0 !== dtc < 0)
          crossFootprint(k++, b, c, dtb, dtc, positionsXZ, top, bottom, mb, mc);
        if (dta < 0 !== dtc < 0)
          crossFootprint(k++, a, c, dta, dtc, positionsXZ, top, bottom, ma, mc);
        needed += emitCut(4, needed);
        continue;
      }

      // Slots 0-2 are the top triangle and 3-5 the bottom one, in the SAME vertex
      // order, so slot k and slot k+3 are the ends of one vertical edge.
      pv[0] = a;
      pv[1] = b;
      pv[2] = c;
      pv[3] = a;
      pv[4] = b;
      pv[5] = c;
      px[0] = xa;
      pz[0] = za;
      px[1] = xb;
      pz[1] = zb;
      px[2] = xc;
      pz[2] = zc;
      px[3] = xa;
      pz[3] = za;
      px[4] = xb;
      pz[4] = zb;
      px[5] = xc;
      pz[5] = zc;
      py[0] = top[a];
      py[1] = top[b];
      py[2] = top[c];
      py[3] = bottom[a];
      py[4] = bottom[b];
      py[5] = bottom[c];
      pw[0] = 1;
      pw[1] = 1;
      pw[2] = 1;
      pw[3] = 0;
      pw[4] = 0;
      pw[5] = 0;
      pm[0] = ma;
      pm[1] = mb;
      pm[2] = mc;
      pm[3] = ma;
      pm[4] = mb;
      pm[5] = mc;
      pd[0] = dta;
      pd[1] = dtb;
      pd[2] = dtc;
      pd[3] = dba;
      pd[4] = dbb;
      pd[5] = dbc;

      let strict = 0;
      for (let k = 0; k < 6; k++) if (pd[k] > 0) strict++;

      let m = 0;
      if (strict === 0) {
        // Nothing removed: at most a GRAZE. A corner on the plane closes nothing,
        // but a whole side on it must be closed here, as the cell across it is
        // removed and emits nothing.
        for (let k = 0; k < 6 && m < MAX_POLY; k++) {
          if (pd[k] !== 0) continue;
          cutX[m] = px[k];
          cutY[m] = py[k];
          cutZ[m] = pz[k];
          cutV[m] = pw[k];
          if (marks) cutM[m] = pm[k];
          m++;
        }
      }
      const edgeCount = strict > 0 ? 9 : 0;
      for (let e = 0; e < edgeCount; e++) {
        let i0 = EDGES[e][0];
        let i1 = EDGES[e][1];
        // ⭐⭐ THE watertightness step. Two triangles sharing an XZ edge list its
        // endpoints in opposite slot order, and `p0 + s*(p1 - p0)` is not the same
        // float read the other way round. Ordering by (layer, vertex index) — which
        // both cells agree on — is what makes the two faces meet exactly.
        const swap = i0 < 3 === i1 < 3 ? pv[i0] > pv[i1] : i0 >= 3;
        if (swap) {
          const t0 = i0;
          i0 = i1;
          i1 = t0;
        }
        const d0 = pd[i0];
        const d1 = pd[i1];
        // `d === 0` counts as ABOVE on both sides of the comparison, so a plane
        // through a corner yields that corner exactly once instead of twice.
        if (d0 < 0 === d1 < 0) continue;
        if (m === MAX_POLY) break;
        const s = d0 / (d0 - d1);
        cutX[m] = px[i0] + (px[i1] - px[i0]) * s;
        cutY[m] = py[i0] + (py[i1] - py[i0]) * s;
        cutZ[m] = pz[i0] + (pz[i1] - pz[i0]) * s;
        cutV[m] = pw[i0] + (pw[i1] - pw[i0]) * s;
        if (marks) cutM[m] = pm[i0] + (pm[i1] - pm[i0]) * s;
        m++;
      }
      if (m < 3) continue;
      needed += emitCut(m, needed);
    }
  }

  target.count = needed <= target.capacity ? needed : 0;
  // Nothing of the cut kept past it.
  emitting.target = null;
  emitting.marks = null;
  return needed;
}

/** the twelve edges of an AABB, as pairs of corner indices (bit 0 = x, 1 = y, 2 = z) */
const BOX_EDGES: [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

const boxD = new Float64Array(8);
const boxAngle = new Float64Array(6);
const boxOrder = new Int32Array(6);
const boxX = new Float64Array(6);
const boxY = new Float64Array(6);
const boxZ = new Float64Array(6);

/**
 * The convex polygon where a plane crosses an axis-aligned box — what a section
 * plane looks like WITHIN the thing it is cutting, which is more use than an
 * arbitrary square floating in the scene.
 *
 * Same reasoning as {@link sectionStackInterval}: a box is convex, so intersecting
 * the plane with its twelve edges and sorting the crossings by angle in the plane
 * is the boundary exactly, and never more than a hexagon.
 *
 * @param min box minimum `[x, y, z]`
 * @param max box maximum
 * @param plane the plane, in the same frame as the box
 * @param out xyz-interleaved output, at least 18 long
 * @returns the number of POINTS written (0 when the plane misses the box)
 *
 * @group Geometries
 */
export function sectionPlaneOutline(
  min: Vec3,
  max: Vec3,
  plane: StackSectionPlane,
  out: Float32Array,
): number {
  const [nx, ny, nz] = plane.normal;
  const at = (corner: number, axis: number) =>
    (corner >> axis) & 1 ? max[axis] : min[axis];

  let above = 0;
  for (let c = 0; c < 8; c++) {
    boxD[c] = nx * at(c, 0) + ny * at(c, 1) + nz * at(c, 2) + plane.constant;
    if (boxD[c] > 0) above++;
  }
  if (above === 0 || above === 8) return 0;

  let m = 0;
  for (const [a, b] of BOX_EDGES) {
    const d0 = boxD[a];
    const d1 = boxD[b];
    if (d0 < 0 === d1 < 0) continue;
    if (m === 6) break;
    const s = d0 / (d0 - d1);
    boxX[m] = at(a, 0) + (at(b, 0) - at(a, 0)) * s;
    boxY[m] = at(a, 1) + (at(b, 1) - at(a, 1)) * s;
    boxZ[m] = at(a, 2) + (at(b, 2) - at(a, 2)) * s;
    m++;
  }
  if (m < 3) return 0;

  let ux = 0;
  let uy = 0;
  let uz = 0;
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ax <= ay && ax <= az) {
    uy = -nz;
    uz = ny;
  } else if (ay <= az) {
    ux = nz;
    uz = -nx;
  } else {
    ux = -ny;
    uy = nx;
  }
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;

  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let k = 0; k < m; k++) {
    cx += boxX[k];
    cy += boxY[k];
    cz += boxZ[k];
  }
  cx /= m;
  cy /= m;
  cz /= m;
  for (let k = 0; k < m; k++) {
    const dx = boxX[k] - cx;
    const dy = boxY[k] - cy;
    const dz = boxZ[k] - cz;
    boxAngle[k] = Math.atan2(
      dx * vx + dy * vy + dz * vz,
      dx * ux + dy * uy + dz * uz,
    );
    boxOrder[k] = k;
  }
  for (let k = 1; k < m; k++) {
    const key = boxOrder[k];
    const angle = boxAngle[key];
    let j = k - 1;
    while (j >= 0 && boxAngle[boxOrder[j]] > angle) {
      boxOrder[j + 1] = boxOrder[j];
      j--;
    }
    boxOrder[j + 1] = key;
  }

  for (let k = 0; k < m; k++) {
    const p = boxOrder[k];
    out[3 * k] = boxX[p];
    out[3 * k + 1] = boxY[p];
    out[3 * k + 2] = boxZ[p];
  }
  return m;
}
