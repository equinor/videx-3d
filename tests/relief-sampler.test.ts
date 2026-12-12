import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createDataTileReliefSampler,
  createReliefSampler,
  RELIEF_SURFACE,
  ReliefPins,
  ReliefSamplerTile,
  reliefSquareTile,
} from '../src/components/Scenery/scenery-relief-sampler';
import { gridToRelief } from '../src/sdk/data/relief/grid-to-relief';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import { buildDataTile, type DataTile } from '../src/sdk/geometries/data-tile';
import {
  ReliefReader,
  type ReliefTile,
} from '../src/sdk/geometries/relief-tiles';
import { geoAt } from '../src/sdk/tiles/geo-tile-globe';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { earth } from './relief-frame-harness';

const CELLS = 4;

/** A tile over a square, its nodes (and the border around them) at `f(x, z)`: where a point lies on it. */
function tileOver(
  minX: number,
  minZ: number,
  width: number,
  f: (x: number, z: number) => number,
): (x: number, z: number) => ReliefSamplerTile {
  const nodes = CELLS + 3;
  const heights = new Float32Array(nodes * nodes);
  const cell = width / CELLS;
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      heights[j * nodes + i] = f(minX + (i - 1) * cell, minZ + (j - 1) * cell);
    }
  }
  const tile = { cells: CELLS, heights } as unknown as ReliefTile;
  return (x, z) => reliefSquareTile(tile, minX, minZ, width, x, z);
}

describe('ReliefPins', () => {
  it('holds squares until released, each pin on its own', () => {
    const pins = new ReliefPins();
    const a = pins.add([[0, 0, 10, 10]]);
    const b = pins.add([
      [100, 100, 110, 110],
      [200, 0, 210, 10],
    ]);
    expect(pins.squares).toHaveLength(3);
    expect(pins.overlaps(5, 5, 50, 50)).toBe(true);
    expect(pins.overlaps(20, 20, 50, 50)).toBe(false);
    a();
    expect(pins.squares).toEqual([
      [100, 100, 110, 110],
      [200, 0, 210, 10],
    ]);
    expect(pins.overlaps(5, 5, 50, 50)).toBe(false);
    // Released twice: nothing else goes.
    a();
    expect(pins.squares).toHaveLength(2);
    b();
    expect(pins.squares).toEqual([]);
  });
});

describe('createReliefSampler', () => {
  // A plane, which every triangle of the tile draws exactly.
  const plane = (x: number, z: number) => 20 + 0.1 * x - 0.05 * z;
  const tile = tileOver(0, 0, 400, plane);
  const sampler = createReliefSampler(
    (x, z) =>
      x >= 0 && x <= 400 && z >= 0 && z <= 400 ? tile(x, z) : undefined,
    -30,
    new ReliefPins(),
  );

  it('answers the ground from its level, with the normal of its triangle', () => {
    const at = sampler.sampleAt(130, 270)!;
    expect(at.y).toBeCloseTo(-30 + plane(130, 270), 5);
    const length = Math.hypot(0.1, 1, 0.05);
    expect(at.normal[0]).toBeCloseTo(-0.1 / length, 6);
    expect(at.normal[1]).toBeCloseTo(1 / length, 6);
    expect(at.normal[2]).toBeCloseTo(0.05 / length, 6);
    expect(sampler.getHeightAt(130, 270, RELIEF_SURFACE)).toBeCloseTo(at.y, 9);
  });

  it('meets the ground as the triangles draw it, not as the nodes curve', () => {
    // A bowl: between nodes the triangles cut across it.
    const bowl = (x: number, z: number) =>
      ((x - 200) ** 2 + (z - 200) ** 2) / 100;
    const curved = tileOver(0, 0, 400, bowl);
    const ground = createReliefSampler(curved, 0, new ReliefPins());
    // On a node, exact; between, on the chord, above the bowl.
    expect(ground.getHeightAt(100, 100)).toBeCloseTo(bowl(100, 100), 4);
    const mid = ground.getHeightAt(150, 100)!;
    expect(mid).toBeCloseTo((bowl(100, 100) + bowl(200, 100)) / 2, 4);
    expect(mid).toBeGreaterThan(bowl(150, 100));
  });

  it('answers for the relief alone, and nothing where no tile is in', () => {
    expect(sampler.getHeightAt(100, 100, 'bed')).toBeNull();
    expect(sampler.getHeightAt(-10, 100)).toBeNull();
    expect(sampler.surfaces).toEqual([RELIEF_SURFACE]);
  });

  it('measures how far below the ground a point lies', () => {
    const ground = sampler.getHeightAt(100, 100)!;
    expect(sampler.solidAt(100, ground - 12, 100)).toBeCloseTo(12, 5);
    expect(sampler.solidAt(100, ground + 1, 100)).toBeNull();
  });

  it('tells how fine its answer is', () => {
    expect(sampler.cellAt(100, 100)).toBe(100);
    expect(sampler.cellAt(-10, 100)).toBeNull();
  });

  it('pins on the pins it was given', () => {
    const pins = new ReliefPins();
    const pinned = createReliefSampler(() => undefined, 0, pins);
    const release = pinned.pin([[0, 0, 1, 1]]);
    expect(pins.squares).toEqual([[0, 0, 1, 1]]);
    release();
    expect(pins.squares).toEqual([]);
  });
});

describe('createDataTileReliefSampler', () => {
  // Over the field (the harness's globe): a depth-12 data tile of a plane in longitude and
  // latitude, which its every mesh draws exactly, and over part of it a depth-13 one of the
  // plane 5 m higher.
  const DEG = Math.PI / 180;
  const globe = earth();
  const { latitude: lat0, longitude: lon0 } = geoAt(globe, 0, 0);
  const KEY = geoTileKeyAt(12, lon0, lat0);
  const [WEST, NORTH, SPAN] = geoTileRegion(KEY);
  const CHILD = geoTileKeyAt(13, WEST + SPAN / 4, NORTH - SPAN / 4);
  // Rising 0.02 a metre east and 0.01 a metre south.
  const metres = DEG * globe.radius;
  const plane = (lon: number, lat: number) =>
    -60 +
    0.02 * (lon - WEST) * metres * Math.cos(lat0 * DEG) +
    0.01 * (NORTH - lat) * metres;
  const gridOf = (id: string, raise: number): ReliefData => {
    const cell = SPAN / 128;
    const n = 128 + 2 * 8 + 1;
    const values = new Float32Array(n * n);
    for (let row = 0; row < n; row++)
      for (let col = 0; col < n; col++)
        values[row * n + col] =
          raise + plane(WEST + (col - 8) * cell, NORTH + (8 - row) * cell);
    return gridToRelief(
      {
        values,
        size: [n, n],
        origin: [WEST - 8 * cell, NORTH - SPAN - 8 * cell],
        cell: [cell, cell],
        crs: '+proj=longlat +datum=WGS84 +no_defs',
      },
      { id, name: id },
    );
  };
  const reliefs = [gridOf('plane', 0), gridOf('raised', 5)];
  const reader = new ReliefReader(
    async (dataType: string, id: string, window?: ReliefWindow) => {
      const relief = reliefs.find(r => r.meta.id === id);
      if (!relief) return null;
      if (dataType === 'relief-meta') return relief.meta;
      return reliefWindow(relief, window!);
    },
  );
  const tiles = new Map<number, DataTile>();
  beforeAll(async () => {
    tiles.set(
      KEY,
      await buildDataTile(
        reader,
        { layers: [{ id: 'plane' }], base: -100 },
        KEY,
      ),
    );
    tiles.set(
      CHILD,
      await buildDataTile(
        reader,
        { layers: [{ id: 'raised' }], base: -100 },
        CHILD,
      ),
    );
  });
  const pins = new ReliefPins();
  const sampler = createDataTileReliefSampler(
    { get: key => tiles.get(key) },
    globe,
    pins,
  );
  // The scene point over a share of the tile east and south of its corner, and where it lies.
  const over = (east: number, south: number) => {
    const p = globe.geodetic(
      NORTH - south * SPAN,
      WEST + east * SPAN,
      0,
      new Vector3(),
    );
    return { x: p.x, z: p.z, at: geoAt(globe, p.x, p.z) };
  };

  it('answers from the finest tile in, on its mesh, from the globe’s level, with its slope', () => {
    // Off the child: the depth-12 tile's plane.
    const { x, z, at } = over(0.7, 0.6);
    const ground = sampler.sampleAt(x, z)!;
    expect(ground.y).toBeCloseTo(
      globe.level + plane(at.longitude, at.latitude),
      3,
    );
    // Up the slope east and south, in the scene's X/Z as the globe turns them.
    const east = [-globe.north.z, globe.north.x];
    const south = [-east[1], east[0]];
    const nx = -0.02 * east[0] - 0.01 * south[0];
    const nz = -0.02 * east[1] - 0.01 * south[1];
    const length = Math.hypot(nx, 1, nz);
    expect(ground.normal[0]).toBeCloseTo(nx / length, 4);
    expect(ground.normal[1]).toBeCloseTo(1 / length, 4);
    expect(ground.normal[2]).toBeCloseTo(nz / length, 4);
    expect(sampler.cellAt(x, z)).toBe(tiles.get(KEY)!.cell);
    // On the child, which is finer: its plane, 5 m higher.
    const on = over(0.2, 0.3);
    expect(sampler.getHeightAt(on.x, on.z)).toBeCloseTo(
      globe.level + 5 + plane(on.at.longitude, on.at.latitude),
      3,
    );
    expect(sampler.cellAt(on.x, on.z)).toBe(tiles.get(CHILD)!.cell);
  });

  it('answers for the relief alone, nothing where no tile is in, and pins on its pins', () => {
    const { x, z } = over(0.7, 0.6);
    expect(sampler.getHeightAt(x, z, 'bed')).toBeNull();
    expect(sampler.getHeightAt(x + 50_000, z)).toBeNull();
    expect(sampler.cellAt(x + 50_000, z)).toBeNull();
    const ground = sampler.getHeightAt(x, z)!;
    expect(sampler.solidAt(x, ground - 12, z)).toBeCloseTo(12, 5);
    const release = sampler.pin!([[x - 10, z - 10, x + 10, z + 10]]);
    expect(pins.squares).toHaveLength(1);
    release();
    expect(pins.squares).toEqual([]);
  });
});
