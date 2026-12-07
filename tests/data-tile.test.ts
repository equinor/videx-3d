// The prototype's data tiles (documents/tiles-redesign.md) on the demo reliefs: neighbours
// meet, at one depth and a level apart, and a tile holding all the data there is is refined
// finer than its own error. Needs the demo reliefs (`npm run generate-relief`).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefMeta,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildDataTile,
  DATA_TILE_CELLS,
  DATA_TILE_ERROR_FLOOR,
  type DataTile,
  type DataTileMesh,
} from '../src/sdk/geometries/data-tile';
import { ReliefReader } from '../src/sdk/geometries/relief-tiles';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';

const DATA = join(__dirname, '..', 'public', 'relief');
const HAS_DATA = existsSync(join(DATA, 'relief-meta.json'));
const SOURCE = {
  layers: [
    { id: 'etopo-2022-world' },
    { id: 'etopo-2022-nordic', feather: 20000 },
    { id: 'etopo-2022-15s-sw-norway', feather: 3000 },
    { id: 'emodnet-2020-sw-norway', feather: 1500 },
    { id: 'emodnet-2020-volve', feather: 500 },
  ],
  base: -100,
};

function reader() {
  const metas = JSON.parse(
    readFileSync(join(DATA, 'relief-meta.json'), 'utf8'),
  ) as Record<string, ReliefMeta>;
  const reliefs = SOURCE.layers.map(({ id }) => {
    const bytes = readFileSync(join(DATA, `${id}.bin`));
    return {
      meta: metas[id],
      values: new Float32Array(
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ),
      ),
    };
  });
  return new ReliefReader(
    async (dataType: string, id: string, window?: ReliefWindow) => {
      const relief = reliefs.find(r => r.meta.id === id);
      if (!relief) return null;
      if (dataType === 'relief-meta') return relief.meta;
      return reliefWindow(relief, window!);
    },
  );
}

// A mesh's vertices on one side ('w', 'e', 'n', 's'), by grid position along it: height and border code.
function side(mesh: DataTileMesh, which: 'w' | 'e' | 'n' | 's') {
  const last = DATA_TILE_CELLS;
  const found = new Map<number, [number, number]>();
  for (let i = 0; i < mesh.heights.length; i++) {
    const x = mesh.coords[2 * i];
    const y = mesh.coords[2 * i + 1];
    const on =
      which === 'w'
        ? x === 0
        : which === 'e'
          ? x === last
          : which === 'n'
            ? y === 0
            : y === last;
    if (on)
      found.set(which === 'w' || which === 'e' ? y : x, [
        mesh.heights[i],
        mesh.border[i],
      ]);
  }
  return found;
}

describe.skipIf(!HAS_DATA)(
  'buildDataTile on the demo reliefs',
  { tags: ['heavy'] },
  () => {
    // Over Lysefjorden: a tile of depth 12, its neighbour east, the depth-13 tile at the
    // neighbour's north-west (along the first's east side, its north half), and one of depth 6.
    const [lon, lat] = [6.4, 59.02];
    const T = geoTileKeyAt(12, lon, lat);
    const [west, north, span] = geoTileRegion(T);
    const E = geoTileKeyAt(12, west + 1.5 * span, north - 0.5 * span);
    const F = geoTileKeyAt(13, west + 1.25 * span, north - 0.25 * span);
    const C = geoTileKeyAt(6, lon, lat);
    // And a pair a level apart as coarse as the far view's, each reading the data coarser.
    const T7 = geoTileKeyAt(7, lon, lat);
    const [west7, north7, span7] = geoTileRegion(T7);
    const F8 = geoTileKeyAt(8, west7 + 1.25 * span7, north7 - 0.25 * span7);
    const T4 = geoTileKeyAt(4, lon, lat);
    const [west4, north4, span4] = geoTileRegion(T4);
    const F5 = geoTileKeyAt(5, west4 + 1.25 * span4, north4 - 0.25 * span4);
    const tiles = new Map<number, DataTile>();
    beforeAll(async () => {
      const r = reader();
      for (const key of [T, E, F, C, T7, F8, T4, F5])
        tiles.set(key, await buildDataTile(r, SOURCE, key));
    }, 120_000);

    it('meets its neighbour at the same depth exactly, every mesh with every mesh', () => {
      const a = tiles.get(T)!;
      const b = tiles.get(E)!;
      const apart: string[] = [];
      for (const ma of a.meshes)
        for (const mb of b.meshes) {
          const ea = side(ma, 'e');
          const wb = side(mb, 'w');
          if (ea.size !== wb.size)
            apart.push(`${ea.size} points against ${wb.size}`);
          for (const [y, [h]] of ea)
            if (wb.get(y)?.[0] !== h)
              apart.push(`at ${y}: ${h} against ${wb.get(y)?.[0]}`);
        }
      expect(apart).toEqual([]);
    });

    it('meets a tile a level finer at every other one of its points, the rest marked to snap', () => {
      for (const [c, f] of [
        [T, F],
        [T7, F8],
        [T4, F5],
      ]) {
        const coarse = side(tiles.get(c)!.meshes[0], 'e');
        const shared: number[] = [];
        const between: number[] = [];
        for (const mesh of tiles.get(f)!.meshes)
          for (const [y, [h, code]] of side(mesh, 'w')) {
            // its row y lies at the coarser one's y / 2 (it is half as wide, its north the same)
            const there = coarse.get(y / 2);
            if (y % (2 * (DATA_TILE_CELLS / 16)) === 0)
              shared.push(Math.abs(h - (there?.[0] ?? NaN)));
            else between.push(code);
          }
        expect(shared.length).toBeGreaterThan(0);
        expect(Math.max(...shared)).toBe(0);
        // west side (0), between the coarser's points: 1 + 2 × 0 + 1
        expect(new Set(between)).toEqual(new Set([2]));
      }
    });

    it('refines a tile holding all the data finer than its own error, down to the floor; no other', () => {
      const fine = tiles.get(F)!;
      const coarse = tiles.get(C)!;
      expect(fine.final).toBe(true);
      expect(fine.meshes.length).toBeGreaterThan(3);
      expect(fine.meshes.at(-1)!.error).toBeLessThan(2 * DATA_TILE_ERROR_FLOOR);
      const triangles = fine.meshes.map(m => m.triangles.length);
      expect([...triangles].sort((a, b) => a - b)).toEqual(triangles);
      expect(coarse.final).toBe(false);
      expect(coarse.meshes.length).toBe(1);
    });

    it('knows where it lies under the sea', () => {
      const water = tiles.get(T)!.water;
      expect(water.includes(255) && water.includes(0)).toBe(true);
    });
  },
);
