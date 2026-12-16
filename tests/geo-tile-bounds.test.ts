import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  createGeoTileStore,
  GeoTileBounds,
  geoTilePlaceAnchor,
  geoTilePlaceInto,
  geoTileSlotOf,
  geoTileSlots,
} from '../src/components/Layers/geo-tile-layer';
import { getProjectionDefFromUtmZone } from '../src/sdk/projection/crs';
import { Globe } from '../src/sdk/projection/globe';
import {
  geoTileKeyAt,
  geoTileNeighbour,
  geoTileRegion,
} from '../src/sdk/tiles/geo-tile-keys';

// A layer's tiles lie between fixed heights (flat at one, or draped on a relief between its
// lowest and highest ground): their bounds are kept between frames (GeoTileBounds) instead
// of found per call (geoTileInView). They must keep every tile any of whose ground can be
// seen, and never be farther than its nearest point.
describe('GeoTileBounds', () => {
  for (const [curved, low, high, perTile] of [
    [true, 0, 0, false],
    [false, 0, 0, false],
    [true, -400, 1500, false],
    // The same range, from the relief's ground tile by tile (draped).
    [true, -400, 1500, true],
  ] as const) {
    it(`keeps every tile any of whose ground can be seen (${curved ? 'curved' : 'flat'}, ${low}…${high} m${perTile ? ', per tile' : ''})`, () => {
      const globe = new Globe();
      globe.setDisc([-8000, -8000, 8000, 8000]);
      globe.setFrame({
        projection: getProjectionDefFromUtmZone('31N'),
        origin: [434500, 6478000],
      });
      globe.enabled = curved;
      const R = globe.radius;
      const centre = globe.centre;
      const bounds = new GeoTileBounds();
      if (perTile)
        bounds.prepare(globe, 0, 0, () => [low, high] as [number, number], 1);
      else bounds.prepare(globe, low, high);
      let seed = 3;
      const random = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      const camera = new PerspectiveCamera(60, 1.5, 1, 1e9);
      const frustum = new Frustum();
      const point = new Vector3();
      const ray = new Vector3();
      const toCentre = new Vector3();
      const missed: string[] = [];
      const farther: string[] = [];
      let seen = 0;
      for (const altitude of [200, 5e3, 50e3, 400e3, 2000e3]) {
        for (let view = 0; view < 12; view++) {
          const lat = 56 + 16 * random();
          const lon = -2 + 14 * random();
          const eye = globe.geodetic(lat, lon, altitude, new Vector3());
          camera.position.copy(eye);
          globe.upAt(eye, camera.up);
          camera.lookAt(
            globe.geodetic(
              lat + (random() - 0.5) * 6,
              lon + (random() - 0.5) * 10,
              0,
              point,
            ),
          );
          camera.updateMatrixWorld();
          frustum.setFromProjectionMatrix(
            new Matrix4().multiplyMatrices(
              camera.projectionMatrix,
              camera.matrixWorldInverse,
            ),
          );
          for (let n = 0; n < 24; n++) {
            const depth = 3 + Math.floor(random() * 10);
            const key = geoTileKeyAt(
              depth,
              lon + (random() - 0.5) * 12,
              lat + (random() - 0.5) * 8,
            );
            const [west, north, span] = geoTileRegion(key);
            let visible = false;
            let closest = Infinity;
            for (let j = 0; j <= 12; j++) {
              for (let i = 0; i <= 12; i++) {
                // Anywhere between the heights the tile's ground may lie at.
                const height =
                  low + ((high - low) * ((i * 7 + j * 5) % 13)) / 12;
                globe.geodetic(
                  north - (span * j) / 12,
                  west + (span * i) / 12,
                  height,
                  point,
                );
                closest = Math.min(closest, point.distanceTo(eye));
                if (!frustum.containsPoint(point)) continue;
                // Behind the sea's sphere: the line of sight dips into it.
                let hidden = false;
                if (curved) {
                  ray.subVectors(point, eye);
                  const length = ray.length();
                  ray.divideScalar(length);
                  toCentre.subVectors(centre, eye);
                  const along = toCentre.dot(ray);
                  const apart2 = toCentre.lengthSq() - along * along;
                  hidden =
                    along > 0 &&
                    along < length - 1 &&
                    apart2 < (R - 1) * (R - 1);
                }
                if (!hidden) visible = true;
              }
            }
            if (visible) {
              seen++;
              if (!bounds.shows(key, eye, frustum))
                missed.push(`${key} from ${altitude}`);
            }
            if (bounds.distance(key, eye) > closest + 1)
              farther.push(`${key}: ${bounds.distance(key, eye)} > ${closest}`);
          }
        }
      }
      expect(seen).toBeGreaterThan(50);
      expect(missed).toEqual([]);
      expect(farther).toEqual([]);
    });
  }
});

describe('geoTileSlotOf', () => {
  it('puts a tile with something on it in a slot, and an empty one in none', async () => {
    // Tiles of 8 texels a side, one channel: 10² values with their border.
    const texels = 10 * 10;
    const [full, empty] = [geoTileKeyAt(6, 5, 55), geoTileKeyAt(6, 8, 52)];
    const store = createGeoTileStore(
      'field:test',
      {
        covers: () => true,
        load: async key => ({
          key,
          data: key === full ? new Uint8Array(texels) : new Uint8Array(0),
          leaf: false,
          empty: key !== full,
        }),
      },
      1000,
    );
    store.use(
      {},
      [],
      [full, empty].map(key => ({ key, priority: 1 })),
    );
    store.flush();
    await new Promise(resolve => setTimeout(resolve, 0));
    const slots = geoTileSlots(store, {}, 2, 8, { channels: 1 });
    expect(geoTileSlotOf(store, slots, empty)).toBe(-1);
    expect(geoTileSlotOf(store, slots, full)).toBe(0);
    // One slot taken: the other is still free.
    expect(
      slots.textures.put({
        key: 0,
        data: new Uint8Array(texels),
        leaf: false,
        empty: false,
      }),
    ).toBe(1);
    // An empty tile counts as a few bytes, not none.
    expect(store.heldBytes).toBe(texels + 64);
    store.dispose();
  });
});

// A pattern's place (geo-tile-fragment.glsl's geoTilePlaceFine): a tile's corner plus its span
// times uv, in single floats as the GPU holds them. Neighbours must meet exactly, modulo the
// pattern's period, at any depth, or the pattern breaks at every tile's edge.
describe('geoTilePlaceInto', () => {
  const anchor = geoTilePlaceAnchor(2.3, 58.4);
  const place = new Float32Array(5);
  const at = (key: number, u: number, v: number) => {
    geoTilePlaceInto(key, anchor, place);
    const span = place[4];
    return [
      place[0] + Math.fround(u * Math.fround(span * anchor.east)),
      place[1] - Math.fround(v * span),
      place[2] + Math.fround(u * Math.fround(span * anchor.east)),
      place[3] - Math.fround(v * span),
    ];
  };
  // How far apart two places are, modulo `m`.
  const apart = (a: number, b: number, m: number) => {
    const d = (((a - b) % m) + m) % m;
    return Math.min(d, m - d);
  };

  it('runs on across tiles east and south, at any depth', () => {
    let worst = { error: 0, where: '' };
    for (const depth of [8, 12, 16, 20]) {
      const key = geoTileKeyAt(depth, 2.1, 58.7);
      const east = geoTileNeighbour(key, 1, 0)!;
      const south = geoTileNeighbour(key, 0, 1)!;
      for (const v of [0, 0.3, 1]) {
        const a = at(key, 1, v);
        const b = at(east, 0, v);
        const e = Math.max(apart(a[0], b[0], 1024), apart(a[1], b[1], 1024));
        if (e > worst.error)
          worst = { error: e, where: `east, depth ${depth}` };
      }
      for (const u of [0, 0.6, 1]) {
        const a = at(key, u, 1);
        const b = at(south, u, 0);
        const e = Math.max(apart(a[0], b[0], 1024), apart(a[1], b[1], 1024));
        if (e > worst.error)
          worst = { error: e, where: `south, depth ${depth}` };
      }
    }
    expect(worst.error, worst.where).toBeLessThan(0.01);
  });

  it('measures metres from the anchor, east by the cosine of its latitude', () => {
    // The tile whose north-west corner lies a whole number of tiles off the anchor's degree.
    const [west, north, span] = geoTileRegion(geoTileKeyAt(10, 2.5, 58.2));
    const key = geoTileKeyAt(10, west + span / 2, north - span / 2);
    geoTilePlaceInto(key, anchor, place);
    const x = (west - 2) * Math.cos((58 * Math.PI) / 180) * 111194.93;
    const y = (north - 58) * 111194.93;
    expect(apart(place[2], x, 2 ** 24)).toBeLessThan(0.01);
    expect(apart(place[3], y, 2 ** 24)).toBeLessThan(0.01);
    expect(place[4] / (span * 111194.93)).toBeCloseTo(1, 6);
  });
});
