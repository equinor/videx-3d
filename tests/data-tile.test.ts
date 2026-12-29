// The prototype's data tiles (documents/working/tiles-redesign.md) on the demo reliefs: neighbours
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
  buildDataTileMeshes,
  buildDataTileRelief,
  DATA_TILE_CELLS,
  DATA_TILE_ERROR_FLOOR,
  dataTileErrorFloor,
  dataTileDrop,
  dataTileMeshClip,
  dataTileMeshLocator,
  dataTileMeshSurface,
  dataTileMeshTriangles,
  type DataTile,
} from '../src/sdk/geometries/data-tile';
import {
  ReliefReader,
  sampleGeoReliefLine,
} from '../src/sdk/geometries/relief-tiles';
import { dataTileSkirts } from '../src/sdk/tiles/data-tile-skirts';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { tileDepth } from '../src/sdk/tiles/tile-keys';
import { dataTileLevelGeometry } from '../src/components/Scenery/data-tile-batch';

const DATA = join(__dirname, '..', 'public', 'relief');
const R = 6_371_000;
const DEG = Math.PI / 180;
// A point at a latitude, longitude and height on the sphere the tiles are refined against.
const onSphere = (lat: number, lon: number, h: number) => [
  (R + h) * Math.cos(lat * DEG) * Math.cos(lon * DEG),
  (R + h) * Math.cos(lat * DEG) * Math.sin(lon * DEG),
  (R + h) * Math.sin(lat * DEG),
];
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
function side(tile: DataTile, mesh: number, which: 'w' | 'e' | 'n' | 's') {
  const last = DATA_TILE_CELLS;
  const found = new Map<number, [number, number]>();
  for (let i = 0; i < tile.meshes[mesh].count; i++) {
    const x = tile.coords[2 * i];
    const y = tile.coords[2 * i + 1];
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
        tile.heights[i],
        tile.border[i],
      ]);
  }
  return found;
}

// A mesh's edge along a side, drawn: its height over the sphere at a position along it (in the
// tile's cells from its north or west end), straight in space between its vertices there.
function edgeAt(
  key: number,
  tile: DataTile,
  mesh: number,
  which: 'w' | 'e' | 'n' | 's',
) {
  const [west, north, span] = geoTileRegion(key);
  const point = (t: number, h: number) =>
    which === 'w' || which === 'e'
      ? onSphere(
          north - (t / DATA_TILE_CELLS) * span,
          west + (which === 'e' ? span : 0),
          h,
        )
      : onSphere(
          north - (which === 's' ? span : 0),
          west + (t / DATA_TILE_CELLS) * span,
          h,
        );
  const vertices = [...side(tile, mesh, which)]
    .map(([t, [h]]) => [t, point(t, h)] as const)
    .sort((a, b) => a[0] - b[0]);
  return (t: number) => {
    let k = 0;
    while (k + 2 < vertices.length && vertices[k + 1][0] < t) k++;
    const [ta, pa] = vertices[k];
    const [tb, pb] = vertices[k + 1];
    const s = (t - ta) / (tb - ta);
    return Math.hypot(...pa.map((v, c) => v + (pb[c] - v) * s)) - R;
  };
}

describe.skipIf(!HAS_DATA)(
  'buildDataTile on the demo reliefs',
  { tags: ['heavy'] },
  () => {
    // Over Lysefjorden: a tile of depth 12, its neighbours east and south, the depth-13 tile at
    // the east one's north-west (along the first's east side, its north half), and one of depth 6.
    const [lon, lat] = [6.4, 59.02];
    const T = geoTileKeyAt(12, lon, lat);
    const [west, north, span] = geoTileRegion(T);
    const E = geoTileKeyAt(12, west + 1.5 * span, north - 0.5 * span);
    const S = geoTileKeyAt(12, west + 0.5 * span, north - 1.5 * span);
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
      for (const key of [T, E, S, F, C, T7, F8, T4, F5])
        tiles.set(key, await buildDataTile(r, SOURCE, key));
    }, 120_000);

    it('meets its neighbours at the same depth at the same points in each mesh, a finer mesh only adding to them', () => {
      const apart: string[] = [];
      const heightsOf = (
        tile: DataTile,
        mesh: number,
        which: 'w' | 'e' | 'n' | 's',
      ) => new Map([...side(tile, mesh, which)].map(([at, [h]]) => [at, h]));
      for (const [ka, kb, sideA, sideB] of [
        [T, E, 'e', 'w'],
        [T, S, 's', 'n'],
      ] as const) {
        const a = tiles.get(ka)!;
        const b = tiles.get(kb)!;
        for (let ma = 0; ma < a.meshes.length; ma++)
          for (let mb = 0; mb < b.meshes.length; mb++) {
            const ha = heightsOf(a, ma, sideA);
            const hb = heightsOf(b, mb, sideB);
            const [fewer, more] = ma <= mb ? [ha, hb] : [hb, ha];
            if (ma === mb && ha.size !== hb.size)
              apart.push(
                `${sideA} mesh ${ma}: ${ha.size} points against ${hb.size}`,
              );
            for (const [at, h] of fewer)
              if (more.get(at) !== h)
                apart.push(
                  `${sideA} meshes ${ma}/${mb} at ${at}: ${h} against ${more.get(at)}`,
                );
          }
      }
      expect(apart).toEqual([]);
    });

    it('keeps its edges within each mesh’s error of the data read by position', async () => {
      const r = reader();
      const n = DATA_TILE_CELLS + 1;
      let worst = 0;
      let where = '';
      for (const key of [T, F, T7]) {
        const tile = tiles.get(key)!;
        const [w, nth, sp] = geoTileRegion(key);
        const step = sp / DATA_TILE_CELLS;
        const read = {
          w: await sampleGeoReliefLine(r, SOURCE, [w, nth], [0, -step], n),
          e: await sampleGeoReliefLine(r, SOURCE, [w + sp, nth], [0, -step], n),
          n: await sampleGeoReliefLine(r, SOURCE, [w, nth], [step, 0], n),
          s: await sampleGeoReliefLine(r, SOURCE, [w, nth - sp], [step, 0], n),
        };
        tile.meshes.forEach(({ error }, mesh) => {
          for (const which of ['w', 'e', 'n', 's'] as const) {
            const edge = edgeAt(key, tile, mesh, which);
            for (let t = 0; t <= DATA_TILE_CELLS; t++) {
              const off = Math.abs(edge(t) - read[which][t]) / error;
              if (off > worst) {
                worst = off;
                where = `${key} mesh ${mesh} ${which} at ${t}`;
              }
            }
          }
        });
      }
      // Locked to 16 points a side, the finest mesh's edge lay up to 62 times its error off.
      expect(worst, where).toBeLessThan(1.05);
    });

    it('closes the cracks to a tile 1 to 3 levels finer with skirts sized for the meshes drawn', async () => {
      // The fine tile's west side along the coarse one's east side, from its north end.
      const [coarseWest, coarseNorth, coarseSpan] = geoTileRegion(T);
      const pairs: [number, number, number][] = [
        [T7, F8, 1],
        [T4, F5, 1],
      ];
      for (let k = 1; k <= 3; k++) {
        const scale = 2 ** k;
        const key = geoTileKeyAt(
          12 + k,
          coarseWest + coarseSpan + (0.5 * coarseSpan) / scale,
          coarseNorth - (0.5 * coarseSpan) / scale,
        );
        if (!tiles.has(key))
          tiles.set(key, await buildDataTile(reader(), SOURCE, key));
        pairs.push([T, key, k]);
      }
      const uncovered: string[] = [];
      let widest = 0;
      for (const [c, f, k] of pairs) {
        const coarse = tiles.get(c)!;
        const fine = tiles.get(f)!;
        for (let mc = 0; mc < coarse.meshes.length; mc++)
          for (let mf = 0; mf < fine.meshes.length; mf++) {
            const skirts = dataTileSkirts([
              { key: c, tile: coarse, error: coarse.meshes[mc].error },
              { key: f, tile: fine, error: fine.meshes[mf].error },
            ]);
            const coarseEdge = edgeAt(c, coarse, mc, 'e');
            const fineEdge = edgeAt(f, fine, mf, 'w');
            for (let u = 0; u <= DATA_TILE_CELLS; u++) {
              const gap = coarseEdge(u / 2 ** k) - fineEdge(u);
              widest = Math.max(widest, Math.abs(gap));
              // Below the coarse edge: the coarse one's east skirt; above it, the fine one's west.
              const skirt = gap > 0 ? skirts[1] : skirts[4];
              if (Math.abs(gap) > skirt)
                uncovered.push(
                  `${c}|${f} meshes ${mc}/${mf} at ${u}: gap ${gap.toFixed(1)} m, skirt ${skirt.toFixed(1)} m`,
                );
            }
          }
      }
      // Cracks there are, metres wide: the skirts close them.
      expect(widest).toBeGreaterThan(5);
      expect(uncovered).toEqual([]);
    });
    it('refines a tile holding all the data down to the floor; another to half its cell', () => {
      const fine = tiles.get(F)!;
      const coarse = tiles.get(C)!;
      expect(fine.final).toBe(true);
      expect(fine.meshes.length).toBeGreaterThan(3);
      expect(fine.meshes.at(-1)!.error).toBeLessThan(2 * DATA_TILE_ERROR_FLOOR);
      const triangles = fine.meshes.map(m => m.triangles.length);
      expect([...triangles].sort((a, b) => a - b)).toEqual(triangles);
      expect(coarse.final).toBe(false);
      // From two cells' error to half a cell: three meshes.
      expect(coarse.meshes.length).toBe(3);
      expect(coarse.meshes[2].error).toBeLessThanOrEqual(coarse.cell / 2);
    });
    it('leaves out the finest meshes of a tile of coarse data, the rest as they were', async () => {
      expect(dataTileErrorFloor(120)).toBe(DATA_TILE_ERROR_FLOOR);
      expect(dataTileErrorFloor(Infinity)).toBe(DATA_TILE_ERROR_FLOOR);
      // Mountains inland of the detailed layers, a point every 1.8 km or so.
      const key = geoTileKeyAt(9, 8, 61.5);
      const tile = await buildDataTile(reader(), SOURCE, key);
      expect(tile.final).toBe(true);
      expect(tile.spacing).toBeGreaterThan(1000);
      // As dense data would have it: down to DATA_TILE_ERROR_FLOOR.
      const dense = await buildDataTileMeshes(
        reader(),
        SOURCE,
        key,
        true,
        1,
        tile.relief,
      );
      const kept = tile.meshes.length;
      expect(kept).toBeGreaterThan(3);
      expect(dense.meshes.length).toBe(kept + 2);
      expect(tile.meshes).toEqual(dense.meshes.slice(0, kept));
      expect(tile.meshes[kept - 1].triangles.length).toBeLessThan(
        dense.meshes[kept + 1].triangles.length / 2,
      );
    });

    it('states how far each mesh lies off the data in space, the coarsest depths too', async () => {
      // Each mesh's triangles as drawn, flat between its vertices on the sphere, sampled across
      // and set against the data along the globe's up through each point (the heights refined
      // against: the grid inside, the border read by position). Refined on the grid less the
      // sphere's drop, a depth-1 tile's finest mesh lay 123 km off where it stated 39 (and the
      // old test, at the grid's nodes under the coarsest mesh, missed it: 2026-12-09).
      const r = reader();
      const keys = [
        ...[1, 2, 3, 4, 5, 6].map(depth => geoTileKeyAt(depth, 8, 61)),
        geoTileKeyAt(1, -60, -30),
        geoTileKeyAt(2, 100, 10),
      ];
      const cells = DATA_TILE_CELLS;
      const steps = 8;
      let worst = 0;
      let where = '';
      for (const key of keys) {
        const tile = await buildDataTile(r, SOURCE, key);
        const [w, n, sp] = geoTileRegion(key);
        const step = sp / cells;
        const [wSide, eSide, nSide, sSide] = await Promise.all([
          sampleGeoReliefLine(r, SOURCE, [w, n], [0, -step], cells + 1),
          sampleGeoReliefLine(r, SOURCE, [w + sp, n], [0, -step], cells + 1),
          sampleGeoReliefLine(r, SOURCE, [w, n], [step, 0], cells + 1),
          sampleGeoReliefLine(r, SOURCE, [w, n - sp], [step, 0], cells + 1),
        ]);
        const grid = tile.relief.heights;
        const node = (x: number, y: number) =>
          y === 0
            ? nSide[x]
            : y === cells
              ? sSide[x]
              : x === 0
                ? wSide[y]
                : x === cells
                  ? eSide[y]
                  : grid[(y + 1) * (cells + 3) + x + 1];
        const data = (x: number, y: number) => {
          const fx = Math.min(Math.max(x, 0), cells);
          const fy = Math.min(Math.max(y, 0), cells);
          const x0 = Math.min(Math.floor(fx), cells - 1);
          const y0 = Math.min(Math.floor(fy), cells - 1);
          const tx = fx - x0;
          const ty = fy - y0;
          return (
            (node(x0, y0) * (1 - tx) + node(x0 + 1, y0) * tx) * (1 - ty) +
            (node(x0, y0 + 1) * (1 - tx) + node(x0 + 1, y0 + 1) * tx) * ty
          );
        };
        const at = (i: number) =>
          onSphere(
            n - (tile.coords[2 * i + 1] / cells) * sp,
            w + (tile.coords[2 * i] / cells) * sp,
            tile.heights[i],
          );
        tile.meshes.forEach(({ triangles, error }, mesh) => {
          let off = 0;
          for (let t = 0; t < triangles.length; t += 3) {
            const [a, b, c] = [0, 1, 2].map(k => at(triangles[t + k]));
            for (let i = 0; i <= steps; i++)
              for (let j = 0; i + j <= steps; j++) {
                const p = a.map(
                  (v, k) =>
                    (i / steps) * v +
                    (j / steps) * b[k] +
                    (1 - (i + j) / steps) * c[k],
                );
                const radius = Math.hypot(...p);
                let along = Math.atan2(p[1], p[0]) / DEG - w;
                along -= 360 * Math.floor((along + 90) / 360);
                const latitude = Math.asin(p[2] / radius) / DEG;
                off = Math.max(
                  off,
                  Math.abs(
                    radius -
                      R -
                      data((along / sp) * cells, ((n - latitude) / sp) * cells),
                  ),
                );
              }
          }
          if (off / error > worst) {
            worst = off / error;
            where = `depth ${tileDepth(key)} (${key}) mesh ${mesh}: ${(off / 1000).toFixed(2)} km off, stated ${(error / 1000).toFixed(2)}`;
          }
        });
      }
      // Between the grid's nodes the data is read bilinearly here, at the nodes by the
      // refinement: a few per cent.
      expect(worst, where).toBeLessThan(1.06);
    });

    it('knows where it lies under the sea', () => {
      const heights = tiles.get(T)!.relief.heights;
      expect(heights.some(h => h < 0) && heights.some(h => h > 0)).toBe(true);
    });

    it('draws its border still, as the vertex shader places it: neighbours drawn with the same mesh meet at any distance and swap', () => {
      // The vertex shader's heights (data-tile-mesh-vertex.glsl) over a mesh with its skirts
      // (`dataTileLevelGeometry`), mirrored: the vertices the mesh adds blended `t` toward the
      // coarser mesh (by their distance), every one moved from a swap's start (here 250 m up) at
      // `blend`, but the border at its own heights always, each skirt vertex HANG below its
      // twin. Blended with the rest, the border stepped 450–700 m between neighbours far out,
      // and skirts stood up toward older meshes' surfaces (2026-12-09).
      const HANG = 40;
      const off: string[] = [];
      const drawnSide = (
        key: number,
        level: number,
        which: 'w' | 'e' | 'n' | 's',
        t: number,
        blend: number,
      ) => {
        const tile = tiles.get(key)!;
        const count = tile.meshes[level].count;
        const added = level > 0 ? tile.meshes[level - 1].count : Infinity;
        const { geometry, twins } = dataTileLevelGeometry(tile, level);
        const [position, height, coarser, skirt] = [
          'position',
          'height',
          'coarser',
          'skirt',
        ].map(name => geometry.getAttribute(name).array as Float32Array);
        geometry.dispose();
        const twin = (v: number) => (v < count ? v : twins[v - count]);
        const drawn = new Float64Array(height.length);
        for (let v = 0; v < height.length; v++) {
          let h = height[v];
          if (skirt[v] < 0.5) {
            if (v >= added) h += (coarser[v] - h) * t;
            const start = tile.heights[twin(v)] + 250;
            h = start + (h - start) * blend;
          }
          drawn[v] = skirt[v] > 0.5 && skirt[v] < 4.5 ? h - HANG : h;
        }
        for (let v = 0; v < count; v++)
          if (tile.border[v] > 0 && drawn[v] !== tile.heights[v])
            off.push(
              `${key} mesh ${level} border vertex ${v}: ${(drawn[v] - tile.heights[v]).toFixed(1)} m off`,
            );
        twins.forEach((k, s) => {
          if (drawn[count + s] !== drawn[k] - HANG)
            off.push(
              `${key} mesh ${level} skirt vertex ${s}: ${(drawn[count + s] - drawn[k]).toFixed(1)} m from its twin`,
            );
        });
        const last = DATA_TILE_CELLS;
        const found = new Map<number, number>();
        for (let v = 0; v < count; v++) {
          const x = position[2 * v];
          const y = position[2 * v + 1];
          const on =
            which === 'w'
              ? x === 0
              : which === 'e'
                ? x === last
                : which === 'n'
                  ? y === 0
                  : y === last;
          if (on) found.set(which === 'w' || which === 'e' ? y : x, drawn[v]);
        }
        return found;
      };
      // Each of a pair at its own distance and swap: [t, blend] of the one, then the other's.
      const poses = [
        [0, 1, 1, 1],
        [1, 1, 0, 0.3],
        [0.5, 0.2, 1, 0.7],
      ] as const;
      for (const [ka, kb, sa, sb] of [
        [T, E, 'e', 'w'],
        [T, S, 's', 'n'],
      ] as const) {
        const levels = Math.min(
          tiles.get(ka)!.meshes.length,
          tiles.get(kb)!.meshes.length,
        );
        for (let level = 0; level < levels; level++)
          for (const [ta, ba, tb, bb] of poses) {
            const a = drawnSide(ka, level, sa, ta, ba);
            const b = drawnSide(kb, level, sb, tb, bb);
            if (a.size !== b.size)
              off.push(`${sa} mesh ${level}: ${a.size} against ${b.size}`);
            for (const [at, h] of a)
              if (b.get(at) !== h)
                off.push(
                  `${sa} mesh ${level} at ${at}: ${(h - (b.get(at) ?? NaN)).toFixed(1)} m apart`,
                );
          }
      }
      expect(off.length, off.slice(0, 10).join('\n')).toBe(0);
    });

    it('keeps the sides along a parallel within an eighth of the meshes’ errors of each other, sideways', async () => {
      // Across 56.25°N over Jutland: T4 north of it, and south of it a depth-5 tile and a depth-4
      // one. A side on a parallel bows toward the pole between its points, sideways as well as
      // down, and a skirt hangs straight down: it closes only the drop. Two meshes drawn there
      // are each within `pixelError` of their error on screen, so a sideways gap shows at most
      // `pixelError` × gap / the larger error: an eighth is a quarter of a pixel at 2. Refined on
      // the data alone, a coarse side of two points stood 14 km north of its finer neighbour's
      // (2026-12-09); the lattice (`dataTileLattice`) keeps them together. Each edge met with
      // the meridian plane at sample longitudes, as drawn: straight between its points in space.
      const south = [
        geoTileKeyAt(5, west4 + 0.75 * span4, north4 - 1.25 * span4),
        geoTileKeyAt(4, west4 + 0.5 * span4, north4 - 1.5 * span4),
      ];
      for (const key of south)
        if (!tiles.has(key))
          tiles.set(key, await buildDataTile(reader(), SOURCE, key));
      type Line = [number, number[]][];
      const meet = (line: Line, longitude: number) => {
        let k = 0;
        while (k + 2 < line.length && line[k + 1][0] < longitude) k++;
        const a = line[k][1];
        const b = line[k + 1][1];
        const n = [-Math.sin(longitude * DEG), Math.cos(longitude * DEG), 0];
        const d = b.map((v, c) => v - a[c]);
        const s = -(n[0] * a[0] + n[1] * a[1]) / (n[0] * d[0] + n[1] * d[1]);
        const p = a.map((v, c) => v + s * d[c]);
        const r = Math.hypot(...p);
        return { lat: Math.asin(p[2] / r) / DEG, h: r - R };
      };
      const edgeOf = (key: number, tile: DataTile, mesh: number, y: number) => {
        const [w, n, sp] = geoTileRegion(key);
        const line: Line = [];
        for (let i = 0; i < tile.meshes[mesh].count; i++)
          if (tile.coords[2 * i + 1] === y) {
            const longitude = w + (tile.coords[2 * i] / DATA_TILE_CELLS) * sp;
            line.push([
              longitude,
              onSphere(
                n - (y / DATA_TILE_CELLS) * sp,
                longitude,
                tile.heights[i],
              ),
            ]);
          }
        return line.sort((a, b) => a[0] - b[0]);
      };
      const poleward = tiles.get(T4)!;
      let worst = 0;
      let where = '';
      for (const ks of south) {
        const tile = tiles.get(ks)!;
        const [ws, , ss] = geoTileRegion(ks);
        for (let mn = 0; mn < poleward.meshes.length; mn++)
          for (let ms = 0; ms < tile.meshes.length; ms++) {
            const coarse = edgeOf(T4, poleward, mn, DATA_TILE_CELLS);
            const fine = edgeOf(ks, tile, ms, 0);
            const larger = Math.max(
              poleward.meshes[mn].error,
              tile.meshes[ms].error,
            );
            for (let k = 0; k <= 256; k++) {
              const longitude = ws + (ss * k) / 256;
              const gap = Math.abs(
                (meet(coarse, longitude).lat - meet(fine, longitude).lat) *
                  DEG *
                  R,
              );
              if (gap / larger > worst) {
                worst = gap / larger;
                where = `${ks} meshes ${mn}/${ms} at ${longitude.toFixed(3)}°: ${(gap / 1000).toFixed(2)} km apart, errors up to ${(larger / 1000).toFixed(2)} km`;
              }
            }
          }
      }
      expect(worst, where).toBeLessThan(1 / 8);
    });
    it('blends each finer mesh toward the coarser one: the vertices it adds, at their blend heights, draw within twice its error', () => {
      const tile = tiles.get(F)!;
      const { meshes, heights, coarser } = tile;
      // What is left to pop at the switch, over the coarser mesh's error: its meshes are not
      // nested, so the finer one's triangles straddle the coarser one's edges.
      let worst = 0;
      for (let k = 1; k < meshes.length; k++) {
        const coarse = dataTileMeshSurface(tile, meshes[k - 1].triangles);
        const blend = heights.map((h, i) =>
          i < meshes[k - 1].count ? h : coarser[i],
        );
        const blended = dataTileMeshSurface(
          { coords: tile.coords, heights: blend },
          meshes[k].triangles,
        );
        let off = 0;
        for (let i = 0; i < coarse.length; i++)
          off = Math.max(off, Math.abs(blended[i] - coarse[i]));
        worst = Math.max(worst, off / meshes[k - 1].error);
      }
      expect(meshes.length).toBeGreaterThan(1);
      expect(worst).toBeLessThan(2);
    });

    it('draws few slivers inside: under 5 % of a dense mesh’s triangles off its edges are over 20 times longer than wide', () => {
      // Along its edges a mesh fans from the points its side needs into the inside's: there
      // they are, by design. And a coarse mesh of a few dozen triangles has a few thin ones
      // (7 of 48 at depth 13, seeding its inside no help): judged from 100 triangles on, where
      // they could cost anything; the shading is per pixel from the data, not the triangles.
      const thin: string[] = [];
      const last = DATA_TILE_CELLS;
      let judged = 0;
      for (const key of [T, F, T7]) {
        const { coords, meshes } = tiles.get(key)!;
        meshes.forEach(({ triangles }, k) => {
          let count = 0;
          let inside = 0;
          for (let i = 0; i < triangles.length; i += 3) {
            const [a, b, c] = [
              triangles[i],
              triangles[i + 1],
              triangles[i + 2],
            ];
            const [ax, ay, bx, by, cx, cy] = [
              coords[2 * a],
              coords[2 * a + 1],
              coords[2 * b],
              coords[2 * b + 1],
              coords[2 * c],
              coords[2 * c + 1],
            ];
            if ([ax, ay, bx, by, cx, cy].some(v => v === 0 || v === last))
              continue;
            inside++;
            const area =
              Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
            const longest = Math.max(
              (bx - ax) ** 2 + (by - ay) ** 2,
              (cx - bx) ** 2 + (cy - by) ** 2,
              (ax - cx) ** 2 + (ay - cy) ** 2,
            );
            if (longest > 20 * area) count++;
          }
          if (inside < 100) return;
          judged++;
          const share = count / inside;
          if (share >= 0.05)
            thin.push(`${key} mesh ${k}: ${(share * 100).toFixed(0)} %`);
        });
      }
      expect(judged).toBeGreaterThan(4);
      expect(thin).toEqual([]);
    });
    it('cuts a mesh to a square: covering it once, on the mesh, its triangles meeting along every edge but the square’s sides', () => {
      const problems: string[] = [];
      // A child's square, one 6 levels down, one 8 levels down (half a cell).
      const squares: [number, number, number, number][] = [
        [64, 0, 128, 64],
        [40, 72, 42, 74],
        [10.5, 3, 11, 3.5],
      ];
      for (const key of [T7, F])
        for (const square of squares) {
          const tile = tiles.get(key)!;
          const drop = dataTileDrop(key);
          const [x0, y0, x1, y1] = square;
          for (let m = 0; m < tile.meshes.length; m += 2) {
            const { coords, heights, triangles } = dataTileMeshClip(
              tile,
              tile.meshes[m].triangles,
              square,
            );
            const at = `${key} mesh ${m} [${square}]`;
            // On the mesh, as refined: its heights less the drop, flat across each triangle.
            const triangleAt = dataTileMeshTriangles(
              tile.coords,
              tile.meshes[m].triangles,
            );
            const lowered = (i: number) =>
              tile.heights[i] -
              drop(tile.coords[2 * i], tile.coords[2 * i + 1]);
            for (let i = 0; i < heights.length; i++) {
              const [x, y] = [coords[2 * i], coords[2 * i + 1]];
              const t = triangleAt(x, y)!;
              const flat =
                t.wa * lowered(t.a) + t.wb * lowered(t.b) + t.wc * lowered(t.c);
              if (Math.abs(flat + drop(x, y) - heights[i]) > 0.01)
                problems.push(`${at}: vertex ${i} off the mesh`);
              if (x < x0 || x > x1 || y < y0 || y > y1)
                problems.push(`${at}: vertex ${i} outside`);
            }
            // Covering it once, all turned alike; each edge shared by two triangles but those on
            // the square's sides, which cover them once.
            let area = 0;
            let turns = 0;
            const edges = new Map<string, number>();
            for (let t = 0; t < triangles.length; t += 3) {
              const [a, b, c] = [
                triangles[t],
                triangles[t + 1],
                triangles[t + 2],
              ];
              const signed =
                (coords[2 * b] - coords[2 * a]) *
                  (coords[2 * c + 1] - coords[2 * a + 1]) -
                (coords[2 * b + 1] - coords[2 * a + 1]) *
                  (coords[2 * c] - coords[2 * a]);
              area += Math.abs(signed) / 2;
              turns += Math.sign(signed);
              for (const [u, v] of [
                [a, b],
                [b, c],
                [c, a],
              ]) {
                const name = u < v ? `${u},${v}` : `${v},${u}`;
                edges.set(name, (edges.get(name) ?? 0) + 1);
              }
            }
            const whole = (x1 - x0) * (y1 - y0);
            if (Math.abs(area - whole) > 1e-6 * whole)
              problems.push(`${at}: area ${area} of ${whole}`);
            if (Math.abs(turns) !== triangles.length / 3)
              problems.push(`${at}: triangles turned both ways`);
            const along = [0, 0, 0, 0];
            for (const [name, count] of edges) {
              const [u, v] = name.split(',').map(Number);
              const [ux, uy, vx, vy] = [
                coords[2 * u],
                coords[2 * u + 1],
                coords[2 * v],
                coords[2 * v + 1],
              ];
              const onSide =
                ux === x0 && vx === x0
                  ? 0
                  : ux === x1 && vx === x1
                    ? 1
                    : uy === y0 && vy === y0
                      ? 2
                      : uy === y1 && vy === y1
                        ? 3
                        : -1;
              if (onSide < 0 && count !== 2)
                problems.push(`${at}: edge ${name} inside, in ${count}`);
              if (onSide >= 0 && count !== 1)
                problems.push(`${at}: edge ${name} on a side, in ${count}`);
              if (onSide >= 0) along[onSide] += Math.hypot(vx - ux, vy - uy);
            }
            along.forEach((length, k) => {
              const full = k < 2 ? y1 - y0 : x1 - x0;
              if (Math.abs(length - full) > 1e-9 * full)
                problems.push(`${at}: side ${k} covered ${length} of ${full}`);
            });
          }
        }
      expect(problems).toEqual([]);
    });
    it('locates its surface between the nodes, as the triangle over each point has it', () => {
      const tile = tiles.get(F)!;
      const { coords, heights } = tile;
      const triangles = tile.meshes[1].triangles;
      const at = dataTileMeshLocator(tile, triangles);
      // Each point's triangle, found among all of them.
      const brute = (x: number, y: number) => {
        for (let t = 0; t < triangles.length; t += 3) {
          const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
          const [ax, ay, bx, by, cx, cy] = [
            coords[2 * a],
            coords[2 * a + 1],
            coords[2 * b],
            coords[2 * b + 1],
            coords[2 * c],
            coords[2 * c + 1],
          ];
          const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
          const wa = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area;
          const wb = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area;
          const wc = 1 - wa - wb;
          if (Math.min(wa, wb, wc) >= -1e-9)
            return wa * heights[a] + wb * heights[b] + wc * heights[c];
        }
        return NaN;
      };
      // A depth-17 tile's nodes in it (16 cells to one of its), and the grid's corners.
      let worst = 0;
      let x = 0.3;
      for (let i = 0; i < 2000; i++) {
        x = (x * 9301 + 49297) % 233280;
        const px = Math.floor((x / 233280) * 2049) / 16;
        x = (x * 9301 + 49297) % 233280;
        const py = Math.floor((x / 233280) * 2049) / 16;
        worst = Math.max(worst, Math.abs(at(px, py) - brute(px, py)));
      }
      const last = DATA_TILE_CELLS;
      for (const [px, py] of [
        [0, 0],
        [last, 0],
        [0, last],
        [last, last],
      ])
        worst = Math.max(worst, Math.abs(at(px, py) - brute(px, py)));
      expect(worst).toBeLessThan(1e-3);
      expect(at(-0.5, 3)).toBeNaN();
    });
  },
);

describe('buildDataTile with no data', () => {
  // Flat at the base everywhere, as the sea's seabed is where no layer has data.
  const source = { layers: [], base: -100 };
  const none = () => new ReliefReader(async () => null);

  it('is final only once its grid follows the globe, meshed to half a cell before', async () => {
    const shallow = await buildDataTile(
      none(),
      source,
      geoTileKeyAt(1, 120, 30),
    );
    expect(shallow.final).toBe(false);
    // From two cells' error to half a cell: three meshes, not 19 toward the floor.
    expect(shallow.meshes.length).toBe(3);
    const finalAt = async (depth: number) =>
      (await buildDataTileRelief(none(), source, geoTileKeyAt(depth, 120, 30)))
        .final;
    expect(await finalAt(5)).toBe(false);
    expect(await finalAt(6)).toBe(true);
  });
});
