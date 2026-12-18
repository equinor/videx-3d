import { DataArrayTexture, Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  bakeDataTileGround,
  DataTileGround,
} from '../src/components/Scenery/data-tile-ground';
import { gridToRelief } from '../src/sdk/data/relief/grid-to-relief';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildDataTile,
  DATA_TILE_CELLS,
  dataTileMeshLocator,
  type DataTile,
} from '../src/sdk/geometries/data-tile';
import { ReliefReader } from '../src/sdk/geometries/relief-tiles';
import type { DataTileDraw } from '../src/sdk/tiles/data-tile-draws';
import { geoAt } from '../src/sdk/tiles/geo-tile-globe';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { earth } from './relief-demo-harness';

// Over the field (the harness's globe): a depth-13 tile and its parent, from a plane and from
// bumps in longitude and latitude.
const DEG = Math.PI / 180;
const globe = earth();
const { latitude: LAT, longitude: LON } = geoAt(globe, 0, 0);
const PARENT = geoTileKeyAt(12, LON, LAT);
const KEY = geoTileKeyAt(13, LON, LAT);
const [WEST, NORTH, SPAN] = geoTileRegion(PARENT);
const metres = DEG * globe.radius;
const east = (lon: number) => (lon - WEST) * metres * Math.cos(LAT * DEG);
const south = (lat: number) => (NORTH - lat) * metres;
const plane = (lon: number, lat: number) =>
  -80 + 0.02 * east(lon) + 0.01 * south(lat);
const bumps = (lon: number, lat: number) =>
  -80 + 15 * Math.sin(east(lon) / 300) * Math.cos(south(lat) / 200);

// A grid over the parent and a margin, its cells a quarter of the parent's.
function gridOf(id: string, height: (lon: number, lat: number) => number) {
  const cell = SPAN / DATA_TILE_CELLS / 4;
  const n = 4 * DATA_TILE_CELLS + 2 * 16 + 1;
  const values = new Float32Array(n * n);
  for (let row = 0; row < n; row++)
    for (let col = 0; col < n; col++)
      values[row * n + col] = height(
        WEST + (col - 16) * cell,
        NORTH + (16 - row) * cell,
      );
  return gridToRelief(
    {
      values,
      size: [n, n],
      origin: [WEST - 16 * cell, NORTH - SPAN - 16 * cell],
      cell: [cell, cell],
      crs: '+proj=longlat +datum=WGS84 +no_defs',
    },
    { id, name: id },
  ) as ReliefData;
}

const reliefs = [gridOf('plane', plane), gridOf('bumps', bumps)];
const reader = new ReliefReader(
  async (dataType: string, id: string, window?: ReliefWindow) => {
    const relief = reliefs.find(r => r.meta.id === id);
    if (!relief) return null;
    if (dataType === 'relief-meta') return relief.meta;
    return reliefWindow(relief, window!);
  },
);
const built = new Map<string, DataTile>();
beforeAll(async () => {
  for (const id of ['plane', 'bumps'])
    for (const key of [PARENT, KEY])
      built.set(
        `${id}:${key}`,
        await buildDataTile(reader, { layers: [{ id }], base: -100 }, key),
      );
});
const tileOf = (id: string) => (key: number) => built.get(`${id}:${key}`);
const draw = (key: number, data: number, mesh: number): DataTileDraw => ({
  key,
  data,
  mesh,
  morph: [Infinity, Infinity],
  from: null,
  fromMesh: 0,
  blend: 1,
});

// The scene's X/Z at a share of a tile's square east and south of its north-west corner.
const at = (key: number, fu: number, fv: number) => {
  const [west, north, span] = geoTileRegion(key);
  const p = globe.geodetic(
    north - fv * span,
    west + fu * span,
    0,
    new Vector3(),
  );
  return { x: p.x, z: p.z };
};
// A region of world X/Z inside a tile's square: between two shares of it.
const region = (
  key: number,
  from: number,
  to: number,
): [number, number, number, number] => {
  const corners = [at(key, from, from), at(key, to, to)];
  return [
    Math.min(corners[0].x, corners[1].x),
    Math.min(corners[0].z, corners[1].z),
    Math.max(corners[0].x, corners[1].x),
    Math.max(corners[0].z, corners[1].z),
  ];
};

describe('DataTileGround', () => {
  it('meets a plane anywhere, from the level, and answers nothing outside', () => {
    const ground = new DataTileGround(region(KEY, 0.1, 0.9));
    const tile = tileOf('plane');
    ground.update(globe, [draw(KEY, KEY, 0)], tile, globe.level, 1);
    let worst = 0;
    for (let k = 0; k < 200; k++) {
      const fu = 0.12 + 0.76 * ((k * 0.618) % 1);
      const fv = 0.12 + 0.76 * ((k * 0.382 + 0.17) % 1);
      const { x, z } = at(KEY, fu, fv);
      const there = geoAt(globe, x, z);
      worst = Math.max(
        worst,
        Math.abs(
          ground.heightAt(x, z)! -
            (globe.level + plane(there.longitude, there.latitude)),
        ),
      );
    }
    expect(worst).toBeLessThan(1e-2);
    expect(ground.margin).toBe(tile(KEY)!.meshes[0].error);
    const outside = at(KEY, 1.5, 0.5);
    expect(ground.heightAt(outside.x, outside.z)).toBeNull();
    // Live only while told, and with squares.
    expect(ground.uniforms.heightClipParams.value.x).toBe(0);
    ground.setLive(true);
    expect(ground.uniforms.heightClipParams.value.x).toBe(1);
    ground.dispose();
  });

  it('is the mesh drawn at its grid’s nodes, a fill its ancestor’s', () => {
    const tile = tileOf('bumps');
    const own = tile(KEY)!;
    const parent = tile(PARENT)!;
    const mesh = 1;
    // The child drawn from its own mesh, then (a fill) from its parent's.
    for (const [data, source] of [
      [KEY, own],
      [PARENT, parent],
    ] as const) {
      const ground = new DataTileGround(region(KEY, 0.05, 0.95));
      ground.update(globe, [draw(KEY, data, mesh)], tile, globe.level, 1);
      const surface = dataTileMeshLocator(
        source,
        source.meshes[mesh].triangles,
      );
      // The child's square on its source's grid.
      const [west, north, span] = geoTileRegion(KEY);
      const [sWest, sNorth, sSpan] = geoTileRegion(source.key);
      let worst = 0;
      for (let j = 8; j <= DATA_TILE_CELLS - 8; j += 5)
        for (let i = 8; i <= DATA_TILE_CELLS - 8; i += 5) {
          const { x, z } = at(KEY, i / DATA_TILE_CELLS, j / DATA_TILE_CELLS);
          const lon = west + (i / DATA_TILE_CELLS) * span;
          const lat = north - (j / DATA_TILE_CELLS) * span;
          const drawn = surface(
            ((lon - sWest) / sSpan) * DATA_TILE_CELLS,
            ((sNorth - lat) / sSpan) * DATA_TILE_CELLS,
          );
          worst = Math.max(
            worst,
            Math.abs(ground.heightAt(x, z)! - (globe.level + drawn)),
          );
        }
      expect(
        worst,
        `drawn from ${data === KEY ? 'its own' : 'its parent'}`,
      ).toBeLessThan(1e-2);
      expect(ground.margin).toBe(source.meshes[mesh].error);
      ground.dispose();
    }
  });

  it('is nothing while nothing is drawn over it', () => {
    const ground = new DataTileGround(region(KEY, 0.1, 0.9));
    ground.update(globe, [], tileOf('plane'), globe.level, 1);
    const { x, z } = at(KEY, 0.5, 0.5);
    expect(ground.heightAt(x, z)).toBeNull();
    ground.setLive(true);
    expect(ground.uniforms.heightClipParams.value.x).toBe(0);
    ground.dispose();
  });

  it('bakes a square as the mesh drawn at each of its nodes', () => {
    const tile = tileOf('bumps');
    const nodes = DATA_TILE_CELLS + 3;
    // Its own square, and a fill: the child's square from its parent's mesh.
    for (const [source, key] of [
      [tile(KEY)!, KEY],
      [tile(PARENT)!, KEY],
    ] as const) {
      const [west, north, span] = geoTileRegion(source.key);
      const [kWest, kNorth, kSpan] = geoTileRegion(key);
      const x0 = ((kWest - west) / span) * DATA_TILE_CELLS;
      const y0 = ((north - kNorth) / span) * DATA_TILE_CELLS;
      const step = (kSpan / span) * DATA_TILE_CELLS;
      // A coarse mesh and the finest, the one with the most triangles.
      for (const mesh of [1, source.meshes.length - 1]) {
        const baked = new Float32Array(nodes * nodes);
        bakeDataTileGround(source, mesh, key, baked);
        const surface = dataTileMeshLocator(
          source,
          source.meshes[mesh].triangles,
        );
        // Each node, the border's the nearest of its own.
        let worst = 0;
        for (let j = 0; j < nodes; j++)
          for (let i = 0; i < nodes; i++) {
            const u = Math.min(Math.max(i - 1, 0), DATA_TILE_CELLS);
            const v = Math.min(Math.max(j - 1, 0), DATA_TILE_CELLS);
            const expected = Math.fround(
              surface(
                x0 + (u / DATA_TILE_CELLS) * step,
                y0 + (v / DATA_TILE_CELLS) * step,
              ),
            );
            const value = baked[j * nodes + i];
            worst = Math.max(
              worst,
              Number.isNaN(value) || Number.isNaN(expected)
                ? Number.isNaN(value) === Number.isNaN(expected)
                  ? 0
                  : Infinity
                : Math.abs(value - expected),
            );
          }
        expect(
          worst,
          `${key === source.key ? 'own' : 'fill'}, mesh ${mesh}`,
        ).toBeLessThan(1e-4);
      }
    }
  });

  it('keeps a square baked once it is no longer drawn, for when it comes back', () => {
    const ground = new DataTileGround(region(KEY, 0.1, 0.9));
    const tile = tileOf('bumps');
    const layers = ground.uniforms.heightClipTiles.value as DataArrayTexture;
    ground.update(globe, [draw(KEY, KEY, 0)], tile, globe.level, 1);
    ground.update(globe, [draw(KEY, KEY, 1)], tile, globe.level, 1);
    layers.layerUpdates.clear();
    ground.update(globe, [draw(KEY, KEY, 0)], tile, globe.level, 1);
    expect(layers.layerUpdates.size).toBe(0);
    ground.dispose();
  });

  it('out of view, takes the mesh the finest tile in was last baked at', () => {
    const tile = tileOf('bumps');
    const own = tile(KEY)!;
    const mesh = 1;
    // Another quarter of the parent, drawn from the parent's mesh.
    const [west, north, span] = geoTileRegion(KEY);
    const [pWest] = geoTileRegion(PARENT);
    const sibling = geoTileKeyAt(
      13,
      west > pWest + span / 2 ? west - span / 2 : west + span * 1.5,
      north - span / 2,
    );
    const ground = new DataTileGround(region(PARENT, 0.1, 0.9));
    ground.update(globe, [draw(KEY, KEY, mesh)], tile, globe.level, 1);
    ground.update(
      globe,
      [draw(sibling, PARENT, tile(PARENT)!.meshes.length - 1)],
      tile,
      globe.level,
      1,
    );
    const drawn = dataTileMeshLocator(own, own.meshes[mesh].triangles);
    const finest = dataTileMeshLocator(
      own,
      own.meshes[own.meshes.length - 1].triangles,
    );
    let worst = 0;
    let apart = 0;
    for (let j = 8; j <= DATA_TILE_CELLS - 8; j += 5)
      for (let i = 8; i <= DATA_TILE_CELLS - 8; i += 5) {
        const { x, z } = at(KEY, i / DATA_TILE_CELLS, j / DATA_TILE_CELLS);
        worst = Math.max(
          worst,
          Math.abs(ground.heightAt(x, z)! - (globe.level + drawn(i, j))),
        );
        apart = Math.max(apart, Math.abs(drawn(i, j) - finest(i, j)));
      }
    // The two meshes differ there, or the check would say nothing.
    expect(apart).toBeGreaterThan(0.05);
    expect(worst).toBeLessThan(1e-2);
    ground.dispose();
  });
});
