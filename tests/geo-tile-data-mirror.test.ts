import { describe, expect, it } from 'vitest';
import { MeshBasicMaterial } from 'three';
import {
  DataTileDrawList,
  type DataTileBatch,
} from '../src/components/Scenery/data-tile-batch';
import {
  GEO_TILE_DATA_TEXELS,
  GeoTileDataMirror,
  geoTileAcross,
} from '../src/components/Layers/geo-tile-data-mirror';
import { GEO_TILE_ROOTS } from '../src/sdk/tiles/geo-tile-keys';
import { tileChildren } from '../src/sdk/tiles/tile-keys';
import { tileOffsetIn } from '../src/sdk/tiles/tile-transitions';

const root = GEO_TILE_ROOTS[0];
const child = tileChildren(root)[3];
const grandchild = tileChildren(child)[1];

// Where point `p` across `tile` lies across `key`, by `geoTileAcross`.
const at = (tile: number, key: number, p: [number, number]) => {
  const [u, v, scale] = geoTileAcross(tile, key);
  return [u + p[0] * scale, v + p[1] * scale];
};

describe('geoTileAcross', () => {
  it('places a point of a tile in a coarser tile holding it, and in a finer one inside it', () => {
    // The grandchild's corner and middle, across it and across the root.
    const [u, v, scale] = tileOffsetIn(grandchild, root);
    for (const p of [
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ] as [number, number][]) {
      const inRoot = [u + p[0] * scale, v + p[1] * scale] as [number, number];
      expect(at(grandchild, root, p)).toEqual(inRoot);
      // From the root's grid to the grandchild's: back where it was.
      const back = at(root, grandchild, inRoot);
      expect(back[0]).toBeCloseTo(p[0], 12);
      expect(back[1]).toBeCloseTo(p[1], 12);
    }
    expect(geoTileAcross(child, child)).toEqual([0, 0, 1]);
  });
});

// A relief batch as the mirror reads it: its geometry's indices are 32-bit.
const batch = {
  mesh: { geometry: { getIndex: () => ({ array: new Uint32Array(1) }) } },
} as unknown as DataTileBatch;

type Lists = {
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
};

describe('GeoTileDataMirror', () => {
  it('draws the relief triangles it is given, each reading its own row', () => {
    const mirror = new GeoTileDataMirror(new MeshBasicMaterial(), 300);
    const lists = mirror.mesh as unknown as Lists;
    const row = (n: number) =>
      Array.from({ length: GEO_TILE_DATA_TEXELS * 4 }, (_, k) => n * 100 + k);
    mirror.begin(batch);
    for (let i = 0; i < 260; i++)
      expect(mirror.add({ start: 6 * i, count: 3 + i }, row(i))).toBe(true);
    mirror.end();
    expect(lists._multiDrawCount).toBe(260);
    // Starts in bytes, of 32-bit indices.
    expect(lists._multiDrawStarts[7]).toBe(4 * 6 * 7);
    expect(lists._multiDrawCounts[7]).toBe(10);
    // Grown past its first rows, every row kept where its draw reads it.
    const values = mirror.draws.image.data as Float32Array;
    const width = GEO_TILE_DATA_TEXELS * 4;
    expect(Array.from(values.subarray(259 * width, 260 * width))).toEqual(
      row(259),
    );
    expect(Array.from(values.subarray(3 * width, 4 * width))).toEqual(row(3));
    expect(mirror.mesh.visible).toBe(true);

    // Full at its most: the rest is drawn some other way.
    mirror.begin(batch);
    for (let i = 0; i < 300; i++) mirror.add({ start: 0, count: 3 }, row(0));
    expect(mirror.add({ start: 0, count: 3 }, row(0))).toBe(false);
    mirror.end();

    // None: not drawn.
    mirror.begin(null);
    mirror.end();
    expect(lists._multiDrawCount).toBe(0);
    expect(mirror.mesh.visible).toBe(false);
    mirror.dispose();
  });
});

describe('DataTileDrawList', () => {
  it("draws the batch's triangles again, each reading the batch's row it is given", () => {
    // The relief's see-through part: the faces' draws over the regions, reading the faces' rows.
    const list = new DataTileDrawList(new MeshBasicMaterial(), 16);
    const mesh = list.mesh as unknown as Lists & {
      _indirectTexture: { image: { data: Uint32Array }; version: number };
    };
    list.begin(batch);
    list.add({ start: 30, count: 9 }, 7);
    list.add({ start: 90, count: 12 }, 2);
    expect(list.end()).toBe(2);
    expect(Array.from(mesh._indirectTexture.image.data.subarray(0, 2))).toEqual(
      [7, 2],
    );
    expect(mesh._multiDrawStarts[1]).toBe(4 * 90);
    expect(mesh._multiDrawCounts[1]).toBe(12);
    // The same rows again: nothing uploaded.
    const version = mesh._indirectTexture.version;
    list.begin(batch);
    list.add({ start: 30, count: 9 }, 7);
    list.add({ start: 90, count: 12 }, 2);
    list.end();
    expect(mesh._indirectTexture.version).toBe(version);
    list.dispose();
  });
});
