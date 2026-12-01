// A probe, not a test: how far contour lines and the coast move with a relief tile's depth,
// for ways a tile could hold its heights. Off by default:
// `RELIEF_PROBE=1 npx vitest run tests/relief-contour-probe.test.ts` (needs the demo reliefs,
// `npm run generate-relief`).
//
// Over the Jæren coast and its shelf, every representation is sampled at the nodes of a
// reference (tiles far finer than any layer's data there) and compared with it per contour:
// the area on the wrong side of it over the contour's length, a mean offset in metres.
//
// - `tile ×k`: heights on a grid of k × the tile's 32 cells (k = 1 as drawn today), read
//   bilinearly as the shader reads them.
// - `coast sdf`: for the coast only, the reference's signed distance to it sampled at the
//   tile's 32-cell nodes, read bilinearly; the coast where it crosses 0.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefMeta,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildGeoReliefTileGrid,
  type GeoReliefGrid,
  RELIEF_TILE_CELLS,
  ReliefReader,
  type ReliefLayersSource,
} from '../src/sdk/geometries/relief-tiles';

const RUN = !!process.env.RELIEF_PROBE;
const DATA = join(__dirname, '..', 'public', 'relief');
const HAS_DATA = existsSync(join(DATA, 'relief-meta.json'));

const LAYERS: ReliefLayersSource['layers'] = [
  { id: 'etopo-2022-world' },
  { id: 'etopo-2022-nordic', feather: 20000 },
  { id: 'etopo-2022-15s-sw-norway', feather: 3000 },
  { id: 'emodnet-2020-sw-norway', feather: 1500 },
  { id: 'emodnet-2020-volve', feather: 500 },
];
const BASE = -100;
const REGION = { west: 5.2, east: 5.9, south: 58.55, north: 58.9 };
const ALIGN_DEPTH = 9;
const REFERENCE_DEPTH = 14;
const DEPTHS = [9, 10, 11, 12, 13];
const FACTORS = [1, 2, 4];
const LEVELS = [-100, -50, -20, 0, 20, 50, 100];
const METRES_PER_DEGREE = (Math.PI / 180) * 6.385e6;

function loadReliefs(): ReliefData[] {
  const metas = JSON.parse(
    readFileSync(join(DATA, 'relief-meta.json'), 'utf8'),
  ) as Record<string, ReliefMeta>;
  return LAYERS.map(({ id }) => {
    const bytes = readFileSync(join(DATA, `${id}.bin`));
    const values = new Float32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    return { meta: metas[id], values };
  });
}

function readerOf(reliefs: ReliefData[]) {
  return new ReliefReader(
    async (dataType: string, id: string, window?: ReliefWindow) => {
      const relief = reliefs.find(r => r.meta.id === id);
      if (!relief) return null;
      if (dataType === 'relief-meta') return relief.meta;
      return reliefWindow(relief, window!);
    },
  );
}

// The tiles of `depth` over the region, aligned to ALIGN_DEPTH's.
function request(depth: number) {
  const span = 180 / 2 ** ALIGN_DEPTH;
  const c0 = Math.floor((REGION.west + 180) / span);
  const c1 = Math.floor((REGION.east + 180) / span);
  const r0 = Math.floor((90 - REGION.north) / span);
  const r1 = Math.floor((90 - REGION.south) / span);
  const scale = 2 ** (depth - ALIGN_DEPTH);
  return {
    depth,
    firstColumn: c0 * scale,
    tileColumns: (c1 - c0 + 1) * scale,
    firstRow: r0 * scale,
    tileRows: (r1 - r0 + 1) * scale,
  };
}

// Bilinear in `grid` at its node (x, y), fractional.
function sampleAt(grid: GeoReliefGrid, x: number, y: number): number {
  const x0 = Math.min(Math.max(Math.floor(x), 0), grid.columns - 2);
  const y0 = Math.min(Math.max(Math.floor(y), 0), grid.rows - 2);
  const fx = x - x0;
  const fy = y - y0;
  const h = grid.heights;
  const w = grid.columns;
  return (
    (h[y0 * w + x0] * (1 - fx) + h[y0 * w + x0 + 1] * fx) * (1 - fy) +
    (h[(y0 + 1) * w + x0] * (1 - fx) + h[(y0 + 1) * w + x0 + 1] * fx) * fy
  );
}

// `grid` read at every node of the reference: both are aligned, the reference finer by
// a power of 2.
function onReference(reference: GeoReliefGrid, grid: GeoReliefGrid) {
  const ratio = reference.step / grid.step;
  const out = new Float32Array(reference.heights.length);
  for (let j = 0; j < reference.rows; j++)
    for (let i = 0; i < reference.columns; i++)
      out[j * reference.columns + i] = sampleAt(grid, i * ratio, j * ratio);
  return out;
}

type Field = { values: Float32Array; columns: number; rows: number };

// Metres between the reference's nodes, east and north, at the region's middle.
const spacingOf = (grid: GeoReliefGrid) => {
  const middle = ((REGION.south + REGION.north) / 2) * (Math.PI / 180);
  return [
    grid.step * METRES_PER_DEGREE * Math.cos(middle),
    grid.step * METRES_PER_DEGREE,
  ];
};

// A contour's length in a field (Cauchy–Crofton from the sign changes between neighbours),
// metres.
function contourLength(field: Field, level: number, dx: number, dy: number) {
  const { values, columns, rows } = field;
  let across = 0;
  let down = 0;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const above = values[j * columns + i] >= level;
      if (i + 1 < columns && above !== values[j * columns + i + 1] >= level)
        across++;
      if (j + 1 < rows && above !== values[(j + 1) * columns + i] >= level)
        down++;
    }
  return (Math.PI / 4) * (across * dy + down * dx);
}

// The mean offset of a contour in `field` from the same in `reference`: the area between
// them over the reference's length.
function offset(
  reference: Field,
  field: Field,
  level: number,
  dx: number,
  dy: number,
  referenceLevel = level,
) {
  let wrong = 0;
  for (let k = 0; k < reference.values.length; k++)
    if (reference.values[k] >= referenceLevel !== field.values[k] >= level)
      wrong++;
  const length = contourLength(reference, referenceLevel, dx, dy);
  return length > 0 ? (wrong * dx * dy) / length : 0;
}

// Squared distances along a row of `n` (1-D, Felzenszwalb & Huttenlocher), `step` apart.
function distance1d(
  f: Float64Array,
  n: number,
  step: number,
  out: Float64Array,
  v: Int32Array,
  z: Float64Array,
) {
  const s2 = step * step;
  const meet = (q: number, p: number) =>
    (f[q] + q * q * s2 - (f[p] + p * p * s2)) / (2 * s2 * (q - p));
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = meet(q, v[k]);
    while (s <= z[k]) {
      k--;
      s = meet(q, v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    out[q] = (q - v[k]) * (q - v[k]) * s2 + f[v[k]];
  }
}

// Far: no node to measure to.
const FAR = 1e20;

// Metres from each node to the nearest node where `inside` is false.
function distanceTo(
  inside: Uint8Array,
  columns: number,
  rows: number,
  dx: number,
  dy: number,
): Float64Array {
  const d = new Float64Array(columns * rows);
  for (let k = 0; k < d.length; k++) d[k] = inside[k] ? FAR : 0;
  const n = Math.max(columns, rows);
  const f = new Float64Array(n);
  const out = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) f[j] = d[j * columns + i];
    distance1d(f, rows, dy, out, v, z);
    for (let j = 0; j < rows; j++) d[j * columns + i] = out[j];
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) f[i] = d[j * columns + i];
    distance1d(f, columns, dx, out, v, z);
    for (let i = 0; i < columns; i++) d[j * columns + i] = Math.sqrt(out[i]);
  }
  return d;
}

// Per node on a contour of `reference`, metres to the same contour in `field` (to the nearest
// node across it, so within a node's spacing): sorted.
function localOffsets(
  reference: Field,
  field: Field,
  level: number,
  dx: number,
  dy: number,
): Float64Array {
  const { columns, rows } = reference;
  const above = new Uint8Array(field.values.length);
  for (let k = 0; k < above.length; k++)
    above[k] = field.values[k] >= level ? 1 : 0;
  const below = above.map(v => 1 - v);
  const toBelow = distanceTo(above, columns, rows, dx, dy);
  const toAbove = distanceTo(below, columns, rows, dx, dy);
  const out: number[] = [];
  const r = reference.values;
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const k = j * columns + i;
      const a = r[k] >= level;
      const edge =
        (i + 1 < columns && a !== r[k + 1] >= level) ||
        (j + 1 < rows && a !== r[k + columns] >= level);
      if (!edge) continue;
      // On the reference's side `a`: how far the field's contour lies from here.
      out.push(a ? (above[k] ? toBelow[k] : 0) : above[k] ? 0 : toAbove[k]);
    }
  return Float64Array.from(out).sort();
}

const quantiles = (sorted: Float64Array) =>
  sorted.length
    ? `${fmt(sorted[Math.floor(sorted.length * 0.5)])} / ${fmt(sorted[Math.floor(sorted.length * 0.95)])} / ${fmt(sorted[sorted.length - 1])}`
    : '-';

const fmt = (m: number) =>
  m >= 100 ? m.toFixed(0) : m >= 10 ? m.toFixed(1) : m.toFixed(2);

describe.skipIf(!RUN || !HAS_DATA)('relief contour probe', () => {
  it('measures contours and the coast against depth', async () => {
    const reliefs = loadReliefs();
    const build = async (
      depth: number,
      cells: number,
      layers = LAYERS,
    ): Promise<{ grid: GeoReliefGrid; ms: number; tiles: number }> => {
      const req = request(depth);
      const t0 = performance.now();
      const grid = await buildGeoReliefTileGrid(
        readerOf(reliefs),
        { layers, base: BASE },
        req,
        cells,
      );
      return {
        grid,
        ms: performance.now() - t0,
        tiles: req.tileColumns * req.tileRows,
      };
    };
    const ref = await build(REFERENCE_DEPTH, RELIEF_TILE_CELLS);
    const reference = ref.grid;
    const [dx, dy] = spacingOf(reference);
    const referenceField: Field = {
      values: reference.heights,
      columns: reference.columns,
      rows: reference.rows,
    };
    console.log(
      `reference: depth ${REFERENCE_DEPTH}, ${reference.columns} x ${reference.rows} nodes, ${fmt(dx)} x ${fmt(dy)} m, ${ref.tiles} tiles in ${Math.round(ref.ms)} ms`,
    );
    const lengths = LEVELS.map(level =>
      contourLength(referenceField, level, dx, dy),
    );
    console.log(
      'contour length, km: ' +
        LEVELS.map((l, k) => `${l}: ${(lengths[k] / 1000).toFixed(1)}`).join(
          ', ',
        ),
    );

    // The coast's signed distance on the reference, metres, positive over land.
    const land = new Uint8Array(reference.heights.length);
    for (let k = 0; k < land.length; k++)
      land[k] = reference.heights[k] >= 0 ? 1 : 0;
    const sea = land.map(v => 1 - v);
    const toSea = distanceTo(land, reference.columns, reference.rows, dx, dy);
    const toLand = distanceTo(sea, reference.columns, reference.rows, dx, dy);
    const sdf = new Float32Array(land.length);
    for (let k = 0; k < sdf.length; k++)
      sdf[k] = land[k] ? toSea[k] - dx / 2 : -(toLand[k] - dx / 2);

    type Row = Record<string, string | number>;
    const rows: Row[] = [];
    const swaps: Row[] = [];
    const lengthRatios: Row[] = [];
    const costs: Row[] = [];
    const fields = new Map<string, Field>();
    for (const factor of FACTORS) {
      for (const depth of DEPTHS) {
        if (depth + Math.log2(factor) > REFERENCE_DEPTH) continue;
        const built = await build(depth, RELIEF_TILE_CELLS * factor);
        const field: Field = {
          values: onReference(reference, built.grid),
          columns: reference.columns,
          rows: reference.rows,
        };
        fields.set(`${factor}:${depth}`, field);
        const cell = built.grid.step * METRES_PER_DEGREE;
        const name = `tile x${factor} d${depth}`;
        const row: Row = { rep: name, 'cell m': Math.round(cell) };
        const ratio: Row = { rep: name };
        for (const level of LEVELS) {
          row[level] = fmt(offset(referenceField, field, level, dx, dy));
          const length = contourLength(field, level, dx, dy);
          const want = contourLength(referenceField, level, dx, dy);
          ratio[level] = want > 0 ? +(length / want).toFixed(2) : '-';
        }
        rows.push(row);
        lengthRatios.push(ratio);
        costs.push({
          rep: name,
          tiles: built.tiles,
          'ms/tile': +(built.ms / built.tiles).toFixed(2),
          'height KB/tile (16-bit)': +(
            ((RELIEF_TILE_CELLS * factor + 3) ** 2 * 2) /
            1024
          ).toFixed(1),
        });
        const before = fields.get(`${factor}:${depth - 1}`);
        if (before) {
          const swap: Row = { rep: `x${factor} d${depth - 1}→d${depth}` };
          for (const level of LEVELS)
            swap[level] = fmt(offset(before, field, level, dx, dy));
          swaps.push(swap);
        }
      }
    }

    // The coast from the signed distance at each depth's 32-cell nodes.
    const sdfFields = new Map<number, Field>();
    const sdfRows: Row[] = [];
    for (const depth of DEPTHS) {
      const ratio = 2 ** (REFERENCE_DEPTH - depth);
      const columns = (reference.columns - 1) / ratio + 1;
      const rowsAt = (reference.rows - 1) / ratio + 1;
      const coarse = new Float32Array(columns * rowsAt);
      for (let j = 0; j < rowsAt; j++)
        for (let i = 0; i < columns; i++)
          coarse[j * columns + i] =
            sdf[j * ratio * reference.columns + i * ratio];
      const grid: GeoReliefGrid = {
        heights: coarse,
        columns,
        rows: rowsAt,
        west: reference.west,
        north: reference.north,
        step: reference.step * ratio,
        min: 0,
        max: 0,
      };
      const field: Field = {
        values: onReference(reference, grid),
        columns: reference.columns,
        rows: reference.rows,
      };
      sdfFields.set(depth, field);
      const before = sdfFields.get(depth - 1);
      sdfRows.push({
        rep: `coast sdf d${depth}`,
        'offset m': fmt(offset(referenceField, field, 0, dx, dy)),
        'swap from d-1 m': before ? fmt(offset(before, field, 0, dx, dy)) : '-',
        'length ratio': +(
          contourLength(field, 0, dx, dy) /
          contourLength(referenceField, 0, dx, dy)
        ).toFixed(2),
      });
    }

    // How far the feather moves the coast: EMODnet's off.
    const unfeathered = await build(
      REFERENCE_DEPTH,
      RELIEF_TILE_CELLS,
      LAYERS.map(layer =>
        layer.id.startsWith('emodnet') ? { id: layer.id } : layer,
      ),
    );
    const unfeatheredField: Field = {
      values: unfeathered.grid.heights,
      columns: reference.columns,
      rows: reference.rows,
    };

    // Per point: median / 95th percentile / most, metres, for the coast, -20 m and +50 m.
    const local: Row[] = [];
    for (const depth of DEPTHS) {
      for (const factor of [1, 2]) {
        const field = fields.get(`${factor}:${depth}`);
        if (!field || depth + Math.log2(factor) >= REFERENCE_DEPTH) continue;
        const row: Row = { rep: `x${factor} d${depth} vs reference` };
        for (const level of [0, -20, 50])
          row[level] = quantiles(
            localOffsets(referenceField, field, level, dx, dy),
          );
        local.push(row);
      }
      const before = fields.get(`1:${depth - 1}`);
      const now = fields.get(`1:${depth}`);
      if (before && now) {
        const row: Row = { rep: `x1 swap d${depth - 1}→d${depth}` };
        for (const level of [0, -20, 50])
          row[level] = quantiles(localOffsets(before, now, level, dx, dy));
        local.push(row);
      }
    }
    console.log(
      '\nper point on the contour, median / p95 / most, metres (within a reference node, 20 x 38 m):',
    );
    console.table(local);
    console.log('\nmean offset from the reference, metres, by contour (m):');
    console.table(rows);
    console.log('\nshift at a swap to the next depth, metres, by contour:');
    console.table(swaps);
    console.log('\ncontour length against the reference:');
    console.table(lengthRatios);
    console.log('\nthe coast from a signed distance at the 32-cell nodes:');
    console.table(sdfRows);
    console.log('\nbuild cost:');
    console.table(costs);
    console.log(
      `\nthe coast with EMODnet unfeathered, against the demo's feathers: mean offset ${fmt(offset(referenceField, unfeatheredField, 0, dx, dy))} m; -20 m: ${fmt(offset(referenceField, unfeatheredField, -20, dx, dy))} m`,
    );
    expect(rows.length).toBeGreaterThan(0);
  }, 900_000);
});
