import type { BufferGeometry } from 'three';

/**
 * Where a flat geometry covers in plan (its X/Z, in its own frame): the water a sea's surface
 * lies over, say. From its triangles, whatever its outline: holes, notches and separate parts
 * alike. {@link geometryFootprint} makes it.
 *
 * @group Geometry
 */
export type GeometryFootprint = {
  /** its box: `[minX, minZ, maxX, maxZ]` */
  readonly box: readonly [number, number, number, number];
  /** whether `(x, z)` lies under one of its triangles: exact, a few triangles tested */
  contains(x: number, z: number): boolean;
  /** how much of its box it covers, 0 to 1: 1, a rectangle along the axes */
  readonly boxShare: number;
};

/**
 * A footprint's signed distance to its own edge, on a square grid ({@link footprintDistances}).
 *
 * @group Geometry
 */
export type FootprintDistances = {
  /**
   * `size` x `size` texels, row by row from min Z: how far the texel's middle is from the
   * footprint's edge, in texels, positive inside
   */
  values: Float32Array;
  size: number;
  /** X/Z of the grid's min corner */
  origin: [number, number];
  /** a texel's width */
  cell: number;
};

type Cached = { footprint: GeometryFootprint; version: number };

const CACHE = new WeakMap<BufferGeometry, Cached>();

/**
 * The footprint of a flat `geometry` ({@link GeometryFootprint}): kept with the geometry and
 * made again as its positions change.
 *
 * @group Geometry
 */
export function geometryFootprint(geometry: BufferGeometry): GeometryFootprint {
  const position = geometry.getAttribute('position');
  const version = (position as { version?: number }).version ?? 0;
  const cached = CACHE.get(geometry);
  if (cached && cached.version === version) return cached.footprint;
  if (!cached)
    geometry.addEventListener('dispose', () => CACHE.delete(geometry));
  const footprint = buildFootprint(geometry);
  CACHE.set(geometry, { footprint, version });
  return footprint;
}

function buildFootprint(geometry: BufferGeometry): GeometryFootprint {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  // The triangles in plan, degenerate ones (seen edge on from above) left out.
  const tri: number[] = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  let doubleArea = 0;
  for (let t = 0; t + 2 < count; t += 3) {
    const a = index ? index.getX(t) : t;
    const b = index ? index.getX(t + 1) : t + 1;
    const c = index ? index.getX(t + 2) : t + 2;
    const ax = position.getX(a);
    const az = position.getZ(a);
    const bx = position.getX(b);
    const bz = position.getZ(b);
    const cx = position.getX(c);
    const cz = position.getZ(c);
    const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
    if (area < 1e-12) continue;
    doubleArea += area;
    tri.push(ax, az, bx, bz, cx, cz);
    minX = Math.min(minX, ax, bx, cx);
    maxX = Math.max(maxX, ax, bx, cx);
    minZ = Math.min(minZ, az, bz, cz);
    maxZ = Math.max(maxZ, az, bz, cz);
  }
  const triangles = tri.length / 6;
  if (!triangles) {
    return { box: [0, 0, 0, 0], contains: () => false, boxShare: 0 };
  }
  const width = Math.max(maxX - minX, 1e-9);
  const length = Math.max(maxZ - minZ, 1e-9);

  // Inside a triangle, its edges included: by the signs of the three edge functions.
  const inside = (i: number, x: number, z: number) => {
    const o = i * 6;
    const ax = tri[o];
    const az = tri[o + 1];
    const bx = tri[o + 2];
    const bz = tri[o + 3];
    const cx = tri[o + 4];
    const cz = tri[o + 5];
    const d1 = (bx - ax) * (z - az) - (bz - az) * (x - ax);
    const d2 = (cx - bx) * (z - bz) - (cz - bz) * (x - bx);
    const d3 = (ax - cx) * (z - cz) - (az - cz) * (x - cx);
    const scale = 1e-9 * (width + length) * (width + length);
    const negative = d1 < -scale || d2 < -scale || d3 < -scale;
    const positive = d1 > scale || d2 > scale || d3 > scale;
    return !(negative && positive);
  };

  // A grid of the triangles over each cell, by their boxes: a lookup tests only those.
  const side = Math.min(Math.max(Math.ceil(Math.sqrt(triangles / 2)), 1), 256);
  const gx = Math.max(Math.round(side * Math.sqrt(width / length)), 1);
  const gz = Math.max(Math.round(side * Math.sqrt(length / width)), 1);
  const cellOf = (v: number, min: number, span: number, n: number) =>
    Math.min(Math.max(Math.floor(((v - min) / span) * n), 0), n - 1);
  const cells: number[][] = Array.from({ length: gx * gz }, () => []);
  for (let i = 0; i < triangles; i++) {
    const o = i * 6;
    const x0 = cellOf(
      Math.min(tri[o], tri[o + 2], tri[o + 4]),
      minX,
      width,
      gx,
    );
    const x1 = cellOf(
      Math.max(tri[o], tri[o + 2], tri[o + 4]),
      minX,
      width,
      gx,
    );
    const z0 = cellOf(
      Math.min(tri[o + 1], tri[o + 3], tri[o + 5]),
      minZ,
      length,
      gz,
    );
    const z1 = cellOf(
      Math.max(tri[o + 1], tri[o + 3], tri[o + 5]),
      minZ,
      length,
      gz,
    );
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) cells[z * gx + x].push(i);
  }
  const contains = (x: number, z: number) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    const list =
      cells[cellOf(z, minZ, length, gz) * gx + cellOf(x, minX, width, gx)];
    for (const i of list) if (inside(i, x, z)) return true;
    return false;
  };

  const boxShare = Math.min(doubleArea / (2 * width * length), 1);
  return { box: [minX, minZ, maxX, maxZ], contains, boxShare };
}

/**
 * How far each point of a square grid over a flat `geometry`'s footprint is from the footprint's
 * edge ({@link FootprintDistances}), holes and notches included: near the edge to a fraction of a
 * texel, a straight one found exactly by bilinear interpolation, farther off nearly so. The edge is
 * the triangles' sides no other shares, by where they lie, so it needs no index. Two texels of
 * outside all round. `null` for a geometry without area.
 *
 * @group Geometry
 */
export function footprintDistances(
  geometry: BufferGeometry,
  size = 256,
): FootprintDistances | null {
  const footprint = geometryFootprint(geometry);
  const [minX, minZ, maxX, maxZ] = footprint.box;
  const span = Math.max(maxX - minX, maxZ - minZ);
  if (!(span > 0)) return null;
  const cell = span / (size - 4);
  const x0 = (minX + maxX) / 2 - (size * cell) / 2;
  const z0 = (minZ + maxZ) / 2 - (size * cell) / 2;
  const edges = footprintEdges(geometry, span * 1e-6, x0, z0, cell);
  const count = edges.length / 4;
  if (!count) return null;

  // In texels from the grid's corner, a texel's middle at (i + 0.5, j + 0.5): squared.
  const toEdge = (px: number, pz: number, edge: number) => {
    const o = edge * 4;
    const ax = edges[o];
    const az = edges[o + 1];
    const dx = edges[o + 2] - ax;
    const dz = edges[o + 3] - az;
    const t = Math.min(
      Math.max(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0),
      1,
    );
    const ex = px - ax - t * dx;
    const ez = pz - az - t * dz;
    return ex * ex + ez * ez;
  };
  const nearest = new Int32Array(size * size).fill(-1);
  const values = new Float32Array(size * size).fill(Infinity);
  const offer = (i: number, j: number, edge: number) => {
    if (edge < 0) return;
    const at = j * size + i;
    if (nearest[at] === edge) return;
    const d = toEdge(i + 0.5, j + 0.5, edge);
    if (d < values[at]) {
      values[at] = d;
      nearest[at] = edge;
    }
  };
  // Each edge to the texels along it, and from there to all others, by their neighbours'.
  for (let edge = 0; edge < count; edge++) {
    const o = edge * 4;
    const dx = edges[o + 2] - edges[o];
    const dz = edges[o + 3] - edges[o + 1];
    const steps = Math.max(Math.ceil(Math.hypot(dx, dz) * 2), 1);
    for (let s = 0; s <= steps; s++) {
      const i = Math.floor(edges[o] + (dx * s) / steps);
      const j = Math.floor(edges[o + 1] + (dz * s) / steps);
      for (let v = Math.max(j - 1, 0); v <= Math.min(j + 1, size - 1); v++)
        for (let u = Math.max(i - 1, 0); u <= Math.min(i + 1, size - 1); u++)
          offer(u, v, edge);
    }
  }
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const at = j * size + i;
      if (i > 0) offer(i, j, nearest[at - 1]);
      if (j > 0) {
        offer(i, j, nearest[at - size]);
        if (i > 0) offer(i, j, nearest[at - size - 1]);
        if (i < size - 1) offer(i, j, nearest[at - size + 1]);
      }
    }
    for (let i = size - 2; i >= 0; i--) offer(i, j, nearest[j * size + i + 1]);
  }
  for (let j = size - 1; j >= 0; j--) {
    for (let i = size - 1; i >= 0; i--) {
      const at = j * size + i;
      if (i < size - 1) offer(i, j, nearest[at + 1]);
      if (j < size - 1) {
        offer(i, j, nearest[at + size]);
        if (i > 0) offer(i, j, nearest[at + size - 1]);
        if (i < size - 1) offer(i, j, nearest[at + size + 1]);
      }
    }
    for (let i = 1; i < size; i++) offer(i, j, nearest[j * size + i - 1]);
  }
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const at = j * size + i;
      const d = Math.sqrt(values[at]);
      const inside = footprint.contains(
        x0 + (i + 0.5) * cell,
        z0 + (j + 0.5) * cell,
      );
      values[at] = inside ? d : -d;
    }
  return { values, size, origin: [x0, z0], cell };
}

// The sides of a flat geometry's triangles no other triangle shares, in plan, four numbers each:
// in texels of `cell` from (x0, z0). Points nearer each other than `weld` are one.
function footprintEdges(
  geometry: BufferGeometry,
  weld: number,
  x0: number,
  z0: number,
  cell: number,
): number[] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const points = new Map<string, number>();
  const xs: number[] = [];
  const zs: number[] = [];
  const pointOf = new Int32Array(position.count).fill(-1);
  const point = (vertex: number) => {
    if (pointOf[vertex] < 0) {
      const x = position.getX(vertex);
      const z = position.getZ(vertex);
      const key = `${Math.round(x / weld)},${Math.round(z / weld)}`;
      let id = points.get(key);
      if (id === undefined) {
        id = xs.length;
        points.set(key, id);
        xs.push((x - x0) / cell);
        zs.push((z - z0) / cell);
      }
      pointOf[vertex] = id;
    }
    return pointOf[vertex];
  };
  // A side's two points in one number; seen again, it is shared.
  const open = new Map<number, boolean>();
  const n = position.count;
  for (let t = 0; t + 2 < count; t += 3) {
    const a = point(index ? index.getX(t) : t);
    const b = point(index ? index.getX(t + 1) : t + 1);
    const c = point(index ? index.getX(t + 2) : t + 2);
    if (
      Math.abs(
        (xs[b] - xs[a]) * (zs[c] - zs[a]) - (xs[c] - xs[a]) * (zs[b] - zs[a]),
      ) < 1e-12
    )
      continue;
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      const q = k === 0 ? b : k === 1 ? c : a;
      const key = Math.min(p, q) * n + Math.max(p, q);
      open.set(key, !open.has(key));
    }
  }
  const edges: number[] = [];
  for (const [key, alone] of open) {
    if (!alone) continue;
    const p = Math.floor(key / n);
    const q = key % n;
    edges.push(xs[p], zs[p], xs[q], zs[q]);
  }
  return edges;
}
