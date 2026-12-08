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
  dataTileMeshLocator,
  dataTileMeshSurface,
  type DataTile,
} from '../src/sdk/geometries/data-tile';
import {
  ReliefReader,
  sampleGeoReliefLine,
} from '../src/sdk/geometries/relief-tiles';
import { dataTileSkirts } from '../src/sdk/tiles/data-tile-skirts';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';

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
              {
                key: c,
                tile: coarse,
                error: coarse.meshes[mc].error,
                from: null,
              },
              { key: f, tile: fine, error: fine.meshes[mf].error, from: null },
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

    it('follows the globe as it follows the data: a tile of 90° within its coarsest error of its ground', async () => {
      const key = geoTileKeyAt(1, lon, lat);
      const tile = await buildDataTile(reader(), SOURCE, key);
      const [tileWest, tileNorth, tileSpan] = geoTileRegion(key);
      const { coords, heights } = tile;
      const grid = tile.relief.heights;
      const { triangles, error } = tile.meshes[0];
      const nodes = DATA_TILE_CELLS + 3;
      const node = (x: number, y: number, h: number) =>
        onSphere(
          tileNorth - (y / DATA_TILE_CELLS) * tileSpan,
          tileWest + (x / DATA_TILE_CELLS) * tileSpan,
          h,
        );
      // Each node under a triangle: the triangle there, in space, against the ground there.
      let worst = 0;
      for (let t = 0; t < triangles.length; t += 3) {
        const v = [triangles[t], triangles[t + 1], triangles[t + 2]];
        const [a, b, c] = v.map(i => [coords[2 * i], coords[2 * i + 1]]);
        const [pa, pb, pc] = v.map(i =>
          node(coords[2 * i], coords[2 * i + 1], heights[i]),
        );
        const area =
          (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (area === 0) continue;
        for (
          let y = Math.min(a[1], b[1], c[1]);
          y <= Math.max(a[1], b[1], c[1]);
          y += 4
        )
          for (
            let x = Math.min(a[0], b[0], c[0]);
            x <= Math.max(a[0], b[0], c[0]);
            x += 4
          ) {
            const wa =
              ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area;
            const wb =
              ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
            const wc = 1 - wa - wb;
            if (Math.min(wa, wb, wc) < 0) continue;
            const drawn = pa.map(
              (_, k) => wa * pa[k] + wb * pb[k] + wc * pc[k],
            );
            const ground = grid[(y + 1) * nodes + x + 1];
            worst = Math.max(
              worst,
              Math.abs(Math.hypot(...drawn) - (R + ground)),
            );
          }
      }
      expect(worst / error).toBeLessThan(1.5);
    });

    it('knows where it lies under the sea', () => {
      const heights = tiles.get(T)!.relief.heights;
      expect(heights.some(h => h < 0) && heights.some(h => h > 0)).toBe(true);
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
