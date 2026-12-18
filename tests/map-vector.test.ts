import { describe, expect, it } from 'vitest';
import { mapViewGeoLine } from '../src/sdk/layers/map-draw';
import {
  MapPixelPaths,
  mapPointDepth,
  mapPointShapeDistance,
  mapPointsHit,
  paintMapPattern,
  traceMapPointShape,
  type MapPatternPaint,
  type MapPointPaint,
  type MapPointShape,
} from '../src/sdk/layers/map-vector';
import type { MapView } from '../src/sdk/projection/map-view';
import { GEO_TILE_ROOT_SPAN } from '../src/sdk/tiles/geo-tile-keys';
import type { Vec2 } from '../src/sdk/types/common';
import {
  clipPolylineToRect,
  clipRingToRect,
  type Rect2,
} from '../src/sdk/utils/clip-2d';

// A scene of 100 km a degree, about 0°, 0°: X east, Z south.
const toXZ = (lon: number, lat: number): Vec2 => [lon * 1e5, -lat * 1e5];

const view: MapView = {
  center: [0, 0],
  up: [0, -1],
  metresPerPixel: 1000,
  size: [200, 100],
};
const clip: Rect2 = [-16, -16, 216, 116];

// The runs a store holds, as lists of points.
function runsOf(paths: MapPixelPaths) {
  const out: { points: Vec2[]; kind: number; along: number }[] = [];
  for (let r = 0; r < paths.count; r++) {
    const start = paths.runs[3 * r];
    const points: Vec2[] = [];
    for (let k = start; k < start + paths.runs[3 * r + 1]; k++)
      points.push([paths.xy[2 * k], paths.xy[2 * k + 1]]);
    out.push({ points, kind: paths.runs[3 * r + 2], along: paths.along[r] });
  }
  return out;
}

const closeTo = (a: Vec2[], b: Vec2[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p[0]).toBeCloseTo(b[i][0], 9);
    expect(p[1]).toBeCloseTo(b[i][1], 9);
  });
};

// geo-vector-sample.glsl's geoVectorShape: the distance from `p` (pixels, y up the screen) to a
// point's shape of `radius`, signed.
function shaderShape(shape: MapPointShape, x: number, y: number, r: number) {
  const box = (px: number, py: number, sx: number, sy: number) => {
    const dx = Math.abs(px) - sx;
    const dy = Math.abs(py) - sy;
    return (
      Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
      Math.min(Math.max(dx, dy), 0)
    );
  };
  if (shape === 'square') return box(x, y, 0.85 * r, 0.85 * r);
  if (shape === 'diamond')
    return (Math.abs(x) + Math.abs(y) - r) * Math.SQRT1_2;
  if (shape === 'triangle') {
    const k = Math.sqrt(3);
    const h = 0.8660254 * r;
    let px = Math.abs(x) - h;
    let py = y + h / k;
    if (px + k * py > 0) [px, py] = [(px - k * py) / 2, (-k * px - py) / 2];
    px -= Math.min(Math.max(px, -2 * h), 0);
    return -Math.hypot(px, py) * Math.sign(py);
  }
  if (shape === 'cross') {
    const arm = 0.3 * r;
    return Math.min(box(x, y, r, arm), box(x, y, arm, r));
  }
  return Math.hypot(x, y) - r;
}

describe('MapPixelPaths', () => {
  it('cuts a ring to the map as clipRingToRect does', () => {
    const ring: Vec2[] = [
      [-1, -0.2],
      [0.5, -0.3],
      [0.6, 0.8],
      [-0.4, 0.3],
      [-1, -0.2],
    ];
    const xz = ring.map(([lon, lat]) => toXZ(lon, lat));
    const paths = new MapPixelPaths();
    paths.addRing(view, ring, xz, clip);
    const [run] = runsOf(paths);
    expect(paths.count).toBe(1);
    expect(run.kind).toBe(1);
    closeTo(run.points, clipRingToRect(mapViewGeoLine(view, ring, xz), clip));
    // Wholly off the map: nothing.
    const away: Vec2[] = ring.map(([lon, lat]) => [lon + 10, lat]);
    paths.addRing(
      view,
      away,
      away.map(([lon, lat]) => toXZ(lon, lat)),
      clip,
    );
    expect(paths.count).toBe(1);
  });

  it('cuts a line into its runs in view, each knowing how far along it starts', () => {
    // In, out past the top, and in again.
    const line: Vec2[] = [
      [-0.5, 0],
      [0, 1],
      [0.5, 0],
    ];
    const xz = line.map(([lon, lat]) => toXZ(lon, lat));
    const paths = new MapPixelPaths();
    paths.addLine(view, line, xz, clip);
    const pixels = mapViewGeoLine(view, line, xz);
    const runs = runsOf(paths);
    const expected = clipPolylineToRect(pixels, clip);
    expect(runs).toHaveLength(2);
    runs.forEach((run, i) => {
      expect(run.kind).toBe(0);
      closeTo(run.points, expected[i]);
      // Along the whole line, in pixels, from its first point.
      const [x, y] = run.points[0];
      const first = Math.hypot(x - pixels[0][0], y - pixels[0][1]);
      const second =
        Math.hypot(pixels[1][0] - pixels[0][0], pixels[1][1] - pixels[0][1]) +
        Math.hypot(x - pixels[1][0], y - pixels[1][1]);
      expect(run.along).toBeCloseTo(i === 0 ? first : second, 9);
    });
  });

  it('keeps a point within its reach of the map, a feature’s points one run', () => {
    const paths = new MapPixelPaths();
    paths.beginPoints();
    for (const lon of [0, -1.04, -1.2])
      paths.addPoint(view, [lon, 0], toXZ(lon, 0), 5);
    paths.endPoints();
    const runs = runsOf(paths);
    expect(runs).toHaveLength(1);
    expect(runs[0].kind).toBe(2);
    // The middle, and 4 pixels off the left edge; 20 off is left out.
    closeTo(runs[0].points, [
      [100, 50],
      [-4, 50],
    ]);
    // None kept: no run.
    paths.beginPoints();
    paths.addPoint(view, [5, 0], toXZ(5, 0), 5);
    paths.endPoints();
    expect(paths.count).toBe(1);
  });
});

describe('hit tests', () => {
  // A square 20 pixels across with a hole 10 across, about the view's middle, and a line along
  // its top edge, by their pixels.
  const ring = (half: number): Vec2[] => [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ];
  const lonLatAt = ([x, y]: Vec2): Vec2 => [(x - 100) / 100, -(y - 50) / 100];
  const at = (pixels: Vec2[]) => {
    const lonLat = pixels.map(([x, y]) => lonLatAt([x + 100, y + 50]));
    return { lonLat, xz: lonLat.map(([lon, lat]) => toXZ(lon, lat)) };
  };
  const paths = new MapPixelPaths();
  for (const half of [10, 5]) {
    const { lonLat, xz } = at(ring(half));
    paths.addRing(view, lonLat, xz, clip);
  }
  const line = at([
    [-10, -20],
    [10, -20],
  ]);
  paths.addLine(view, line.lonLat, line.xz, clip);

  it('tells inside a polygon by the even-odd rule, holes open', () => {
    expect(paths.contains(0, 2, 107, 50)).toBe(true);
    expect(paths.contains(0, 2, 100, 50)).toBe(false);
    expect(paths.contains(0, 2, 120, 50)).toBe(false);
    // A line encloses nothing.
    expect(paths.contains(2, 1, 100, 30)).toBe(false);
  });

  it('measures to the nearest edge, a ring’s closing one too, a line’s ends not joined', () => {
    // The square's left edge, its closing one: 2 pixels off.
    expect(paths.distanceTo(0, 1, 88, 50)).toBeCloseTo(2, 9);
    // The hole's edge from the middle.
    expect(paths.distanceTo(0, 2, 100, 50)).toBeCloseTo(5, 9);
    // Under the line's middle: 4 down; past its end, to the end.
    expect(paths.distanceTo(2, 1, 100, 34)).toBeCloseTo(4, 9);
    expect(paths.distanceTo(2, 1, 113, 26)).toBeCloseTo(5, 9);
  });

  it('measures a point’s shape as the shader does, up the screen', () => {
    for (const shape of [
      'circle',
      'square',
      'diamond',
      'triangle',
      'cross',
    ] as const) {
      let worst = 0;
      for (let y = -12; y <= 12; y += 1.5)
        for (let x = -12; x <= 12; x += 1.5)
          worst = Math.max(
            worst,
            Math.abs(
              mapPointShapeDistance(shape, x, y, 8) -
                shaderShape(shape, x, -y, 8),
            ),
          );
      // The shader's 0.8660254 for the triangle's √3/2.
      expect(worst, shape).toBeLessThan(1e-6);
    }
    // A triangle points up the screen: its top corner above its middle.
    expect(mapPointShapeDistance('triangle', 0, -7.5, 8)).toBeLessThan(0);
    expect(mapPointShapeDistance('triangle', 0, 7.5, 8)).toBeGreaterThan(0);
  });

  it('hits a point within its slack, turned as it is drawn', () => {
    const points = new MapPixelPaths();
    points.beginPoints();
    points.addPoint(view, [0, 0], toXZ(0, 0), 10);
    points.endPoints();
    const paint: MapPointPaint = {
      shape: 'triangle',
      color: 'red',
      opacity: 1,
      size: 7,
      outline: 'black',
      outlineOpacity: 1,
      outlineWidth: 1,
      rotation: 0,
    };
    // Upright, its top corner 8 up; turned half round, 8 down.
    expect(mapPointsHit(points, 0, 1, paint, 100, 43, 0)).toBe(true);
    expect(mapPointsHit(points, 0, 1, paint, 100, 57, 0)).toBe(false);
    const turned = { ...paint, rotation: Math.PI };
    expect(mapPointsHit(points, 0, 1, turned, 100, 57, 0)).toBe(true);
    expect(mapPointsHit(points, 0, 1, turned, 100, 43, 0)).toBe(false);
    // 3 pixels past its flat side, with 3 of slack.
    expect(mapPointsHit(points, 0, 1, paint, 100, 57, 3)).toBe(true);
  });
});

describe('point shapes', () => {
  // The corners or circle traced, y up.
  function traced(shape: MapPointShape, radius: number, inset: number) {
    const corners: Vec2[] = [];
    let circle = 0;
    const sink = {
      moveTo: (x: number, y: number) => corners.push([x, -y]),
      lineTo: (x: number, y: number) => corners.push([x, -y]),
      closePath: () => {},
      arc: (_x: number, _y: number, r: number) => {
        circle = r;
      },
    };
    const drawn = traceMapPointShape(sink, shape, 0, 0, radius, inset, 1, 0);
    return { drawn, corners, circle };
  }

  it('lies on the shader’s shape, and its inside an outline’s width within it', () => {
    for (const shape of ['square', 'diamond', 'triangle', 'cross'] as const)
      for (const inset of [0, 1.5]) {
        const { drawn, corners } = traced(shape, 8, inset);
        expect(drawn).toBe(true);
        let worst = 0;
        for (const [x, y] of corners)
          worst = Math.max(
            worst,
            Math.abs(shaderShape(shape, x, y, 8) + inset),
          );
        expect(worst, `${shape} inset ${inset}`).toBeLessThan(1e-6);
      }
    expect(traced('circle', 8, 1.5).circle).toBe(6.5);
  });

  it('has no inside where the outline fills it', () => {
    expect(traced('cross', 8, 3).drawn).toBe(false);
    expect(traced('circle', 2, 2).drawn).toBe(false);
  });
});

describe('mapPointDepth', () => {
  it('draws the squares 256 to 512 pixels across', () => {
    for (const metresPerPixel of [0.5, 3, 75, 1000, 40000]) {
      const depth = mapPointDepth(metresPerPixel);
      const across =
        ((GEO_TILE_ROOT_SPAN / 2 ** depth) * ((6371008.8 * Math.PI) / 180)) /
        metresPerPixel;
      expect(across).toBeLessThanOrEqual(512);
      expect(across).toBeGreaterThan(256);
    }
  });
});

describe('paintMapPattern', () => {
  // The lines or dots' rows a pattern draws, and each stroke's opacity.
  function painted(at: MapView, pattern: MapPatternPaint) {
    const strokes: { alpha: number; lines: [Vec2, Vec2][] }[] = [];
    let lines: [Vec2, Vec2][] = [];
    let from: Vec2 = [0, 0];
    const ctx = {
      globalAlpha: 1,
      beginPath: () => {
        lines = [];
      },
      moveTo: (x: number, y: number) => {
        from = [x, y];
      },
      lineTo: (x: number, y: number) => lines.push([from, [x, y]]),
      stroke: () => strokes.push({ alpha: ctx.globalAlpha, lines }),
      setLineDash: () => {},
    };
    paintMapPattern(
      ctx as unknown as CanvasRenderingContext2D,
      at,
      [0, 0, at.size[0], at.size[1]],
      pattern,
      1,
    );
    return strokes;
  }
  const square: MapView = {
    center: [1234, 5678],
    up: [0, -1],
    metresPerPixel: 3,
    size: [200, 200],
  };
  const hatch: MapPatternPaint = {
    kind: 'hatch',
    color: 'red',
    opacity: 1,
    angle: 0,
    spacing: 8,
    width: 1,
  };

  it('lays hatches on the map: they stay put as it pans, spacing to twice it apart', () => {
    // Lines along east on a north-up map: rows, by their y. The lines every other period, drawn
    // whole, spacing to twice it apart; those between them, fading, halve it.
    const rows = (at: MapView) =>
      painted(at, hatch)[0]
        .lines.map(([a]) => a[1])
        .sort((a, b) => a - b);
    const before = rows(square);
    const gaps = before.slice(1).map((y, i) => y - before[i]);
    for (const gap of gaps) {
      expect(gap).toBeGreaterThan(8);
      expect(gap).toBeLessThanOrEqual(16 + 1e-9);
    }
    // Panned 37 pixels north: every line 37 pixels down the screen, at the same place.
    const panned = rows({ ...square, center: [1234, 5678 - 37 * 3] });
    const moved = before.map(y => y + 37).filter(y => y >= 0 && y <= 200);
    for (const y of moved)
      expect(Math.min(...panned.map(p => Math.abs(p - y)))).toBeLessThan(1e-6);
  });

  it('fades the lines between out as the spacing doubles', () => {
    // Just past a doubling, at 2.05 m a pixel: the lines between all but whole.
    const strokes = painted({ ...square, metresPerPixel: 2.05 }, hatch);
    expect(strokes).toHaveLength(2);
    expect(strokes[0].alpha).toBe(1);
    expect(strokes[1].alpha).toBeGreaterThan(0.9);
    // Nearing the next, at 3.9: all but gone.
    const later = painted({ ...square, metresPerPixel: 3.9 }, hatch);
    expect(later[1].alpha).toBeLessThan(0.1);
  });

  it('starts each row of dots on a point of its lattice, on the map', () => {
    for (const angle of [0, 1]) {
      const at: MapView = { ...square, up: [Math.sin(0.4), -Math.cos(0.4)] };
      const strokes = painted(at, {
        ...hatch,
        kind: 'dots',
        angle,
        width: 2.5,
      });
      expect(strokes).toHaveLength(3);
      const [ux, uz] = at.up;
      const step = at.metresPerPixel;
      // The period: a power of two of metres, 8 to 16 pixels across the lattice.
      const perPixel = step * (angle ? Math.SQRT2 : 1);
      const period = 2 ** Math.floor(Math.log2(8 * perPixel));
      let worst = 0;
      for (const { lines } of strokes)
        for (const [[x, y]] of lines) {
          // The place, east and north, then the lattice's.
          const e = at.center[0] + step * (-uz * (x - 100) - ux * (y - 100));
          const n = -at.center[1] + step * (-ux * (x - 100) + uz * (y - 100));
          const w = angle ? [e + n, e - n] : [e, n];
          for (const c of w)
            worst = Math.max(
              worst,
              Math.abs(c / period - Math.round(c / period)),
            );
        }
      expect(worst, `angle ${angle}`).toBeLessThan(1e-6);
    }
  });
});
