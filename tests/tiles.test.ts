import { Matrix4, PerspectiveCamera } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  BALANCE_TILE_PRIORITY,
  PINNED_TILE_PRIORITY,
  PREFETCH_TILE_PRIORITY,
  QuadtreeTileInfo,
  selectPinnedTiles,
  selectQuadtreeTiles,
} from '../src/sdk/tiles/quadtree';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileKey,
  tileKeyAt,
  tileParent,
  tileSquare,
} from '../src/sdk/tiles/tile-keys';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { DATA_TILE_EDGE_LEVELS } from '../src/sdk/geometries/data-tile';
import {
  DataTileFrame,
  type DataTileInfo,
} from '../src/sdk/tiles/data-tile-frame';
import {
  DataTileDrawing,
  type DataTileDraw,
  type DataTileDrawView,
} from '../src/sdk/tiles/data-tile-draws';
import { geoTileSquare, geoTileWidth } from '../src/sdk/tiles/geo-tile-globe';
import { pixelsPerUnit } from '../src/sdk/utils/lod';
import { dataTileOverviewTiles } from '../src/components/Scenery/scenery-relief-overview';
import { earth, place } from './relief-demo-harness';
import {
  DATA_TILE_SKIRT_MARGIN,
  dataTileSkirts,
  type DataTileSkirtDraw,
} from '../src/sdk/tiles/data-tile-skirts';
import { followedTiles, geoTileCoverIndex } from '../src/sdk/tiles/tile-cover';
import {
  PublishedTileSelection,
  TileRegistry,
} from '../src/sdk/tiles/tile-registry';
import {
  TileStore,
  type TileExtent,
  type TileStoreLike,
} from '../src/sdk/tiles/tile-store';
import { TileStreamer } from '../src/sdk/tiles/tile-streamer';
import { TopDownTileSelection } from '../src/sdk/tiles/top-down-tile-selection';

const ROOT = 1024;
// One pixel per unit at distance 1000, as a perspective camera falls off.
const ppu = (distance: number) => 1000 / Math.max(distance, 1);

// Every tile is in, with an error of a tenth of its width, flat at Y 0; a leaf (from
// `leafDepth`) matches its data, so nothing splits it.
const everyTile =
  (leafDepth = 8) =>
  (key: number): QuadtreeTileInfo => {
    const [depth] = tileAddress(key);
    return {
      error: depth >= leafDepth ? 0 : ROOT / 2 ** depth / 10,
      minY: 0,
      maxY: 0,
      leaf: depth >= leafDepth,
    };
  };

// How many of `keys` cover each point of a grid over the disc of `reach` about the eye,
// where `keep` holds.
function coverage(
  keys: number[],
  eye: [number, number],
  reach: number,
  keep: (x: number, z: number) => boolean = () => true,
) {
  const squares = keys.map(key => tileSquare(key, ROOT));
  const counts: number[] = [];
  const step = reach / 20;
  for (let z = eye[1] - reach; z <= eye[1] + reach; z += step) {
    for (let x = eye[0] - reach; x <= eye[0] + reach; x += step) {
      if (Math.hypot(x - eye[0], z - eye[1]) > reach * 0.99 || !keep(x, z))
        continue;
      counts.push(
        squares.filter(
          ([sx, sz, size]) =>
            sx <= x && x < sx + size && sz <= z && z < sz + size,
        ).length,
      );
    }
  }
  return counts;
}

function overlaps(keys: number[]) {
  const squares = keys.map(key => tileSquare(key, ROOT));
  for (let a = 0; a < squares.length; a++) {
    for (let b = a + 1; b < squares.length; b++) {
      const [ax, az, as] = squares[a];
      const [bx, bz, bs] = squares[b];
      if (ax < bx + bs && bx < ax + as && az < bz + bs && bz < az + as)
        return true;
    }
  }
  return false;
}

describe('tile keys', () => {
  it('round-trips a depth, column and row, either side of the origin', () => {
    for (const [d, i, j] of [
      [0, 0, 0],
      [3, -5, 7],
      [21, 2 ** 22, -(2 ** 22)],
      [31, -(2 ** 23), 2 ** 23 - 1],
    ]) {
      expect(tileAddress(tileKey(d, i, j))).toEqual([d, i, j]);
    }
  });

  it('finds a parent and its children', () => {
    const key = tileKey(4, -3, 5);
    expect(tileAddress(tileParent(key))).toEqual([3, -2, 2]);
    const children = tileChildren(key).map(tileAddress);
    expect(children).toEqual([
      [5, -6, 10],
      [5, -5, 10],
      [5, -6, 11],
      [5, -5, 11],
    ]);
    for (const child of tileChildren(key)) expect(tileParent(child)).toBe(key);
  });

  it('places a tile', () => {
    expect(tileSquare(tileKey(2, -1, 3), ROOT)).toEqual([-256, 768, 256]);
  });

  it('finds the tile holding a point, at any depth', () => {
    expect(tileAddress(tileKeyAt(2, -1, 800, ROOT))).toEqual([2, -1, 3]);
    // An edge belongs to the tile it starts.
    expect(tileAddress(tileKeyAt(2, 256, -256, ROOT))).toEqual([2, 1, -1]);
    expect(tileAddress(tileKeyAt(0, 1023.9, 0, ROOT))).toEqual([0, 0, 0]);
    for (const depth of [0, 3, 7]) {
      const [x, z, size] = tileSquare(tileKeyAt(depth, -300, 500, ROOT), ROOT);
      expect(x <= -300 && -300 < x + size && z <= 500 && 500 < z + size).toBe(
        true,
      );
    }
  });
});

describe('selectQuadtreeTiles', () => {
  // A tenth of a pixel per unit at distance 1000: tiles split only near the eye.
  const near = (distance: number) => 100 / Math.max(distance, 1);

  it('splits near the eye, and covers the reach once', () => {
    const { draw, want } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 900,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      info: everyTile(),
    });
    expect(want).toEqual([]);
    expect(coverage(draw, [10, 10], 900).every(n => n === 1)).toBe(true);
    const depths = draw.map(key => tileAddress(key)[0]);
    const under = draw.find(key => {
      const [x, z, size] = tileSquare(key, ROOT);
      return x <= 10 && 10 < x + size && z <= 10 && 10 < z + size;
    })!;
    expect(tileAddress(under)[0]).toBe(Math.max(...depths));
    expect(Math.min(...depths)).toBeLessThan(tileAddress(under)[0]);
  });

  it('splits a leaf by its error as any tile, and stops at the deepest allowed', () => {
    const deepest = (info: (key: number) => QuadtreeTileInfo) =>
      Math.max(
        ...selectQuadtreeTiles({
          eye: [10, 1, 10],
          reach: 100,
          pixelsPerUnit: ppu,
          pixelError: 0.01,
          rootSize: ROOT,
          maxDepth: 6,
          info,
        }).draw.map(key => tileAddress(key)[0]),
      );
    // Leaves from depth 3, their error over the limit: split on to the deepest allowed.
    expect(
      deepest(key => ({
        ...everyTile(3)(key),
        error: ROOT / 2 ** tileAddress(key)[0] / 10,
      })),
    ).toBe(6);
    // The same leaves matching their data: not split.
    expect(deepest(everyTile(3))).toBe(3);
    const capped = selectQuadtreeTiles({
      eye: [10, 1, 10],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 0.01,
      rootSize: ROOT,
      maxDepth: 2,
      info: everyTile(),
    });
    expect(Math.max(...capped.draw.map(key => tileAddress(key)[0]))).toBe(2);
  });

  it('draws a tile until all its children in view are in, and wants those not in', () => {
    const info = everyTile();
    const missing = tileKey(1, 0, 0);
    const { draw, want } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
      info: key => (key === missing ? undefined : info(key)),
    });
    expect(draw).toContain(tileKey(0, 0, 0));
    expect(want.map(w => w.key)).toEqual([missing]);
    expect(want[0].priority).toBeGreaterThan(0);
    expect(overlaps(draw)).toBe(false);
  });

  it('with fill, draws the children in and fills those not in from the parent', () => {
    const info = everyTile();
    const missing = tileKey(1, 0, 0);
    const options = {
      eye: [512, 50, 512] as [number, number, number],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
      info: (key: number) => (key === missing ? undefined : info(key)),
    };
    const plain = selectQuadtreeTiles(options);
    const filled = selectQuadtreeTiles({ ...options, fill: true });
    expect(filled.draw).not.toContain(tileKey(0, 0, 0));
    expect(filled.fills).toEqual([{ key: missing, source: tileKey(0, 0, 0) }]);
    expect(filled.want.map(w => w.key)).toEqual(plain.want.map(w => w.key));
    // Drawn and filled together cover the view once, as without fills.
    const all = [...filled.draw, ...filled.fills.map(f => f.key)];
    expect(overlaps(all)).toBe(false);
    expect(coverage(all, [512, 512], 100).every(n => n === 1)).toBe(true);
    // Finer than without: the children in are split as they would be.
    expect(
      Math.max(...filled.draw.map(k => tileAddress(k)[0])),
    ).toBeGreaterThan(Math.max(...plain.draw.map(k => tileAddress(k)[0])));
  });

  it('with fill, draws a tile none of whose children are in whole', () => {
    const info = everyTile();
    const { draw, fills } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
      fill: true,
      info: key => (tileAddress(key)[0] >= 1 ? undefined : info(key)),
    });
    expect(fills).toEqual([]);
    expect(draw).toContain(tileKey(0, 0, 0));
  });

  it('prefetches the siblings of the drawn tiles’ parents, last', () => {
    const info = everyTile();
    const options = {
      eye: [10, 50, 10] as [number, number, number],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
    };
    // Every tile in: nothing wanted, and the parents' siblings kept.
    const full = selectQuadtreeTiles({ ...options, info, prefetch: true });
    expect(full.want).toEqual([]);
    expect(full.prefetched.length).toBeGreaterThan(0);
    // Only the tiles the view needs in: their parents' siblings are wanted, after the rest.
    const needed = new Set<number>();
    for (const key of full.draw)
      for (let at = key; ; at = tileParent(at)) {
        needed.add(at);
        if (tileAddress(at)[0] === 0) break;
      }
    const some = selectQuadtreeTiles({
      ...options,
      prefetch: true,
      info: key => (needed.has(key) ? info(key) : undefined),
    });
    expect(some.want.length).toBeGreaterThan(0);
    expect(some.want.every(w => w.priority === PREFETCH_TILE_PRIORITY)).toBe(
      true,
    );
    expect(some.draw.sort()).toEqual(full.draw.sort());
  });

  // The tiles at one depth touching a tile, across its edges and its corners.
  const touching = (key: number) => {
    const [d, i, j] = tileAddress(key);
    const out: number[] = [];
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++)
        if (di !== 0 || dj !== 0) out.push(tileKey(d, i + di, j + dj));
    return out;
  };
  // The most two drawn tiles touching (an edge or a corner) differ in depth.
  const largestStep = (keys: number[]) => {
    let most = 0;
    const squares = keys.map(key => tileSquare(key, ROOT));
    for (let a = 0; a < keys.length; a++)
      for (let b = a + 1; b < keys.length; b++) {
        const [ax, az, as] = squares[a];
        const [bx, bz, bs] = squares[b];
        if (ax <= bx + bs && bx <= ax + as && az <= bz + bs && bz <= az + as)
          most = Math.max(
            most,
            Math.abs(tileAddress(keys[a])[0] - tileAddress(keys[b])[0]),
          );
      }
    return most;
  };

  it('balanced, draws no tile more than a level coarser than one touching it', () => {
    // A small square split to the leaves amid coarse tiles: steps of several levels.
    const options = {
      eye: [10, 50, 10] as [number, number, number],
      reach: 900,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      info: everyTile(),
      finer: [
        {
          bounds: [300, 300, 316, 316] as [number, number, number, number],
          pixelError: 0.001,
        },
      ],
    };
    const plain = selectQuadtreeTiles(options);
    expect(largestStep(plain.draw)).toBeGreaterThan(1);
    const balanced = selectQuadtreeTiles({ ...options, balance: touching });
    expect(largestStep(balanced.draw)).toBe(1);
    expect(balanced.want).toEqual([]);
    // Still the view covered once, never coarser than before.
    expect(overlaps(balanced.draw)).toBe(false);
    expect(coverage(balanced.draw, [10, 10], 900).every(n => n === 1)).toBe(
      true,
    );
    expect(balanced.draw.length).toBeGreaterThan(plain.draw.length);
    // Never coarser than the view chose: each tile it chose drawn, or split.
    for (const key of plain.draw)
      expect(balanced.draw.includes(key) || balanced.split.has(key)).toBe(true);
    expect(balanced.unbalanced).toEqual([]);
  });

  it('aside, fills the squares out of view from their split parent: the ground within reach covered once', () => {
    // The view's edge at X 400: the root over the eye is split, its eastern children out.
    const base = {
      eye: [10, 200, 10] as [number, number, number],
      reach: 900,
      pixelsPerUnit: ppu,
      pixelError: 8,
      rootSize: ROOT,
      info: everyTile(),
      fill: true,
      inView: (minX: number) => minX < 400,
    };
    const covered = (s: ReturnType<typeof selectQuadtreeTiles>) =>
      coverage([...s.draw, ...s.fills.map(f => f.key)], [10, 10], 900);
    const plain = selectQuadtreeTiles(base);
    expect(covered(plain).some(n => n === 0)).toBe(true);
    const kept = selectQuadtreeTiles({ ...base, aside: true });
    expect(covered(kept).every(n => n === 1)).toBe(true);
    // In view chosen as before; out of view nothing wanted, each filled from a split tile.
    const inView = (keys: number[]) =>
      keys.filter(key => tileSquare(key, ROOT)[0] < 400).sort((a, b) => a - b);
    expect(inView(kept.draw)).toEqual(inView(plain.draw));
    expect(kept.want).toEqual(plain.want);
    expect(kept.aside.length).toBeGreaterThan(0);
    const aside = new Set(kept.aside);
    for (const key of kept.aside)
      expect(tileSquare(key, ROOT)[0]).toBeGreaterThanOrEqual(400);
    const unsplit = kept.fills.filter(
      ({ key, source }) => aside.has(key) && !kept.split.has(source),
    );
    expect(unsplit).toEqual([]);
  });

  it('balanced, tells a tile it can never split: none of its children in view', () => {
    // East of the finer square, a depth-5 tile the balance would split, whose children are
    // all out of view (squares under 32 wide inside it), as at the view's edge.
    const T = tileKey(5, 10, 9);
    const [tx, tz, ts] = tileSquare(T, ROOT);
    const inView = (minX: number, minZ: number, maxX: number, maxZ: number) =>
      !(
        minX >= tx &&
        maxX <= tx + ts &&
        minZ >= tz &&
        maxZ <= tz + ts &&
        maxX - minX < ts
      );
    const { draw, unbalanced } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 900,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      info: everyTile(),
      finer: [{ bounds: [300, 300, 316, 316], pixelError: 0.001 }],
      balance: touching,
      inView,
    });
    expect(draw).toContain(T);
    expect(unbalanced).toEqual([T]);
    expect(largestStep(draw)).toBeGreaterThan(1);
  });

  it('balanced, wants the children it would split for that are not in, and fills them', () => {
    const info = everyTile();
    const base = {
      eye: [10, 50, 10] as [number, number, number],
      reach: 900,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      finer: [
        {
          bounds: [300, 300, 316, 316] as [number, number, number, number],
          pixelError: 0.001,
        },
      ],
      balance: touching,
      fill: true,
    };
    const full = selectQuadtreeTiles({ ...base, info });
    // Only what the view splits for in: those balance would split are wanted.
    const plain = selectQuadtreeTiles({ ...base, balance: undefined, info });
    const needed = new Set<number>();
    for (const key of plain.draw)
      for (let at = key; ; at = tileParent(at)) {
        needed.add(at);
        if (tileAddress(at)[0] === 0) break;
      }
    const some = selectQuadtreeTiles({
      ...base,
      info: key => (needed.has(key) ? info(key) : undefined),
    });
    expect(some.want.length).toBeGreaterThan(0);
    expect(some.want.every(w => w.priority === BALANCE_TILE_PRIORITY)).toBe(
      true,
    );
    // What is in and what is filled cover the view once.
    const all = [...some.draw, ...some.fills.map(f => f.key)];
    expect(overlaps(all)).toBe(false);
    expect(coverage(all, [10, 10], 900).every(n => n === 1)).toBe(true);
    // Once what it wants is in, a level at most between tiles touching, as with all in.
    let chosen = some;
    for (let round = 0; round < 10 && chosen.want.length > 0; round++) {
      for (const { key } of chosen.want) needed.add(key);
      chosen = selectQuadtreeTiles({
        ...base,
        info: key => (needed.has(key) ? info(key) : undefined),
      });
    }
    expect(chosen.want).toEqual([]);
    expect(chosen.fills).toEqual([]);
    expect(largestStep(chosen.draw)).toBe(1);
    expect(largestStep(full.draw)).toBe(1);
  });

  it('wants a root that is not in, above everything', () => {
    const { draw, want } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 100,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
      info: () => undefined,
    });
    expect(draw).toEqual([]);
    expect(want.length).toBe(4);
    expect(want.every(w => w.priority === Infinity)).toBe(true);
  });

  it('merges back only once well under the limit', () => {
    const key = tileKey(0, 0, 0);
    // The root alone: its error shows as 1.8 px from where the eye is.
    const info = (k: number): QuadtreeTileInfo | undefined =>
      tileAddress(k)[0] > 1
        ? undefined
        : {
            error: tileAddress(k)[0] === 0 ? 1.8 : 0,
            minY: 0,
            maxY: 0,
            leaf: tileAddress(k)[0] === 1,
          };
    const options = {
      eye: [-1000, 0, 512] as [number, number, number],
      reach: 4000,
      pixelsPerUnit: ppu,
      pixelError: 2,
      rootSize: ROOT,
      info,
    };
    expect(selectQuadtreeTiles(options).split.has(key)).toBe(false);
    expect(
      selectQuadtreeTiles({ ...options, split: new Set([key]) }).split.has(key),
    ).toBe(true);
  });

  it('splits where the error is over a cap, whatever it shows', () => {
    const { draw } = selectQuadtreeTiles({
      eye: [3000, 10, 3000],
      reach: 6000,
      pixelsPerUnit: ppu,
      pixelError: 1000,
      rootSize: ROOT,
      info: everyTile(),
      errorCap: (minX, minZ) =>
        minX >= 0 && minX < 256 && minZ >= 0 && minZ < 256 ? 10 : Infinity,
    });
    const corner = draw.filter(key => {
      const [x, z] = tileSquare(key, ROOT);
      return x >= 0 && x < 256 && z >= 0 && z < 256;
    });
    expect(corner.length).toBeGreaterThan(0);
    for (const key of corner) {
      expect(ROOT / 2 ** tileAddress(key)[0] / 10).toBeLessThanOrEqual(10);
    }
    // Elsewhere nothing is split.
    expect(
      draw.filter(key => tileAddress(key)[0] === 0).length,
    ).toBeGreaterThan(100);
  });

  it('shows less error over finer squares', () => {
    const options = {
      eye: [3000, 10, 3000] as [number, number, number],
      reach: 6000,
      pixelsPerUnit: ppu,
      pixelError: 1000,
      rootSize: ROOT,
      info: everyTile(),
    };
    const square: [number, number, number, number] = [0, 0, 256, 256];
    const { draw, split } = selectQuadtreeTiles({
      ...options,
      finer: [{ bounds: square, pixelError: 2 }],
    });
    const over = (key: number) => {
      const [x, z, size] = tileSquare(key, ROOT);
      return x < 256 && z < 256 && x + size > 0 && z + size > 0;
    };
    const there = draw.filter(over);
    expect(there.length).toBeGreaterThan(1);
    // Each shows no more than 2 px at its nearest point: the eye is 3 km off.
    for (const key of there) {
      const [x, z, size] = tileSquare(key, ROOT);
      const nearest = Math.hypot(
        Math.max(x - 3000, 3000 - (x + size), 0),
        Math.max(z - 3000, 3000 - (z + size), 0),
        10,
      );
      expect((size / 10) * ppu(nearest)).toBeLessThanOrEqual(2);
    }
    // Outside the root it lies in, the choice is as without it.
    const outside = (key: number) => {
      const [x, z] = tileSquare(key, ROOT);
      return x < 0 || z < 0 || x >= ROOT || z >= ROOT;
    };
    const plain = selectQuadtreeTiles(options).draw.filter(outside).sort();
    expect(draw.filter(outside).sort()).toEqual(plain);
    // Merged back by the same rule: what was split stays split.
    const again = selectQuadtreeTiles({
      ...options,
      finer: [{ bounds: square, pixelError: 2 }],
      split,
    });
    expect(again.draw.sort()).toEqual([...draw].sort());
  });

  it('lays tiles out as told: the X/Z squares given as a layout choose the same', () => {
    const eye: [number, number, number] = [10, 50, 10];
    const reach = 900;
    const nearXZ = (key: number) => {
      const [x, z, size] = tileSquare(key, ROOT);
      return Math.hypot(
        Math.max(x - eye[0], eye[0] - (x + size), 0),
        Math.max(z - eye[2], eye[2] - (z + size), 0),
      );
    };
    const options = {
      eye,
      reach,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      info: everyTile(),
      cellPixels: { cells: 32, pixels: 8 },
    };
    const plain = selectQuadtreeTiles(options);
    const laid = selectQuadtreeTiles({
      ...options,
      layout: {
        roots: [
          tileKey(0, -1, -1),
          tileKey(0, 0, -1),
          tileKey(0, -1, 0),
          tileKey(0, 0, 0),
        ],
        square: key => tileSquare(key, ROOT),
        distance: (key, minY, maxY) =>
          Math.hypot(nearXZ(key), Math.max(minY - eye[1], eye[1] - maxY, 0)),
        shows: key => nearXZ(key) <= reach,
        width: key => tileSquare(key, ROOT)[2],
      },
    });
    expect(plain.draw.length).toBeGreaterThan(4);
    expect(laid.draw).toEqual(plain.draw);
    expect(laid.want).toEqual(plain.want);
    expect([...laid.split].sort()).toEqual([...plain.split].sort());
  });

  it('leaves out what is not in view', () => {
    const { draw } = selectQuadtreeTiles({
      eye: [10, 50, 10],
      reach: 900,
      pixelsPerUnit: near,
      pixelError: 2,
      rootSize: ROOT,
      info: everyTile(),
      inView: minX => minX >= 0,
    });
    expect(draw.every(key => tileSquare(key, ROOT)[0] >= 0)).toBe(true);
    expect(coverage(draw, [10, 10], 900, x => x >= 0).every(n => n === 1)).toBe(
      true,
    );
  });

  describe('with cellPixels', () => {
    // No error at all, as ground seen straight from above: only the cells split it.
    const flat =
      (leafDepth = 8) =>
      (key: number): QuadtreeTileInfo => ({
        error: 0,
        minY: 0,
        maxY: 0,
        leaf: tileAddress(key)[0] >= leafDepth,
      });
    // One pixel per unit at any distance, as an orthographic camera.
    const ortho = () => 1;
    const base = {
      eye: [10, 50, 10] as [number, number, number],
      reach: 100,
      pixelsPerUnit: ortho,
      pixelError: 2,
      rootSize: ROOT,
    };

    it('splits until a cell spans no more than the pixels allowed', () => {
      const plain = selectQuadtreeTiles({ ...base, info: flat() });
      expect(plain.draw.every(key => tileAddress(key)[0] === 0)).toBe(true);
      // 16 cells a side: a root's cells are 1024 / 16 = 64 px, and at depth d
      // 64 / 2^d px, so 4 px is reached at depth 4.
      const { draw } = selectQuadtreeTiles({
        ...base,
        info: flat(),
        cellPixels: { cells: 16, pixels: 4 },
      });
      expect(new Set(draw.map(key => tileAddress(key)[0]))).toEqual(
        new Set([4]),
      );
      expect(coverage(draw, [10, 10], 100).every(n => n === 1)).toBe(true);
    });

    it('stops at a leaf: there is nothing finer to show', () => {
      const { draw } = selectQuadtreeTiles({
        ...base,
        info: flat(2),
        cellPixels: { cells: 16, pixels: 4 },
      });
      expect(new Set(draw.map(key => tileAddress(key)[0]))).toEqual(
        new Set([2]),
      );
    });

    it('splits a sharp tile for its error alone: its cells show all there is', () => {
      // Its error shows 16 / 2^depth px, over 2 down to depth 3; its cells 4 px at depth 4.
      const info = (sharpFrom: number) => (key: number) => {
        const depth = tileAddress(key)[0];
        return {
          ...flat()(key),
          error: 16 / 2 ** depth,
          sharp: depth >= sharpFrom,
        };
      };
      const depths = (sharpFrom: number) =>
        new Set(
          selectQuadtreeTiles({
            ...base,
            info: info(sharpFrom),
            cellPixels: { cells: 16, pixels: 4 },
          }).draw.map(key => tileAddress(key)[0]),
        );
      expect(depths(99)).toEqual(new Set([4]));
      expect(depths(1)).toEqual(new Set([3]));
    });

    it('takes a limit by distance, finer where it asks', () => {
      // 4 px near the eye (depth 4), 1 px from 40 units on (depth 6), as at the reach
      // the overview takes over.
      const pixels = (distance: number) => (distance < 40 ? 4 : 1);
      const { draw } = selectQuadtreeTiles({
        ...base,
        eye: [10, 0, 10],
        info: flat(),
        cellPixels: { cells: 16, pixels },
      });
      const nearEye = (key: number) => {
        const [depth, i, j] = tileAddress(key);
        const size = ROOT / 2 ** depth;
        const dx = Math.max(i * size - 10, 10 - (i + 1) * size, 0);
        const dz = Math.max(j * size - 10, 10 - (j + 1) * size, 0);
        return Math.hypot(dx, dz);
      };
      for (const key of draw)
        expect(tileAddress(key)[0]).toBe(nearEye(key) < 40 ? 4 : 6);
      expect(coverage(draw, [10, 10], 100).every(n => n === 1)).toBe(true);
    });

    it('merges back only once well under the limit', () => {
      // A root's cells are 64 px. Allowing 30 splits it; allowing 66 does not, unless it
      // was split, which it then stays until under 66 by the margin (0.8 × 66 < 64)...
      // and allowing 81 merges it back (0.8 × 81 > 64).
      const key = tileKey(0, 0, 0);
      const one = (pixels: number, split?: Set<number>) =>
        selectQuadtreeTiles({
          ...base,
          eye: [10, 50, 10],
          info: flat(1),
          cellPixels: { cells: 16, pixels },
          split,
        }).split.has(key);
      expect(one(30)).toBe(true);
      expect(one(66)).toBe(false);
      expect(one(66, new Set([key]))).toBe(true);
      expect(one(81, new Set([key]))).toBe(false);
    });

    it('merges back what was split for its cells once they are left out', () => {
      // As under the ground, where the renderer stops asking for them.
      const split = selectQuadtreeTiles({
        ...base,
        info: flat(),
        cellPixels: { cells: 16, pixels: 4 },
      }).split;
      expect(split.size).toBeGreaterThan(0);
      const { draw } = selectQuadtreeTiles({ ...base, info: flat(), split });
      expect(draw.every(key => tileAddress(key)[0] === 0)).toBe(true);
    });

    it('wants the children it splits for, by how far over it is', () => {
      const info = flat();
      const { want } = selectQuadtreeTiles({
        ...base,
        info: key => (tileAddress(key)[0] > 0 ? undefined : info(key)),
        cellPixels: { cells: 16, pixels: 4 },
      });
      expect(want.length).toBeGreaterThan(0);
      // A root's cells are 64 px, 60 over.
      expect(want[0].priority).toBe(60);
    });

    it('leaves flat ground alone with a minSlope', () => {
      // An error of a tenth of a cell is a slope of 0.2; none at all is flat.
      const rough = (key: number): QuadtreeTileInfo => ({
        ...flat()(key),
        error: ROOT / 2 ** tileAddress(key)[0] / 16 / 10,
      });
      const options = { cells: 16, pixels: 4, minSlope: 0.1 };
      const onFlat = selectQuadtreeTiles({
        ...base,
        info: flat(),
        cellPixels: options,
      });
      expect(onFlat.draw.every(key => tileAddress(key)[0] === 0)).toBe(true);
      const onRough = selectQuadtreeTiles({
        ...base,
        // Its error alone never splits it.
        pixelError: 1000,
        info: rough,
        cellPixels: options,
      });
      expect(new Set(onRough.draw.map(key => tileAddress(key)[0]))).toEqual(
        new Set([4]),
      );
    });
  });
});

describe('selectPinnedTiles', () => {
  // The tiles in, each a leaf from `leafDepth` down.
  const inUpTo =
    (inDepth: number, leafDepth = 3) =>
    (key: number) => {
      const [depth] = tileAddress(key);
      return depth <= inDepth ? { leaf: depth >= leafDepth } : undefined;
    };
  const path = (x: number, z: number, deepest: number) =>
    Array.from({ length: deepest + 1 }, (_, d) => tileKeyAt(d, x, z, ROOT));

  it('keeps every tile under a pin down to its leaves', () => {
    const { keep, want } = selectPinnedTiles({
      squares: [[100, 100, 110, 110]],
      info: inUpTo(8),
      rootSize: ROOT,
    });
    expect(keep.sort()).toEqual(path(105, 105, 3).sort());
    expect(want).toEqual([]);
  });

  it('wants the first tile missing on each path, ahead of the view', () => {
    // Across the line between two tiles at depth 2 (256 wide).
    const { keep, want } = selectPinnedTiles({
      squares: [[250, 100, 260, 110]],
      info: inUpTo(1),
      rootSize: ROOT,
    });
    expect(keep.sort()).toEqual(path(255, 105, 1).sort());
    expect(want.map(w => w.key).sort()).toEqual(
      [tileKeyAt(2, 250, 105, ROOT), tileKeyAt(2, 260, 105, ROOT)].sort(),
    );
    expect(want.every(w => w.priority === PINNED_TILE_PRIORITY)).toBe(true);
  });

  it('follows every pin down its own path, however many share a root', () => {
    // Two pins under one root, apart from depth 1.
    const { keep, want } = selectPinnedTiles({
      squares: [
        [100, 100, 110, 110],
        [900, 900, 910, 910],
      ],
      info: inUpTo(8),
      rootSize: ROOT,
    });
    expect(keep.sort()).toEqual(
      [...new Set([...path(105, 105, 3), ...path(905, 905, 3)])].sort(),
    );
    expect(keep).toHaveLength(7);
    expect(want).toEqual([]);
  });

  it('walks each tile once, and no more than its limit', () => {
    const shared = selectPinnedTiles({
      squares: [
        [100, 100, 110, 110],
        [101, 101, 109, 109],
      ],
      info: inUpTo(8),
      rootSize: ROOT,
    });
    expect(shared.keep).toHaveLength(4);
    const capped = selectPinnedTiles({
      squares: [[0, 0, 1000, 1000]],
      info: inUpTo(8),
      rootSize: ROOT,
      limit: 10,
    });
    expect(capped.keep.length + capped.want.length).toBe(10);
  });

  it('stops at the deepest allowed', () => {
    const { keep } = selectPinnedTiles({
      squares: [[100, 100, 110, 110]],
      info: inUpTo(8, 20),
      rootSize: ROOT,
      maxDepth: 2,
    });
    expect(keep.sort()).toEqual(path(105, 105, 2).sort());
  });
});

describe('DataTileFrame and pinned squares', () => {
  // Over the field from 2 km up, and a pin over Africa, where no view from there holds a tile.
  const globe = earth();
  const camera = new PerspectiveCamera(60, 1860 / 1008, 1, 5e7);
  place(globe, camera, { lat: 58.44, lon: 1.89, altitude: 2000 });
  const view = new Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const info = (key: number, final = false): DataTileInfo => {
    const cell = (geoTileRegion(key)[2] * (Math.PI / 180) * 6_371_000) / 128;
    return {
      key,
      final,
      cell,
      min: 0,
      max: 0,
      bytes: 1000,
      errors: [2 * cell, cell, cell / 2],
    };
  };
  const [lon, lat] = [20.3, 9.7];
  // `geoTileSquare`'s coordinates: west, minus north, east, minus south.
  const square: [number, number, number, number] = [
    lon - 0.001,
    -(lat + 0.001),
    lon + 0.001,
    -(lat - 0.001),
  ];
  const path = [0, 1, 2, 3, 4].map(depth => geoTileKeyAt(depth, lon, lat));
  const next = geoTileKeyAt(5, lon, lat);
  const run = (tilesIn: DataTileInfo[], pinned?: (typeof square)[]) =>
    new DataTileFrame().frame({
      now: 0,
      globe: globe.state(),
      eye: camera.position.toArray(),
      view: view.toArray(),
      reversedDepth: false,
      perUnit: pixelsPerUnit(camera, 1008)(1),
      seen: 300_000,
      keptDepth: 3,
      pinned,
      tilesIn,
      tilesOut: [],
    });

  it('holds the tiles under a pin down to the final ones, whatever the view, the missing wanted first', () => {
    const tilesIn = path.map(key => info(key));
    const plain = run(tilesIn);
    expect(plain.held).not.toContain(path[4]);
    expect(plain.want.map(w => w.key)).not.toContain(next);

    const pinned = run(tilesIn, [square]);
    expect(pinned.held).toEqual(expect.arrayContaining(path));
    expect(pinned.want[0]).toMatchObject({
      key: next,
      priority: PINNED_TILE_PRIORITY,
    });

    // In and final, the path ends there: held, nothing more wanted under the pin.
    const done = run([...tilesIn, info(next, true)], [square]);
    expect(done.held).toEqual(expect.arrayContaining([...path, next]));
    expect(done.want.some(w => w.priority === PINNED_TILE_PRIORITY)).toBe(
      false,
    );
  });
});

describe('the data tiles over the ground handed out, and within their slots', () => {
  // 5 km over the field, looking down: a depth-13 tile's cells (19 m) span 3.3 px.
  const globe = earth();
  const camera = new PerspectiveCamera(60, 1860 / 1008, 1, 5e7);
  const [lon, lat] = [1.89, 58.44];
  place(globe, camera, { lat, lon, altitude: 5000 });
  const view = new Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const perUnit = pixelsPerUnit(camera, 1008)(1);
  // Meshes from two cells' error halving to `finest` of one, as a tile's.
  const info = (key: number, final = false, finest = 0.125): DataTileInfo => {
    const cell = (geoTileRegion(key)[2] * (Math.PI / 180) * 6_371_000) / 128;
    return {
      key,
      final,
      cell,
      min: 0,
      max: 0,
      bytes: 1000,
      errors: [2, 1, 0.5, 0.25, 0.125]
        .filter(share => share >= finest)
        .map(share => share * cell),
    };
  };
  const pathTo = (depth: number) =>
    Array.from({ length: depth + 1 }, (_, d) => geoTileKeyAt(d, lon, lat));
  // `geoTileSquare`'s coordinates of a tile's square, a little inside it.
  const inside = (key: number): [number, number, number, number] => {
    const [a, b, width] = geoTileSquare(key);
    return [
      a + width / 4,
      b + width / 4,
      a + (3 * width) / 4,
      b + (3 * width) / 4,
    ];
  };

  it('the companion chooses the meshes there to half a pixel, the cells as anywhere', () => {
    const next = geoTileKeyAt(14, lon, lat);
    // Whether the depth-13 tile is split for its child there, its finest mesh `finest` of a
    // cell off.
    const wants = (
      finest: number,
      grounds?: [number, number, number, number][],
      final = false,
    ) =>
      new DataTileFrame()
        .frame({
          now: 0,
          globe: globe.state(),
          eye: camera.position.toArray(),
          view: view.toArray(),
          reversedDepth: false,
          perUnit,
          seen: 300_000,
          keptDepth: 3,
          grounds,
          tilesIn: pathTo(13).map((key, depth) =>
            depth === 13 ? info(key, final, finest) : info(key),
          ),
          tilesOut: [],
        })
        .want.some(want => want.key === next);
    const ground = [inside(next)];
    // 4.8 m off, 0.8 px: split there alone.
    expect(wants(0.25)).toBe(false);
    expect(wants(0.25, ground)).toBe(true);
    // 2.4 m off, 0.4 px: not split, though its cells span 3.3 px (judged as an error, they split
    // it, to a pixel: 2026-12-12).
    expect(wants(0.125, ground)).toBe(false);
    // Holding all the data: never split.
    expect(wants(0.25, ground, true)).toBe(false);
  });

  it('draws a square there as its mesh is, at once, to half a pixel', () => {
    // From 20 km up the depth-10 tile in splits (its cells span 6.7 px): its children (final)
    // come in and swap in from it, drawn with their 38 m meshes, or on the ground their 9.5 m.
    const high = new PerspectiveCamera(60, 1860 / 1008, 1, 5e7);
    place(globe, high, { lat, lon, altitude: 20_000 });
    const highView = new Matrix4().multiplyMatrices(
      high.projectionMatrix,
      high.matrixWorldInverse,
    );
    const parent = geoTileKeyAt(10, lon, lat);
    const children = tileChildren(parent);
    const tiles = new Map(pathTo(10).map(key => [key, info(key)]));
    const drawView = (now: number): DataTileDrawView => ({
      now,
      globe,
      eye: high.position,
      view: highView,
      reversedDepth: false,
      perUnit: pixelsPerUnit(high, 1008)(1),
      seen: 300_000,
    });
    const drawn = (grounds?: [number, number, number, number][]) => {
      const drawing = new DataTileDrawing();
      const known = new Map(tiles);
      drawing.choose(drawView(0), key => known.get(key), grounds);
      for (const child of children) known.set(child, info(child, true));
      return drawing.choose(drawView(10), key => known.get(key), grounds);
    };
    const [held, ...others] = children;
    const plain = drawn();
    const still = drawn([inside(held)]);
    const of = (draws: DataTileDraw[], key: number) =>
      draws.find(draw => draw.key === key)!;
    // Elsewhere, a swap from the parent, and a blend toward the coarser mesh far off.
    expect(of(plain, held)).toMatchObject({ data: held, from: parent });
    expect(of(still, others[0])).toMatchObject({ from: parent });
    expect(of(plain, held).morph[0]).toBeLessThan(Infinity);
    // On the ground: its own mesh at once, held still, at least as fine.
    expect(of(still, held)).toMatchObject({
      data: held,
      from: null,
      blend: 1,
      morph: [Infinity, Infinity],
    });
    expect(of(still, held).mesh).toBeGreaterThan(of(plain, held).mesh);
  });

  // Every tile in, down to the final ones at depth 14.
  const every = (key: number) =>
    tileDepth(key) <= 14 ? info(key, tileDepth(key) === 14) : undefined;
  const drawView: DataTileDrawView = {
    now: 0,
    globe,
    eye: camera.position,
    view,
    reversedDepth: false,
    perUnit,
    seen: 300_000,
  };
  const drawnFrom = (draws: readonly DataTileDraw[]) =>
    new Set(draws.map(draw => draw.data)).size;

  it('judges each tile as the choice does, over the ground handed out too', () => {
    for (const grounds of [
      undefined,
      [inside(geoTileKeyAt(13, lon, lat))] as [
        number,
        number,
        number,
        number,
      ][],
    ]) {
      // Chosen once: no tile split before, so no margin kept.
      const drawing = new DataTileDrawing();
      const draws = drawing.choose(drawView, every, grounds);
      const wrong: string[] = [];
      const judged = new Set<number>();
      for (const draw of draws) {
        // Every tile in: each square drawn from its own, never split; every tile above it split.
        if (drawing.judge(draw.key, every(draw.key)!).splits)
          wrong.push(`${draw.key} drawn`);
        for (let at = draw.key; tileDepth(at) > 0; ) {
          at = tileParent(at);
          if (judged.has(at)) break;
          judged.add(at);
          const verdict = drawing.judge(at, every(at)!);
          if (!verdict.splits || !verdict.splitLast)
            wrong.push(`${at} above it`);
        }
      }
      expect(draws.length).toBeGreaterThan(0);
      expect(wrong, `${grounds ? 'with' : 'without'} ground`).toEqual([]);
    }
  });

  it('draws coarser, never from more tiles than its slots', () => {
    const free = new DataTileDrawing();
    const tiles = drawnFrom(free.choose(drawView, every));
    expect(free.step).toBe(0);
    const capped = new DataTileDrawing({ slots: tiles - 1 });
    const draws = capped.choose(drawView, every);
    expect(capped.step).toBeGreaterThan(0);
    expect(drawnFrom(draws)).toBeLessThanOrEqual(tiles - 1);
  });

  it('loads no more squares than its slots', () => {
    // The tiles the view draws, and every ancestor of them, in.
    const keys = new Set<number>();
    for (const draw of new DataTileDrawing().choose(drawView, every))
      for (let at = draw.key; ; at = tileParent(at)) {
        keys.add(at);
        if (tileDepth(at) === 0) break;
      }
    const run = (slots?: number) => {
      const frame = new DataTileFrame({ slots });
      const { step } = frame.frame({
        now: 0,
        globe: globe.state(),
        eye: camera.position.toArray(),
        view: view.toArray(),
        reversedDepth: false,
        perUnit,
        seen: 300_000,
        keptDepth: 3,
        tilesIn: [...keys].map(key => every(key)!),
        tilesOut: [],
      });
      const { draw, fills } = frame.chosen!;
      return { step, squares: draw.length + fills.length };
    };
    const free = run();
    expect(free.step).toBe(0);
    const capped = run(free.squares - 1);
    expect(capped.step).toBeGreaterThan(0);
    expect(capped.squares).toBeLessThanOrEqual(free.squares - 1);
  });
});

describe('the data tiles past a short far plane', () => {
  // 2 km over the field, looking north toward a point 61 km off: the far plane at 20 km, the
  // horizon some 160 km away.
  const globe = earth();
  const far = 20_000;
  const horizon = 160_000;
  const camera = new PerspectiveCamera(60, 1860 / 1008, 1, far);
  const [lon, lat] = [1.89, 58.44];
  const looked: [number, number] = [lat + 0.55, lon];
  place(globe, camera, { lat, lon, altitude: 2000, look: looked });
  const view = new Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  const perUnit = pixelsPerUnit(camera, 1008)(1);
  const info = (key: number, final = false): DataTileInfo => {
    const cell = (geoTileRegion(key)[2] * (Math.PI / 180) * 6_371_000) / 128;
    return {
      key,
      final,
      cell,
      min: 0,
      max: 0,
      bytes: 1000,
      errors: [2, 1, 0.5].map(share => share * cell),
    };
  };
  // Every tile in, down to the final ones at depth 11.
  const every = (key: number) =>
    tileDepth(key) <= 11 ? info(key, tileDepth(key) === 11) : undefined;
  const drawView = (overview?: {
    far: number;
    from: number;
  }): DataTileDrawView => ({
    now: 0,
    globe,
    eye: camera.position,
    view,
    reversedDepth: false,
    perUnit,
    seen: overview ? horizon : far,
    overview,
  });

  it('chooses out to the horizon for an overview: the meshes as without one, the squares past where it starts listed', () => {
    const from = 0.8 * far;
    const plain = new DataTileDrawing();
    const near = plain.choose(drawView(), every).map(draw => draw.key);
    expect(plain.overview).toEqual([]);

    const drawing = new DataTileDrawing();
    const drawn = drawing
      .choose(drawView({ far, from }), every)
      .map(draw => draw.key);
    expect(new Set(drawn)).toEqual(new Set(near));
    const distance = (key: number) => drawing.judge(key, every(key)!).distance;
    const listed = drawing.overview;
    // Past the far plane, not drawn; across it, drawn as well.
    const past = listed.filter(square => distance(square.key) >= far);
    const across = listed.filter(square => drawn.includes(square.key));
    expect(past.length).toBeGreaterThan(0);
    expect(across.length).toBeGreaterThan(0);
    expect(past.length + across.length).toBe(listed.length);
    // None lies wholly nearer than where it starts.
    const nearest = Math.min(
      ...listed.map(
        square => distance(square.key) + 2 * geoTileWidth(globe, square.key),
      ),
    );
    expect(nearest).toBeGreaterThan(from);
  });

  it('keeps the far plane covered while the eye moves less than half its slack', () => {
    // From space, as in the Natural Earth story: 4 890 km up, the far plane at 5 000 km, the
    // ground inside it a disc some 1 000 km across. Chosen from one eye, judged from another as
    // much nearer or farther as half the slack: from the second, every square nearer than the far
    // plane must be drawn, and every square reaching past where the overview starts listed for
    // it, or the ground between shows neither (2026-12-16: holes to the sea's surface).
    const high = 4_890_000;
    const farOff = 5_000_000;
    const from = 0.8 * farOff;
    const slack = 0.05 * farOff;
    const seenFrom = (altitude: number) =>
      Math.sqrt(2 * 6_371_000 * altitude + altitude * altitude) + 1;
    const viewFrom = (
      altitude: number,
      overview?: DataTileDrawView['overview'],
    ) => {
      const eye = new PerspectiveCamera(60, 1860 / 1008, 1, farOff);
      place(globe, eye, { lat, lon, altitude, look: [lat - 10, lon] });
      return {
        now: 0,
        globe,
        eye: eye.position,
        view: new Matrix4().multiplyMatrices(
          eye.projectionMatrix,
          eye.matrixWorldInverse,
        ),
        reversedDepth: false,
        perUnit: pixelsPerUnit(eye, 1008)(1),
        seen: seenFrom(altitude),
        overview,
      } satisfies DataTileDrawView;
    };
    // Squares, from an eye `metres` higher, the choice with `withSlack` left to neither side.
    const missed = (withSlack: number, metres: number) => {
      const drawing = new DataTileDrawing();
      const drawn = new Set(
        drawing
          .choose(
            viewFrom(high, { far: farOff, from, slack: withSlack }),
            every,
          )
          .map(draw => draw.key),
      );
      const listed = new Set(drawing.overview.map(square => square.key));
      const judged = new DataTileDrawing();
      judged.choose(viewFrom(high + metres), every);
      let count = 0;
      for (const key of new Set([...drawn, ...listed])) {
        const d = judged.judge(key, every(key)!).distance;
        if (d < farOff && !drawn.has(key)) count++;
        if (d + 2 * geoTileWidth(globe, key) > from && !listed.has(key))
          count++;
      }
      return count;
    };
    // The control: without a slack, nearer leaves squares to neither side. (Farther, from this
    // high, every square already reaches past where the overview starts.)
    expect(missed(0, -0.45 * slack)).toBeGreaterThan(0);
    expect(missed(slack, -0.45 * slack)).toBe(0);
    expect(missed(slack, 0.45 * slack)).toBe(0);
  });
  it('loads past the far plane for an overview', () => {
    // The tiles over the point looked at, down to depth 9, in: its cells (305 m) span some 5 px
    // there, so the depth-10 tile under it is wanted, but only with the far plane left out.
    const path = Array.from({ length: 10 }, (_, depth) =>
      geoTileKeyAt(depth, looked[1], looked[0]),
    );
    const next = geoTileKeyAt(10, looked[1], looked[0]);
    const wants = (pastFar: boolean) =>
      new DataTileFrame()
        .frame({
          now: 0,
          globe: globe.state(),
          eye: camera.position.toArray(),
          view: view.toArray(),
          reversedDepth: false,
          perUnit,
          seen: pastFar ? horizon : far,
          pastFar,
          keptDepth: 3,
          tilesIn: path.map(key => info(key)),
          tilesOut: [],
        })
        .want.some(want => want.key === next);
    expect(wants(false)).toBe(false);
    expect(wants(true)).toBe(true);
  });

  it('indexes the overview from tiles no deeper than its region allows, each once, the finest first', () => {
    const up = (key: number, depth: number) => {
      while (tileDepth(key) > depth) key = tileParent(key);
      return key;
    };
    const a = geoTileKeyAt(12, lon, lat);
    const b = geoTileKeyAt(12, lon + 0.02, lat);
    // A fill: its square drawn from a coarser tile.
    const coarse = geoTileKeyAt(8, lon + 5, lat);
    const tiles = dataTileOverviewTiles(
      [
        { key: a, data: a },
        { key: b, data: b },
        { key: geoTileKeyAt(10, lon + 5, lat), data: coarse },
      ],
      10,
    );
    expect(up(a, 10)).toBe(up(b, 10));
    expect(tiles).toEqual([up(a, 10), coarse]);
  });
});

describe('TileStreamer', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('loads the most wanted first, a few at a time', async () => {
    const order: number[] = [];
    const streamer = new TileStreamer(
      {
        load: async key => {
          order.push(key);
          return { key };
        },
        bytes: () => 1,
      },
      { concurrency: 2 },
    );
    streamer.update(
      [],
      [
        { key: 1, priority: 1 },
        { key: 2, priority: 3 },
        { key: 3, priority: 2 },
      ],
    );
    expect(order).toEqual([2, 3]);
    expect(streamer.stats.loading).toBe(2);
    await settle();
    expect(order).toEqual([2, 3, 1]);
    await settle();
    expect(streamer.get(1)).toEqual({ key: 1 });
    expect(streamer.stats.resident).toBe(3);
  });

  it('lets go of the least recently used over the budget, never one in use', async () => {
    const evicted: number[] = [];
    const deep = (n: number) => tileKey(5, n, 0);
    const streamer = new TileStreamer(
      { load: async key => key, bytes: () => 10 },
      { budget: 25, onEvict: key => evicted.push(key) },
    );
    streamer.update([], [{ key: deep(1), priority: 1 }]);
    await settle();
    streamer.update([], [{ key: deep(2), priority: 1 }]);
    await settle();
    streamer.update([deep(1)], [{ key: deep(3), priority: 1 }]);
    await settle();
    streamer.update([deep(1), deep(3)], []);
    expect(evicted).toEqual([deep(2)]);
    expect(streamer.stats.bytes).toBe(20);
  });

  it('keeps the shallowest tiles whatever the budget', async () => {
    const evicted: number[] = [];
    const streamer = new TileStreamer(
      { load: async key => key, bytes: () => 10 },
      { budget: 0, keepDepth: 1, onEvict: key => evicted.push(key) },
    );
    streamer.update([], [{ key: tileKey(1, 0, 0), priority: 1 }]);
    await settle();
    streamer.update([], []);
    expect(evicted).toEqual([]);
  });

  it('lets go of a region left at once from its deepest tiles up, never a tile with one under it in', async () => {
    const evicted: number[] = [];
    const parent = tileKey(5, 0, 0);
    const [child, other] = tileChildren(parent);
    const grandchild = tileChildren(child)[0];
    const streamer = new TileStreamer(
      { load: async key => key, bytes: () => 10 },
      { budget: 30, keepDepth: 0, onEvict: key => evicted.push(key) },
    );
    // Loaded coarsest first, as a choice goes down; then all left at once.
    for (const key of [parent, child, grandchild]) {
      streamer.update([], [{ key, priority: 1 }]);
      await settle();
    }
    streamer.update([], [{ key: other, priority: 1 }]);
    await settle();
    streamer.update([other], []);
    expect(evicted).toEqual([grandchild]);
    // Over the budget with the parent's child still in and newer: the parent stays.
    streamer.setBudget(10);
    streamer.update([child, other], []);
    expect(evicted).toEqual([grandchild]);
  });

  it('asks again for a tile that came back empty only after a while', async () => {
    const load = vi.fn<(key: number) => Promise<null>>(async () => null);
    const streamer = new TileStreamer(
      { load, bytes: () => 1 },
      { retryAfter: 2 },
    );
    const wanted = [{ key: 7, priority: 1 }];
    streamer.update([], wanted);
    await settle();
    streamer.update([], wanted);
    streamer.update([], wanted);
    expect(load).toHaveBeenCalledTimes(1);
    streamer.update([], wanted);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('drops what comes back after it is disposed', async () => {
    const loaded = vi.fn<(key: number, tile: number) => void>();
    const streamer = new TileStreamer(
      { load: async key => key, bytes: () => 1 },
      { onLoad: loaded },
    );
    streamer.update([], [{ key: 1, priority: 1 }]);
    streamer.dispose();
    await settle();
    expect(loaded).not.toHaveBeenCalled();
    expect(streamer.get(1)).toBeUndefined();
  });

  it('loads more at a time once its concurrency is raised, and lets none under way go once lowered', () => {
    const order: number[] = [];
    const streamer = new TileStreamer(
      {
        load: key => {
          order.push(key);
          return new Promise<number>(() => {});
        },
        bytes: () => 1,
      },
      { concurrency: 1 },
    );
    const wanted = [1, 2, 3, 4].map(key => ({ key, priority: -key }));
    streamer.update([], wanted);
    expect(order).toEqual([1]);
    streamer.setConcurrency(3);
    streamer.update([], wanted);
    expect(order).toEqual([1, 2, 3]);
    streamer.setConcurrency(1);
    streamer.update([], wanted);
    expect(order).toEqual([1, 2, 3]);
    expect(streamer.stats.loading).toBe(3);
  });

  it('loads a lane of its own count no more at a time than it, beside the others', () => {
    const order: number[] = [];
    const streamer = new TileStreamer(
      {
        load: key => {
          order.push(key);
          return new Promise<number>(() => {});
        },
        bytes: () => 1,
      },
      { concurrency: 2, laneConcurrency: { 1: 1 } },
    );
    streamer.update(
      [],
      [
        { key: 1, priority: 9, lane: 1 },
        { key: 2, priority: 8, lane: 1 },
        { key: 3, priority: 1 },
        { key: 4, priority: 0 },
        { key: 5, priority: -1 },
      ],
    );
    expect(order).toEqual([1, 3, 4]);
    expect(streamer.pending(2)).toBe('queued');
  });

  it('builds a tile in without the parts wanted onto what it holds, in its place', async () => {
    type Parted = { key: number; parts: number };
    const asked: [number, number, Parted | undefined][] = [];
    const loaded: [number, Parted, Parted | undefined][] = [];
    const streamer = new TileStreamer<Parted>(
      {
        load: async (key, parts = 3, have) => {
          asked.push([key, parts, have]);
          return { key, parts };
        },
        bytes: tile => (tile.parts === 3 ? 10 : 4),
        parts: { all: 3, of: tile => tile.parts },
      },
      { onLoad: (key, tile, previous) => loaded.push([key, tile, previous]) },
    );
    // A map's want: its relief alone.
    streamer.update([], [{ key: 7, priority: 1, parts: 1 }]);
    await settle();
    expect(streamer.get(7)).toEqual({ key: 7, parts: 1 });
    expect(streamer.stats.bytes).toBe(4);
    // Wanted with all its parts (no `parts`): loaded again onto it.
    streamer.update([], [{ key: 7, priority: 1 }]);
    await settle();
    expect(asked).toEqual([
      [7, 1, undefined],
      [7, 3, { key: 7, parts: 1 }],
    ]);
    expect(loaded[1]).toEqual([7, { key: 7, parts: 3 }, { key: 7, parts: 1 }]);
    expect(streamer.stats).toMatchObject({ resident: 1, bytes: 10 });
    // Holding all: wanted with fewer, nothing loads.
    streamer.update([], [{ key: 7, priority: 1, parts: 1 }]);
    expect(asked).toHaveLength(2);
  });

  it('waits for a tile loading with fewer parts, then builds onto it', async () => {
    type Parted = { key: number; parts: number };
    const asked: number[] = [];
    let release = () => {};
    const streamer = new TileStreamer<Parted>({
      load: (key, parts = 3) => {
        asked.push(parts);
        return new Promise(done => {
          release = () => done({ key, parts });
        });
      },
      bytes: () => 1,
      parts: { all: 3, of: tile => tile.parts },
    });
    streamer.update([], [{ key: 7, priority: 1, parts: 1 }]);
    streamer.update([], [{ key: 7, priority: 1 }]);
    expect(asked).toEqual([1]);
    expect(streamer.pending(7)).toBe('loading');
    release();
    await settle();
    expect(asked).toEqual([1, 3]);
  });
});

describe('TileStore', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  // Its users: a selection, a reader.
  const [view, one, two] = [{}, {}, {}];
  // A regional surface: lon 0–10, lat 50–60, a hole west of lon 2; each tile's height its depth
  // times 100, so the answer tells which tile gave it.
  const regional = (asked: number[] = []) =>
    new TileStore<{ depth: number }>(
      {
        key: 'regional',
        extent: [0, 50, 10, 60],
        baseDepth: 2,
        load: async key => {
          asked.push(key);
          return { depth: tileAddress(key)[0] };
        },
        bytes: () => 10,
        heightAt: (tile, longitude) =>
          longitude < 2 ? null : tile.depth * 100,
      },
      { room: 1000 },
    );

  it('loads its base level over its extent first and keeps it outside its room; answers none outside it, in a hole, or before', async () => {
    const asked: number[] = [];
    const store = regional(asked);
    const base = [0, 1, 2].map(depth => geoTileKeyAt(depth, 5, 55));
    expect(store.baseKeys).toEqual(base);
    expect(store.heightAt(5, 55)).toBeNull();
    const deep = geoTileKeyAt(4, 5, 55);
    store.use(view, [], [{ key: deep, priority: 1 }]);
    store.flush();
    await settle();
    store.flush();
    await settle();
    expect(asked).toEqual([...base, deep]);
    expect(store.baseReady).toBe(true);
    expect(store.heightAt(5, 55)).toBe(400);
    expect(store.baseHeightAt(5, 55)).toBe(200);
    expect(store.heightAt(1, 55)).toBeNull();
    expect(store.heightAt(20, 55)).toBeNull();
    // No room: what no user holds goes, the base level stays.
    store.use(view, [], []);
    store.setRoom(0);
    store.flush();
    expect(store.get(deep)).toBeUndefined();
    expect(base.every(key => store.get(key))).toBe(true);
    expect(store.heldBytes).toBe(0);
  });

  it('answers from the finest tile in at every point, however the tiles in are spread', async () => {
    const store = regional();
    // Deep tiles with no ancestors in between, one under another, and one beside them.
    const deep = [
      geoTileKeyAt(4, 5, 55),
      geoTileKeyAt(6, 7.3, 57.2),
      geoTileKeyAt(9, 7.31, 57.21),
      geoTileKeyAt(3, 3, 52),
    ];
    store.use(
      view,
      [],
      deep.map(key => ({ key, priority: 1 })),
    );
    for (let i = 0; i < 4; i++) {
      store.flush();
      await settle();
    }
    expect(deep.every(key => store.get(key))).toBe(true);
    // The whole walk: every depth looked at.
    const finest = (lon: number, lat: number) => {
      for (let d = 20; d >= 0; d--) {
        const tile = store.get(geoTileKeyAt(d, lon, lat));
        if (tile) return lon < 2 ? null : tile.depth * 100;
      }
      return null;
    };
    // Points in a scattered order, each answer starting where the last ended.
    const points: [number, number][] = [
      [5, 55],
      [7.31, 57.21],
      [7.3, 57.2],
    ];
    for (let lon = 0.1; lon < 10; lon += 0.37)
      for (let lat = 50.1; lat < 60; lat += 0.41) points.push([lon, lat]);
    let seed = 7;
    points.sort(() => ((seed = (seed * 16807) % 2147483647) % 3) - 1);
    const wrong = () =>
      points.filter(
        ([lon, lat]) => store.heightAt(lon, lat) !== finest(lon, lat),
      );
    expect(wrong()).toEqual([]);
    expect(store.heightAt(7.31, 57.21)).toBe(900);
    // The deep ones let go: answered from the base level again.
    store.use(view, [], []);
    store.setRoom(0);
    store.flush();
    expect(deep.some(key => store.get(key))).toBe(false);
    expect(wrong()).toEqual([]);
    // A tile in under the last answer's: answered from it, not from the one before.
    expect(store.heightAt(7.31, 57.21)).toBe(200);
    const under = geoTileKeyAt(5, 7.3, 57.2);
    store.setRoom(1000);
    store.use(view, [], [{ key: under, priority: 1 }]);
    store.flush();
    await settle();
    expect(store.get(under)).toBeTruthy();
    expect(store.heightAt(7.31, 57.21)).toBe(500);
    expect(wrong()).toEqual([]);
  });

  it('merges what its users hold and want at each flush', async () => {
    const store = regional();
    const [a, b] = [geoTileKeyAt(6, 5, 55), geoTileKeyAt(6, 8, 52)];
    store.flush();
    await settle();
    store.use(one, [], [{ key: a, priority: 1 }]);
    store.use(two, [], [{ key: b, priority: 1 }]);
    store.flush();
    await settle();
    expect(store.get(a) && store.get(b)).toBeTruthy();
    // Room for one: the tile a user still holds stays.
    store.use(one, [a], []);
    store.release(two);
    store.setRoom(10);
    store.flush();
    expect(store.get(a)).toBeTruthy();
    expect(store.get(b)).toBeUndefined();
  });

  it('shares a renderer’s slots among its users, keeps those used this frame or the last, and frees a tile’s as it goes', async () => {
    const store = regional();
    const free = [1, 0];
    const released: number[] = [];
    const textures = () => ({
      put: () => free.pop() ?? -1,
      release: (slot: number) => {
        released.push(slot);
        free.push(slot);
      },
      dispose: () => {},
    });
    const owner = {};
    const slots = store.slots(owner, 'heights', textures, tile => tile);
    expect(store.slots(owner, 'heights', textures, tile => tile)).toBe(slots);
    const [a, b, c] = [
      [5, 55],
      [8, 52],
      [3, 58],
    ].map(([lon, lat]) => geoTileKeyAt(6, lon, lat));
    store.use(
      view,
      [],
      [a, b, c].map(key => ({ key, priority: 1 })),
    );
    store.flush();
    await settle();
    expect([a, b].map(key => slots.slotOf(key, store.get(key)!))).toEqual([
      0, 1,
    ]);
    // Next frame: `b`, used the frame before, is kept still: no slot for `c`.
    store.flush();
    slots.touch([a]);
    expect(slots.slotOf(c, store.get(c)!)).toBe(-1);
    // A frame on, `a` still used by its reader and `b` not: `c` takes `b`'s slot.
    store.flush();
    slots.touch([a]);
    expect(slots.slotOf(c, store.get(c)!)).toBe(1);
    expect(slots.slotOf(a, store.get(a)!)).toBe(0);
    // `a` let go by the store: its slot freed.
    store.use(view, [c], []);
    store.setRoom(10);
    store.flush();
    expect(store.get(a)).toBeUndefined();
    expect(released).toEqual([1, 0]);
  });

  it('lets go of a renderer’s slots: their textures disposed, made anew when asked again', async () => {
    const store = regional();
    const made: { disposed: boolean }[] = [];
    const textures = () => {
      const made1 = {
        disposed: false,
        put: () => 0,
        release: () => {},
        dispose: () => {
          made1.disposed = true;
        },
      };
      made.push(made1);
      return made1;
    };
    const [owner, other] = [{}, {}];
    store.slots(owner, 'heights', textures, tile => tile);
    store.slots(other, 'heights', textures, tile => tile);
    store.releaseSlots(owner);
    expect(made.map(m => m.disposed)).toEqual([true, false]);
    store.slots(owner, 'heights', textures, tile => tile);
    expect(made).toHaveLength(3);
  });

  it('counts a base tile built onto once, in place of the tile it held', async () => {
    type Parted = { parts: number };
    const store = new TileStore<Parted>(
      {
        key: 'parted',
        extent: [0, 50, 10, 60],
        baseDepth: 1,
        load: async (_key, parts = 3) => ({ parts }),
        bytes: tile => (tile.parts === 3 ? 10 : 4),
        parts: { all: 3, of: tile => tile.parts },
      },
      { room: 1000 },
    );
    store.flush();
    await settle();
    expect(store.baseReady).toBe(true);
    expect(store.heldBytes).toBe(0);
    // The base level is wanted whole: nothing more for a map's want of its relief.
    const [base] = store.baseKeys;
    store.use(view, [], [{ key: base, priority: 1, parts: 1 }]);
    store.flush();
    expect(store.streamer.pending(base)).toBeNull();
    expect(store.heldBytes).toBe(0);
  });
});

describe('TopDownTileSelection', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('draws from the tiles in, wants what it lacks with its parts in its lane, and hears of its own tiles alone', async () => {
    const asked: [number, number | undefined][] = [];
    const store = new TileStore<{ parts: number }>(
      {
        key: 'map',
        baseDepth: 0,
        load: async (key, parts = 3) => {
          asked.push([key, parts]);
          return { parts };
        },
        bytes: () => 1,
        parts: { all: 3, of: tile => tile.parts },
      },
      { room: 1000 },
    );
    store.flush();
    await settle();
    const selection = new TopDownTileSelection(store, {
      info: () => ({ leaf: false }),
      parts: 1,
    });
    const heard = vi.fn<() => void>();
    selection.onChange = heard;
    // A degree square at 5° E, 55° N, to depth 3: the roots in stand in.
    const choice = { bounds: [5, 55, 6, 56] as TileExtent, depth: 3 };
    const root = geoTileKeyAt(0, 5, 55);
    expect(selection.choose(choice)).toEqual([root]);
    asked.length = 0;
    store.flush();
    await settle();
    expect(asked).toEqual([[geoTileKeyAt(1, 5, 55), 1]]);
    expect(heard).toHaveBeenCalledTimes(1);
    // A tile it does not watch comes in: not told.
    store.use({}, [], [{ key: geoTileKeyAt(1, -100, -40), priority: 1 }]);
    store.flush();
    await settle();
    expect(heard).toHaveBeenCalledTimes(1);
    selection.dispose();
  });

  it('fills a map’s own store, with no base level and flushed after each choice, from the roots down', async () => {
    const asked: number[] = [];
    const store = new TileStore<object>(
      {
        key: 'own',
        load: async key => {
          asked.push(key);
          return {};
        },
        bytes: () => 1,
      },
      { room: 1000, concurrency: 2 },
    );
    expect(store.baseReady).toBe(true);
    const selection = new TopDownTileSelection(store, {
      info: () => ({ leaf: false }),
      lane: 0,
    });
    // Across the prime meridian, under both roots, to depth 2.
    const choice = { bounds: [-1, 55, 1, 56] as TileExtent, depth: 2 };
    const at = (depth: number) => [
      geoTileKeyAt(depth, -0.5, 55.5),
      geoTileKeyAt(depth, 0.5, 55.5),
    ];
    for (let depth = 0; depth <= 2; depth++) {
      const drawn = new Set(selection.choose(choice));
      expect(drawn).toEqual(new Set(depth > 0 ? at(depth - 1) : []));
      store.flush();
      // Both at once, in the first lane: no base level to wait behind.
      expect(store.streamer.stats.loading).toBe(2);
      await settle();
    }
    expect(new Set(selection.choose(choice))).toEqual(new Set(at(2)));
    expect(asked.map(key => tileAddress(key)[0])).toEqual([0, 0, 1, 1, 2, 2]);
    expect(new Set(asked)).toEqual(new Set([...at(0), ...at(1), ...at(2)]));
    selection.dispose();
  });

  it('neither wants nor goes into a tile its source does not cover, and stands nothing in for it', async () => {
    const asked: number[] = [];
    const store = new TileStore<object>(
      {
        key: 'covered',
        load: async key => {
          asked.push(key);
          return {};
        },
        bytes: () => 1,
      },
      { room: 1000, concurrency: 2 },
    );
    // Only east of the prime meridian.
    const east = (key: number) => geoTileRegion(key)[0] >= 0;
    const selection = new TopDownTileSelection(store, {
      info: () => ({ leaf: false }),
      lane: 0,
      covers: east,
    });
    const choice = { bounds: [-1, 55, 1, 56] as TileExtent, depth: 1 };
    for (let i = 0; i < 2; i++) {
      selection.choose(choice);
      store.flush();
      await settle();
    }
    // The western root among those drawn, not in: nothing there.
    expect(new Set(selection.choose(choice))).toEqual(
      new Set([geoTileKeyAt(0, -0.5, 55.5), geoTileKeyAt(1, 0.5, 55.5)]),
    );
    expect(asked).toEqual([
      geoTileKeyAt(0, 0.5, 55.5),
      geoTileKeyAt(1, 0.5, 55.5),
    ]);
    selection.dispose();
  });
});

describe('geoTileCoverIndex', () => {
  it('covers each square from the finest tile in at or above it, none where nothing is', () => {
    // Depth 3 squares over 0–45° E, 0–45° N: a depth-1 tile (0–90° E, 0–90° N) in, and one
    // depth-3 square's own tile.
    const coarse = geoTileKeyAt(1, 10, 10);
    const fine = geoTileKeyAt(3, 30, 10);
    const has = new Set([coarse, fine]);
    const index = geoTileCoverIndex([1, 1, 44, 44], 3, key => has.has(key));
    expect([index.columns, index.rows, index.west, index.north]).toEqual([
      2, 2, 0, 45,
    ]);
    expect([...index.keys]).toEqual([coarse, coarse, coarse, fine]);
    expect([
      ...geoTileCoverIndex([-44, 1, -1, 44], 3, key => has.has(key)).keys,
    ]).toEqual([-1, -1, -1, -1]);
  });

  it('goes round the globe past ±180°', () => {
    const index = geoTileCoverIndex([170, 10, 190, 20], 2, () => true);
    expect([index.columns, index.west]).toEqual([2, 135]);
    expect([...index.keys]).toEqual([
      geoTileKeyAt(2, 170, 15),
      geoTileKeyAt(2, -170, 15),
    ]);
  });
});

describe('followedTiles', () => {
  const sorted = (keys: number[]) => [...keys].sort((a, b) => a - b);
  const a = tileKey(3, 2, 2);
  const b = tileKey(3, 3, 2);

  it('draws the squares themselves at 0 levels, those covered', () => {
    expect(sorted(followedTiles([a, b], 0))).toEqual(sorted([a, b]));
    expect(followedTiles([a, b], 0, { covers: key => key !== b })).toEqual([a]);
  });

  it('draws each square from its children a level deeper, none under a tile not covered', () => {
    const [a0, a1] = tileChildren(a);
    const covered = new Set([a, a0, a1]);
    expect(sorted(followedTiles([a, b], 1))).toEqual(
      sorted([...tileChildren(a), ...tileChildren(b)]),
    );
    expect(
      sorted(followedTiles([a, b], 1, { covers: key => covered.has(key) })),
    ).toEqual(sorted([a0, a1]));
  });

  it('draws coarser squares once, none inside another', () => {
    // A square at depth 3 and one at depth 4 in its parent's other child: their parents, the
    // depth-3 one inside the depth-2 one, which alone is kept.
    const fine = tileChildren(b)[0];
    const other = tileKey(4, 0, 0);
    expect(sorted(followedTiles([a, fine, other], -1))).toEqual(
      sorted([tileParent(a), tileParent(other)]),
    );
  });

  it('keeps within minDepth and maxDepth', () => {
    expect(sorted(followedTiles([a], 2, { maxDepth: 4 }))).toEqual(
      sorted(tileChildren(a)),
    );
    expect(followedTiles([a], -3, { minDepth: 2 })).toEqual([tileParent(a)]);
  });
});

describe('TileRegistry', () => {
  it('runs every unit, then flushes its stores in the room the others leave', () => {
    const order: string[] = [];
    const store = (key: string, held: number) => {
      const fake: TileStoreLike & { room: number } = {
        key,
        heldBytes: held,
        room: -1,
        setRoom: bytes => {
          fake.room = bytes;
        },
        flush: () => order.push(`flush ${key}`),
      };
      return fake;
    };
    const registry = new TileRegistry<number>(100);
    const [a, b] = [store('a', 30), store('b', 50)];
    registry.addStore('a', a);
    registry.addStore('b', b);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registry.addStore('a', store('other', 0));
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
    expect(registry.store('a')).toBe(a);
    registry.addUnit({ name: 'x', run: frame => order.push(`x ${frame}`) });
    registry.frame(7);
    expect(order).toEqual(['x 7', 'flush a', 'flush b']);
    expect([a.room, b.room]).toEqual([50, 70]);
  });

  it('runs each unit after every unit of the names it reads, whatever the order they came in', () => {
    const order: string[] = [];
    const registry = new TileRegistry();
    const unit = (name: string, reads: string[], tag = name) =>
      registry.addUnit({ name, reads, run: () => order.push(tag) });
    // A layer on another layer on the relief, added backwards; a second unit of the relief's
    // name; a reader of a name no unit has, which is passed over.
    unit('layer/b', ['layer/a', 'relief/main']);
    unit('layer/a', ['relief/main']);
    unit('relief/main', [], 'relief 1');
    unit('relief/main', [], 'relief 2');
    unit('alone', ['nothing']);
    registry.frame();
    expect(order).toEqual([
      'relief 1',
      'relief 2',
      'layer/a',
      'layer/b',
      'alone',
    ]);
    // One more, then gone: the order found again each time.
    order.length = 0;
    const late = unit('late', []);
    registry.frame();
    expect(order.at(-1)).toBe('late');
    late();
    order.length = 0;
    registry.frame();
    expect(order).not.toContain('late');
  });

  it('runs units that read each other in a cycle in the order added, and warns of it once', () => {
    const order: string[] = [];
    const registry = new TileRegistry();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registry.addUnit({ name: 'a', reads: ['b'], run: () => order.push('a') });
    registry.addUnit({ name: 'b', reads: ['a'], run: () => order.push('b') });
    registry.addUnit({ name: 'c', run: () => order.push('c') });
    registry.frame();
    registry.addUnit({ name: 'd', reads: ['c'], run: () => order.push('d') });
    registry.frame();
    expect(order).toEqual(['c', 'a', 'b', 'c', 'd', 'a', 'b']);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('shares a store by name: made once, flushed with the others, disposed with its last user', () => {
    const made: { disposed: boolean; flushed: number }[] = [];
    const create = () => {
      const store = {
        key: 'field',
        heldBytes: 0,
        disposed: false,
        flushed: 0,
        setRoom: () => {},
        flush: () => {
          store.flushed++;
        },
        dispose: () => {
          store.disposed = true;
        },
      };
      made.push(store);
      return store;
    };
    const registry = new TileRegistry();
    const one = registry.shareStore('field:x', create);
    const two = registry.shareStore('field:x', create);
    expect(two.store).toBe(one.store);
    expect(made).toHaveLength(1);
    expect(registry.store('field:x')).toBe(one.store);
    registry.flush();
    expect(made[0].flushed).toBe(1);
    // Let go of twice, the first user counts once.
    one.release();
    one.release();
    expect(made[0].disposed).toBe(false);
    two.release();
    expect(made[0].disposed).toBe(true);
    expect(registry.store('field:x')).toBeNull();
    // Asked for again: a new one.
    registry.shareStore('field:x', create);
    expect(made).toHaveLength(2);
  });

  it('publishes what a user draws: its squares anew only as they change, its version as the blends do', () => {
    const store: TileStoreLike = {
      key: 'field:x',
      heldBytes: 0,
      setRoom: () => {},
      flush: () => {},
    };
    const published = new PublishedTileSelection(store);
    published.update([
      { key: 5, blend: 0.5 },
      { key: 6, blend: 1 },
    ]);
    const draws = published.draws;
    expect(draws).toEqual([
      { key: 5, data: 5 },
      { key: 6, data: 6 },
    ]);
    expect([published.keysVersion, published.version]).toEqual([1, 1]);
    // The same squares, a blend on: the same list, the version on.
    published.update([
      { key: 5, blend: 1 },
      { key: 6, blend: 1 },
    ]);
    expect(published.draws).toBe(draws);
    expect([published.keysVersion, published.version]).toEqual([1, 2]);
    // Unchanged: nothing counted.
    published.update([
      { key: 5, blend: 1 },
      { key: 6, blend: 1 },
    ]);
    expect([published.keysVersion, published.version]).toEqual([1, 2]);
    published.update([]);
    expect(published.draws).toEqual([]);
    expect([published.keysVersion, published.version]).toEqual([2, 3]);
  });
});

describe('dataTileSkirts', () => {
  // A tile whose side detail reads back as which it is: 10 × its side + the levels apart.
  const tile = (key: number, smoothing = 0) => ({
    key,
    smoothing,
    edgeDetail: Float32Array.from(
      { length: 4 * DATA_TILE_EDGE_LEVELS },
      (_, i) =>
        10 * Math.floor(i / DATA_TILE_EDGE_LEVELS) +
        (i % DATA_TILE_EDGE_LEVELS) +
        1,
    ),
  });
  const draw = (
    key: number,
    error: number,
    data = tile(key),
  ): DataTileSkirtDraw => ({ key, tile: data, error });
  const M = DATA_TILE_SKIRT_MARGIN;

  it('hangs below the widest crack to what is drawn across each side: the same depth, coarser or finer', () => {
    // A at depth 6; east, the same depth; west, a square of depth 4; north, two of depth 7
    // along its side; south, nothing.
    const draws = [
      draw(tileKey(6, 40, 10), 4),
      draw(tileKey(6, 41, 10), 3),
      draw(tileKey(4, 9, 2), 5),
      draw(tileKey(7, 80, 19), 1),
      draw(tileKey(7, 81, 19), 2),
    ];
    const skirts = dataTileSkirts(draws);
    // West: the coarser one's error, and A's west side 2 levels apart (2).
    // East: the two errors. North: the finer ones' south sides a level apart (31).
    expect([...skirts.subarray(0, 4)]).toEqual([
      4 + 5 + 2 + M,
      4 + 3 + M,
      4 + 2 + 31 + M,
      4 + M,
    ]);
    // Across the coarse one's east side, A and the first depth-7 square (their west sides 2
    // and 3 levels apart): A's crack the wider.
    expect(skirts[2 * 4 + 1]).toBe(5 + 4 + 2 + M);
  });

  it('reads a fill inside its tile with the tile’s smoothing, and no crack to the same tile', () => {
    // Two squares of depth 6 drawn from their depth-4 ancestor side by side at its north-west
    // corner, and one with its own tile south of the first (swapping in or not: its border
    // does not move).
    const P = tile(tileKey(4, 10, 2), 7);
    const draws = [
      draw(tileKey(6, 40, 8), 2, P),
      draw(tileKey(6, 41, 8), 2, P),
      draw(tileKey(6, 40, 9), 1),
    ];
    const skirts = dataTileSkirts(draws);
    // The fill's west side lies on its tile's: its error alone, nothing across. Its east side,
    // inside the tile, meets the same tile. Its south side meets the own tile: both reaches,
    // and the finer one's north side 2 levels apart (22).
    expect(skirts[0]).toBe(2 + M);
    expect(skirts[1]).toBe(2 + 7 + M);
    expect(skirts[3]).toBe(2 + 7 + 1 + 22 + M);
    expect(skirts[2 * 4 + 2]).toBe(1 + (2 + 7) + 22 + M);
  });

  it('finds its neighbour across the antimeridian, and none past a pole', () => {
    const draws = [draw(tileKey(3, 0, 0), 1), draw(tileKey(3, 15, 0), 2)];
    const skirts = dataTileSkirts(draws);
    expect(skirts[0]).toBe(1 + 2 + M);
    expect(skirts[2]).toBe(1 + M);
    expect(skirts[4 + 1]).toBe(2 + 1 + M);
  });
});
