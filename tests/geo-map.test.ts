import { describe, expect, it } from 'vitest';
import {
  geoMapHeading,
  geoMapKeepWorld,
  geoMapKindFor,
  geoMapNorthAngle,
  geoMapScaleAt,
  geoMapView,
  geoMapViewMoved,
  LAMBERT_MAX_SPAN,
  lonLatDelta,
  METRES_PER_DEGREE,
  offsetLonLat,
  type GeoMapKind,
} from '../src/components/Html/GeoMap/geo-map-view';
import { geoMapTileSlots } from '../src/components/Html/GeoMap/geo-map-renderer';
import { layerExtentVisibilityAt } from '../src/sdk/layers/layer-visibility';
import { cacheLonLatXZ } from '../src/sdk/projection/geo-frame';
import { mapProjectionBounds } from '../src/sdk/projection/map-projections';
import {
  lonLatBoxesMeet,
  MapLabelSpacer,
  mapClipRect,
  mapPathData,
  mapViewGeoLine,
  mapViewGeoPixel,
  mapViewLonLatBox,
} from '../src/sdk/layers/map-draw';
import {
  mapViewLonLatAt,
  mapViewLonLatRuns,
  mapViewLonLatToPixel,
  mapViewToPixel,
  type MapView,
} from '../src/sdk/projection/map-view';
import type { Vec2 } from '../src/sdk/types/common';

// A scene of 100 km a degree, about 0°, 0°: X east, Z south.
const toLonLat = (x: number, z: number): Vec2 => [x / 1e5, -z / 1e5];
const toXZ = (lon: number, lat: number): Vec2 => [lon * 1e5, -lat * 1e5];

const input = (kind: GeoMapKind, lonLat: Vec2 = [2, 58], extent = 200000) => ({
  lonLat,
  extent,
  size: [400, 200] as Vec2,
  rotation: 0,
  upScene: null,
  kind,
  toLonLat,
  toXZ,
  lambertParallels: null,
});

describe('geoMapView', () => {
  it('draws its longitude and latitude at the middle, in every projection', () => {
    for (const kind of [
      'scene',
      'web-mercator',
      'equal-earth',
      'lambert-conformal-conic',
    ] as const) {
      const view = geoMapView(input(kind));
      const [c, r] = mapViewLonLatToPixel(view, 2, 58, toXZ);
      expect(c).toBeCloseTo(200, 6);
      expect(r).toBeCloseTo(100, 6);
      // Its extent across the shorter side.
      expect(view.metresPerPixel).toBeCloseTo(1000, 9);
      expect(view.lonLat).toEqual([2, 58]);
    }
  });

  it('is drawn about a longitude far from the scene, where the scene’s map does not reach', () => {
    const view = geoMapView(input('web-mercator', [150, -33], 2e6));
    expect(view.projected?.plane.meridian).toBe(150);
    const [lon, lat] = mapViewLonLatAt(view, 200, 100, toLonLat);
    expect(lon).toBeCloseTo(150, 6);
    expect(lat).toBeCloseTo(-33, 6);
  });

  it('turns its north by the rotation, clockwise', () => {
    const view = geoMapView({ ...input('scene'), rotation: Math.PI / 2 });
    // East up: a point east of the middle lies above it.
    const [c, r] = mapViewToPixel(view, ...toXZ(2.5, 58));
    expect(c).toBeCloseTo(200, 6);
    expect(r).toBeLessThan(100);
    expect(geoMapNorthAngle(view)).toBeCloseTo(-Math.PI / 2, 9);
  });

  it('points the scene’s direction up, carried into a projection', () => {
    const view = geoMapView({ ...input('equal-earth'), upScene: [1, 0] });
    expect(view.up[0]).toBeGreaterThan(0.95);
  });

  it('pans without zooming: its extent measured at the reference latitude', () => {
    // The plane's metres per pixel, and the ground's, about a middle at `latitude`.
    const at = (kind: GeoMapKind, latitude: number) => {
      const view = geoMapView({
        ...input(kind, [2, latitude]),
        referenceLatitude: 58,
      });
      return {
        plane: view.metresPerPixel * (view.projected?.scale ?? 1),
        ground: view.metresPerPixel,
      };
    };
    const mercator = [0, 58, 75].map(latitude => at('web-mercator', latitude));
    for (const { plane } of mercator)
      expect(plane / mercator[0].plane).toBeCloseTo(1, 9);
    // The extent's ground at the reference, and 1 / cos 58° (1.89) times as much at the equator.
    expect(mercator[1].ground).toBeCloseTo(1000, 9);
    expect(mercator[0].ground / mercator[1].ground).toBeCloseTo(
      1 / Math.cos((58 * Math.PI) / 180),
      3,
    );
    // The other maps show the extent's ground at the middle wherever it is.
    for (const kind of ['scene', 'lambert-conformal-conic'] as const)
      expect(at(kind, 0).ground).toBe(1000);
    expect(at('equal-earth', 0).ground).toBeCloseTo(1000, 1);
    expect(
      geoMapScaleAt('web-mercator', 60) / geoMapScaleAt('web-mercator', 0),
    ).toBeCloseTo(2, 3);
  });
});

describe('geoMapKindFor', () => {
  it('goes global from the extent given, and back only well under it', () => {
    const at = (extent: number, was: GeoMapKind | null) =>
      geoMapKindFor('auto', extent, 'equal-earth', 2e6, was);
    expect(at(1.9e6, 'scene')).toBe('scene');
    expect(at(2e6, 'scene')).toBe('equal-earth');
    expect(at(1.7e6, 'equal-earth')).toBe('equal-earth');
    expect(at(1.5e6, 'equal-earth')).toBe('scene');
    expect(geoMapKindFor('scene', 5e7, 'equal-earth', 2e6, null)).toBe('scene');
  });
});

describe('geoMapKeepWorld', () => {
  // The globe's box in a view's plane, and the view's frame in it: [west, north, east, south].
  const frameOf = (kind: GeoMapKind, lonLat: Vec2, extent: number) => {
    const view = geoMapView({ ...input(kind, lonLat, extent) });
    const projected = view.projected!;
    const step = view.metresPerPixel * projected.scale;
    const [u, v] = projected.center;
    const [w, h] = view.size;
    const [minX, minY, maxX, maxY] = mapProjectionBounds(
      projected.plane.projection,
    );
    return {
      frame: [
        u - (step * w) / 2,
        v - (step * h) / 2,
        u + (step * w) / 2,
        v + (step * h) / 2,
      ],
      globe: [minX, -maxY, maxX, -minY],
    };
  };

  it('zooms out no further than the whole globe fits, centred north–south', () => {
    for (const kind of ['web-mercator', 'equal-earth'] as const) {
      const kept = geoMapKeepWorld(input(kind, [2, 58], 1e9));
      const { frame, globe } = frameOf(kind, kept.lonLat, kept.extent);
      // The 400 × 200 frame holds the globe, touching it along one side.
      const fit = Math.min(
        (frame[2] - frame[0]) / (globe[2] - globe[0]),
        (frame[3] - frame[1]) / (globe[3] - globe[1]),
      );
      expect(fit).toBeCloseTo(1, 4);
      expect(frame[1]).toBeLessThanOrEqual(globe[1] + 1);
      expect(frame[3]).toBeGreaterThanOrEqual(globe[3] - 1);
      expect(kept.lonLat[0]).toBe(2);
    }
  });

  it('keeps the frame on the globe north–south where the globe is taller', () => {
    for (const kind of ['web-mercator', 'equal-earth'] as const) {
      // 2000 km across near the north pole: the frame's top kept on the globe's edge.
      const kept = geoMapKeepWorld(input(kind, [2, 89], 2e6));
      expect(kept.extent).toBe(2e6);
      expect(kept.lonLat[1]).toBeLessThan(89);
      const { frame, globe } = frameOf(kind, kept.lonLat, kept.extent);
      expect(frame[1]).toBeCloseTo(globe[1], -1);
    }
    // Inside the globe already: as it was.
    const inside = input('equal-earth', [2, 58], 2e6);
    expect(geoMapKeepWorld(inside)).toEqual({ lonLat: [2, 58], extent: 2e6 });
  });

  it('keeps the plane’s zoom as it moves the middle off the edge, the extent measured elsewhere', () => {
    const asked = {
      ...input('web-mercator', [2, 84], 2e6),
      referenceLatitude: 58,
    };
    const step = (lonLat: Vec2, extent: number) => {
      const view = geoMapView({ ...asked, lonLat, extent });
      return view.metresPerPixel * view.projected!.scale;
    };
    const kept = geoMapKeepWorld(asked);
    expect(kept.lonLat[1]).toBeLessThan(84);
    expect(kept.extent).toBe(2e6);
    expect(step(kept.lonLat, kept.extent) / step([2, 84], 2e6)).toBeCloseTo(
      1,
      9,
    );
  });

  it('leaves the scene’s map as it is', () => {
    expect(geoMapKeepWorld(input('scene', [2, 89], 1e9))).toEqual({
      lonLat: [2, 89],
      extent: 1e9,
    });
  });

  it('zooms a Lambert cone out no further than its span', () => {
    const lambert = (extent: number) =>
      geoMapKeepWorld(input('lambert-conformal-conic', [2, 58], extent));
    // 400 × 200: 60° across the longer side, the extent across the shorter half of it.
    expect(lambert(4e7).extent).toBeCloseTo(
      (LAMBERT_MAX_SPAN * METRES_PER_DEGREE) / 2,
      3,
    );
    expect(lambert(2e6)).toEqual({ lonLat: [2, 58], extent: 2e6 });
  });
});

describe('geoMapViewMoved', () => {
  const view = geoMapView(input('scene'));

  it('holds still for less than a quarter pixel, and moves past it', () => {
    expect(geoMapViewMoved(null, view)).toBe(true);
    // 100 m is a tenth of a pixel at 1 km a pixel.
    const near = geoMapView(input('scene', [2 + 0.1 / 111.2, 58]));
    expect(geoMapViewMoved(view, near)).toBe(false);
    const far = geoMapView(input('scene', [2.05, 58]));
    expect(geoMapViewMoved(view, far)).toBe(true);
  });

  it('moves for a new scale, size or projection', () => {
    expect(
      geoMapViewMoved(view, geoMapView(input('scene', [2, 58], 210000))),
    ).toBe(true);
    expect(geoMapViewMoved(view, geoMapView(input('web-mercator')))).toBe(true);
    expect(geoMapViewMoved(view, { ...view, size: [401, 200] })).toBe(true);
  });
});

describe('geoMapHeading', () => {
  it('is the heading clockwise from the map’s up', () => {
    const view = geoMapView(input('scene'));
    const at = toXZ(2, 58);
    expect(geoMapHeading(view, at, [0, -1])).toBeCloseTo(0, 9);
    expect(geoMapHeading(view, at, [1, 0])).toBeCloseTo(Math.PI / 2, 9);
    const turned = geoMapView({ ...input('scene'), rotation: Math.PI / 2 });
    expect(geoMapHeading(turned, at, [1, 0])).toBeCloseTo(0, 9);
  });

  it('carries the heading into a projection', () => {
    const view = geoMapView(input('web-mercator'));
    expect(geoMapHeading(view, toXZ(2, 58), [1, 0])).toBeCloseTo(
      Math.PI / 2,
      2,
    );
  });
});

describe('offsetLonLat and lonLatDelta', () => {
  it('go the short way round, across the antimeridian', () => {
    expect(lonLatDelta([179, 0], [-179, 1])).toEqual([2, 1]);
    expect(offsetLonLat([179, 0], [2, 1])).toEqual([-179, 1]);
    expect(offsetLonLat([0, 89], [0, 5])[1]).toBe(90);
  });
});

describe('geoMapTileSlots', () => {
  it('is 64 for a small map, more for a large one, at most 512 and within the GPU’s limit', () => {
    expect(geoMapTileSlots(220, 220, 2, 2)).toBe(64);
    const large = geoMapTileSlots(1920, 1080, 1, 2);
    expect(large).toBeGreaterThan(64);
    expect(large).toBeLessThan(512);
    expect(geoMapTileSlots(1920, 1080, 2, 2, 256)).toBe(256);
    expect(geoMapTileSlots(3840, 2160, 2, 0.5)).toBe(512);
    // Coarser cells, fewer tiles.
    expect(geoMapTileSlots(1920, 1080, 1, 8)).toBe(64);
  });
});

describe('layerExtentVisibilityAt', () => {
  it('takes a band of heights to the extents a map shows from them', () => {
    // Up to 50 km high is up to 200 km across, at 4 metres across a metre high.
    expect(layerExtentVisibilityAt(150000, { maxHeight: 50000 })).toBe(1);
    expect(layerExtentVisibilityAt(250000, { maxHeight: 50000 })).toBe(0);
    expect(layerExtentVisibilityAt(150000, { maxHeight: 50000 }, 2)).toBe(0);
  });

  it('takes a band of extents of its own over the heights', () => {
    expect(
      layerExtentVisibilityAt(150000, { maxHeight: 50000, maxExtent: 100000 }),
    ).toBe(0);
    expect(layerExtentVisibilityAt(500, { minExtent: 1000, fade: 0 })).toBe(0);
    expect(layerExtentVisibilityAt(500, { visible: false })).toBe(0);
  });
});

describe('map drawing', () => {
  const view: MapView = {
    center: [0, 0],
    up: [0, -1],
    metresPerPixel: 1000,
    size: [200, 100],
  };

  it('bends a line of the Earth as the scene\u2019s map does, cuts it where the map tears, and carries a point once through a cache', () => {
    // 100 km a degree, bent north as it goes east; south of the equator torn 50° away.
    const torn = (lon: number, lat: number): Vec2 => [
      lon * 1e5,
      -(lat < 0 ? lat - 50 : lat) * 1e5 - lon * lon * 2e4,
    ];
    const longest = (runs: Vec2[][]) =>
      Math.max(
        ...runs.flatMap(run =>
          run
            .slice(1)
            .map((p, k) => Math.hypot(p[0] - run[k][0], p[1] - run[k][1])),
        ),
      );
    // One step of 100 pixels, bent: split, on the curve.
    const bent = mapViewLonLatRuns(
      view,
      [
        [0, 0],
        [1, 0],
      ],
      torn,
    );
    expect(bent).toHaveLength(1);
    expect(longest(bent)).toBeLessThanOrEqual(24);
    const [x, z] = torn(0.5, 0);
    expect(bent[0]).toContainEqual(mapViewToPixel(view, x, z));
    // Drawn again through a cache: each point carried once; past its limit, again.
    let asked = 0;
    const counted = (lon: number, lat: number) => {
      asked++;
      return torn(lon, lat);
    };
    const cached = cacheLonLatXZ(counted, 1000);
    const first = mapViewLonLatRuns(
      view,
      [
        [0, 0],
        [1, 0],
      ],
      cached,
    );
    const once = asked;
    expect(
      mapViewLonLatRuns(
        view,
        [
          [0, 0],
          [1, 0],
        ],
        cached,
      ),
    ).toEqual(first);
    expect(asked).toBe(once);
    const small = cacheLonLatXZ(counted, 2);
    for (const lon of [0, 1, 2, 0]) small(lon, 0);
    expect(asked).toBe(once + 4);
    // Across the tear: two runs, neither jumping across the map.
    const across = mapViewLonLatRuns(
      view,
      [
        [0.2, 0.3],
        [0.2, -0.3],
      ],
      torn,
    );
    expect(across).toHaveLength(2);
    expect(longest(across)).toBeLessThanOrEqual(24);
  });

  it('cuts a path to the map and its margin', () => {
    const clip = mapClipRect(view, 10);
    expect(clip).toEqual([-10, -10, 210, 110]);
    // A line from far off the left to the middle: only what lies in it.
    expect(
      mapPathData(
        [
          [-5000, 50],
          [100, 50],
        ],
        false,
        clip,
      ),
    ).toBe('M-10.0 50.0L100.0 50.0');
    expect(
      mapPathData(
        [
          [-500, -500],
          [-400, -400],
        ],
        false,
        clip,
      ),
    ).toBe('');
  });

  it('drops the vertices closer than a pixel, but never the last', () => {
    const lonLat: Vec2[] = [];
    for (let k = 0; k <= 100; k++) lonLat.push([k * 0.0001, 0]);
    const xz = lonLat.map(([lon, lat]) => toXZ(lon, lat));
    // 10 m apart at 1 km a pixel: the first and the last.
    const pixels = mapViewGeoLine(view, lonLat, xz);
    expect(pixels).toHaveLength(2);
    expect(pixels[1]).toEqual(mapViewGeoPixel(view, lonLat[100], xz[100]));
  });

  it('bounds what a map shows in longitude and latitude, for the features met', () => {
    const box = mapViewLonLatBox(view, toLonLat);
    expect(box).not.toBeNull();
    const [west, south, east, north] = box!;
    expect(west).toBeLessThan(-1);
    expect(east).toBeGreaterThan(1);
    expect(south).toBeLessThan(-0.5);
    expect(north).toBeGreaterThan(0.5);
    expect(lonLatBoxesMeet([0.1, 0.1, 0.2, 0.2], box)).toBe(true);
    expect(lonLatBoxesMeet([5, 5, 6, 6], box)).toBe(false);
    // Across the antimeridian: taken the way round that meets.
    expect(lonLatBoxesMeet([179, 0, 180, 1], [-182, -1, -178, 2])).toBe(true);
    // A view without bounds meets all.
    expect(lonLatBoxesMeet([5, 5, 6, 6], null)).toBe(true);
  });

  it('has no bounds for a view of a whole hemisphere', () => {
    const wide = geoMapView(input('equal-earth', [0, 0], 3e7));
    expect(mapViewLonLatBox(wide, toLonLat)).toBeNull();
  });

  it('places a label only where it meets none placed before', () => {
    const spacer = new MapLabelSpacer(400);
    expect(spacer.take([10, 10, 60, 20])).toBe(true);
    expect(spacer.take([50, 12, 100, 22])).toBe(false);
    expect(spacer.take([70, 10, 120, 20])).toBe(true);
    // Across a cell's edge too.
    expect(spacer.take([60, 60, 70, 70])).toBe(true);
    expect(spacer.take([66, 66, 140, 75])).toBe(false);
  });
});
