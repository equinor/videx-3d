import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import { gridToRelief } from '../src/sdk/data/relief/grid-to-relief';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildReliefTile,
  ReliefReader,
  reliefTileHeightAt,
  ReliefTileSource,
  reliefTileDrawnCells,
  reliefTileDrawnNode,
  sampleReliefSource,
} from '../src/sdk/geometries/relief-tiles';
import { tileKey } from '../src/sdk/tiles/tile-keys';

const UTM = '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs';
// Roots 51.2 km wide: a depth-4 tile is 3200 m, 100 m a cell.
const ROOT = 51200;
const CELLS = 32;

// A grid of `cell` metres over map X -1000..4900 and Y -5000..900 (scene Z = -Y), its
// height `height(x, y)`, NaN outside `inside`.
function grid(
  id: string,
  height: (x: number, y: number) => number,
  cell = 100,
  inside: (x: number, y: number) => boolean = () => true,
): ReliefData {
  const nx = Math.round(5900 / cell) + 1;
  const ny = Math.round(5900 / cell) + 1;
  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const x = -1000 + col * cell;
      const y = -5000 + (ny - 1 - row) * cell;
      values[row * nx + col] = inside(x, y) ? height(x, y) : NaN;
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

const frame = { projection: UTM, origin: [0, 0] as [number, number] };
const source = (
  layers: ReliefTileSource['layers'],
  base = -120,
): ReliefTileSource => ({ frame, layers, base });

// Height at tile node (u, v) of a tile at the origin with cells `cell` wide.
const nodeAt = (tile: { heights: Float32Array }, u: number, v: number) =>
  tile.heights[v * (CELLS + 3) + u];

describe('buildReliefTile', () => {
  it('reads a layer onto the tile, its border included', async () => {
    // A plane: in the scene (Z = -Y) it rises 0.01 a metre east and 0.02 south.
    const { reader } = storeOf(grid('plane', (x, y) => 0.01 * x - 0.02 * y));
    const tile = await buildReliefTile(
      reader,
      source([{ id: 'plane' }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    for (const [u, v] of [
      [0, 0],
      [1, 1],
      [17, 9],
      [CELLS + 2, CELLS + 2],
    ]) {
      const x = (u - 1) * 100;
      const z = (v - 1) * 100;
      expect(nodeAt(tile, u, v)).toBeCloseTo(0.01 * x + 0.02 * z, 3);
    }
    expect(tile.min).toBeCloseTo(0, 3);
    expect(tile.max).toBeCloseTo(0.03 * 3200, 3);
    // A plane is drawn exactly by any triangles.
    expect(tile.error).toBeLessThan(1e-3);
    expect(tile.layers.every(id => id === 1)).toBe(true);
    // As fine as the data, but it meets the sea's level at its corner: a coast, which takes
    // a few cells to a data cell to stay put.
    expect(tile.leaf).toBe(false);

    // Read back anywhere on it, between its nodes too, and clamped at its edges.
    for (const [x, z] of [
      [0, 0],
      [1234.5, 2750.25],
      [3200, 3200],
      [55, 3199],
    ]) {
      expect(reliefTileHeightAt(tile, x, z, ROOT)).toBeCloseTo(
        0.01 * x + 0.02 * z,
        3,
      );
    }
    expect(reliefTileHeightAt(tile, -500, 4000, ROOT)).toBeCloseTo(
      0.02 * 3200,
      3,
    );
  });

  it('is the flat base where no layer has data, and never split', async () => {
    const { reader } = storeOf();
    const tile = await buildReliefTile(
      reader,
      source([{ id: 'missing' }], -95),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    expect(tile.heights.every(h => h === -95)).toBe(true);
    expect(tile.min).toBe(-95);
    expect(tile.max).toBe(-95);
    expect(tile.error).toBe(0);
    expect(tile.leaf).toBe(true);
    expect(tile.layers.every(id => id === 0)).toBe(true);

    // No layers at all (a GeoRelief that is the flat seabed alone): the same, nothing read.
    const store = storeOf();
    const flat = await buildReliefTile(
      store.reader,
      source([], -95),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    expect(flat.heights.every(h => h === -95)).toBe(true);
    expect(flat.leaf).toBe(true);
    expect(store.calls).toEqual([]);
  });

  it('reads the coarsest level no coarser than its cells', async () => {
    const { reader, calls } = storeOf(grid('plane', () => -50));
    const coarse = await buildReliefTile(
      reader,
      source([{ id: 'plane' }]),
      // 800 m cells over 100 m data: level 3, and level 2 for its half-cell points.
      tileKey(1, 0, 0),
      CELLS,
      ROOT,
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
    // A wide layer at -100 and, over X 1000–4900, Y -5000 to -1000, a finer one at -50.
    const { reader } = storeOf(
      grid('wide', () => -100),
      grid(
        'near',
        () => -50,
        50,
        (x, y) => x >= 1000 && y <= -1000,
      ),
    );
    const tile = await buildReliefTile(
      reader,
      source([{ id: 'wide' }, { id: 'near', feather: 500 }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    // Scene X 200, Z 200: outside the near layer.
    expect(nodeAt(tile, 3, 3)).toBeCloseTo(-100, 3);
    // Scene X 2500, Z 2500: 1500 m inside it, past the feather.
    expect(nodeAt(tile, 26, 26)).toBeCloseTo(-50, 3);
    expect(tile.layers[26 * (CELLS + 3) + 26]).toBe(2);
    // Scene X 1200, Z 2500: 200 m inside it, part way.
    const between = nodeAt(tile, 13, 26);
    expect(between).toBeGreaterThan(-100);
    expect(between).toBeLessThan(-50);
    // A finer layer under the tile lets it split.
    expect(tile.leaf).toBe(false);
  });

  it('measures how far its triangles stray from the data', async () => {
    const bump = (x: number, y: number) =>
      -100 + 30 * Math.exp(-((x - 1600) ** 2 + (y + 1600) ** 2) / 300 ** 2);
    const { reader } = storeOf(grid('bump', bump, 25));
    const coarse = await buildReliefTile(
      reader,
      source([{ id: 'bump' }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    const fine = await buildReliefTile(
      reader,
      source([{ id: 'bump' }]),
      tileKey(6, 1, 1),
      CELLS,
      ROOT,
    );
    expect(coarse.error).toBeGreaterThan(0.5);
    expect(fine.error).toBeLessThan(coarse.error);
    expect(coarse.max).toBeGreaterThan(-75);
  });

  it('counts the detail of a layer too small for its own cells to see', async () => {
    // A hill 50 m wide in a 1 km patch, over a flat seabed: averaged away at a root's
    // 1.6 km cells, yet 30 m tall.
    const patch = grid(
      'patch',
      (x, y) =>
        -100 + 30 * Math.exp(-((x - 1000) ** 2 + (y + 1000) ** 2) / 50 ** 2),
      10,
      (x, y) => x >= 500 && x <= 1500 && y >= -1500 && y <= -500,
    );
    const { reader } = storeOf(
      grid('flat', () => -100),
      patch,
    );
    const layers = [{ id: 'flat' }, { id: 'patch' }];
    const root = await buildReliefTile(
      reader,
      source(layers, -100),
      tileKey(0, 0, 0),
      CELLS,
      ROOT,
    );
    expect(root.max).toBeLessThan(-95);
    expect(root.error).toBeGreaterThan(25);
    // Without the patch the root is as flat as its data, and the base under it.
    const plain = await buildReliefTile(
      reader,
      source([{ id: 'flat' }], -100),
      tileKey(0, 0, 0),
      CELLS,
      ROOT,
    );
    expect(plain.error).toBeLessThan(0.01);
  });

  it('sees a layer too small for the level it reads to hold a value of', async () => {
    // A 300 m patch, 50 m above a flat seabed: under half of every value of the 1.28 km
    // level a root reads it at, so that level holds none of it; the layer's detail does.
    const patch = grid(
      'patch',
      () => -50,
      10,
      (x, y) => x >= 500 && x <= 800 && y >= -800 && y <= -500,
    );
    const { reader } = storeOf(
      grid('flat', () => -100),
      patch,
    );
    const root = await buildReliefTile(
      reader,
      source([{ id: 'flat' }, { id: 'patch' }], -100),
      tileKey(0, 0, 0),
      CELLS,
      ROOT,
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
    const reliefs = [
      grid('wide', () => -100),
      grid(
        'near',
        () => -50,
        50,
        (x, y) => x >= 1000 && y <= -1000,
      ),
    ];
    const layers = [{ id: 'wide' }, { id: 'near', feather: 500 }];
    const tile = await buildReliefTile(
      storeOf(...reliefs).reader,
      source(layers),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    // The tile's nodes, its border included: 100 m apart from (-100, -100).
    const heights = await sampleReliefSource(
      storeOf(...reliefs).reader,
      source(layers),
      { origin: [-100, -100], u: [100, 0], v: [0, 100], size: [35, 35] },
    );
    expect(Array.from(heights)).toEqual(Array.from(tile.heights));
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
  // A plane 50 m a cell, and a bumpy grid 200 m a cell, both over all of a depth-4 tile.
  const fine = () => grid('fine', (x, y) => 0.01 * x - 0.02 * y, 50);
  const coarse = () =>
    grid(
      'coarse',
      (x, y) => -50 + 40 * Math.sin(x / 300) * Math.cos(y / 250),
      200,
    );
  const plane = (u: number, v: number) =>
    0.01 * (u - 1) * 100 + 0.02 * (v - 1) * 100;

  // The tile from the coarse layer alone.
  const coarseAlone = async () =>
    buildReliefTile(
      storeOf(coarse()).reader,
      source([{ id: 'coarse' }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );

  it('the finest wins where it has data, whatever the order listed', async () => {
    for (const layers of [
      [{ id: 'fine' }, { id: 'coarse' }],
      [{ id: 'coarse' }, { id: 'fine' }],
    ]) {
      const { reader } = storeOf(fine(), coarse());
      const tile = await buildReliefTile(
        reader,
        source(layers),
        tileKey(4, 0, 0),
        CELLS,
        ROOT,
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
    const tile = await buildReliefTile(
      reader,
      source([{ id: 'coarse', priority: 1 }, { id: 'fine' }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
    );
    expect(nodeAt(tile, 17, 9)).toBeCloseTo(
      nodeAt(await coarseAlone(), 17, 9),
      4,
    );
    expect(tile.reads?.map(read => read.layer)).toEqual([0]);
  });

  it('reads what lies under a layer where it does not cover the tile', async () => {
    // The fine plane only west of x = 1600: the coarse grid fills the east.
    const half = grid(
      'fine',
      (x, y) => 0.01 * x - 0.02 * y,
      50,
      x => x < 1600,
    );
    const { reader } = storeOf(half, coarse());
    const tile = await buildReliefTile(
      reader,
      source([{ id: 'coarse' }, { id: 'fine' }]),
      tileKey(4, 0, 0),
      CELLS,
      ROOT,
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
  // 50 m bumps under the sea: a depth-4 tile's 32 drawn cells are 100 m, its own 50 m.
  const bumps = (x: number, y: number) =>
    -60 + 20 * Math.sin(x / 170) * Math.cos(y / 130);
  const build = (detail: number) =>
    buildReliefTile(
      storeOf(grid('bumps', bumps, 50)).reader,
      source([{ id: 'bumps' }]),
      tileKey(4, 0, 0),
      CELLS * detail,
      ROOT,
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
        bumps((u - 1) * 50, -(v - 1) * 50),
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
        const mid = bumps((2 * i + 1) * 50, -(2 * j + 1) * 50);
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
    // 200 m data, a smooth swell: its slope turns by at most 30/400² a metre east.
    const swell = (x: number, y: number) =>
      -60 + 30 * Math.sin(x / 400) * Math.cos(y / 300);
    const data = () => grid('swell', swell, 200);
    // At detail 2 a tile holds a height every `cell` metres (`depth` 4: 50 m, four to the
    // data's cell; 5: 25 m).
    const buildOver = (key: number, cells: number) =>
      buildReliefTile(
        storeOf(data()).reader,
        source([{ id: 'swell' }]),
        key,
        2 * cells,
        ROOT,
        2,
      );
    const eastOf =
      (tile: { normals: Uint16Array }, nodes: number) =>
      (u: number, v: number) =>
        DataUtils.fromHalfFloat(tile.normals[2 * (v * nodes + u)]);

    it('lights it as a tile no finer than the data would be: no flat facet a data cell wide', async () => {
      const tile = await buildOver(tileKey(4, 0, 0), CELLS);
      const nodes = 2 * CELLS + 3;
      const east = eastOf(tile, nodes);
      // Read bilinearly, the heights' slope holds across each data cell and turns a cell's
      // worth at its edges: taken a node apart, the light turned at once there, by up to
      // twice `smooth` between two nodes. The data's own slope, blended between its values,
      // turns about as much from node to node as the swell's.
      const smooth = (30 / 400 ** 2) * 50;
      let worst = 0;
      let where = '';
      for (let v = 8; v < nodes - 8; v += 7)
        for (let u = 8; u < nodes - 9; u++) {
          const step = Math.abs(east(u + 1, v) - east(u, v));
          if (step > worst) [worst, where] = [step, `${u}, ${v}`];
        }
      expect(worst, `at node ${where}`).toBeLessThan(1.5 * smooth);
      // Its heights are the data's, read bilinearly as before.
      const at = (u: number, v: number) => tile.heights[v * nodes + u];
      const x = 6 * 50;
      const y = -9 * 50;
      const bilinear =
        (swell(200, -400) * 0.5 + swell(400, -400) * 0.5) * 0.75 +
        (swell(200, -600) * 0.5 + swell(400, -600) * 0.5) * 0.25;
      expect(at(1 + x / 50, 1 - y / 50)).toBeCloseTo(bilinear, 3);
    });

    it('lights two tiles alike where they meet', async () => {
      const west = await buildOver(tileKey(5, 0, 0), CELLS);
      const east = await buildOver(tileKey(5, 1, 0), CELLS);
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
