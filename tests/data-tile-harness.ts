// The data tiles prototype's frame (`DataTileFrame`, documents/tiles-redesign.md) on a simulated
// clock, as relief-frame-harness has the stage's: the same session (relief-session), screen and
// globe. Its tiles are the demo reliefs' (`npm run generate-relief`), built for real by
// `buildDataTile` once per test file, each taking BUILD_MS of simulated time on one worker. On
// the main thread, unlike the stage's choice: each frame's own time is measured, and its swaps'
// start heights (`startHeights`) with it, as a renderer would ask for them.

import { Frustum, Matrix4, PerspectiveCamera } from 'three';
import {
  buildDataTile,
  dataTileBytes,
  type DataTile,
} from '../src/sdk/geometries/data-tile';
import {
  DataTileFrame,
  type DataTileDraw,
} from '../src/sdk/tiles/data-tile-frame';
import {
  geoTileLayout,
  type GeoTileView,
} from '../src/sdk/tiles/geo-tile-globe';
import { tileDepth } from '../src/sdk/tiles/tile-keys';
import { pixelsPerUnit } from '../src/sdk/utils/lod';
import {
  demoReader,
  earth,
  FOV,
  FRAME_MS,
  HEIGHT,
  place,
  REACH,
  screenHoles,
  SOURCE,
  WIDTH,
  type Pose,
} from './relief-frame-harness';
import type { SessionDriver, SessionRecord } from './relief-session';

// Simulated ms a tile takes to build, on one worker (`buildDataTile` measured some 8 ms warm).
const BUILD_MS = 8;
const PIXEL_ERROR = 2;
const TRANSITION = 300;
// Bytes the tiles held and asked for may take, and the streamer holds: the frame's default.
const BUDGET = 128 * 1024 * 1024;

const built = new Map<number, DataTile>();
async function buildTile(key: number): Promise<DataTile> {
  const known = built.get(key);
  if (known) return known;
  const tile = await buildDataTile(demoReader(), SOURCE, key);
  built.set(key, tile);
  return tile;
}

/** What a frame drew, and what happened in it. */
export type DataFrameRecord = SessionRecord & {
  t: number;
  /** tiles come in this frame */
  arrived: number;
  /** triangles drawn */
  triangles: number;
  /** ms the frame took on the main thread (the choice, swaps, start heights) */
  ms: number;
  /** of which the swaps' start heights */
  startMs: number;
  /** draws blending from another tile */
  blending: number;
};

export type DataTileUnsettled = {
  key: number;
  depth: number;
  data: number;
  why: 'split' | 'own tile in';
};

export class DataTileHarness implements SessionDriver<DataFrameRecord> {
  readonly globe = earth();
  readonly camera = new PerspectiveCamera(FOV, WIDTH / HEIGHT, 1, REACH);
  readonly frame: DataTileFrame;
  readonly budget: number;
  /** each tile ever in, its bytes */
  readonly bytesOf = new Map<number, number>();
  private readonly jobs: {
    key: number;
    queued: number;
    done: (tile: DataTile) => void;
  }[] = [];
  private readonly deliveries: { at: number; deliver: () => void }[] = [];
  private builderFree = 0;
  private highest = 0;
  private arrivedNow = 0;
  private rebuiltNow = 0;
  private readonly everIn = new Set<number>();
  /** the last frame's draws */
  draws: DataTileDraw[] = [];
  now = 0;
  frames = 0;

  constructor(budget = BUDGET, transition = TRANSITION) {
    this.budget = budget;
    this.camera.updateProjectionMatrix();
    this.frame = new DataTileFrame(this.globe, {
      load: key =>
        new Promise<DataTile>(done => {
          this.jobs.push({ key, queued: this.now, done });
        }).then(tile => {
          this.highest = Math.max(this.highest, tile.max);
          this.arrivedNow++;
          if (this.everIn.has(key)) this.rebuiltNow++;
          this.everIn.add(key);
          this.bytesOf.set(key, dataTileBytes(tile));
          return tile;
        }),
      budget,
      pixelError: PIXEL_ERROR,
      transition,
    });
  }

  /** Tiles loading or waiting to. */
  get loading() {
    const { loading, queued } = this.frame.streamer.stats;
    return loading + queued + this.jobs.length + this.deliveries.length;
  }

  // The worker: builds started while it is free, each in at the first frame after it ends.
  private async build() {
    while (this.jobs.length > 0 && this.builderFree < this.now + FRAME_MS) {
      const job = this.jobs.shift()!;
      const start = Math.max(this.builderFree, job.queued);
      const tile = await buildTile(job.key);
      this.builderFree = start + BUILD_MS;
      this.deliveries.push({
        at: this.builderFree,
        deliver: () => job.done(tile),
      });
    }
  }

  /** One frame with the camera at `pose`. */
  async step(pose: Pose): Promise<DataFrameRecord> {
    this.frames++;
    this.now += FRAME_MS;
    const { globe, camera, now } = this;
    place(globe, camera, pose);
    this.arrivedNow = 0;
    this.rebuiltNow = 0;

    const due = this.deliveries.filter(d => d.at <= now);
    if (due.length > 0) {
      for (const d of due)
        this.deliveries.splice(this.deliveries.indexOf(d), 1);
      for (const d of due) d.deliver();
      await new Promise(resolve => setImmediate(resolve));
    }

    const altitude = globe.altitude(camera.position);
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(altitude, 0) + altitude * altitude) +
      Math.sqrt(2 * R * Math.max(this.highest, 0));
    const seen = Math.min(REACH, horizon);
    const view = new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const start = performance.now();
    const draws = this.frame.frame({
      now,
      globe,
      eye: camera.position,
      view,
      perUnit: pixelsPerUnit(camera, HEIGHT)(1),
      seen,
    });
    const chosenAt = performance.now();
    let blending = 0;
    for (const draw of draws)
      if (draw.from !== null && draw.blend < 1) {
        blending++;
        this.frame.startHeights(draw);
      }
    const end = performance.now();
    const ms = end - start;
    const startMs = end - chosenAt;
    this.draws = draws;
    await this.build();

    const drawn = new Map<number, number>();
    let triangles = 0;
    for (const draw of draws) {
      drawn.set(draw.key, draw.data);
      const tile = this.frame.streamer.get(draw.data);
      if (tile) triangles += tile.meshes[draw.mesh].triangles.length / 3;
    }
    const { samples, holes } = screenHoles(camera, globe, drawn, seen);
    return {
      frame: this.frames,
      t: now,
      drawn,
      samples,
      holes,
      arrived: this.arrivedNow,
      rebuilt: this.rebuiltNow,
      triangles,
      ms,
      startMs,
      blending,
    };
  }

  /** what it holds in: the tiles chosen, and those its swaps keep */
  held(): Iterable<number> {
    return this.frame.held;
  }

  /**
   * Holds `pose` until nothing is loading or swapping for `quietFrames` frames running, or
   * `maxMs` passed. Returns the frames held.
   */
  async settle(pose: Pose, maxMs = 30_000, quietFrames = 30) {
    const records: DataFrameRecord[] = [];
    const until = this.now + maxMs;
    let quiet = 0;
    while (this.now < until) {
      const record = await this.step(pose);
      records.push(record);
      quiet =
        this.loading === 0 && !this.frame.active && record.arrived === 0
          ? quiet + 1
          : 0;
      if (quiet >= quietFrames) return { settled: true, records };
    }
    return { settled: false, records };
  }

  /**
   * Of the tiles drawn in the camera's view, those not drawn as the choice has it: one the
   * choice splits, or one drawn from an ancestor's data while its own tile is in.
   */
  unsettled(): DataTileUnsettled[] {
    const chosen = this.frame.chosen;
    if (!chosen) return [];
    const view = this.inView();
    const found: DataTileUnsettled[] = [];
    for (const { key, data } of this.draws) {
      const tile =
        this.frame.streamer.get(key) ?? this.frame.streamer.get(data);
      if (!tile || !view(key, tile.min, tile.max)) continue;
      if (chosen.split.has(key))
        found.push({ key, depth: tileDepth(key), data, why: 'split' });
      else if (data !== key && this.frame.streamer.get(key))
        found.push({ key, depth: tileDepth(key), data, why: 'own tile in' });
    }
    return found;
  }

  /** The tiles drawn in the camera's view, each with the tile whose data it draws. */
  drawnInView(): Map<number, number> {
    const view = this.inView();
    const found = new Map<number, number>();
    for (const { key, data } of this.draws) {
      const tile =
        this.frame.streamer.get(key) ?? this.frame.streamer.get(data);
      if (tile && view(key, tile.min, tile.max)) found.set(key, data);
    }
    return found;
  }

  private inView() {
    const { camera, globe } = this;
    const frustum = new Frustum().setFromProjectionMatrix(
      new Matrix4().multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    const view: GeoTileView = {
      globe,
      eye: camera.position.clone(),
      eyeAt: globe.geographic(camera.position, { latitude: 0, longitude: 0 }),
      altitude: globe.altitude(camera.position),
      frustum,
      seen: REACH,
      level: 0,
      floor: 0,
    };
    const layout = geoTileLayout(view);
    return (key: number, min: number, max: number) =>
      layout.shows(key, min, max);
  }
}
