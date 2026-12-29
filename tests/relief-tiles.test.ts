import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { gridToRelief } from '../src/sdk/data/relief/grid-to-relief';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildGeoReliefTile,
  geoReliefTileHeightAt,
  ReliefInterpolation,
  ReliefLayer,
  ReliefReader,
  ReliefTileSource,
  reliefTileDrawnCells,
  reliefTileDrawnNode,
  sampleReliefSource,
} from '../src/sdk/geometries/relief-tiles';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';

const UTM = '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs';
const LONLAT = '+proj=longlat +datum=WGS84 +no_defs';
const CELLS = 32;

function storeOf(...reliefs: ReliefData[]) {
  const calls: { id: string; window?: ReliefWindow }[] = [];
  const read = async (dataType: string, id: string, window?: ReliefWindow) => {
    const relief = reliefs.find(r => r.meta.id === id);
    if (!relief) return null;
    if (dataType === 'relief-meta') return relief.meta;
    calls.push({ id, window });
    return reliefWindow(relief, window!);
  };
  return { reader: new ReliefReader(read), calls };
}

// A depth-13 tile near the equator: 45 × 2⁻¹¹ degrees a side (some 2.4 km), 32 cells of 76 m.
// Its corners and cells are exact in binary, so a grid of its cells, their halves or their
// doubles from a node of it holds its nodes.
const KEY = geoTileKeyAt(13, 10.01, 0.51);
const [WEST, NORTH, SPAN] = geoTileRegion(KEY);
const STEP = SPAN / CELLS;
// Metres a degree east and north there (the ellipsoid's at the equator): near enough.
const EAST_M = 111319.49;
const NORTH_M = 110574.39;
// Metres east and south of the tile's north-west corner.
const metresEast = (lon: number) => (lon - WEST) * EAST_M;
const metresSouth = (lat: number) => (NORTH - lat) * NORTH_M;
// Where node (u, v) of the tile lies, its border included (0 and `CELLS` + 2), with `per` nodes
// a cell of the tile's.
const nodeLon = (u: number, per = 1) => WEST + ((u - 1) * STEP) / per;
const nodeLat = (v: number, per = 1) => NORTH - ((v - 1) * STEP) / per;
// Height at node (u, v) of a tile of `CELLS` cells.
const nodeAt = (tile: { heights: Float32Array }, u: number, v: number) =>
  tile.heights[v * (CELLS + 3) + u];

// A grid in longitude and latitude of `cell` degrees from the south-west corner of `bounds`
// (west, south, east, north), its height `height(lon, lat)`, NaN outside `inside`.
function geoGrid(
  id: string,
  height: (lon: number, lat: number) => number,
  cell: number,
  [west, south, east, north]: [number, number, number, number],
  inside: (lon: number, lat: number) => boolean = () => true,
): ReliefData {
  const nx = Math.round((east - west) / cell) + 1;
  const ny = Math.round((north - south) / cell) + 1;
  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const lon = west + col * cell;
      const lat = south + (ny - 1 - row) * cell;
      values[row * nx + col] = inside(lon, lat) ? height(lon, lat) : NaN;
    }
  }
  return gridToRelief(
    {
      values,
      size: [nx, ny],
      origin: [west, south],
      cell: [cell, cell],
      crs: LONLAT,
    },
    { id, name: id },
  );
}

// The tile and some `margin` of its cells about it, for a grid of `cell` degrees: its corners
// on the grid's nodes.
function aroundTile(
  cell: number,
  margin = 4,
): [number, number, number, number] {
  const pad = Math.ceil((margin * STEP) / cell) * cell;
  return [WEST - pad, NORTH - SPAN - pad, WEST + SPAN + pad, NORTH + pad];
}

const geoSource = (layers: ReliefLayer[], base = -120) => ({ layers, base });

describe('buildGeoReliefTile', () => {
  it('reads a layer onto the tile, its border included', async () => {
    // A plane: it rises 0.01 a metre east and 0.02 south, 0 at the tile's north-west corner.
    const plane = (lon: number, lat: number) =>
      0.01 * metresEast(lon) + 0.02 * metresSouth(lat);
    const { reader } = storeOf(geoGrid('plane', plane, STEP, aroundTile(STEP)));
    const tile = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'plane' }]),
      KEY,
      CELLS,
    );
    for (const [u, v] of [
      [0, 0],
      [1, 1],
      [17, 9],
      [CELLS + 2, CELLS + 2],
    ])
      expect(nodeAt(tile, u, v)).toBeCloseTo(plane(nodeLon(u), nodeLat(v)), 3);
    expect(tile.min).toBeCloseTo(0, 3);
    expect(tile.max).toBeCloseTo(plane(WEST + SPAN, NORTH - SPAN), 3);
    // A plane is drawn exactly by any triangles.
    expect(tile.error).toBeLessThan(1e-3);
    expect(tile.layers.every(id => id === 1)).toBe(true);
    // As fine as the data, but it meets the sea's level at its corner: a coast, which takes
    // a few cells to a data cell to stay put.
    expect(tile.leaf).toBe(false);

    // Read back anywhere on it, between its nodes too, and clamped at its edges.
    for (const [fu, fv] of [
      [0, 0],
      [0.3858, 0.8594],
      [1, 1],
      [0.0172, 0.9997],
    ]) {
      const lon = WEST + fu * SPAN;
      const lat = NORTH - fv * SPAN;
      expect(geoReliefTileHeightAt(tile, lon, lat)).toBeCloseTo(
        plane(lon, lat),
        3,
      );
    }
    expect(
      geoReliefTileHeightAt(tile, WEST - 0.2 * SPAN, NORTH - 1.3 * SPAN),
    ).toBeCloseTo(plane(WEST, NORTH - SPAN), 3);
  });

  it('is the flat base where no layer has data, and never split', async () => {
    const { reader } = storeOf();
    const tile = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'missing' }], -95),
      KEY,
      CELLS,
    );
    expect(tile.heights.every(h => h === -95)).toBe(true);
    expect(tile.min).toBe(-95);
    expect(tile.max).toBe(-95);
    expect(tile.error).toBe(0);
    expect(tile.leaf).toBe(true);
    expect(tile.layers.every(id => id === 0)).toBe(true);

    // No layers at all (a GeoRelief that is the flat seabed alone): the same, nothing read.
    const store = storeOf();
    const flat = await buildGeoReliefTile(
      store.reader,
      geoSource([], -95),
      KEY,
      CELLS,
    );
    expect(flat.heights.every(h => h === -95)).toBe(true);
    expect(flat.leaf).toBe(true);
    expect(store.calls).toEqual([]);
  });

  it('reads the coarsest level no coarser than its cells', async () => {
    // A depth-10 tile's cells 8.5 times the data's: level 3, and level 2 for its half-cell
    // points. The data, 101 nodes a side, over part of it.
    const key = geoTileKeyAt(10, 10.01, 0.51);
    const [west, north, span] = geoTileRegion(key);
    const cell = span / CELLS / 8.5;
    const corner = [west + 0.1 * span, north - 0.1 * span];
    const { reader, calls } = storeOf(
      geoGrid('plane', () => -50, cell, [
        corner[0],
        corner[1] - 100 * cell,
        corner[0] + 100 * cell,
        corner[1],
      ]),
    );
    const coarse = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'plane' }]),
      key,
      CELLS,
    );
    const levels = new Set(calls.map(call => call.window!.level));
    expect(levels.has(3)).toBe(true);
    expect(levels.has(2)).toBe(true);
    // Level 0 only once, whole: where the layer's distance to its edge is measured.
    expect(calls.filter(call => call.window!.level === 0).length).toBe(1);
    expect(coarse.leaf).toBe(false);
    // Every request is a block.
    for (const { window } of calls) {
      expect(window!.count).toEqual([128, 128]);
      expect(window!.first[0] % 128).toBe(0);
      expect(window!.first[1] % 128).toBe(0);
    }
  });

  it('lets a later layer win where it has data, faded in over its feather', async () => {
    // A layer at -100 and, from node column 11 east and node row 11 south, a finer one at -50,
    // reaching a feather and more past the tile.
    const edgeLon = nodeLon(11);
    const edgeLat = nodeLat(11);
    const { reader } = storeOf(
      geoGrid('wide', () => -100, STEP, aroundTile(STEP)),
      geoGrid(
        'near',
        () => -50,
        STEP / 2,
        aroundTile(STEP / 2, 12),
        (lon, lat) => lon >= edgeLon && lat <= edgeLat,
      ),
    );
    const tile = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'wide' }, { id: 'near', feather: 500 }]),
      KEY,
      CELLS,
    );
    // Node (3, 3): outside the near layer.
    expect(nodeAt(tile, 3, 3)).toBeCloseTo(-100, 3);
    // Node (31, 31): 20 cells (some 1.5 km) inside it, past the feather.
    expect(nodeAt(tile, 31, 31)).toBeCloseTo(-50, 3);
    expect(tile.layers[31 * (CELLS + 3) + 31]).toBe(2);
    // Node (14, 31): 3 cells (some 230 m) inside it, part way.
    const between = nodeAt(tile, 14, 31);
    expect(between).toBeGreaterThan(-100);
    expect(between).toBeLessThan(-50);
    // A finer layer under the tile lets it split.
    expect(tile.leaf).toBe(false);
  });

  it('measures how far its triangles stray from the data', async () => {
    // A bump 300 m wide at the tile's middle, the data a quarter of its cells.
    const midLon = WEST + SPAN / 2;
    const midLat = NORTH - SPAN / 2;
    const bump = (lon: number, lat: number) =>
      -100 +
      30 *
        Math.exp(
          -(((lon - midLon) * EAST_M) ** 2 + ((lat - midLat) * NORTH_M) ** 2) /
            300 ** 2,
        );
    const { reader } = storeOf(
      geoGrid('bump', bump, STEP / 4, aroundTile(STEP / 4)),
    );
    const source = geoSource([{ id: 'bump' }]);
    const coarse = await buildGeoReliefTile(reader, source, KEY, CELLS);
    // Two depths finer, its corner at the bump's top.
    const fine = await buildGeoReliefTile(
      reader,
      source,
      geoTileKeyAt(15, midLon + SPAN / 16, midLat - SPAN / 16),
      CELLS,
    );
    expect(coarse.error).toBeGreaterThan(0.5);
    expect(fine.error).toBeLessThan(coarse.error);
    expect(coarse.max).toBeGreaterThan(-75);
  });

  // A grid of some 10 m over ±3 km about (10°, 0.5°) holding a patch alone, and a flat seabed of
  // some 110 m about it: what a root (626 km cells) reads.
  const D = 10 / EAST_M;
  const [LON0, LAT0] = [10, 0.5];
  const patchGrid = (
    id: string,
    height: (lon: number, lat: number) => number,
    half: number,
  ) =>
    geoGrid(
      id,
      height,
      D,
      [LON0 - 300 * D, LAT0 - 300 * D, LON0 + 300 * D, LAT0 + 300 * D],
      (lon, lat) =>
        Math.abs(lon - LON0) <= half * D && Math.abs(lat - LAT0) <= half * D,
    );
  const flat = () =>
    geoGrid('flat', () => -100, 0.001, [
      LON0 - 0.03,
      LAT0 - 0.03,
      LON0 + 0.03,
      LAT0 + 0.03,
    ]);
  const ROOT = geoTileKeyAt(0, LON0, LAT0);

  it('counts the detail of a layer too small for its own cells to see', async () => {
    // A hill 50 m wide in a 1 km patch, over a flat seabed: averaged away at a root's cells,
    // yet 30 m tall.
    const patch = patchGrid(
      'patch',
      (lon, lat) =>
        -100 +
        30 *
          Math.exp(
            -(((lon - LON0) * EAST_M) ** 2 + ((lat - LAT0) * NORTH_M) ** 2) /
              50 ** 2,
          ),
      50,
    );
    const { reader } = storeOf(flat(), patch);
    const root = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'flat' }, { id: 'patch' }], -100),
      ROOT,
      CELLS,
    );
    expect(root.max).toBeLessThan(-95);
    expect(root.error).toBeGreaterThan(25);
    // Without the patch the root is as flat as its data, and the base under it.
    const plain = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'flat' }], -100),
      ROOT,
      CELLS,
    );
    expect(plain.error).toBeLessThan(0.01);
  });

  it('sees a layer too small for the level it reads to hold a value of', async () => {
    // A 300 m patch, 50 m above a flat seabed: under half of every value of the level a root
    // reads it at, so that level holds none of it; the layer's detail does.
    const { reader } = storeOf(
      flat(),
      patchGrid('patch', () => -50, 15),
    );
    const root = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'flat' }, { id: 'patch' }], -100),
      ROOT,
      CELLS,
    );
    expect(root.max).toBeLessThan(-95);
    expect(root.error).toBeGreaterThan(45);
    expect(root.reads?.find(read => read.layer === 1)).toMatchObject({
      finer: true,
      gave: 0,
      low: -50,
      high: -50,
    });
  });
});

// A grid of `cell` metres over map X -1000..4900 and Y -5000..900 (scene Z = -Y) in UTM, its
// height `height(x, y)`: laid out in longitude and latitude as the reader reads it.
function grid(
  id: string,
  height: (x: number, y: number) => number,
  cell = 100,
): ReliefData {
  const nx = Math.round(5900 / cell) + 1;
  const ny = Math.round(5900 / cell) + 1;
  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const x = -1000 + col * cell;
      const y = -5000 + (ny - 1 - row) * cell;
      values[row * nx + col] = height(x, y);
    }
  }
  return gridToRelief(
    {
      values,
      size: [nx, ny],
      origin: [-1000, -5000],
      cell: [cell, cell],
      crs: UTM,
    },
    { id, name: id },
  );
}

const frame = { projection: UTM, origin: [0, 0] as [number, number] };
const source = (
  layers: ReliefTileSource['layers'],
  base = -120,
): ReliefTileSource => ({ frame, layers, base });

describe('sampleReliefSource', () => {
  it('reads a relief onto any grid, rotated too', async () => {
    const { reader } = storeOf(grid('plane', (x, y) => 0.01 * x - 0.02 * y));
    // 30° from scene X, 40 m along the columns and 60 m along the rows.
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const origin: [number, number] = [500, 400];
    const u: [number, number] = [40 * c, 40 * s];
    const v: [number, number] = [-60 * s, 60 * c];
    const heights = await sampleReliefSource(
      reader,
      source([{ id: 'plane' }]),
      { origin, u, v, size: [21, 13] },
    );
    expect(heights.length).toBe(21 * 13);
    for (const [col, row] of [
      [0, 0],
      [20, 0],
      [7, 5],
      [20, 12],
    ]) {
      const x = origin[0] + col * u[0] + row * v[0];
      const z = origin[1] + col * u[1] + row * v[1];
      expect(heights[row * 21 + col]).toBeCloseTo(0.01 * x + 0.02 * z, 3);
    }
  });

  it('merges as the tiles do', async () => {
    // In a map of longitude and latitude (scene X east, Z south, in degrees), a grid on the
    // tile's nodes takes the tile's heights. Without a feather: it is in scene units, metres
    // for a tile and degrees here.
    const reliefs = () => [
      geoGrid('wide', () => -100, STEP, aroundTile(STEP)),
      geoGrid(
        'near',
        () => -50,
        0.75 * STEP,
        aroundTile(0.75 * STEP),
        (lon, lat) => lon >= nodeLon(11.5) && lat <= nodeLat(11.5),
      ),
    ];
    const layers = [{ id: 'wide' }, { id: 'near' }];
    const tile = await buildGeoReliefTile(
      storeOf(...reliefs()).reader,
      geoSource(layers),
      KEY,
      CELLS,
    );
    const heights = await sampleReliefSource(
      storeOf(...reliefs()).reader,
      {
        frame: { projection: LONLAT, origin: [0, 0] },
        layers,
        base: -120,
      },
      {
        origin: [nodeLon(0), -nodeLat(0)],
        u: [STEP, 0],
        v: [0, STEP],
        size: [CELLS + 3, CELLS + 3],
      },
    );
    let worst = 0;
    let where = -1;
    for (let k = 0; k < heights.length; k++) {
      const apart = Math.abs(heights[k] - tile.heights[k]);
      if (apart > worst) [worst, where] = [apart, k];
    }
    expect(worst, `at node ${where}`).toBeLessThan(1e-3);
    // Both layers show on it.
    expect(Math.min(...heights)).toBeCloseTo(-100, 3);
    expect(Math.max(...heights)).toBeCloseTo(-50, 3);
  });

  it('is the base where no layer has data', async () => {
    const heights = await sampleReliefSource(
      storeOf().reader,
      source([{ id: 'missing' }], -80),
      { origin: [0, 0], u: [10, 0], v: [0, 10], size: [4, 3] },
    );
    expect(Array.from(heights)).toEqual(new Array(12).fill(-80));
  });

  it('reads a single point, a row and a column: a route', async () => {
    const plane = (x: number, z: number) => 0.01 * x + 0.02 * z;
    const { reader } = storeOf(grid('plane', (x, y) => 0.01 * x - 0.02 * y));
    for (const size of [
      [1, 1],
      [5, 1],
      [1, 5],
    ] as [number, number][]) {
      const heights = await sampleReliefSource(
        reader,
        source([{ id: 'plane' }]),
        { origin: [500, 400], u: [30, 10], v: [-10, 30], size },
      );
      for (let row = 0; row < size[1]; row++) {
        for (let col = 0; col < size[0]; col++) {
          const x = 500 + col * 30 - row * 10;
          const z = 400 + col * 10 + row * 30;
          expect(heights[row * size[0] + col]).toBeCloseTo(plane(x, z), 3);
        }
      }
    }
  });
});

describe('layer precedence', () => {
  // A plane at half the tile's cells, and a bumpy grid at twice them, both over all of the tile.
  const planeAt = (lon: number, lat: number) =>
    0.01 * metresEast(lon) + 0.02 * metresSouth(lat);
  const fine = (inside?: (lon: number, lat: number) => boolean) =>
    geoGrid('fine', planeAt, STEP / 2, aroundTile(STEP / 2), inside);
  const coarse = () =>
    geoGrid(
      'coarse',
      (lon, lat) =>
        -50 +
        40 * Math.sin(metresEast(lon) / 300) * Math.cos(metresSouth(lat) / 250),
      2 * STEP,
      aroundTile(2 * STEP),
    );
  const plane = (u: number, v: number) => planeAt(nodeLon(u), nodeLat(v));

  // The tile from the coarse layer alone.
  const coarseAlone = async () =>
    buildGeoReliefTile(
      storeOf(coarse()).reader,
      geoSource([{ id: 'coarse' }]),
      KEY,
      CELLS,
    );

  it('the finest wins where it has data, whatever the order listed', async () => {
    for (const layers of [
      [{ id: 'fine' }, { id: 'coarse' }],
      [{ id: 'coarse' }, { id: 'fine' }],
    ]) {
      const { reader } = storeOf(fine(), coarse());
      const tile = await buildGeoReliefTile(
        reader,
        geoSource(layers),
        KEY,
        CELLS,
      );
      for (const [u, v] of [
        [1, 1],
        [17, 9],
        [CELLS + 1, CELLS + 1],
      ])
        expect(nodeAt(tile, u, v)).toBeCloseTo(plane(u, v), 3);
      // Covered wholly, the coarse layer is not merged, nor does its bumps' detail count.
      expect(tile.reads?.map(read => layers[read.layer].id)).toEqual(['fine']);
      expect(tile.error).toBeLessThan(1e-3);
      expect(
        tile.layers.every(
          id => id === layers.findIndex(l => l.id === 'fine') + 1,
        ),
      ).toBe(true);
    }
  });

  it('a higher priority wins over a finer layer', async () => {
    const { reader } = storeOf(fine(), coarse());
    const tile = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'coarse', priority: 1 }, { id: 'fine' }]),
      KEY,
      CELLS,
    );
    expect(nodeAt(tile, 17, 9)).toBeCloseTo(
      nodeAt(await coarseAlone(), 17, 9),
      4,
    );
    expect(tile.reads?.map(read => read.layer)).toEqual([0]);
  });

  it('reads what lies under a layer where it does not cover the tile', async () => {
    // The fine plane only west of node column 17: the coarse grid fills the east.
    const { reader } = storeOf(
      fine(lon => lon < nodeLon(17)),
      coarse(),
    );
    const tile = await buildGeoReliefTile(
      reader,
      geoSource([{ id: 'coarse' }, { id: 'fine' }]),
      KEY,
      CELLS,
    );
    expect(tile.reads?.map(read => read.layer)).toEqual([0, 1]);
    expect(nodeAt(tile, 5, 9)).toBeCloseTo(plane(5, 9), 3);
    expect(nodeAt(tile, 31, 9)).toBeCloseTo(
      nodeAt(await coarseAlone(), 31, 9),
      4,
    );
  });
});

describe('detail: heights finer than the triangles drawn', () => {
  // Bumps under the sea, the data half the tile's cells: at detail 2 the tile holds a node on
  // each of the data's, and draws its 32 cells of 76 m.
  const bumps = (lon: number, lat: number) =>
    -60 +
    20 * Math.sin(metresEast(lon) / 170) * Math.cos(metresSouth(lat) / 130);
  const build = (detail: number) =>
    buildGeoReliefTile(
      storeOf(geoGrid('bumps', bumps, STEP / 2, aroundTile(STEP / 2))).reader,
      geoSource([{ id: 'bumps' }]),
      KEY,
      CELLS * detail,
      false,
      detail,
    );

  it('holds the data at every node of its own, draws a node every `detail` of them', async () => {
    const tile = await build(2);
    expect(tile.cells).toBe(2 * CELLS);
    expect(reliefTileDrawnCells(tile)).toBe(CELLS);
    const nodes = 2 * CELLS + 3;
    for (const [u, v] of [
      [1, 1],
      [2, 1],
      [17, 40],
      [2 * CELLS + 1, 2 * CELLS + 1],
    ])
      expect(tile.heights[v * nodes + u]).toBeCloseTo(
        bumps(nodeLon(u, 2), nodeLat(v, 2)),
        3,
      );
    const drawn = reliefTileDrawnNode(tile);
    expect(drawn(3, 5)).toBe(tile.heights[(1 + 10) * nodes + 1 + 6]);
  });

  it('measures its error on the triangles drawn, and is sharp before it is a leaf', async () => {
    const fine = await build(2);
    // As fine as the data: nothing finer to shade, but its triangles span two data cells.
    expect(fine.sharp).toBe(true);
    expect(fine.leaf).toBe(false);
    // The data between its drawn nodes, off the triangles.
    const drawn = reliefTileDrawnNode(fine);
    let most = 0;
    for (let j = 0; j < CELLS; j++)
      for (let i = 0; i < CELLS; i++) {
        const mid = bumps(nodeLon(2 * i + 2, 2), nodeLat(2 * j + 2, 2));
        most = Math.max(
          most,
          Math.abs(mid - (drawn(i + 1, j) + drawn(i, j + 1)) / 2),
        );
      }
    expect(fine.error).toBeGreaterThanOrEqual(most - 1e-3);
    const coarse = await build(1);
    expect(coarse.sharp ?? coarse.leaf).toBe(false);
    expect(coarse.leaf).toBe(false);
  });

  describe('read finer than the data', () => {
    // Data at twice the tile's cells, a smooth swell: its slope turns by at most 30/400² a
    // metre east.
    const swell = (lon: number, lat: number) =>
      -60 +
      30 * Math.sin(metresEast(lon) / 400) * Math.cos(metresSouth(lat) / 300);
    const DATA = 2 * STEP;
    const data = () => geoGrid('swell', swell, DATA, aroundTile(DATA));
    // At detail 2 a tile holds a height every half of its drawn cells: at depth 13 four to the
    // data's cell.
    const buildOver = (
      key: number,
      cells: number,
      interpolation?: ReliefInterpolation,
    ) =>
      buildGeoReliefTile(
        storeOf(data()).reader,
        { ...geoSource([{ id: 'swell' }]), interpolation },
        key,
        2 * cells,
        false,
        2,
      );
    const eastOf =
      (tile: { normals: Uint16Array }, nodes: number) =>
      (u: number, v: number) =>
        DataUtils.fromHalfFloat(tile.normals[2 * (v * nodes + u)]);

    it.each(['smooth', 'linear'] as const)(
      'lights it as a tile no finer than the data would be, read %s: no flat facet nor spot a data cell wide',
      async interpolation => {
        const tile = await buildOver(KEY, CELLS, interpolation);
        const nodes = 2 * CELLS + 3;
        const east = eastOf(tile, nodes);
        // Read bilinearly, the heights' slope holds across each data cell and turns a cell's
        // worth at its edges: taken a node apart, the light turned at once there, by up to
        // twice `smooth` between two nodes. The data's own slope, blended between its values,
        // turns about as much from node to node as the swell's.
        const smooth = (30 / 400 ** 2) * (STEP / 2) * EAST_M;
        let worst = 0;
        let where = '';
        for (let v = 8; v < nodes - 8; v += 7)
          for (let u = 8; u < nodes - 9; u++) {
            const step = Math.abs(east(u + 1, v) - east(u, v));
            if (step > worst) [worst, where] = [step, `${u}, ${v}`];
          }
        expect(worst, `at node ${where}`).toBeLessThan(1.5 * smooth);
      },
    );

    it('reads it straight from value to value when asked to', async () => {
      const tile = await buildOver(KEY, CELLS, 'linear');
      const nodes = 2 * CELLS + 3;
      // Node (7, 10) lies 1.5 of the data's cells east of the tile's corner and 2.25 south.
      const at = (u: number, v: number) => tile.heights[v * nodes + u];
      const value = (col: number, row: number) =>
        swell(WEST + col * DATA, NORTH - row * DATA);
      const bilinear =
        (value(1, 2) * 0.5 + value(2, 2) * 0.5) * 0.75 +
        (value(1, 3) * 0.5 + value(2, 3) * 0.5) * 0.25;
      expect(at(7, 10)).toBeCloseTo(bilinear, 3);
    });

    // Rough ground about the sea's level, a value every four nodes: steps, single peaks and pits.
    const rough = (lon: number, lat: number) => {
      const i = Math.round((lon - WEST) / DATA);
      const j = Math.round((NORTH - lat) / DATA);
      return 30 * Math.sin(i * 12.9898 + j * 78.233) - 8;
    };
    const buildRough = (interpolation: ReliefInterpolation, key = KEY) =>
      buildGeoReliefTile(
        storeOf(geoGrid('rough', rough, DATA, aroundTile(DATA))).reader,
        { ...geoSource([{ id: 'rough' }]), interpolation },
        key,
        2 * CELLS,
        false,
        2,
      );

    it('reads it smoothly: every value kept, never past the four about it, its slope turning gradually', async () => {
      const nodes = 2 * CELLS + 3;
      const smooth = (await buildRough('smooth')).heights;
      const linear = (await buildRough('linear')).heights;
      let kept = 0;
      let past = 0;
      const turns = { smooth: 0, linear: 0 };
      for (let v = 5; v < nodes - 5; v++)
        for (let u = 5; u < nodes - 5; u++) {
          const k = v * nodes + u;
          const col = Math.floor((u - 1) / 4);
          const row = Math.floor((v - 1) / 4);
          const four = [0, 1].flatMap(b =>
            [0, 1].map(a =>
              rough(WEST + (col + a) * DATA, NORTH - (row + b) * DATA),
            ),
          );
          if ((u - 1) % 4 === 0 && (v - 1) % 4 === 0)
            kept = Math.max(kept, Math.abs(smooth[k] - four[0]));
          past = Math.max(
            past,
            smooth[k] - Math.max(...four),
            Math.min(...four) - smooth[k],
          );
          // How much the slope turns at a node on an edge of the data's cells, east.
          if ((u - 1) % 4 === 0)
            for (const [name, h] of [
              ['smooth', smooth],
              ['linear', linear],
            ] as const)
              turns[name] = Math.max(
                turns[name],
                Math.abs(h[k + 1] - 2 * h[k] + h[k - 1]),
              );
        }
      expect(kept).toBeLessThan(1e-3);
      expect(past).toBeLessThan(1e-3);
      expect(turns.smooth).toBeLessThan(0.75 * turns.linear);
    });

    it('reads one height at a point smoothly, whatever the tile and its depth', async () => {
      const wide = await buildRough('smooth');
      const west = geoTileKeyAt(14, WEST + SPAN / 4, NORTH - SPAN / 4);
      const fine = await buildRough('smooth', west);
      const nodes = 2 * CELLS + 3;
      let apart = 0;
      // Each node of the wide tile's north-west quarter is every other one of the fine tile's.
      for (let v = 1; v <= CELLS + 1; v++)
        for (let u = 1; u <= CELLS + 1; u++)
          apart = Math.max(
            apart,
            Math.abs(
              wide.heights[v * nodes + u] -
                fine.heights[(2 * v - 1) * nodes + 2 * u - 1],
            ),
          );
      expect(apart).toBeLessThan(1e-3);
    });

    it('lights two tiles alike where they meet', async () => {
      const west = await buildOver(
        geoTileKeyAt(14, WEST + SPAN / 4, NORTH - SPAN / 4),
        CELLS,
      );
      const east = await buildOver(
        geoTileKeyAt(14, WEST + (3 * SPAN) / 4, NORTH - SPAN / 4),
        CELLS,
      );
      const nodes = 2 * CELLS + 3;
      const a = eastOf(west, nodes);
      const b = eastOf(east, nodes);
      let worst = 0;
      for (let v = 1; v < nodes - 1; v++)
        worst = Math.max(worst, Math.abs(a(nodes - 2, v) - b(1, v)));
      expect(worst).toBeLessThan(1e-3);
    });
  });
});
