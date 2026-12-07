// The relief stage's frame loop (SceneryStageReliefTiles) on a simulated clock, for contracts
// over time: the real choice, swaps and instances (`ReliefFrame`, as on the companion, its
// answer a frame later), the stage's gate (`ReliefChoiceGate`) and stale check
// (`reliefFrameStale`), the real `TileStreamer` within the stage's budget, and a pool of
// texture slots as the stage's (a tile in without one is not seen by the choice). The tiles
// are the demo reliefs' (`npm run generate-relief`), built for real once per test file, each
// taking BUILD_MS of simulated time on one worker. Without the overview (past the earth
// story's reach of 50 000 km, which the horizon never is), pins, ground handed out or hollow.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Frustum, Matrix4, PerspectiveCamera, Ray, Vector3 } from 'three';
import {
  ReliefFrame,
  reliefFrameStale,
  reliefFrameTile,
  type ReliefFrameInput,
  type ReliefFrameOutput,
  type ReliefFrameTile,
} from '../src/components/Scenery/scenery-relief-frame';
import { ReliefChoiceGate } from '../src/components/Scenery/scenery-relief-gate';
import { RELIEF_MAX_DEPTH } from '../src/components/Scenery/scenery-relief-choice';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefMeta,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildGeoReliefTile,
  geoReliefTileHeightAt,
  RELIEF_TILE_CELLS,
  ReliefReader,
  type ReliefLayersSource,
  type ReliefTile,
} from '../src/sdk/geometries/relief-tiles';
import { getProjectionDefFromUtmZone } from '../src/sdk/projection/crs';
import { Globe } from '../src/sdk/projection/globe';
import {
  geoTileLayout,
  type GeoTileView,
} from '../src/sdk/tiles/geo-tile-globe';
import { geoTileKeyAt } from '../src/sdk/tiles/geo-tile-keys';
import { tileDepth, tileParent } from '../src/sdk/tiles/tile-keys';
import { TileStreamer } from '../src/sdk/tiles/tile-streamer';
import { pixelsPerUnit } from '../src/sdk/utils/lod';

const DATA = join(__dirname, '..', 'public', 'relief');
export const HAS_RELIEF_DATA = existsSync(join(DATA, 'relief-meta.json'));

// As the earth story has them (ReliefTilesDebug, the stage's defaults).
const PIXEL_ERROR = 2;
const CELL_PIXELS = 8;
const DETAIL = 2;
const TRANSITION = 300;
const TILE_BYTES = (RELIEF_TILE_CELLS * DETAIL + 3) ** 2 * (4 + 4 + 1);
const SLOTS = Math.min(1024, Math.floor((64 * 1024 * 1024) / TILE_BYTES));
const STREAM_SHARE = 0.9;
const MAX_TILES = 2048;
export const REACH = 50_000_000;
export const WIDTH = 1860;
export const HEIGHT = 1008;
export const FOV = 60;
export const SOURCE: ReliefLayersSource = {
  layers: [
    { id: 'etopo-2022-world' },
    { id: 'etopo-2022-nordic', feather: 20000 },
    { id: 'etopo-2022-15s-sw-norway', feather: 3000 },
    { id: 'emodnet-2020-sw-norway', feather: 1500 },
    { id: 'emodnet-2020-volve', feather: 500 },
  ],
  base: -100,
};

export const FRAME_MS = 1000 / 60;
// Simulated ms a tile takes to build, on one worker; and the companion's runs: one choosing
// takes CHOOSE_MS (some 160 ms from a jump's input to its answer in the browser, 2026-12-04),
// any other is answered the frame after. Nothing is sent while a run is out.
const BUILD_MS = 15;
const CHOOSE_MS = 150;
// Screen samples for holes: a grid this many across and down.
const SAMPLES_X = 32;
const SAMPLES_Y = 18;

function loadReliefs(): ReliefData[] {
  const metas = JSON.parse(
    readFileSync(join(DATA, 'relief-meta.json'), 'utf8'),
  ) as Record<string, ReliefMeta>;
  return SOURCE.layers.map(({ id }) => {
    const bytes = readFileSync(join(DATA, `${id}.bin`));
    const values = new Float32Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    return { meta: metas[id], values };
  });
}

// Every tile built in the test file, once: a run's are built as its streamer asks for them.
let reader: ReliefReader | null = null;
const built = new Map<number, ReliefTile>();
/** The demo reliefs' reader, made once per test file. */
export function demoReader(): ReliefReader {
  if (!reader) {
    const reliefs = loadReliefs();
    reader = new ReliefReader(
      async (dataType: string, id: string, window?: ReliefWindow) => {
        const relief = reliefs.find(r => r.meta.id === id);
        if (!relief) return null;
        if (dataType === 'relief-meta') return relief.meta;
        return reliefWindow(relief, window!);
      },
    );
  }
  return reader;
}

async function buildTile(key: number): Promise<ReliefTile> {
  const known = built.get(key);
  if (known) return known;
  const tile = await buildGeoReliefTile(
    demoReader(),
    SOURCE,
    key,
    RELIEF_TILE_CELLS * DETAIL,
    false,
    DETAIL,
  );
  built.set(key, tile);
  return tile;
}

export function earth() {
  const globe = new Globe();
  globe.setDisc([-8000, -8000, 8000, 8000]);
  globe.setFrame({
    projection: getProjectionDefFromUtmZone('31N'),
    origin: [434500, 6478000],
  });
  return globe;
}

export type Pose = {
  lat: number;
  lon: number;
  altitude: number;
  /** where it looks, on the ground; straight down where absent */
  look?: [lat: number, lon: number];
};

const scratch = new Vector3();
export function place(globe: Globe, camera: PerspectiveCamera, pose: Pose) {
  globe.geodetic(pose.lat, pose.lon, pose.altitude, camera.position);
  if (pose.look) {
    globe.upAt(camera.position, camera.up);
    camera.lookAt(globe.geodetic(pose.look[0], pose.look[1], 0, scratch));
  } else {
    globe
      .geodetic(pose.lat + 0.01, pose.lon, pose.altitude, camera.up)
      .sub(camera.position)
      .normalize();
    camera.lookAt(globe.geodetic(pose.lat, pose.lon, 0, scratch));
  }
  camera.updateMatrixWorld();
}

/** What a frame drew, and what happened in it. */
export type FrameRecord = {
  frame: number;
  t: number;
  /** each instance's tile and the tile whose data it draws (after this frame's answer) */
  drawn: Map<number, number>;
  /** screen samples on the sea's sphere within sight, and those no drawn tile covers */
  samples: number;
  holes: number;
  /** tiles come in this frame */
  arrived: number;
  /** of those, tiles in once before and let go since: built again */
  rebuilt: number;
  /** sent to the frame (choosing or not), an answer applied, an answer dropped as stale */
  sent: boolean;
  chose: boolean;
  applied: boolean;
  stale: boolean;
};

/** A drawn tile in view breaking "drawn as chosen" once settled. */
export type Unsettled = {
  key: number;
  depth: number;
  data: number;
  why: 'split' | 'own tile in';
};

// Screen samples whose ray meets the sea's sphere within sight, and of those the ones no drawn
// tile's square holds.
export function screenHoles(
  camera: PerspectiveCamera,
  globe: Globe,
  drawn: { has(key: number): boolean },
  seen: number,
) {
  const ray = new Ray();
  const centre = globe.centre;
  const radius = globe.radius;
  const hit = new Vector3();
  const toCentre = new Vector3();
  let samples = 0;
  let holes = 0;
  for (let j = 0; j < SAMPLES_Y; j++) {
    for (let i = 0; i < SAMPLES_X; i++) {
      const ndc = new Vector3(
        ((i + 0.5) / SAMPLES_X) * 2 - 1,
        ((j + 0.5) / SAMPLES_Y) * 2 - 1,
        0.5,
      );
      ray.origin.copy(camera.position);
      ray.direction
        .copy(ndc.unproject(camera))
        .sub(camera.position)
        .normalize();
      // The nearer meeting with the sphere about `centre`.
      toCentre.copy(centre).sub(ray.origin);
      const along = toCentre.dot(ray.direction);
      const d2 = toCentre.lengthSq() - along * along;
      if (d2 > radius * radius) continue;
      const t = along - Math.sqrt(radius * radius - d2);
      if (t <= 0 || t > seen) continue;
      ray.at(t, hit);
      const { latitude, longitude } = globe.geographic(hit, {
        latitude: 0,
        longitude: 0,
      });
      samples++;
      let key = geoTileKeyAt(RELIEF_MAX_DEPTH, longitude, latitude);
      let covered = false;
      for (;;) {
        if (drawn.has(key)) {
          covered = true;
          break;
        }
        if (tileDepth(key) === 0) break;
        key = tileParent(key);
      }
      if (!covered) holes++;
    }
  }
  return { samples, holes };
}

export class ReliefFrameHarness {
  readonly globe = earth();
  readonly camera = new PerspectiveCamera(FOV, WIDTH / HEIGHT, 1, REACH);
  private readonly frame = new ReliefFrame({ maxTiles: MAX_TILES });
  private readonly gate = new ReliefChoiceGate();
  private readonly viewMatrix = new Matrix4();
  private readonly free: number[] = [];
  private readonly slotOf = new Map<number, number>();
  private readonly slotKeys = new Map<number, number>();
  private readonly pending = {
    in: new Map<number, ReliefFrameTile>(),
    out: new Set<number>(),
  };
  private readonly reached = { highest: 0 };
  private changes = 0;
  private readonly streamer: TileStreamer<ReliefTile>;
  private readonly jobs: {
    key: number;
    queued: number;
    done: (tile: ReliefTile) => void;
  }[] = [];
  private readonly deliveries: { at: number; deliver: () => void }[] = [];
  private builderFree = 0;
  private wantChoose = true;
  private stale = false;
  private changesAt = Infinity;
  private sentGlobe = false;
  private inFlight: { at: number; output: ReliefFrameOutput }[] = [];
  private arrivedNow = 0;
  private rebuiltNow = 0;
  private readonly everIn = new Set<number>();
  /** the last answer applied */
  shown: ReliefFrameOutput | null = null;
  now = 0;
  frames = 0;

  constructor() {
    for (let slot = SLOTS - 1; slot >= 0; slot--) this.free.push(slot);
    this.camera.updateProjectionMatrix();
    this.streamer = new TileStreamer<ReliefTile>(
      {
        load: key =>
          new Promise<ReliefTile>(done =>
            this.jobs.push({ key, queued: this.now, done }),
          ),
        bytes: tile =>
          tile.heights.byteLength +
          tile.normals.byteLength +
          tile.layers.byteLength,
      },
      {
        budget: Math.floor(SLOTS * STREAM_SHARE) * TILE_BYTES,
        onLoad: (key, tile) => {
          const slot = this.free.pop() ?? -1;
          this.slotOf.set(key, slot);
          if (slot >= 0) this.slotKeys.set(slot, key);
          this.pending.out.delete(key);
          this.pending.in.set(key, reliefFrameTile(tile, slot));
          this.reached.highest = Math.max(this.reached.highest, tile.max);
          this.changes++;
          this.arrivedNow++;
          if (this.everIn.has(key)) this.rebuiltNow++;
          this.everIn.add(key);
        },
        onEvict: key => {
          const slot = this.slotOf.get(key) ?? -1;
          if (this.slotKeys.get(slot) === key) this.slotKeys.delete(slot);
          if (slot >= 0) this.free.push(slot);
          this.slotOf.delete(key);
          this.pending.in.delete(key);
          this.pending.out.add(key);
          this.changes++;
        },
      },
    );
  }

  /** Tiles loading or waiting to; the slots taken. */
  get loading() {
    const { loading, queued } = this.streamer.stats;
    return loading + queued + this.jobs.length + this.deliveries.length;
  }
  /** the tiles the streamer may hold (the frame's capacity) */
  get capacity() {
    return Math.floor(SLOTS * STREAM_SHARE);
  }
  get slotsUsed() {
    return SLOTS - this.free.length;
  }
  isIn(key: number) {
    return (this.slotOf.get(key) ?? -1) >= 0;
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

  private heightAt(latitude: number, longitude: number): number | null {
    for (let depth = RELIEF_MAX_DEPTH; depth >= 0; depth--) {
      const tile = this.streamer.get(geoTileKeyAt(depth, longitude, latitude));
      if (tile) return geoReliefTileHeightAt(tile, longitude, latitude, true);
    }
    return null;
  }

  /** One frame with the camera at `pose`. */
  async step(pose: Pose): Promise<FrameRecord> {
    this.frames++;
    this.now += FRAME_MS;
    const { globe, camera, now } = this;
    place(globe, camera, pose);
    this.arrivedNow = 0;
    this.rebuiltNow = 0;

    // Tiles built by now come in (the streamer's handlers run on its promises).
    const due = this.deliveries.filter(d => d.at <= now);
    if (due.length > 0) {
      for (const d of due)
        this.deliveries.splice(this.deliveries.indexOf(d), 1);
      for (const d of due) d.deliver();
      await new Promise(resolve => setImmediate(resolve));
    }

    // The stage's frame loop.
    const altitude = globe.altitude(camera.position);
    const level = 0;
    const y = level + altitude;
    const eye = globe.geographic(camera.position, {
      latitude: 0,
      longitude: 0,
    });
    const groundHeight = this.heightAt(eye.latitude, eye.longitude);
    const ground = groundHeight === null ? null : level + groundHeight;
    const floor = 0;
    const R = globe.radius;
    const over = altitude - floor;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(over, 0) + over * over) +
      Math.sqrt(2 * R * Math.max(this.reached.highest - floor, 0));
    const seen = Math.min(REACH, horizon);
    if (this.gate.due('earth', [], camera, this.changes, now))
      this.wantChoose = true;
    const perUnit = pixelsPerUnit(camera, HEIGHT);
    const pending = this.pending;
    let sent = false;
    let chose = false;
    if (
      this.wantChoose ||
      this.stale ||
      pending.in.size > 0 ||
      pending.out.size > 0 ||
      now >= this.changesAt
    ) {
      if (this.wantChoose)
        this.gate.choose(
          'earth',
          [],
          camera,
          Math.abs(y - (ground ?? level)),
          this.changes,
          now,
          this.viewMatrix,
        );
    }
    if (
      !this.inFlight.some(run => run.at > now) &&
      (this.wantChoose ||
        this.stale ||
        pending.in.size > 0 ||
        pending.out.size > 0 ||
        now >= this.changesAt)
    ) {
      const input: ReliefFrameInput = {
        now,
        choose: this.wantChoose,
        tilesIn: [...pending.in],
        tilesOut: [...pending.out],
        keptDepth: this.streamer.keptDepth,
        globe: this.sentGlobe ? undefined : globe.state(),
        eye: [camera.position.x, camera.position.y, camera.position.z],
        altitude,
        y,
        direction: camera.getWorldDirection(new Vector3()).toArray() as [
          number,
          number,
          number,
        ],
        height: Math.abs(y - (ground ?? level)),
        margin: this.gate.margin,
        level,
        floor,
        seen,
        reach: REACH,
        horizon,
        wet: true,
        under: false,
        view: this.viewMatrix.toArray(),
        reversedDepth: false,
        perUnit: { scale: perUnit(1), perspective: true },
        pixelError: PIXEL_ERROR,
        cellPixels: CELL_PIXELS,
        detail: DETAIL,
        transition: TRANSITION,
        settleTimeout: 0,
        capacity: Math.floor(SLOTS * STREAM_SHARE),
        overview: false,
        handover: 0.8,
        handed: [],
        pinned: [],
        seeThrough: null,
        hollow: null,
        manual: null,
        capture: false,
      };
      pending.in.clear();
      pending.out.clear();
      this.sentGlobe = true;
      this.wantChoose = false;
      this.stale = false;
      sent = true;
      // As long as the run takes: one that chose CHOOSE_MS.
      const output = this.frame.frame(input);
      chose = output.chose;
      this.inFlight.push({
        at: now + (chose ? CHOOSE_MS : FRAME_MS) - 1e-6,
        output,
      });
    }

    // The companion's answer, as the stage takes it.
    let applied = false;
    let stale = false;
    while (this.inFlight.length > 0 && this.inFlight[0].at <= now) {
      const { output } = this.inFlight.shift()!;
      if (reliefFrameStale(output, this.slotKeys)) {
        this.stale = true;
        stale = true;
        continue;
      }
      this.shown = output;
      this.changesAt = output.changesAt;
      this.streamer.update(output.keep, output.wanted);
      applied = true;
    }
    await this.build();

    const drawn = new Map<number, number>();
    const out = this.shown;
    if (out)
      for (let i = 0; i < out.count; i++) drawn.set(out.keys[i], out.data[i]);
    const { samples, holes } = this.holes(drawn, seen);
    return {
      frame: this.frames,
      t: now,
      drawn,
      samples,
      holes,
      arrived: this.arrivedNow,
      rebuilt: this.rebuiltNow,
      sent,
      chose,
      applied,
      stale,
    };
  }

  private holes(drawn: Map<number, number>, seen: number) {
    return screenHoles(this.camera, this.globe, drawn, seen);
  }

  /** what it holds in: the last answer's keep */
  held(): Iterable<number> {
    return this.shown?.keep ?? [];
  }

  /**
   * Holds `pose` until nothing is loading or sent for `quietFrames` frames running, or
   * `maxMs` passed. Returns the frames held.
   */
  async settle(pose: Pose, maxMs = 30_000, quietFrames = 30) {
    const records: FrameRecord[] = [];
    const until = this.now + maxMs;
    let quiet = 0;
    while (this.now < until) {
      const record = await this.step(pose);
      records.push(record);
      quiet =
        !record.sent && this.inFlight.length === 0 && this.loading === 0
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
  unsettled(): Unsettled[] {
    const out = this.shown;
    if (!out) return [];
    const view = this.inView();
    const split = new Set(out.split);
    const found: Unsettled[] = [];
    for (let i = 0; i < out.count; i++) {
      const key = out.keys[i];
      const data = out.data[i];
      // In view as the choice judges it: by its own heights once in.
      const tile = this.streamer.get(key) ?? this.streamer.get(data);
      if (!tile || !view(key, tile.min, tile.max)) continue;
      if (split.has(key))
        found.push({ key, depth: tileDepth(key), data, why: 'split' });
      else if (data !== key && this.isIn(key))
        found.push({ key, depth: tileDepth(key), data, why: 'own tile in' });
    }
    return found;
  }

  /** The tiles drawn in the camera's view, each with the tile whose data it draws. */
  drawnInView(): Map<number, number> {
    const out = this.shown;
    const found = new Map<number, number>();
    if (!out) return found;
    const view = this.inView();
    for (let i = 0; i < out.count; i++) {
      const tile =
        this.streamer.get(out.keys[i]) ?? this.streamer.get(out.data[i]);
      if (tile && view(out.keys[i], tile.min, tile.max))
        found.set(out.keys[i], out.data[i]);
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
