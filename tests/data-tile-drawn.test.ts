// The data tiles' drawn answers (documents/working/tiles-redesign.md, "Tiles as a service"): the ground's
// height at a point as drawn — on the triangle drawn over it, its vertices blended toward the
// coarser mesh and swapped as the relief's vertex shader draws them — on the CPU
// (`DataTileSelection.drawnAt`) and packed for the GPU (`DataTileDrawnPoints`), against the drawn
// triangle itself: its vertices placed on the globe at their heights, met by the point's vertical.
// On the demo reliefs (`npm run generate-relief`), drawn as DataTileHarness draws them.

import { Matrix4, PerspectiveCamera, Vector2, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { dataTileUnder } from '../src/components/Scenery/data-tile-account';
import {
  buildDataTile,
  DATA_TILE_CELLS,
  DATA_TILE_PARTS,
  type DataTile,
  dataTileBytes,
  dataTileMeshSurface,
} from '../src/sdk/geometries/data-tile';
import type { DataTileDraw } from '../src/sdk/tiles/data-tile-draws';
import { DataTileDrawnPoints } from '../src/sdk/tiles/data-tile-drawn-points';
import {
  DataTileSelection,
  dataTileVertexOffset,
  type DataTileDrawnPoint,
} from '../src/sdk/tiles/data-tile-selection';
import { geoTileKeyAt, geoTileRegion } from '../src/sdk/tiles/geo-tile-keys';
import { TileStore } from '../src/sdk/tiles/tile-store';
import {
  geoReliefTileHeightAt,
  ReliefReader,
} from '../src/sdk/geometries/relief-tiles';
import { Globe } from '../src/sdk/projection/globe';
import { demoFrame } from '../src/storybook/data/demo-crs';
import { DataTileHarness } from './data-tile-harness';
import { HAS_RELIEF_DATA, type Pose } from './relief-demo-harness';
import { V1, V2 } from './relief-session';

const C = DATA_TILE_CELLS;
// Metres the answers may lie off the triangles drawn: rounding (the GPU's inputs are float32).
const TOLERANCE = 0.001;

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
  return t * t * (3 - 2 * t);
};

// Points over a window about `at` (latitude, longitude), `n` a side.
function around(
  at: [number, number],
  dLat: number,
  dLon: number,
  n: number,
): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      points.push([
        at[0] + dLat * ((2 * i) / (n - 1) - 1),
        at[1] + dLon * ((2 * j) / (n - 1) - 1),
      ]);
  return points;
}

const offset = new Vector2();
const corners = [new Vector3(), new Vector3(), new Vector3()];
const ground = new Vector3();
const up = new Vector3();
const ab = new Vector3();
const ac = new Vector3();

describe('drawn answers on a flat seabed', { tags: ['heavy'] }, () => {
  it('has a camera just under the data over the ground as drawn: its triangles’ far corners blend toward the coarser mesh', async () => {
    const globe = new Globe();
    globe.setFrame(demoFrame);
    globe.setDisc({ centre: [0, 0], radius: 8000 });
    const camera = new PerspectiveCamera(60, 2079 / 1257, 0.1, 3e6);
    const eye = camera.position.set(121.812, -60.189, -174.031);
    camera.lookAt(90.591, -69.475, -79.485);
    camera.updateMatrixWorld();
    const { latitude, longitude } = globe.geographic(eye, {
      latitude: 0,
      longitude: 0,
    });
    const store = new TileStore<DataTile>(
      {
        key: 'flat',
        baseDepth: 0,
        load: key =>
          buildDataTile(
            new ReliefReader(async () => null),
            { layers: [], base: -60 },
            key,
          ),
        bytes: dataTileBytes,
        parts: { all: DATA_TILE_PARTS, of: tile => tile.parts },
        heightAt: (tile, lon, lat) =>
          geoReliefTileHeightAt(tile.relief, lon, lat, true),
      },
      { room: 1e9 },
    );
    const selection = new DataTileSelection(store, { pixelError: 2 });
    const keys = [0, 1, 2, 3, 4, 5, 6].map(depth =>
      geoTileKeyAt(depth, longitude, latitude),
    );
    store.use(
      store,
      keys,
      keys.map((key, i) => ({ key, priority: 10 - i })),
    );
    await vi.waitFor(
      () => {
        store.flush();
        expect(store.baseReady && keys.every(key => store.has(key))).toBe(true);
      },
      { timeout: 20_000 },
    );
    selection.choose({
      now: 0,
      globe,
      eye,
      view: new Matrix4().multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
      reversedDepth: false,
      perUnit: 1257 / (2 * Math.tan(Math.PI / 6)),
      seen: 8060,
    });
    const drawn = selection.drawnAt(longitude, latitude, eye, globe)!.current;
    expect(store.heightAt(longitude, latitude)).toBe(-60);
    expect(drawn).toBeLessThan(eye.y);
    expect(drawn).toBeGreaterThan(-60.5);
  });
});

describe.skipIf(!HAS_RELIEF_DATA)(
  'drawn answers on the demo data tiles',
  { tags: ['heavy'] },
  () => {
    const h = new DataTileHarness();
    const { globe, selection } = h;
    const eye = h.camera.position;
    // Over the field, inside the globe's flat disc: 1.5 km up, looking north-east.
    const origin = globe.geographic(new Vector3(), {
      latitude: 0,
      longitude: 0,
    });
    const FIELD: Pose = {
      lat: origin.latitude - 0.02,
      lon: origin.longitude - 0.02,
      altitude: 1_500,
      look: [origin.latitude + 0.01, origin.longitude + 0.01],
    };

    // Where a vertex of tile `key` lies on the globe as the relief draws it: from the tile's place
    // as its draw row holds it (float32, millimetres off the exact place: on Lysefjorden's walls
    // centimetres of height, which the drawn answers follow).
    const vertexAt = (key: number, x: number, y: number, target: Vector2) =>
      dataTileVertexOffset(selection.placeOf(key, globe), x / C, y / C, target);

    // A vertex of the tile drawn as the relief's vertex shader draws it at rest: blended toward the
    // coarser mesh by its distance from the eye where its mesh adds it, but on the border its own.
    const atRest = (draw: DataTileDraw) => {
      const tile = selection.store.get(draw.data)!;
      const added = draw.mesh > 0 ? tile.meshes[draw.mesh - 1].count : Infinity;
      const [near, far] = draw.morph;
      return (v: number) => {
        const own = tile.heights[v];
        if (!(far > near) || v < added || tile.border[v] > 0) return own;
        vertexAt(draw.data, tile.coords[2 * v], tile.coords[2 * v + 1], offset);
        const distance = globe.sphereAt(offset, own, ground).distanceTo(eye);
        return own + (tile.coarser[v] - own) * smoothstep(near, far, distance);
      };
    };

    // The height over the ground where the point's vertical meets the triangle it lies on, its
    // vertices placed on the globe at `heightOf` theirs.
    const onTriangle = (
      point: DataTileDrawnPoint,
      latitude: number,
      longitude: number,
      heightOf: (v: number) => number,
    ) => {
      const tile = selection.store.get(point.data)!;
      [point.a, point.b, point.c].forEach((v, k) => {
        vertexAt(
          point.data,
          tile.coords[2 * v],
          tile.coords[2 * v + 1],
          offset,
        );
        globe.sphereAt(offset, heightOf(v), corners[k]);
      });
      globe.sphereOffset(latitude, longitude, offset);
      globe.sphereAt(offset, 0, ground);
      globe.sphereAt(offset, 1, up).sub(ground);
      const normal = ab
        .subVectors(corners[1], corners[0])
        .cross(ac.subVectors(corners[2], corners[0]));
      return normal.dot(ac.subVectors(corners[0], ground)) / normal.dot(up);
    };

    it('at rest, on the triangles drawn: over Lysefjorden and over the field (the flat disc)', async () => {
      const normal = new Vector3();
      const meets = new Vector3();
      const edge = new Vector3();
      const to = new Vector3();
      for (const pose of [V1, FIELD]) {
        const { settled } = await h.settle(pose);
        expect(settled).toBe(true);
        let drawn = 0;
        let worst = 0;
        let where = '';
        let outside = 0;
        let whereOutside = '';
        for (const [lat, lon] of around(pose.look!, 0.03, 0.06, 40)) {
          const heights = selection.drawnAt(lon, lat, eye, globe);
          if (!heights) continue;
          drawn++;
          const point = selection.locate(lon, lat)!;
          const draw = selection.square(point.square)!;
          const truth = onTriangle(point, lat, lon, atRest(draw));
          const off = Math.max(
            Math.abs(heights.to - truth),
            Math.abs(heights.from - heights.to),
            Math.abs(heights.current - heights.to),
          );
          if (off > worst) {
            worst = off;
            where = `${pose === V1 ? 'V1' : 'field'} ${lat.toFixed(4)},${lon.toFixed(4)} on ${draw.key} (mesh ${draw.mesh}): ${JSON.stringify(heights)} against ${truth}`;
          }
          // How far past an edge of the triangle located on the grid the vertical meets its plane
          // (on the globe a flat triangle is a little curved against the grid in degrees).
          normal
            .subVectors(corners[1], corners[0])
            .cross(edge.subVectors(corners[2], corners[0]))
            .normalize();
          meets.copy(ground).addScaledVector(up, truth);
          for (let k = 0; k < 3; k++) {
            const p = corners[k];
            const q = corners[(k + 1) % 3];
            edge.subVectors(q, p);
            const length = edge.length();
            const inside =
              edge.cross(to.subVectors(meets, p)).dot(normal) / length;
            if (-inside > outside) {
              outside = -inside;
              whereOutside = `${lat.toFixed(4)},${lon.toFixed(4)} on ${draw.key} (mesh ${draw.mesh}), edge ${length.toFixed(0)} m`;
            }
          }
        }
        // The window's points in view.
        expect(drawn).toBeGreaterThan(400);
        expect(worst, where).toBeLessThan(TOLERANCE);
        expect(outside, whereOutside).toBeLessThan(0.01);
      }
    }, 120_000);

    it('finds the triangle over a grid node as the mesh rasterized has it', () => {
      // On the field's draws as settled above: every 4th node of each square's own tile, on its
      // grid (`DataTileSelection.triangleAt`, which `locate` looks through).
      const side = C + 1;
      let worst = 0;
      let where = '';
      let squares = 0;
      for (const draw of selection.draws) {
        if (draw.data !== draw.key) continue;
        const tile = selection.store.get(draw.data)!;
        const surface = dataTileMeshSurface(
          tile,
          tile.meshes[draw.mesh].triangles,
        );
        const at = selection.triangleAt(tile, draw.mesh);
        squares++;
        for (let y = 0; y <= C; y += 4)
          for (let x = 0; x <= C; x += 4) {
            const point = at(x, y)!;
            const { heights } = tile;
            const located =
              point.wa * heights[point.a] +
              point.wb * heights[point.b] +
              point.wc * heights[point.c];
            const off = Math.abs(located - surface[y * side + x]);
            if (off > worst) {
              worst = off;
              where = `${draw.key} node ${x},${y}`;
            }
          }
      }
      expect(squares).toBeGreaterThan(10);
      expect(worst, where).toBeLessThan(1e-3);
    });

    it('meets the ground as drawn along a ray from the eye: over the flat disc and on the sphere', async () => {
      // An Alt+click's tile (`dataTileUnder`): where the ray crosses the drawn heights, its point
      // is the drawn ground's there, placed on the globe at that height.
      const direction = new Vector3();
      const hitAt = new Vector3();
      const surface = new Vector3();
      for (const pose of [FIELD, V1]) {
        await h.settle(pose);
        const name = pose === V1 ? 'V1' : 'field';
        let hits = 0;
        let worst = 0;
        let where = '';
        for (let i = 0; i < 9; i++)
          for (let j = 0; j < 5; j++) {
            direction
              .set(-0.9 + 0.225 * i, -0.9 + 0.2 * j, 0.5)
              .unproject(h.camera)
              .sub(eye)
              .normalize();
            const hit = dataTileUnder(
              selection,
              globe,
              eye,
              direction,
              h.camera.far,
            );
            if (!hit) continue;
            hits++;
            hitAt.copy(eye).addScaledVector(direction, hit.distance);
            globe.sphereOffset(hit.latitude, hit.longitude, offset);
            globe.sphereAt(offset, hit.height, surface);
            const off = hitAt.distanceTo(surface);
            if (off > worst) {
              worst = off;
              where = `${name} ray ${i},${j} on ${hit.key}, ${hit.distance.toFixed(0)} m off`;
            }
          }
        expect(hits, name).toBeGreaterThan(20);
        expect(worst, where).toBeLessThan(0.05);
      }
    }, 120_000);

    it('through swaps: where they start, end and are drawn now', async () => {
      await h.settle(V2);
      let checked = 0;
      let swaps = 0;
      let worst = 0;
      let where = '';
      for (let frame = 0; frame < 600 && checked < 2_000; frame++) {
        await h.step(V1);
        for (const draw of selection.draws) {
          if (draw.from === null || draw.blend < 0.1 || draw.blend > 0.9)
            continue;
          const start = selection.startHeights(draw);
          if (!start) continue;
          swaps++;
          const rest = atRest(draw);
          // The border does not swap: it starts where it rests.
          const { border } = selection.store.get(draw.data)!;
          const begin = (v: number) => (border[v] > 0 ? rest(v) : start[v]);
          const [west, north, span] = geoTileRegion(draw.key);
          for (let i = 1; i < 6; i++)
            for (let j = 1; j < 6; j++) {
              const lon = west + (span * i) / 6;
              const lat = north - (span * j) / 6;
              const heights = selection.drawnAt(lon, lat, eye, globe)!;
              const point = selection.locate(lon, lat)!;
              const from = onTriangle(point, lat, lon, begin);
              const to = onTriangle(point, lat, lon, rest);
              const current = onTriangle(
                point,
                lat,
                lon,
                v => begin(v) + (rest(v) - begin(v)) * draw.blend,
              );
              checked++;
              const off = Math.max(
                Math.abs(heights.from - from),
                Math.abs(heights.to - to),
                Math.abs(heights.current - current),
              );
              if (off > worst) {
                worst = off;
                where = `frame ${frame} square ${draw.key} blend ${draw.blend.toFixed(2)}: ${JSON.stringify(heights)} against ${from}, ${to}, ${current}`;
              }
            }
        }
      }
      expect(swaps).toBeGreaterThan(0);
      expect(worst, where).toBeLessThan(TOLERANCE);
    }, 120_000);

    it('packed for the GPU, draws what drawnAt answers, as the view moves and squares swap', async () => {
      await h.settle(V2);
      const points = new DataTileDrawnPoints(selection);
      // About Lysefjorden, and a point on the far side of the Earth: drawn nowhere.
      const list = [...around(V1.look!, 0.03, 0.06, 30), [-59, -174]];
      const lonLat = list.flatMap(([lat, lon]) => [lon, lat]);
      points.place(lonLat, list.length);
      const texel = (i: number, k: number) => {
        const data = points.uniforms.uDataTilePoints.value.image
          .data as Float32Array;
        return data.subarray(16 * i + 4 * k, 16 * i + 4 * k + 4);
      };
      const at = new Vector2();
      // data-tile-drawn.glsl's dataTileDrawnHeight, on the CPU: null for its fallback.
      const shader = (i: number, which: number): number | null => {
        const starts = texel(i, 3);
        if (starts[3] < -0.5) return null;
        const g = Math.round(starts[3]);
        const draws = points.uniforms.uDataTilePointDraws.value.image
          .data as Float32Array;
        const [near, far, blend] = draws.subarray(4 * g, 4 * g + 3);
        const vertices = [texel(i, 0), texel(i, 1), texel(i, 2)];
        const to = vertices.map(([x, y, own, coarser]) => {
          if (far <= near) return own;
          const distance = globe
            .sphereAt(offset.set(x, y), own, ground)
            .distanceTo(eye);
          return own + (coarser - own) * smoothstep(near, far, distance);
        });
        const from = blend < 1 ? [starts[0], starts[1], starts[2]] : to;
        const drawnHeights = to.map((end, k) =>
          which === 1
            ? end
            : which === 2
              ? from[k]
              : from[k] + (end - from[k]) * blend,
        );
        vertices.forEach(([x, y], k) =>
          globe.sphereAt(offset.set(x, y), drawnHeights[k], corners[k]),
        );
        const [lat, lon] = list[i];
        globe.sphereOffset(lat, lon, at);
        globe.sphereAt(at, 0, ground);
        globe.sphereAt(at, 1, up).sub(ground);
        const normal = ab
          .subVectors(corners[1], corners[0])
          .cross(ac.subVectors(corners[2], corners[0]));
        return normal.dot(ac.subVectors(corners[0], ground)) / normal.dot(up);
      };
      let compared = 0;
      let mismatched = '';
      let worst = 0;
      let where = '';
      for (let frame = 0; frame < 400; frame++) {
        await h.step(V1);
        points.update(globe);
        if (frame % 5 !== 0) continue;
        for (let i = 0; i < list.length; i++) {
          const [lat, lon] = list[i];
          const heights = selection.drawnAt(lon, lat, eye, globe);
          for (const which of [0, 1, 2]) {
            const packed = shader(i, which);
            if ((packed === null) !== (heights === null)) {
              mismatched ||= `frame ${frame} point ${i}: packed ${packed}, drawnAt ${JSON.stringify(heights)}`;
              continue;
            }
            if (!heights || packed === null) continue;
            compared++;
            const answer = [heights.current, heights.to, heights.from][which];
            const off = Math.abs(packed - answer);
            if (off > worst) {
              worst = off;
              where = `frame ${frame} point ${i} which ${which}: ${packed} against ${answer}`;
            }
          }
        }
      }
      points.dispose();
      expect(mismatched).toBe('');
      expect(points.located(list.length - 1)).toBe(false);
      expect(compared).toBeGreaterThan(10_000);
      expect(worst, where).toBeLessThan(TOLERANCE);
    }, 120_000);

    it('counts a choice in its version only where what is drawn changed', async () => {
      await h.settle(V2);
      // Settled: no swap under way, so a choice for the same view draws the same.
      const view = () => ({
        now: h.now,
        globe,
        eye,
        view: h.camera.projectionMatrix
          .clone()
          .multiply(h.camera.matrixWorldInverse),
        reversedDepth: false,
        perUnit: 1000,
        seen: 1e6,
      });
      selection.choose(view());
      const { version, blendVersion } = selection;
      selection.choose(view());
      expect(selection.version).toBe(version);
      expect(selection.blendVersion).toBe(blendVersion);
      // Another view: drawn otherwise, counted.
      await h.settle(V1);
      selection.choose(view());
      expect(selection.version).toBeGreaterThan(version);
    }, 120_000);

    it('found over several updates against a deadline, as at once', async () => {
      await h.settle(V2);
      const list = around(V1.look!, 0.03, 0.06, 30);
      const lonLat = list.flatMap(([lat, lon]) => [lon, lat]);
      const [aside, once] = [0, 1].map(() => {
        const points = new DataTileDrawnPoints(selection);
        points.place(lonLat, list.length);
        return points;
      });
      // A deadline already past: a first slice found, the rest at the next updates.
      expect(aside.update(globe, undefined, 0)).toBe(false);
      expect(aside.located(list.length - 1)).toBe(false);
      let updates = 1;
      while (!aside.update(globe, undefined, 0)) updates++;
      expect(updates).toBeGreaterThan(1);
      expect(once.update(globe)).toBe(true);
      const texels = (points: DataTileDrawnPoints) =>
        Array.from(
          (
            points.uniforms.uDataTilePoints.value.image.data as Float32Array
          ).subarray(0, 16 * list.length),
        );
      expect(texels(aside)).toEqual(texels(once));
      aside.dispose();
      once.dispose();
    }, 120_000);
  },
);
