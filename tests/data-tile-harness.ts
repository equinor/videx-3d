// The data tiles prototype (documents/tiles-redesign.md) on a simulated clock, as
// relief-frame-harness has the stage's: the same session (relief-session), screen and globe.
// The frame (`DataTileFrame`, what to load) runs as on the companion, its answer taken the frame
// after it was sent, one run out at a time; the store (`TileStore`) and the camera's selection
// of it (`DataTileSelection`: what to load as the frame answers, and what is drawn, chosen from
// the tiles in) on the main thread, as DataTilesView runs them in the World's tiles' frame (the
// selection, then the store flushed), their time measured. The tiles are the demo reliefs' (`npm
// run generate-relief`), built for real by `buildDataTile` once per test file, each taking
// BUILD_MS of simulated time on one worker.

import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { ReliefChoiceGate } from '../src/components/Scenery/scenery-relief-gate';
import {
  buildDataTile,
  dataTileBytes,
  type DataTile,
} from '../src/sdk/geometries/data-tile';
import { geoReliefTileHeightAt } from '../src/sdk/geometries/relief-tiles';
import { DATA_TILE_TRANSITION } from '../src/sdk/tiles/data-tile-draws';
import {
  DataTileFrame,
  type DataTileFrameOutput,
} from '../src/sdk/tiles/data-tile-frame';
import {
  DATA_TILE_BASE_DEPTH,
  DataTileSelection,
} from '../src/sdk/tiles/data-tile-selection';
import { geoTileKeyAt } from '../src/sdk/tiles/geo-tile-keys';
import {
  geoTileLayout,
  type GeoTileView,
} from '../src/sdk/tiles/geo-tile-globe';
import { tileDepth, tileParent } from '../src/sdk/tiles/tile-keys';
import { TILE_BUDGET, TileStore } from '../src/sdk/tiles/tile-store';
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
const TRANSITION = DATA_TILE_TRANSITION;
// Chosen again halfway through the margin: the companion's answer comes a frame later.
const CHOOSE_AHEAD = Number(process.env.AHEAD ?? 0.5);
// Bytes the tiles held and asked for may take, their base level not counted: the World's
// budget, all of it the relief's.
const BUDGET = TILE_BUDGET;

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
  /** ms the frame took on the main thread (the answer taken, the input, what to draw, start heights, the store flushed) */
  ms: number;
  /** ms what to draw took to choose (`DataTileSelection.choose`), on the main thread */
  chooseMs: number;
  /** ms the frame's run took (on the companion), 0 where none was sent */
  companionMs: number;
  /** a run sent, an answer taken */
  sent: boolean;
  applied: boolean;
  /** draws blending from another tile */
  blending: number;
  /** the base level was all in: anything is drawn only then */
  baseReady: boolean;
  /** squares drawn from an ancestor while a tile between it and them is in: none, ever */
  coarser: string[];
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
  readonly store: TileStore<DataTile>;
  /** the companion's frame, run here */
  readonly frame: DataTileFrame;
  /** the camera's selection: what is loaded and drawn, on the main thread */
  readonly selection: DataTileSelection;
  /** bytes the tiles may hold, their base level not counted */
  readonly budget: number;
  /** each tile ever in, its bytes */
  readonly bytesOf = new Map<number, number>();
  /** every tile asked of the worker, in the order it was asked */
  readonly asked: number[] = [];
  /** the base level's tiles let go: none, ever */
  readonly baseEvicted: number[] = [];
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
  private inFlight: { at: number; output: DataTileFrameOutput } | null = null;
  private due = true;
  // What is loaded is chosen for (ReliefChoiceGate: a view wider than the camera's, chosen again
  // once it leaves it, or tiles came or went), and the eye then.
  private readonly gate = new ReliefChoiceGate(CHOOSE_AHEAD);
  private readonly chosenView = new Matrix4();
  private readonly chosenEye = new Vector3();
  private readonly cameraView = new Matrix4();
  private changes = 0;
  now = 0;
  frames = 0;

  constructor(budget = BUDGET, transition = TRANSITION) {
    this.budget = budget;
    this.camera.updateProjectionMatrix();
    this.frame = new DataTileFrame({ budget, pixelError: PIXEL_ERROR });
    this.store = new TileStore<DataTile>(
      {
        key: 'demo',
        load: key => {
          this.asked.push(key);
          return new Promise<DataTile>(done => {
            this.jobs.push({ key, queued: this.now, done });
          });
        },
        bytes: dataTileBytes,
        baseDepth: DATA_TILE_BASE_DEPTH,
        heightAt: (tile, longitude, latitude) =>
          geoReliefTileHeightAt(tile.relief, longitude, latitude, true),
      },
      { room: budget },
    );
    this.store.onChange((key, tile) => {
      this.changes++;
      if (!tile) {
        if (tileDepth(key) <= this.store.baseDepth) this.baseEvicted.push(key);
        return;
      }
      this.highest = Math.max(this.highest, tile.max);
      this.arrivedNow++;
      if (this.everIn.has(key)) this.rebuiltNow++;
      this.everIn.add(key);
      this.bytesOf.set(key, dataTileBytes(tile));
    });
    this.selection = new DataTileSelection(this.store, {
      pixelError: PIXEL_ERROR,
      transition,
    });
  }

  /** Tiles loading or waiting to. */
  get loading() {
    const { loading, queued } = this.store.streamer.stats;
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
    const { globe, camera, now, store, selection } = this;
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
    const perUnit = pixelsPerUnit(camera, HEIGHT)(1);
    const start = performance.now();
    let companionMs = 0;

    // The companion's answer: what to load.
    let applied = false;
    if (this.inFlight && this.inFlight.at <= now) {
      selection.take(this.inFlight.output);
      this.inFlight = null;
      applied = true;
    }
    // Chosen again once the camera left the view chosen for, or tiles came or went; a run then,
    // or with tiles to tell, for the view chosen for.
    if (this.gate.due('data', [], camera, this.changes, now)) {
      this.gate.choose(
        'data',
        [],
        camera,
        Math.max(altitude - this.groundUnder(), 1),
        this.changes,
        now,
        this.chosenView,
      );
      this.chosenEye.copy(camera.position);
      this.due = true;
    }
    let sent = false;
    if (!this.inFlight && (this.due || selection.pending)) {
      const input = selection.input({
        now,
        globe,
        eye: this.chosenEye,
        view: this.chosenView,
        reversedDepth: false,
        perUnit,
        seen,
      });
      this.due = false;
      sent = true;
      const ran = performance.now();
      const output = this.frame.frame(input);
      companionMs = performance.now() - ran;
      this.inFlight = { at: now + FRAME_MS - 1e-6, output };
    }

    // What is drawn, from the tiles in, once the base level is: as DataTilesView selects and
    // draws it.
    const baseReady = store.baseReady;
    let chooseMs = 0;
    let blending = 0;
    if (baseReady) {
      this.cameraView.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      const chose = performance.now();
      const draws = selection.choose({
        now,
        globe,
        eye: camera.position,
        view: this.cameraView,
        reversedDepth: false,
        perUnit,
        seen,
      });
      chooseMs = performance.now() - chose;
      for (const draw of draws)
        if (draw.from !== null && draw.blend < 1) {
          blending++;
          selection.startHeights(draw);
        }
    }
    // The World's tiles' frame ends with the stores flushed: what is held and wanted, merged.
    store.flush();
    const ms = performance.now() - start - companionMs;
    await this.build();

    const drawn = new Map<number, number>();
    let triangles = 0;
    const coarser: string[] = [];
    for (const draw of baseReady ? selection.draws : []) {
      drawn.set(draw.key, draw.data);
      const tile = store.get(draw.data);
      if (tile) triangles += tile.meshes[draw.mesh].triangles.length / 3;
      // A fill: no tile between its source and its square in.
      for (let at = draw.key; at !== draw.data; at = tileParent(at))
        if (store.get(at)) {
          coarser.push(
            `${draw.key}@${tileDepth(draw.key)} from ${tileDepth(draw.data)}, ${tileDepth(at)} in`,
          );
          break;
        }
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
      chooseMs,
      companionMs,
      sent,
      applied,
      blending,
      baseReady,
      coarser,
    };
  }

  // The highest the ground may be under the camera: the deepest tile in there's highest.
  private groundUnder(): number {
    const at = this.globe.geographic(this.camera.position, {
      latitude: 0,
      longitude: 0,
    });
    for (let depth = 20; depth >= 0; depth--) {
      const tile = this.store.get(
        geoTileKeyAt(depth, at.longitude, at.latitude),
      );
      if (tile) return Math.max(tile.max, 0);
    }
    return 0;
  }

  /** what it holds in: what the last answer holds, and what is drawn */
  held(): Iterable<number> {
    const held = new Set(this.selection.loading?.held ?? []);
    for (const draw of this.selection.draws) held.add(draw.data);
    return held;
  }

  /**
   * Holds `pose` until nothing is loading, sent or swapping for `quietFrames` frames running,
   * or `maxMs` passed. Returns the frames held.
   */
  async settle(pose: Pose, maxMs = 30_000, quietFrames = 30) {
    const records: DataFrameRecord[] = [];
    const until = this.now + maxMs;
    let quiet = 0;
    while (this.now < until) {
      const record = await this.step(pose);
      records.push(record);
      quiet =
        this.loading === 0 &&
        !record.sent &&
        !this.inFlight &&
        !this.selection.active &&
        !this.selection.pending &&
        record.arrived === 0
          ? quiet + 1
          : 0;
      if (quiet >= quietFrames) return { settled: true, records };
    }
    return { settled: false, records };
  }

  /**
   * Of the tiles drawn in the camera's view, those not drawn as what is loaded is chosen: one
   * that choice splits, or one drawn from an ancestor's data while its own tile is in.
   */
  unsettled(): DataTileUnsettled[] {
    const split = new Set(this.selection.loading?.split ?? []);
    const view = this.inView();
    const found: DataTileUnsettled[] = [];
    for (const { key, data } of this.selection.draws) {
      const tile = this.store.get(key) ?? this.store.get(data);
      if (!tile || !view(key, tile.min, tile.max)) continue;
      if (split.has(key))
        found.push({ key, depth: tileDepth(key), data, why: 'split' });
      else if (data !== key && this.store.get(key))
        found.push({ key, depth: tileDepth(key), data, why: 'own tile in' });
    }
    return found;
  }

  /** The tiles drawn in the camera's view, each with the tile whose data it draws. */
  drawnInView(): Map<number, number> {
    const view = this.inView();
    const found = new Map<number, number>();
    for (const { key, data } of this.selection.draws) {
      const tile = this.store.get(key) ?? this.store.get(data);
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
