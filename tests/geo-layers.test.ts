import { describe, expect, it } from 'vitest';
import {
  polygonLabelPlaces,
  polygonLabelPoint,
  polygonLabelRect,
  polygonMainAxis,
} from '../src/sdk/geometries/polygon-label';
import {
  densifyPlanarGeometry,
  geoFeaturesFromGeoJson,
  type GeoJsonFeatureCollection,
} from '../src/sdk/layers/geo-features';
import {
  layerRevealAt,
  layerVisibilityAt,
} from '../src/sdk/layers/layer-visibility';
import { advanceTrack, courseToHeading, knots } from '../src/sdk/layers/tracks';
import {
  buildVectorCells,
  geoPointLevels,
  geoShapesKey,
  packGeoShapes,
  VECTOR_CELLS_GRID,
  VECTOR_CELLS_MAX_ENTRIES,
  VECTOR_CELLS_MAX_TOLERANCE,
  VECTOR_CELLS_SIZE,
  VECTOR_CELLS_TOLERANCE,
  type VectorCells,
} from '../src/sdk/layers/vector-cells';
import {
  PlanarPolygonGeometry,
  type PlanarPolygonCoordinates,
} from '../src/sdk/geometries/planar-geometry';
import {
  geoFrameAt,
  geoFrameXZ,
  geoFrameLonLat,
} from '../src/sdk/projection/geo-frame';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import type { Vec2 } from '../src/sdk/types/common';

const square = (lon: number, lat: number, size: number): Vec2[] => [
  [lon, lat],
  [lon + size, lat],
  [lon + size, lat + size],
  [lon, lat + size],
  [lon, lat],
];

describe('geoFeaturesFromGeoJson', () => {
  const collection: GeoJsonFeatureCollection<{ name: string }> = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'a',
        properties: { name: 'polygon with a hole' },
        geometry: {
          type: 'Polygon',
          coordinates: [square(2, 58, 1), square(2.25, 58.25, 0.5)],
        },
      },
      { type: 'Feature', properties: { name: 'none' }, geometry: null },
      {
        type: 'Feature',
        properties: { name: 'two parts' },
        geometry: {
          type: 'MultiPolygon',
          coordinates: [[square(4, 60, 0.1)], [square(5, 61, 0.2)]],
        },
      },
      {
        type: 'Feature',
        properties: { name: 'line' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [1, 1],
          ],
        },
      },
    ],
  };
  const features = geoFeaturesFromGeoJson(collection);

  it('reads polygons with holes and multi-part polygons, and leaves out what has no geometry', () => {
    expect(features.map(f => f.properties.name)).toEqual([
      'polygon with a hole',
      'two parts',
      'line',
    ]);
    const [holed, parts] = features;
    expect(holed.geometry).toBeInstanceOf(PlanarPolygonGeometry);
    expect((holed.geometry.coordinates as Vec2[][][])[0]).toHaveLength(2);
    expect((parts.geometry.coordinates as Vec2[][][]).length).toBe(2);
  });

  it('keeps the collection order in index, and the id or the index as id', () => {
    expect(features.map(f => f.index)).toEqual([0, 2, 3]);
    expect(features.map(f => f.id)).toEqual(['a', 2, 3]);
  });

  it('gives bounds in longitude and latitude', () => {
    expect(features[1].bounds).toEqual([4, 60, 5.2, 61.2]);
  });

  it('densifies long edges and keeps the vertices', () => {
    const dense = densifyPlanarGeometry(features[0].geometry, 0.1);
    const outer = (dense.coordinates as Vec2[][][])[0][0];
    expect(outer.length).toBe(4 * 10 + 1);
    expect(outer[10]).toEqual([3, 58]);
  });
});

describe('geoFrameXZ', () => {
  it('is the reverse of geoFrameLonLat', () => {
    const frame = { ...geoFrameAt(2, 58), offset: [100, -50] as Vec2 };
    const toXZ = geoFrameXZ(frame);
    const toLonLat = geoFrameLonLat(frame);
    const [x, z] = toXZ(2.3, 58.2);
    const [lon, lat] = toLonLat(x, z);
    expect(lon).toBeCloseTo(2.3, 9);
    expect(lat).toBeCloseTo(58.2, 9);
    // East is +X, north is −Z.
    expect(toXZ(2, 58)).toEqual([100, -50].map(v => expect.closeTo(v, 6)));
    expect(toXZ(2.01, 58)[0]).toBeGreaterThan(100);
    expect(toXZ(2, 58.01)[1]).toBeLessThan(-50);
  });
});

describe('buildVectorCells', () => {
  const key = geoTileKeyAt(8, 2.3, 58.3);
  const [west, north, span] = geoTileRegion(key);
  const mid = west + span / 2;
  const midLat = north - span / 2;
  // A square with a hole, a second over its east side, and a triangle across the square's
  // north-west corner, partly off it.
  const a: PlanarPolygonCoordinates = [
    [
      square(mid - span / 4, midLat - span / 4, span / 2),
      square(mid - span / 16, midLat - span / 16, span / 8),
    ],
  ];
  const b: PlanarPolygonCoordinates = [
    [square(mid, midLat - span / 8, span / 4)],
  ];
  const triangle: PlanarPolygonCoordinates = [
    [
      [
        [west - span / 3, north + span / 5],
        [mid + span / 7, north - span / 9],
        [west + span / 11, midLat - span / 6],
        [west - span / 3, north + span / 5],
      ],
    ],
  ];
  const shapes = [
    { id: 7, polygon: a },
    { id: 300, polygon: b },
    { id: 9, polygon: triangle },
  ];

  // The features holding (u, v) across the square, in order, read as the shader reads them.
  const holding = (cells: VectorCells, u: number, v: number) => {
    const texel = (i: number) => cells.data.subarray(4 * i, 4 * i + 4);
    const [grid, rx, ry] = texel(0);
    const i = Math.min(Math.max(Math.floor(u * grid), 0), grid - 1);
    const j = Math.min(Math.max(Math.floor(v * grid), 0), grid - 1);
    const cx = (i + rx) / grid;
    const cy = (j + ry) / grid;
    const [first, entries] = texel(1 + j * grid + i);
    const ids: number[] = [];
    for (let e = 0; e < entries; e++) {
      const [id, middle, start, count] = texel(first + e);
      let inside = middle > 0.5;
      for (let k = 0; k < count; k++) {
        const [ax, ay, bx, by] = texel(start + k);
        const sa = (u - cx) * (ay - cy) - (v - cy) * (ax - cx);
        const sb = (u - cx) * (by - cy) - (v - cy) * (bx - cx);
        if (sa > 0 === sb > 0) continue;
        const sc = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const sp = (bx - ax) * (v - ay) - (by - ay) * (u - ax);
        if (sc > 0 !== sp > 0) inside = !inside;
      }
      if (inside) ids.push(id);
    }
    return ids;
  };
  // Even-odd over all of a polygon's rings.
  const holds = (
    polygon: PlanarPolygonCoordinates,
    lon: number,
    lat: number,
  ) => {
    let inside = false;
    for (const part of polygon)
      for (const ring of part)
        for (let p = 0, q = ring.length - 1; p < ring.length; q = p++) {
          const [xp, yp] = ring[p];
          const [xq, yq] = ring[q];
          if (
            yp > lat !== yq > lat &&
            lon < ((xq - xp) * (lat - yp)) / (yq - yp) + xp
          )
            inside = !inside;
        }
    return inside;
  };

  it('holds at every point what the polygons do: holes, overlaps and edges off the square', () => {
    const cells = buildVectorCells(packGeoShapes(shapes), key);
    expect(cells.empty).toBe(false);
    expect(cells.overflow).toBe(false);
    const n = 97;
    let wrong = 0;
    let where = '';
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const u = (i + 0.37) / n;
        const v = (j + 0.41) / n;
        const expected = shapes
          .filter(({ polygon }) =>
            holds(polygon, west + u * span, north - v * span),
          )
          .map(({ id }) => id);
        const got = holding(cells, u, v);
        if (got.join() !== expected.join()) {
          wrong++;
          where ||= `(${u}, ${v}): ${got} not ${expected}`;
        }
      }
    }
    expect(wrong, where).toBe(0);
  });

  it('lists a square wholly inside a feature as one entry a cell, with no edges', () => {
    const over: PlanarPolygonCoordinates = [
      [square(west - 1, north - span - 1, span + 2)],
    ];
    const cells = buildVectorCells(
      packGeoShapes([{ id: 4, polygon: over }]),
      key,
    );
    for (let c = 1; c <= VECTOR_CELLS_GRID * VECTOR_CELLS_GRID; c++) {
      const [first, entries] = cells.data.subarray(4 * c, 4 * c + 2);
      expect(entries).toBe(1);
      const [id, middle, , count] = cells.data.subarray(
        4 * first,
        4 * first + 4,
      );
      expect([id, middle, count]).toEqual([4, 1, 0]);
    }
    expect(buildVectorCells(packGeoShapes([]), key).empty).toBe(true);
  });

  it('simplifies further until the edges fit', () => {
    // A ring of 2500 teeth, each four times the tolerance deep: more edges than a slot holds.
    const teeth = 2500;
    const ring: Vec2[] = [];
    for (let t = 0; t <= 2 * teeth; t++) {
      const angle = (Math.PI * t) / teeth;
      const r = span * (0.3 + (t % 2 ? 4 * VECTOR_CELLS_TOLERANCE : 0));
      ring.push([mid + r * Math.cos(angle), midLat + r * Math.sin(angle)]);
    }
    const cells = buildVectorCells(
      packGeoShapes([{ id: 0, polygon: [[ring]] }]),
      key,
    );
    expect(cells.tolerance).toBeGreaterThan(VECTOR_CELLS_TOLERANCE);
    expect(cells.overflow).toBe(false);
    expect(cells.used).toBeLessThanOrEqual((VECTOR_CELLS_SIZE + 2) ** 2);
    expect(holding(cells, 0.5, 0.5)).toEqual([0]);
    expect(holding(cells, 0.05, 0.5)).toEqual([]);
  });

  it('takes a grid twice as fine where a cell lists more features than the shader reads', () => {
    // 20 small squares about the middle of each of two quarters of the north-west cell: 40
    // over it at 8 a side, 20 over each of two cells at 16.
    const small = (u: number, v: number): PlanarPolygonCoordinates => [
      [
        square(
          west + (u - 0.005) * span,
          north - (v + 0.005) * span,
          0.01 * span,
        ),
      ],
    ];
    const crowd = Array.from({ length: 40 }, (_, id) => ({
      id,
      polygon: id < 20 ? small(0.03125, 0.03125) : small(0.09375, 0.09375),
    }));
    expect(crowd.length).toBeGreaterThan(VECTOR_CELLS_MAX_ENTRIES);
    const cells = buildVectorCells(packGeoShapes(crowd), key);
    expect(cells.data[0]).toBe(2 * VECTOR_CELLS_GRID);
    expect(cells.overflow).toBe(false);
    expect(holding(cells, 0.03125, 0.03125)).toHaveLength(20);
    expect(holding(cells, 0.09375, 0.09375)).toEqual(
      Array.from({ length: 20 }, (_, i) => 20 + i),
    );
    expect(holding(cells, 0.06, 0.03)).toEqual([]);
  });

  it('keeps a shape smaller than the tolerance as a dot, and holds no more texels than used', () => {
    const tiny: PlanarPolygonCoordinates = [
      [square(mid, midLat, (VECTOR_CELLS_TOLERANCE / 3) * span)],
    ];
    const cells = buildVectorCells(
      packGeoShapes([{ id: 5, polygon: tiny }]),
      key,
    );
    expect(cells.empty).toBe(false);
    expect(holding(cells, 0.5, 0.5)).toEqual([5]);
    expect(holding(cells, 0.5 + 8 * VECTOR_CELLS_TOLERANCE, 0.5)).toEqual([]);
    expect(cells.data.length).toBe(4 * cells.used);
    expect(cells.used).toBeLessThan((VECTOR_CELLS_SIZE + 2) ** 2);
  });

  it('far off, under hundreds of small shapes, draws them small: never a dot or fill past them', () => {
    // 600 squares of a third of the tolerance, packed in a block in the square's north-west
    // quarter: more than any cell reads, and more than a slot holds.
    const tiny = (VECTOR_CELLS_TOLERANCE / 3) * span;
    const crowd = Array.from({ length: 600 }, (_, id) => ({
      id,
      polygon: [
        [
          square(
            west + (0.05 + 0.008 * (id % 25)) * span,
            north - (0.05 + 0.008 * Math.floor(id / 25)) * span,
            tiny,
          ),
        ],
      ] as PlanarPolygonCoordinates,
    }));
    const cells = buildVectorCells(packGeoShapes(crowd), key);
    expect(cells.tolerance).toBeLessThanOrEqual(VECTOR_CELLS_MAX_TOLERANCE);
    expect(cells.used).toBeLessThanOrEqual((VECTOR_CELLS_SIZE + 2) ** 2);
    const grid = cells.data[0];
    let crowded = 0;
    for (let c = 1; c <= grid * grid; c++)
      crowded = Math.max(crowded, cells.data[4 * c + 1]);
    expect(crowded).toBeLessThanOrEqual(VECTOR_CELLS_MAX_ENTRIES);
    // Between the shapes and past the block, nothing holds a point.
    let held = 0;
    let where = '';
    for (let j = 0; j < 60; j++)
      for (let i = 0; i < 60; i++) {
        const u = 0.054 + (i + 0.5) / 60 / 1.2;
        const v = 0.054 + (j + 0.5) / 60 / 1.2;
        const fu = ((u - 0.05) / 0.008) % 1;
        const fv = ((v - 0.05) / 0.008) % 1;
        const near = Math.min(fu, 1 - fu) < 0.3;
        const nearV = Math.min(fv, 1 - fv) < 0.3;
        if ((near && nearV) || holding(cells, u, v).length === 0) continue;
        held++;
        where ||= `(${u}, ${v})`;
      }
    expect(held, where).toBe(0);
  });

  it('keeps a crowded cell’s largest shapes, in order', () => {
    // 40 nested squares about one point: one cell at any grid, and one of them large.
    const nested = Array.from({ length: 40 }, (_, id) => ({
      id,
      polygon: [
        [
          square(
            mid - (0.001 + 0.0001 * id) * span,
            midLat - (0.001 + 0.0001 * id) * span,
            2 * (0.001 + 0.0001 * id) * span,
          ),
        ],
      ] as PlanarPolygonCoordinates,
    }));
    const cells = buildVectorCells(packGeoShapes(nested), key);
    expect(cells.overflow).toBe(true);
    const at = holding(cells, 0.5, 0.5);
    expect(at).toHaveLength(VECTOR_CELLS_MAX_ENTRIES);
    expect(at).toEqual(
      Array.from({ length: VECTOR_CELLS_MAX_ENTRIES }, (_, i) => 8 + i),
    );
  });

  it('keys the same polygons alike, and others apart: a point moved, or another order', () => {
    const copy = JSON.parse(JSON.stringify(shapes)) as typeof shapes;
    expect(geoShapesKey(copy)).toBe(geoShapesKey(shapes));
    copy[1].polygon[0][0][2] = [mid + span / 4, midLat + 1e-9];
    expect(geoShapesKey(copy)).not.toBe(geoShapesKey(shapes));
    expect(geoShapesKey([shapes[1], shapes[0], shapes[2]])).not.toBe(
      geoShapesKey(shapes),
    );
  });

  // A cell's entries for the point (u, v): each entry's id, kind and items.
  const entriesAt = (cells: VectorCells, u: number, v: number) => {
    const texel = (i: number) => cells.data.subarray(4 * i, 4 * i + 4);
    const grid = texel(0)[0];
    const i = Math.min(Math.floor(u * grid), grid - 1);
    const j = Math.min(Math.floor(v * grid), grid - 1);
    const [first, entries] = texel(1 + j * grid + i);
    return Array.from({ length: entries }, (_, e) => {
      const [id, kind, start, count] = texel(first + e);
      return { id, kind, start, count, texel };
    });
  };

  it('lists a line open, measured along it, its own ends marked', () => {
    // From the west edge to past the east, through the middle: about 1 km east, 0.5 km north.
    const line = [
      [west + 0.1 * span, midLat],
      [mid, midLat],
      [west + 1.2 * span, midLat + 0.1 * span],
    ];
    const cells = buildVectorCells(
      packGeoShapes([{ id: 3, lines: [line] }]),
      key,
    );
    const [first] = entriesAt(cells, 0.12, 0.5);
    expect(first).toMatchObject({ id: 3, kind: 2, count: 1 });
    const [ax, , bx, , alongA, coarseA, metres, ends] = [
      ...first.texel(first.start),
      ...first.texel(first.start + 1),
    ];
    expect(ax).toBeCloseTo(0.1, 5);
    expect(bx).toBeCloseTo(0.5, 5);
    expect(alongA).toBe(0);
    expect(coarseA).toBe(0);
    // Along a parallel: metres east by the cosine of the latitude.
    const east = 0.4 * span * Math.cos((midLat * Math.PI) / 180) * 111194.93;
    expect(metres / east).toBeCloseTo(1, 3);
    expect(ends).toBe(1);
    // Its second edge runs off the square: its end is no end here.
    const [second] = entriesAt(cells, 0.9, 0.45);
    const flags = second.texel(second.start + 1)[3];
    expect(flags).toBe(2);
    // No inside: nothing holds the reference points.
    expect(holding(cells, 0.5, 0.2)).toEqual([]);
  });

  it('lists points in the cells within the margin of them, deeper ones left out', () => {
    const near = [mid + 0.001 * span, midLat];
    const cells = buildVectorCells(
      packGeoShapes([
        { id: 1, points: [[mid, midLat], near], levels: [0, 30] },
      ]),
      key,
    );
    const [entry] = entriesAt(cells, 0.5, 0.5);
    expect(entry).toMatchObject({ id: 1, kind: 3, count: 1 });
    expect(cells.leaf).toBe(false);
    // The cell west of the point's (at 8 a side, 0.375 to 0.5) holds it too, within the margin.
    expect(entriesAt(cells, 0.49, 0.5)).toHaveLength(1);
    expect(entriesAt(cells, 0.3, 0.5)).toHaveLength(0);
  });
});

describe('geoPointLevels', () => {
  it('keeps points apart on every square, more as the squares deepen, in priority order', () => {
    // A row of points 1 km apart at 60° N.
    const points = Array.from({ length: 64 }, (_, i) => [
      5 + (i * 1000) / (111194.93 * 0.5),
      60,
    ]);
    const priority = points.map((_, i) => (i === 37 ? 10 : 0));
    const levels = geoPointLevels(points, 16, { priority });
    // The prioritised one comes in first.
    expect(levels[37]).toBe(Math.min(...levels));
    // On a square of each depth, those drawn are at least the spacing apart: the closest pair
    // over the spacing, at its worst.
    let worst = Infinity;
    let where = '';
    for (let depth = 0; depth <= 16; depth++) {
      const least = ((180 / 2 ** depth) * 16) / 512;
      const drawn = points.filter((_, i) => levels[i] <= depth);
      for (let a = 0; a < drawn.length; a++)
        for (let b = a + 1; b < drawn.length; b++) {
          const ratio = Math.abs((drawn[a][0] - drawn[b][0]) * 0.5) / least;
          if (ratio < worst) {
            worst = ratio;
            where = `depth ${depth}`;
          }
        }
    }
    expect(worst, where).toBeGreaterThanOrEqual(1 - 1e-9);
    // Deep enough, all of them.
    expect(Math.max(...levels)).toBeLessThan(255);
    // Two in the same place: one never comes in.
    expect(
      geoPointLevels(
        [
          [0, 0],
          [0, 0],
        ],
        16,
      )[1],
    ).toBe(255);
  });
});
describe('polygonLabelPoint', () => {
  it('lies inside a concave polygon, where its centroid does not', () => {
    // A C shape: the middle of its bounds is in its mouth.
    const c: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 2],
      [2, 2],
      [2, 8],
      [10, 8],
      [10, 10],
      [0, 10],
      [0, 0],
    ];
    const label = polygonLabelPoint([[c]], 0.001)!;
    expect(label.point[0]).toBeLessThan(2);
    // In a corner, where the back meets an arm: 2√2 / (1 + √2) from the edges.
    expect(label.distance).toBeCloseTo((2 * Math.SQRT2) / (1 + Math.SQRT2), 2);
  });

  it('takes the part with the most room', () => {
    const label = polygonLabelPoint([[square(0, 0, 1)], [square(10, 10, 4)]])!;
    expect(label.point[0]).toBeCloseTo(12, 1);
    expect(label.point[1]).toBeCloseTo(12, 1);
  });

  it('is null for a polygon without area', () => {
    expect(
      polygonLabelPoint([
        [
          [
            [0, 0],
            [1, 0],
            [2, 0],
            [0, 0],
          ],
        ],
      ]),
    ).toBeNull();
  });
});

describe('polygonLabelRect', () => {
  const rect = (w: number, h: number, angle = 0): Vec2[] => {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return (
      [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
        [-w / 2, -h / 2],
      ] as Vec2[]
    ).map(([x, z]) => [x * c - z * s + 5, x * s + z * c + 7] as Vec2);
  };

  it('fills a rectangle of its own shape, and is as high as one of another fits', () => {
    const own = polygonLabelRect([[rect(8, 2)]], 4, 0, 1e-4)!;
    expect(own.centre[0]).toBeCloseTo(5, 3);
    expect(own.centre[1]).toBeCloseTo(7, 3);
    expect(own.width).toBeCloseTo(8, 3);
    expect(own.height).toBeCloseTo(2, 3);
    // Twice as wide as high in an 8 × 2: as high as it is.
    const wide = polygonLabelRect([[rect(8, 2)]], 2, 0, 1e-4)!;
    expect(wide.height).toBeCloseTo(2, 3);
    expect(wide.width).toBeCloseTo(4, 3);
    // Eight times: as wide.
    const narrow = polygonLabelRect([[rect(8, 2)]], 8, 0, 1e-4)!;
    expect(narrow.width).toBeCloseTo(8, 3);
    expect(narrow.height).toBeCloseTo(1, 3);
  });

  it('fits along a turned polygon when turned with it, far larger than level', () => {
    const turned = [[rect(20, 2, Math.PI / 6)]];
    const along = polygonLabelRect(turned, 5, Math.PI / 6)!;
    expect(along.height).toBeCloseTo(2, 1);
    expect(along.centre[0]).toBeCloseTo(5, 1);
    expect(along.centre[1]).toBeCloseTo(7, 1);
    const level = polygonLabelRect(turned, 5, 0)!;
    expect(level.height).toBeLessThan(along.height / 2);
  });

  it('keeps out of a concave polygon’s mouth and its holes', () => {
    // An L: its long arm 10 × 3 along the bottom, its short one 3 × 10 up the left.
    const l: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 3],
      [3, 3],
      [3, 10],
      [0, 10],
      [0, 0],
    ];
    const found = polygonLabelRect([[l]], 3, 0, 1e-4)!;
    // Three times as wide as high: along the bottom arm, as high as it.
    expect(found.height).toBeCloseTo(3, 2);
    expect(found.centre[1]).toBeCloseTo(1.5, 2);
    expect(found.centre[0] - found.width / 2).toBeGreaterThanOrEqual(-1e-3);
    // A hole in the middle of a square: the band beside it.
    const holed = polygonLabelRect([[square(0, 0, 10), square(3, 3, 4)]], 3)!;
    const [cx, cz] = holed.centre;
    const clear =
      cz + holed.height / 2 <= 3 + 0.2 || cz - holed.height / 2 >= 7 - 0.2;
    expect(
      clear || cx + holed.width / 2 <= 3.2 || cx - holed.width / 2 >= 6.8,
    ).toBe(true);
  });

  it('takes the part with the most room, and is null without area', () => {
    const found = polygonLabelRect(
      [[square(0, 0, 1)], [square(10, 10, 4)]],
      1,
    )!;
    expect(found.centre[0]).toBeCloseTo(12, 1);
    expect(found.height).toBeCloseTo(4, 1);
    expect(
      polygonLabelRect(
        [
          [
            [
              [0, 0],
              [1, 0],
              [2, 0],
              [0, 0],
            ],
          ],
        ],
        2,
      ),
    ).toBeNull();
  });

  it('turns a label along a long polygon only where that gives far more room', () => {
    const shapes = [
      { width: 5, height: 1 },
      { width: 2.5, height: 2.2 },
    ];
    const [wide, tall] = polygonLabelPlaces(
      [[rect(20, 2, Math.PI / 6)]],
      shapes,
    );
    expect(wide!.angle).toBeCloseTo(Math.PI / 6, 6);
    expect(wide!.height).toBeCloseTo(2, 1);
    expect(tall!.angle).toBeCloseTo(Math.PI / 6, 6);
    // Not asked to: level.
    expect(
      polygonLabelPlaces([[rect(20, 2, Math.PI / 6)]], shapes, false)[0]!.angle,
    ).toBe(0);
    // A square has no main axis: level.
    expect(
      polygonLabelPlaces([[rect(10, 10, 0.3)]], shapes).map(r => r!.angle),
    ).toEqual([0, 0]);
  });
});

describe('polygonMainAxis', () => {
  it('runs along a rectangle, however it is turned or wound', () => {
    const turned = (angle: number, reverse = false) => {
      const ring: Vec2[] = [
        [-3, -0.5],
        [3, -0.5],
        [3, 0.5],
        [-3, 0.5],
      ].map(([x, z]) => [
        x * Math.cos(angle) - z * Math.sin(angle) + 100,
        x * Math.sin(angle) + z * Math.cos(angle) - 40,
      ]);
      return [[reverse ? ring.reverse() : ring]];
    };
    for (const angle of [0, 0.4, -1.1, 1.5]) {
      const axis = polygonMainAxis(turned(angle))!;
      expect(axis.angle).toBeCloseTo(angle, 6);
      expect(axis.elongation).toBeCloseTo(6, 6);
      expect(polygonMainAxis(turned(angle, true))!.angle).toBeCloseTo(angle, 6);
    }
    // Pointing back: the same axis, within (−π/2, π/2].
    expect(polygonMainAxis(turned(Math.PI - 0.3))!.angle).toBeCloseTo(-0.3, 6);
  });

  it('counts holes out, and is 1 for a square', () => {
    const square10 = square(0, 0, 10);
    expect(polygonMainAxis([[square10]])!.elongation).toBeCloseTo(1, 6);
    // A square with a slot along X taken out: its mass lies more across it.
    const slotted = polygonMainAxis([
      [
        square10,
        [
          [1, 4],
          [9, 4],
          [9, 6],
          [1, 6],
          [1, 4],
        ],
      ],
    ])!;
    expect(Math.abs(Math.abs(slotted.angle) - Math.PI / 2)).toBeLessThan(1e-6);
    expect(slotted.elongation).toBeGreaterThan(1);
  });
});

describe('tracks', () => {
  it('moves at its speed along its course', () => {
    const at = advanceTrack(
      { longitude: 2, latitude: 58, speed: 10, course: 0 },
      60,
    );
    expect(at.longitude).toBeCloseTo(2, 9);
    expect((((at.latitude - 58) * Math.PI) / 180) * 6371000).toBeCloseTo(
      600,
      3,
    );
    const east = advanceTrack(
      { longitude: 2, latitude: 60, speed: 10, course: 90 },
      60,
    );
    const metres =
      (((east.longitude - 2) * Math.PI) / 180) *
      6371000 *
      Math.cos((60 * Math.PI) / 180);
    expect(metres).toBeCloseTo(600, 1);
  });

  it('turns a course into a heading about +Y from +X, the map convergence counted', () => {
    const toXZ = geoFrameXZ(geoFrameAt(2, 58));
    // At the frame's meridian, north is −Z: rotation.y of π/2 turns +X to −Z.
    expect(courseToHeading(toXZ, 2, 58, 0)).toBeCloseTo(Math.PI / 2, 4);
    expect(courseToHeading(toXZ, 2, 58, 90)).toBeCloseTo(0, 4);
    // East of the meridian the meridians lean toward it going north: true north turns
    // west of grid north, by about Δλ sin φ.
    const convergence = ((2 * Math.PI) / 180) * Math.sin((58 * Math.PI) / 180);
    expect(courseToHeading(toXZ, 4, 58, 0)).toBeCloseTo(
      Math.PI / 2 + convergence,
      3,
    );
  });

  it('converts knots', () => {
    expect(knots(1)).toBeCloseTo(0.5144, 4);
  });
});

describe('layerVisibilityAt', () => {
  it('shows within its heights, fading past them by a ratio', () => {
    const range = { minHeight: 1000, maxHeight: 100000, fade: 0.25 };
    expect(layerVisibilityAt(50000, range)).toBe(1);
    expect(layerVisibilityAt(125000, range)).toBe(0);
    expect(layerVisibilityAt(112500, range)).toBeCloseTo(0.5);
    expect(layerVisibilityAt(800, range)).toBe(0);
    expect(layerVisibilityAt(900, range)).toBeCloseTo(0.5);
    expect(layerVisibilityAt(50000, { ...range, visible: false })).toBe(0);
    expect(layerVisibilityAt(-10, {})).toBe(1);
  });
});

describe('layerRevealAt', () => {
  it('reveals never without one, always with true, else by its heights', () => {
    expect(layerRevealAt(50000, undefined)).toBe(0);
    expect(layerRevealAt(50000, false)).toBe(0);
    expect(layerRevealAt(-10, true)).toBe(1);
    const above = { minHeight: 20000, fade: 0.25 };
    expect(layerRevealAt(5000, above)).toBe(0);
    expect(layerRevealAt(18000, above)).toBeCloseTo(0.5);
    expect(layerRevealAt(400000, above)).toBe(1);
    expect(layerRevealAt(400000, { ...above, visible: false })).toBe(0);
  });
});
