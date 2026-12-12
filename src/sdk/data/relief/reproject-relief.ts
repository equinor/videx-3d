import proj4 from 'proj4';
import { wgs84Def } from '../../projection/crs';
import type { Vec2 } from '../../types/common';
import type { ReliefData } from '../types/ReliefMeta';
import { reliefMapToNode, reliefNodeToMap } from './relief-window';

// ⚠️ Free of three.js: it runs where a store or the generators run.

/**
 * The map relief tiles are laid out in, and every relief a `GeoRelief` merges: longitude and
 * latitude on WGS84, in degrees.
 *
 * @group Data
 */
export const RELIEF_TILES_CRS = wgs84Def;

/**
 * The most nodes a relief laid out again by {@link reprojectRelief} may have by default, and the
 * most a relief in another map may have to be laid out again where the tiles read it: 16 M nodes
 * (64 MB of heights).
 *
 * @group Data
 */
export const RELIEF_REPROJECT_MAX_NODES = 16 * 1024 * 1024;

// Longitudes and latitudes a map must leave as they are to be longitude and latitude on WGS84:
// past the antimeridian too, where a map that wraps longitudes would not.
const IDENTITY_PROBES: Vec2[] = [
  [0, 0],
  [10.5, 59.25],
  [-120.25, -33.5],
  [179.75, 80],
  [190, 45],
  [-190, -45],
];

// Nodes between the points projected exactly; the rest are interpolated: a map's projection is
// smooth over a few of a survey's cells.
const LATTICE = 8;
// Points along each of the source's edges its extent in the new map is found from.
const EDGE_SAMPLES = 64;

/**
 * Whether `crs` (a proj4 definition, or a name proj4 knows) is longitude and latitude on WGS84,
 * in degrees ({@link RELIEF_TILES_CRS}): a relief in it is read by the tiles as it is. False for
 * a map proj4 does not know.
 *
 * @group Data
 */
export function isWgs84LonLat(crs: string): boolean {
  try {
    const converter = proj4(wgs84Def, crs);
    return IDENTITY_PROBES.every(([lon, lat]) => {
      const [x, y] = converter.forward([lon, lat]);
      return Math.abs(x - lon) < 1e-9 && Math.abs(y - lat) < 1e-9;
    });
  } catch {
    return false;
  }
}

/**
 * Options of {@link reprojectRelief}.
 *
 * @group Data
 */
export type ReprojectReliefOptions = {
  /** the most nodes the new grid may have. Default {@link RELIEF_REPROJECT_MAX_NODES} */
  maxNodes?: number;
};

/**
 * A relief laid out again in another map, `crs` (default {@link RELIEF_TILES_CRS}, the map relief
 * tiles are laid out in): a grid of that map, not turned, over all of the source with a node to
 * spare round it, as fine as the source at its middle along each of the map's axes. Each node's
 * height is read bilinearly from the source's four nodes round it, placed by the source's origin,
 * cells and rotation (`reliefMapToNode`), so the relief lies where the source does; `NaN` where
 * fewer than half of those weights hold data, past the source's edge, and where the map does
 * not reach. Points are projected exactly every 8 nodes and interpolated between. Read it as any
 * relief held whole (`reliefWindow`).
 *
 * @throws where no part of the source lies in `crs`, or the new grid would have more than
 *   `maxNodes` nodes
 *
 * @group Data
 */
export function reprojectRelief(
  data: ReliefData,
  crs: string = RELIEF_TILES_CRS,
  options: ReprojectReliefOptions = {},
): ReliefData {
  const { meta, values } = data;
  const maxNodes = options.maxNodes ?? RELIEF_REPROJECT_MAX_NODES;
  const converter = proj4(meta.crs, crs);
  const [nx, ny] = meta.grid.size;

  // Where the source lies in the new map: its edges, taken over.
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const take = (col: number, row: number) => {
    const [x, y] = converter.forward(reliefNodeToMap(meta, col, row));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, y);
    north = Math.max(north, y);
  };
  for (let k = 0; k <= EDGE_SAMPLES; k++) {
    const t = k / EDGE_SAMPLES;
    take(t * (nx - 1), 0);
    take(t * (nx - 1), ny - 1);
    take(0, t * (ny - 1));
    take(nx - 1, t * (ny - 1));
  }
  // Its cells there: a step of its finer cell east and north from its middle, taken over.
  const middle = reliefNodeToMap(meta, (nx - 1) / 2, (ny - 1) / 2);
  const step = Math.min(
    Math.abs(meta.grid.cell[0]),
    Math.abs(meta.grid.cell[1]),
  );
  const [mx, my] = converter.forward(middle);
  const cellX = Math.abs(
    converter.forward([middle[0] + step, middle[1]])[0] - mx,
  );
  const cellY = Math.abs(
    converter.forward([middle[0], middle[1] + step])[1] - my,
  );
  if (
    !(west <= east && south <= north) ||
    !(cellX > 0 && cellY > 0 && Number.isFinite(cellX + cellY))
  )
    throw new Error(
      `reprojectRelief: no part of relief '${meta.id}' lies in ${crs}`,
    );
  const sizeX = Math.ceil((east - west) / cellX) + 3;
  const sizeY = Math.ceil((north - south) / cellY) + 3;
  if (sizeX * sizeY > maxNodes)
    throw new Error(
      `reprojectRelief: relief '${meta.id}' would take ${sizeX} x ${sizeY} nodes in ${crs}, more than ${maxNodes}`,
    );
  // A node to spare round it: the south-west node one cell past its extent.
  const originX = west - cellX;
  const originY = south - cellY;
  const topY = originY + (sizeY - 1) * cellY;

  // The source's node (fractional) under each lattice point of the new grid: NaN where the map
  // does not reach.
  const stops = (size: number) => {
    const at: number[] = [];
    for (let k = 0; k < size - 1; k += LATTICE) at.push(k);
    at.push(size - 1);
    return at;
  };
  const atX = stops(sizeX);
  const atY = stops(sizeY);
  const n = atX.length;
  const cols = new Float64Array(n * atY.length);
  const rows = new Float64Array(n * atY.length);
  atY.forEach((j, b) => {
    atX.forEach((i, a) => {
      const [sx, sy] = converter.inverse([
        originX + i * cellX,
        topY - j * cellY,
      ]);
      const finite = Number.isFinite(sx) && Number.isFinite(sy);
      const [col, row] = finite ? reliefMapToNode(meta, sx, sy) : [NaN, NaN];
      cols[b * n + a] = col;
      rows[b * n + a] = row;
    });
  });

  // A source's height at its node (`col`, `row`), bilinearly from the four round it.
  const lastX = nx - 1;
  const lastY = ny - 1;
  const heightAt = (col: number, row: number) => {
    // NaN fails each test: past the map's reach is past the edge.
    if (
      !(
        col >= -1e-9 &&
        row >= -1e-9 &&
        col <= lastX + 1e-9 &&
        row <= lastY + 1e-9
      )
    )
      return NaN;
    const c = Math.min(Math.max(col, 0), lastX);
    const r = Math.min(Math.max(row, 0), lastY);
    const x0 = Math.min(Math.floor(c), Math.max(lastX - 1, 0));
    const y0 = Math.min(Math.floor(r), Math.max(lastY - 1, 0));
    const x1 = Math.min(x0 + 1, lastX);
    const y1 = Math.min(y0 + 1, lastY);
    const tx = x1 > x0 ? c - x0 : 0;
    const ty = y1 > y0 ? r - y0 : 0;
    let sum = 0;
    let weight = 0;
    const add = (x: number, y: number, w: number) => {
      const value = values[y * nx + x];
      if (w <= 0 || !(value === value)) return;
      sum += value * w;
      weight += w;
    };
    add(x0, y0, (1 - tx) * (1 - ty));
    add(x1, y0, tx * (1 - ty));
    add(x0, y1, (1 - tx) * ty);
    add(x1, y1, tx * ty);
    return weight >= 0.5 ? sum / weight : NaN;
  };

  const out = new Float32Array(sizeX * sizeY);
  let min = Infinity;
  let max = -Infinity;
  // Each cell of the lattice (at least one: the grid has three nodes a side at least), its
  // nodes interpolated between its four corners; those on a side shared by two, twice alike.
  for (let b = 0; b + 1 < atY.length; b++) {
    const j0 = atY[b];
    const j1 = atY[b + 1];
    for (let a = 0; a + 1 < n; a++) {
      const i0 = atX[a];
      const i1 = atX[a + 1];
      const k = b * n + a;
      for (let j = j0; j <= j1; j++) {
        const tv = (j - j0) / (j1 - j0);
        for (let i = i0; i <= i1; i++) {
          const tu = (i - i0) / (i1 - i0);
          const col =
            (cols[k] * (1 - tu) + cols[k + 1] * tu) * (1 - tv) +
            (cols[k + n] * (1 - tu) + cols[k + n + 1] * tu) * tv;
          const row =
            (rows[k] * (1 - tu) + rows[k + 1] * tu) * (1 - tv) +
            (rows[k + n] * (1 - tu) + rows[k + n + 1] * tu) * tv;
          const height = heightAt(col, row);
          out[j * sizeX + i] = height;
          if (height < min) min = height;
          if (height > max) max = height;
        }
      }
    }
  }

  return {
    meta: {
      ...meta,
      crs,
      grid: {
        origin: [originX, originY],
        cell: [cellX, cellY],
        size: [sizeX, sizeY],
      },
      min: min <= max ? min : 0,
      max: min <= max ? max : 0,
    },
    values: out,
  };
}
