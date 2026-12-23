import { readFileSync } from 'node:fs';
import { DataUtils } from 'three';
import { describe, expect, it } from 'vitest';
import {
  GEO_POINTS_CORE,
  GEO_POINTS_REACH,
  GEO_VALUE_TILE_SIZE,
  GeoValuePointIndex,
  geoGridCovers,
  geoGridLeaf,
  geoGridRange,
  geoGridTile,
  geoPointsLeaf,
  geoPointsReach,
  geoPointsTile,
  geoPointsTileRadius,
  geoPointsWeight,
  geoValueContourStep,
  geoValueKey,
  geoValueTileNodes,
  packGeoValuePoints,
  type GeoGrid,
  type GeoPointsKernelShape,
} from '../src/sdk/layers/geo-value-tiles';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { tileKey } from '../src/sdk/tiles/tile-keys';
import { generateGeoValuePoints } from '../src/generators/geo-value-points-generator';
import type { ReadonlyStore } from '../src/sdk';

const SIZE = 16;
const N = SIZE + 2;

// Texel (i, j)'s two parts, as the shader reads them.
const texel = (data: Uint16Array, i: number, j: number) => [
  DataUtils.fromHalfFloat(data[2 * (j * N + i)]),
  DataUtils.fromHalfFloat(data[2 * (j * N + i) + 1]),
];
// Where texel (i, j)'s middle lies.
const texelAt = (key: number, i: number, j: number) => {
  const [west, north, span] = geoTileRegion(key);
  return [west + (span * (i - 0.5)) / SIZE, north - (span * (j - 0.5)) / SIZE];
};

// A grid over 0–12°E, 54–64°N, nodes every half degree, a plane in longitude and latitude
// (bilinear interpolation is exact on it).
const plane = (lon: number, lat: number) => 100 + 20 * lon - 7 * lat;
function planeGrid(): GeoGrid {
  const nx = 25;
  const ny = 21;
  const values = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      values[j * nx + i] = plane(0.5 * i, 64 - 0.5 * j);
  return { west: 0, north: 64, cell: 0.5, nx, ny, values };
}

describe('geoValueTileNodes', () => {
  it('gives back the values in their units, and where the layer is drawn whole', () => {
    const grid = planeGrid();
    const range = geoGridRange(grid);
    // Half on the grid, half off its eastern edge (12°E).
    const key = geoTileKeyAt(5, 12, 60);
    const { data } = geoGridTile(grid, key, SIZE, range);
    const decode: [number, number] = [range[0], range[1] - range[0]];
    const nodes = geoValueTileNodes(data, SIZE, decode, false, 0.5);
    let worst = 0;
    let shown = 0;
    let hidden = 0;
    for (let j = 1; j <= SIZE; j++)
      for (let i = 1; i <= SIZE; i++) {
        const at = j * N + i;
        const [lon, lat] = texelAt(key, i, j);
        if (!nodes.shown[at]) {
          hidden++;
          continue;
        }
        shown++;
        // On the grid: past its edge the value is its last nodes' (where it fades).
        if (lon <= 12)
          worst = Math.max(worst, Math.abs(nodes.values[at] - plane(lon, lat)));
      }
    // Half floats: about 1e-3 of the range.
    expect(worst).toBeLessThan(1e-3 * (range[1] - range[0]));
    expect(shown).toBeGreaterThan(0);
    expect(hidden).toBeGreaterThan(0);
    expect(nodes.low).toBeLessThanOrEqual(nodes.high);
  });

  it('has nothing to show where no data lies', () => {
    const { values, shown, low } = geoValueTileNodes(
      new Uint16Array(2 * N * N),
      SIZE,
      [0, 1],
      false,
      0.5,
    );
    expect(values.length).toBe(N * N);
    expect(shown.every(s => s === 0)).toBe(true);
    expect(low).toBeNaN();
  });
});

describe('geoValueContourStep', () => {
  it('is a round step for about ten lines', () => {
    expect(geoValueContourStep(30, 110)).toBe(10);
    expect(geoValueContourStep(0, 10000)).toBe(1000);
    expect(geoValueContourStep(0, 0.37)).toBeCloseTo(0.05);
    expect(geoValueContourStep(5, 5)).toBe(1);
  });
});

describe('geoGridTile', () => {
  const grid = planeGrid();
  const range = geoGridRange(grid);
  const key = geoTileKeyAt(6, 5, 60);

  it('holds the grid bilinear between its nodes, mapped over its range', () => {
    const { data, empty } = geoGridTile(grid, key, SIZE, range);
    expect(empty).toBe(false);
    let worst = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const [sum, weight] = texel(data, i, j);
        const [lon, lat] = texelAt(key, i, j);
        const value = range[0] + (range[1] - range[0]) * (sum / weight);
        worst = Math.max(
          worst,
          Math.abs(value - plane(lon, lat)),
          Math.abs(weight - 1),
        );
      }
    // Half floats: about 1/2048 of the range.
    expect(worst).toBeLessThan((range[1] - range[0]) / 1000);
  });

  it("leaves a node with none out: the weight falls there, the value is the others'", () => {
    const values = new Float32Array(25 * 21).fill(42);
    values[10 * 25 + 10] = NaN;
    const holed: GeoGrid = { ...grid, values };
    // The tile about that node (5°E, 59°N): its texels near it lose weight, never value.
    const at = geoTileKeyAt(7, 5, 59);
    const { data } = geoGridTile(holed, at, SIZE, [0, 100]);
    let least = Infinity;
    let worst = 0;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const [sum, weight] = texel(data, i, j);
        least = Math.min(least, weight);
        if (weight > 0)
          worst = Math.max(worst, Math.abs((100 * sum) / weight - 42));
      }
    expect(least).toBeLessThan(0.2);
    expect(worst).toBeLessThan(0.05);
  });

  it('meets its neighbour on the same texels across their side', () => {
    const [, , span] = geoTileRegion(key);
    const [west, north] = geoTileRegion(key);
    const east = geoTileKeyAt(6, west + 1.5 * span, north - span / 2);
    const a = geoGridTile(grid, key, SIZE, range).data;
    const b = geoGridTile(grid, east, SIZE, range).data;
    for (let j = 0; j < N; j++) {
      expect(texel(a, N - 1, j)).toEqual(texel(b, 1, j));
      expect(texel(a, N - 2, j)).toEqual(texel(b, 0, j));
    }
  });

  it('is empty, and not covered, away from the grid', () => {
    const away = geoTileKeyAt(6, -60, 10);
    expect(geoGridCovers(grid, away)).toBe(false);
    expect(geoGridTile(grid, away, SIZE, range).empty).toBe(true);
    expect(geoGridCovers(grid, key)).toBe(true);
    // A root covers it, whichever.
    expect(geoGridCovers(grid, tileKey(0, 1, 0))).toBe(true);
    // Across the prime meridian, its middle east of it: the western root reaches it round the
    // other way.
    const across = { ...grid, west: -2 };
    expect(geoGridCovers(across, geoTileKeyAt(0, -1, 60))).toBe(true);
    expect(geoGridCovers(across, geoTileKeyAt(2, -100, 60))).toBe(false);
  });

  it('is a leaf once its texels are at most half a cell', () => {
    // At depth d a tile spans 180 / 2^d degrees: 16 texels of at most 0.25° from depth 6.
    expect(geoGridLeaf(grid, geoTileKeyAt(5, 5, 60), SIZE)).toBe(false);
    expect(geoGridLeaf(grid, geoTileKeyAt(6, 5, 60), SIZE)).toBe(true);
  });

  it('reads the nearest node with `nearest`', () => {
    const { data } = geoGridTile(grid, key, SIZE, range, true);
    const [sum, weight] = texel(data, 5, 7);
    const [lon, lat] = texelAt(key, 5, 7);
    const node = plane(Math.round(lon * 2) / 2, Math.round(lat * 2) / 2);
    expect(weight).toBe(1);
    expect(range[0] + (range[1] - range[0]) * sum).toBeCloseTo(node, 0);
  });
});

describe('geoPointsTile', () => {
  const radius = 20000;
  // The tile about 5°E, 60°N, and a point on one of its texels' middles: depth 10, its texels
  // 1.2 km, the kernel as it is (widened by 0.02 %: geoPointsTileRadius).
  const key = geoTileKeyAt(10, 5, 60);
  const [lon, lat] = texelAt(key, 9, 9);

  it("in 'mean', a lone point's value, its weight 1 where it lies", () => {
    const points = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 70 },
    ]);
    const { data } = geoPointsTile(
      points,
      key,
      SIZE,
      { radius, aggregate: 'mean' },
      [10, 150],
    );
    const [sum, weight] = texel(data, 9, 9);
    expect(weight).toBeCloseTo(1, 3);
    expect(10 + 140 * (sum / weight)).toBeCloseTo(70, 0);
  });

  it("in 'mean', the nearer point's value counts the more", () => {
    const points = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 100 },
      { longitude: lon + 0.3, latitude: lat, value: 0 },
    ]);
    const { data } = geoPointsTile(
      points,
      key,
      SIZE,
      { radius, aggregate: 'mean' },
      [0, 100],
    );
    const [sum, weight] = texel(data, 9, 9);
    expect((100 * sum) / weight).toBeGreaterThan(50);
  });

  it("in 'density', the kernels summed: 1 at a lone point, 2 at two", () => {
    const one = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 1 },
    ]);
    const two = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 1 },
      { longitude: lon, latitude: lat, value: 5 },
    ]);
    const kernel = { radius, aggregate: 'density' } as const;
    expect(
      texel(geoPointsTile(one, key, SIZE, kernel, [0, 1]).data, 9, 9),
    ).toEqual([expect.closeTo(1, 3), expect.closeTo(1, 3)]);
    expect(
      texel(geoPointsTile(two, key, SIZE, kernel, [0, 1]).data, 9, 9)[0],
    ).toBeCloseTo(2, 2);
  });

  it("in 'sum', the values times their weights, over a scale alone", () => {
    const two = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 3 },
      { longitude: lon, latitude: lat, value: 5 },
    ]);
    const [first, weight] = texel(
      geoPointsTile(two, key, SIZE, { radius, aggregate: 'sum' }, [0, 5]).data,
      9,
      9,
    );
    expect(5 * first).toBeCloseTo(8, 2);
    expect(weight).toBeCloseTo(2, 2);
  });

  // Three points on texel (9, 9), and one 3σ off (weighing under the core's least).
  const ranked = packGeoValuePoints([
    { longitude: lon, latitude: lat, value: 10 },
    { longitude: lon, latitude: lat, value: 20 },
    { longitude: lon, latitude: lat, value: 60 },
    {
      longitude:
        lon + (3 * radius) / (111194.93 * Math.cos((lat * Math.PI) / 180)),
      latitude: lat,
      value: 100,
    },
  ]);
  const rankedAt = (
    aggregate: 'min' | 'max' | 'median' | 'percentile',
    percentile?: number,
  ) => {
    const [first, weight] = texel(
      geoPointsTile(
        ranked,
        key,
        SIZE,
        { radius, aggregate, percentile },
        [0, 100],
      ).data,
      9,
      9,
    );
    return (100 * first) / weight;
  };

  it('ranks the values of the points in the kernel\u2019s core: least, greatest, median', () => {
    expect(geoPointsWeight('gaussian', radius, 3 * radius)).toBeLessThan(
      GEO_POINTS_CORE,
    );
    expect(rankedAt('min')).toBeCloseTo(10, 0);
    // The point 3σ off, though its value is the greatest, is not in the core.
    expect(rankedAt('max')).toBeCloseTo(60, 0);
    expect(rankedAt('median')).toBeCloseTo(20, 0);
  });

  it('takes a percentile between the ranked values, each at the middle of its weight', () => {
    // Equal weights: 10, 20 and 60 at 1/6, 1/2 and 5/6 of it; the 75th three quarters of the
    // way from 20 to 60.
    expect(rankedAt('percentile', 75)).toBeCloseTo(50, 0);
    expect(rankedAt('percentile', 0)).toBeCloseTo(10, 0);
    expect(rankedAt('percentile', 100)).toBeCloseTo(60, 0);
  });

  it("in 'nearest', the nearest point's value", () => {
    const points = packGeoValuePoints([
      { longitude: lon + 0.05, latitude: lat, value: 30 },
      { longitude: lon - 0.2, latitude: lat, value: 90 },
    ]);
    const [first, weight] = texel(
      geoPointsTile(
        points,
        key,
        SIZE,
        { radius, aggregate: 'nearest' },
        [0, 100],
      ).data,
      9,
      9,
    );
    expect((100 * first) / weight).toBeCloseTo(30, 0);
  });

  it('has kernels as wide as the Gaussian as drawn, each 1 at the point and none past its reach', () => {
    // A radial kernel's spread along one axis: half its mean squared distance, over the plane.
    const spread = (shape: GeoPointsKernelShape) => {
      const reach = geoPointsReach(radius, shape);
      let mass = 0;
      let second = 0;
      for (let k = 0; k < 4000; k++) {
        const r = ((k + 0.5) / 4000) * reach;
        const w = geoPointsWeight(shape, radius, r) * r;
        mass += w;
        second += w * r * r;
      }
      return Math.sqrt(second / mass / 2);
    };
    const gaussian = spread('gaussian');
    for (const shape of [
      'epanechnikov',
      'triangular',
      'uniform',
    ] as GeoPointsKernelShape[]) {
      expect(geoPointsWeight(shape, radius, 0)).toBe(1);
      expect(
        geoPointsWeight(shape, radius, geoPointsReach(radius, shape) * 1.001),
      ).toBe(0);
      expect(spread(shape) / gaussian).toBeCloseTo(1, 2);
    }
  });

  it('still weighs a point 4 σ off: a mean has no crease where a nearer reach ended', () => {
    // A point 4 σ east of texel (9, 9), along its parallel.
    const east = (4 * radius) / (111194.93 * Math.cos((lat * Math.PI) / 180));
    const points = packGeoValuePoints([
      { longitude: lon + east, latitude: lat, value: 1 },
    ]);
    const kernel = { radius, aggregate: 'density' } as const;
    const [weight] = texel(
      geoPointsTile(points, key, SIZE, kernel, [0, 1]).data,
      9,
      9,
    );
    // The Gaussian's 3.4e-4, tapered to its reach: a little, not none (cut at 3σ, none).
    expect(weight).toBeGreaterThan(1e-5);
    expect(weight).toBeLessThan(3.4e-4);
  });

  it('is split down to texels of a tenth of the kernel', () => {
    // 16 texels a tile: a tile of 180 / 2^d degrees has texels of 1251 km / 2^d: 2.4 km at
    // depth 9, 1.2 at 10.
    expect(geoPointsLeaf(geoTileKeyAt(9, 5, 60), SIZE, radius)).toBe(false);
    expect(geoPointsLeaf(geoTileKeyAt(10, 5, 60), SIZE, radius)).toBe(true);
  });

  it('is made on a coarse tile with the kernel widened by its texels, its weight over the plane kept', () => {
    // Depth 3: texels of 156 km, nearly 8 σ; σ' = √(σ² + t²/12), a lone point's peak (σ/σ')².
    const coarse = geoTileKeyAt(3, 5, 60);
    const [west, north, span] = geoTileRegion(coarse);
    const at = [west + (span * 8.5) / SIZE, north - (span * 8.5) / SIZE];
    const widened = geoPointsTileRadius(coarse, SIZE, radius);
    const texelMetres = (span * 111194.93) / SIZE;
    expect(widened).toBeCloseTo(
      Math.sqrt(radius ** 2 + texelMetres ** 2 / 12),
      3,
    );
    const lone = packGeoValuePoints([
      { longitude: at[0], latitude: at[1], value: 1 },
    ]);
    const [peak] = texel(
      geoPointsTile(
        lone,
        coarse,
        SIZE,
        { radius, aggregate: 'density' },
        [0, 1],
      ).data,
      9,
      9,
    );
    expect(peak).toBeCloseTo((radius / widened) ** 2, 3);
    // On a fine tile, texels of a tenth of σ: as good as the kernel itself.
    const fine = geoTileKeyAt(10, 5, 60);
    expect(geoPointsTileRadius(fine, SIZE, radius) / radius).toBeLessThan(
      1.001,
    );
  });
  it('is made alike on a worker (`generateGeoValuePoints`) and here', async () => {
    const points = packGeoValuePoints([
      { longitude: lon, latitude: lat, value: 70 },
      { longitude: lon + 0.2, latitude: lat - 0.1, value: 20 },
    ]);
    const here = geoPointsTile(
      points,
      key,
      SIZE,
      {
        radius,
        aggregate: 'percentile',
        shape: 'epanechnikov',
        percentile: 75,
      },
      [10, 150],
    );
    const there = await generateGeoValuePoints.call(
      {} as ReadonlyStore,
      points,
      key,
      SIZE,
      radius,
      'percentile',
      'epanechnikov',
      75,
      10,
      150,
    );
    expect(there).toEqual(here);
  });
});

describe('GeoValuePointIndex', () => {
  // Points scattered over the North Sea, and round the antimeridian.
  const scattered = Array.from({ length: 400 }, (_, i) => ({
    longitude: ((i * 37) % 160) / 10 - 2 + (i % 2 ? 0 : 180 - 8),
    latitude: 50 + ((i * 53) % 200) / 10,
    value: i,
  }));
  const points = packGeoValuePoints(scattered);
  const radius = 30000;
  const index = new GeoValuePointIndex(points, radius);

  it('finds every point within reach of a tile, its kernel widened for it, as a scan of them all does', () => {
    for (const key of [
      geoTileKeyAt(6, 5, 60),
      geoTileKeyAt(8, 2.5, 58),
      geoTileKeyAt(5, 178, 60),
      geoTileKeyAt(5, -178, 60),
      tileKey(0, 1, 0),
    ]) {
      const reach =
        (GEO_POINTS_REACH *
          geoPointsTileRadius(key, GEO_VALUE_TILE_SIZE, radius)) /
        111194.93;
      const [west, north, span] = geoTileRegion(key);
      const cos = Math.cos(
        (Math.min(Math.max(Math.abs(north), Math.abs(north - span)), 89) *
          Math.PI) /
          180,
      );
      const expected = scattered
        .filter(({ longitude, latitude }) => {
          let x = longitude - (west + span / 2);
          x -= 360 * Math.round(x / 360);
          return (
            latitude <= north + reach &&
            latitude >= north - span - reach &&
            Math.abs(x) <= span / 2 + Math.min(reach / cos, 180)
          );
        })
        .map(({ value }) => value);
      const near = index.near(key);
      const found: number[] = [];
      for (let p = 2; p < near.length; p += 3) found.push(near[p]);
      expect(found.sort((a, b) => a - b)).toEqual(
        expected.sort((a, b) => a - b),
      );
    }
  });

  it('gives the most points about any one as its density, and a sum its range', () => {
    const lone = new GeoValuePointIndex(
      packGeoValuePoints([
        { longitude: 3, latitude: 60, value: 1 },
        { longitude: 3, latitude: 60, value: 2 },
        { longitude: 9, latitude: 56, value: 3 },
      ]),
      radius,
    );
    expect(lone.fieldRange('density')).toEqual([0, expect.closeTo(2, 6)]);
    expect(lone.fieldRange('sum')).toEqual([0, expect.closeTo(3, 6)]);
    expect(lone.fieldRange('mean')).toEqual([1, 3]);
  });
});

describe('geoValueKey', () => {
  it('tells data apart by its numbers alone', () => {
    const a = geoValueKey(1, new Float32Array([1, 2, NaN]));
    expect(geoValueKey(1, new Float32Array([1, 2, NaN]))).toBe(a);
    expect(geoValueKey(1, new Float32Array([1, 2, 3]))).not.toBe(a);
  });
});

describe('the demo heat data', () => {
  it('draws the sediments over the North Sea, none on Norway', () => {
    const meta = JSON.parse(
      readFileSync('public/data/heat/globsed-north-sea.json', 'utf8'),
    );
    const bytes = readFileSync('public/data/heat/globsed-north-sea.bin');
    const grid: GeoGrid = {
      ...meta,
      values: new Float32Array(
        bytes.buffer,
        bytes.byteOffset,
        bytes.length / 4,
      ),
    };
    const range = geoGridRange(grid);
    expect(range[1]).toBeGreaterThan(10000);
    // The texel over 2°E, 60°N.
    const key = geoTileKeyAt(6, 2, 60);
    const [west, north, span] = geoTileRegion(key);
    const i = Math.round(((2 - west) / span) * SIZE + 0.5);
    const j = Math.round(((north - 60) / span) * SIZE + 0.5);
    const sea = geoGridTile(grid, key, SIZE, range);
    const [sum, weight] = texel(sea.data, i, j);
    // The Viking Graben: some 8 km of sediments.
    expect(range[0] + (range[1] - range[0]) * (sum / weight)).toBeGreaterThan(
      5000,
    );
    // Inland Norway, far from the coast: none.
    expect(geoGridTile(grid, geoTileKeyAt(8, 10, 62), SIZE, range).empty).toBe(
      true,
    );
  });
});
