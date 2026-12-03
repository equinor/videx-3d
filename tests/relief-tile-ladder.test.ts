// A probe, not a test: how the relief's tiles settle over the demo reliefs, frame by frame,
// with the real choice, streamer, swaps and tile builds, on a simulated clock. Off by
// default: `RELIEF_PROBE=1 npx vitest run tests/relief-tile-ladder.test.ts`. Needs the demo
// reliefs (`npm run generate-relief`); `RELIEF_PROBE_TRANSITION` sets the swaps' ms (300),
// `RELIEF_PROBE_DETAIL` the tiles' `detail` (2), `RELIEF_PROBE_SETTLE` a region's
// `settleTimeout` (0), and `RELIEF_PROBE_SWAPS=transitions` swaps tile by tile as before
// (`TileTransitions`) instead of a settled region at a time (`TileCommits`), and
// `RELIEF_PROBE_WORKERS` how many workers build tiles (1). It chooses as the stage does
// (`chooseReliefTiles`), within its budget.
//
// The worker is one thread: a tile builds when the worker is free, taking as long as its
// build takes here, plus a message's delay; it is in at the first frame after that. What
// the stage's frame loop does is done as it does it, without the overview past the reach,
// pins, the ground handed out and the hollow (none of which the poses here reach).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefMeta,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  buildGeoReliefTile,
  geoReliefTileHeightAt,
  RELIEF_PATCH_STEPS,
  RELIEF_TILE_CELLS,
  ReliefReader,
  type ReliefLayersSource,
  type ReliefTile,
} from '../src/sdk/geometries/relief-tiles';
import { getProjectionDefFromUtmZone } from '../src/sdk/projection/crs';
import { Globe } from '../src/sdk/projection/globe';
import {
  geoTileLayout,
  geoTileOffsets,
  geoTileWidth,
  type GeoTileView,
} from '../src/sdk/tiles/geo-tile-globe';
import {
  geoTileKeyAt,
  geoTileNeighbour,
  geoTileNeighbours,
  geoTileRegion,
} from '../src/sdk/tiles/geo-tile-keys';
import {
  chooseReliefTiles,
  RELIEF_MAX_DEPTH as MAX_DEPTH,
  RELIEF_OVERVIEW_CELL_PIXELS,
} from '../src/components/Scenery/scenery-relief-choice';
import {
  createReliefDisplay,
  reliefTileDisplay,
} from '../src/components/Scenery/scenery-relief-display';
import { tileDepth, tileParent } from '../src/sdk/tiles/tile-keys';
import { TileStreamer } from '../src/sdk/tiles/tile-streamer';
import { TileCommits } from '../src/sdk/tiles/tile-commits';
import {
  TileTransitions,
  type TileTransitionDraw,
} from '../src/sdk/tiles/tile-transitions';
import { setFrustumFromMatrix } from '../src/sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../src/sdk/utils/lod';

const RUN = !!process.env.RELIEF_PROBE;
const DATA = join(__dirname, '..', 'public', 'relief');
const HAS_DATA = existsSync(join(DATA, 'relief-meta.json'));

// As the stage and the stories have them (SceneryStageReliefTiles, GeoRelief, the decorator).
const PIXEL_ERROR = 2;
const CELL_PIXELS = 8;
const TRANSITION = Number(process.env.RELIEF_PROBE_TRANSITION ?? 300);
const DETAIL = Number(process.env.RELIEF_PROBE_DETAIL ?? 2);
const SETTLE = Number(process.env.RELIEF_PROBE_SETTLE ?? 0);
const BY_TILE = process.env.RELIEF_PROBE_SWAPS === 'transitions';
const WORKERS = Number(process.env.RELIEF_PROBE_WORKERS ?? 1);
const TILE_BYTES = (RELIEF_TILE_CELLS * DETAIL + 3) ** 2 * (4 + 4 + 1);
const SLOTS = Math.min(1024, Math.floor((64 * 1024 * 1024) / TILE_BYTES));
const STREAM_SHARE = 0.9;
// The most instances, as the stage's (`SCENERY_RELIEF_MAX_TILES`).
const MAX_TILES = 2048;
const REACH = 3_000_000;
const WIDTH = 1860;
const HEIGHT = 1008;
const FOV = 60;
const SOURCE: ReliefLayersSource = {
  layers: [
    { id: 'etopo-2022-world' },
    { id: 'etopo-2022-nordic', feather: 20000 },
    { id: 'etopo-2022-15s-sw-norway', feather: 3000 },
    { id: 'emodnet-2020-sw-norway', feather: 1500 },
    { id: 'emodnet-2020-volve', feather: 500 },
  ],
  base: -100,
};

// The simulated clock.
const FRAME_MS = 1000 / 60;
const MESSAGE_MS = 1;
// Frames held settled before a run ends, and the most frames a run takes.
const SETTLED_FRAMES = 20;
const MAX_FRAMES = 60 * 30;

// The coast measured: east–west transects across the Jæren coast, sea to the west.
const TRANSECT_LATS = Array.from({ length: 10 }, (_, k) => 58.62 + 0.02 * k);
const TRANSECT_WEST = 5.35;
const TRANSECT_EAST = 5.75;
const SAMPLE_STEP = 0.0004;
// The reference coast: tiles this deep, finer than any layer's data there.
const REFERENCE_DEPTH = 14;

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

function readerOf(reliefs: ReliefData[]) {
  return new ReliefReader(
    async (dataType: string, id: string, window?: ReliefWindow) => {
      const relief = reliefs.find(r => r.meta.id === id);
      if (!relief) return null;
      if (dataType === 'relief-meta') return relief.meta;
      return reliefWindow(relief, window!);
    },
  );
}

function earth() {
  const globe = new Globe();
  globe.setDisc([-8000, -8000, 8000, 8000]);
  globe.setFrame({
    projection: getProjectionDefFromUtmZone('31N'),
    origin: [434500, 6478000],
  });
  return globe;
}

type Pose = {
  lat: number;
  lon: number;
  altitude: number;
  /** where it looks, on the ground; straight down where absent */
  look?: [lat: number, lon: number];
};
type Keyframe = Pose & { t: number };
type Scenario = {
  name: string;
  keys: Keyframe[];
  /** ms from which the run is measured (before it, the camera gets there) */
  from: number;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
// Where heightAt is weighed against the ground drawn, across a tile (east, south): its
// middle and its quarters' (clear of the band its edges blend in).
const STAND_POINTS = [
  [0.5, 0.5],
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
] as const;
const standPoint = new Vector3();
function poseAt(keys: Keyframe[], t: number): Pose {
  if (t <= keys[0].t) return keys[0];
  for (let k = 1; k < keys.length; k++) {
    const a = keys[k - 1];
    const b = keys[k];
    if (t > b.t) continue;
    const s = (t - a.t) / (b.t - a.t);
    return {
      lat: lerp(a.lat, b.lat, s),
      lon: lerp(a.lon, b.lon, s),
      // Zooms go evenly in the log of the altitude, as a wheel does.
      altitude: Math.exp(lerp(Math.log(a.altitude), Math.log(b.altitude), s)),
      look:
        a.look && b.look
          ? [lerp(a.look[0], b.look[0], s), lerp(a.look[1], b.look[1], s)]
          : (b.look ?? a.look),
    };
  }
  return keys[keys.length - 1];
}

const scratch = new Vector3();
function place(globe: Globe, camera: PerspectiveCamera, pose: Pose) {
  globe.geodetic(pose.lat, pose.lon, pose.altitude, camera.position);
  if (pose.look) {
    globe.upAt(camera.position, camera.up);
    camera.lookAt(globe.geodetic(pose.look[0], pose.look[1], 0, scratch));
  } else {
    // Straight down, north up the screen.
    globe
      .geodetic(pose.lat + 0.01, pose.lon, pose.altitude, camera.up)
      .sub(camera.position)
      .normalize();
    camera.lookAt(globe.geodetic(pose.lat, pose.lon, 0, scratch));
  }
  camera.updateMatrixWorld();
}

// The coast's samples: per transect, its points west to east, and the tile over each at
// every depth (looked up per frame against the tiles drawn).
type Samples = {
  lon: Float64Array;
  lat: Float64Array;
  /** per sample, its tile at depth 0…MAX_DEPTH */
  keys: Float64Array;
  /** per sample, below the sea by the reference */
  reference: Uint8Array;
  /** metres a sample stands for, along its transect */
  metres: number;
};

async function makeSamples(reliefs: ReliefData[]): Promise<Samples> {
  const across = Math.round((TRANSECT_EAST - TRANSECT_WEST) / SAMPLE_STEP);
  const n = across * TRANSECT_LATS.length;
  const lon = new Float64Array(n);
  const lat = new Float64Array(n);
  const keys = new Float64Array(n * (MAX_DEPTH + 1));
  let k = 0;
  for (const latitude of TRANSECT_LATS) {
    for (let s = 0; s < across; s++, k++) {
      lon[k] = TRANSECT_WEST + (s + 0.5) * SAMPLE_STEP;
      lat[k] = latitude;
      for (let d = 0; d <= MAX_DEPTH; d++)
        keys[k * (MAX_DEPTH + 1) + d] = geoTileKeyAt(d, lon[k], lat[k]);
    }
  }
  // The reference, from its own reader: the run's starts cold.
  const reader = readerOf(reliefs);
  const tiles = new Map<number, ReliefTile>();
  const reference = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    const key = keys[s * (MAX_DEPTH + 1) + REFERENCE_DEPTH];
    let tile = tiles.get(key);
    if (!tile) {
      tile = await buildGeoReliefTile(reader, SOURCE, key);
      tiles.set(key, tile);
    }
    reference[s] = geoReliefTileHeightAt(tile, lon[s], lat[s]) < 0 ? 1 : 0;
  }
  const metres =
    SAMPLE_STEP * (Math.PI / 180) * 6.39e6 * Math.cos((58.7 * Math.PI) / 180);
  return { lon, lat, keys, reference, metres };
}

type Report = Record<string, number | string>;

async function run(
  scenario: Scenario,
  reliefs: ReliefData[],
  samples: Samples,
): Promise<{ report: Report; timeline: Report[] }> {
  const globe = earth();
  const camera = new PerspectiveCamera(FOV, WIDTH / HEIGHT, 1, REACH);
  const matrix = new Matrix4();
  const frustum = new Frustum();
  const layoutView: GeoTileView = {
    globe,
    eye: new Vector3(),
    eyeAt: { latitude: 0, longitude: 0 },
    altitude: 0,
    frustum,
    seen: 0,
    level: 0,
    floor: 0,
  };
  const layout = geoTileLayout(layoutView);
  const perUnit = pixelsPerUnit(camera, HEIGHT);

  // The worker: one thread, a queue of builds.
  type Job = { key: number; queued: number; done: (t: ReliefTile) => void };
  const jobs: Job[] = [];
  const out: { at: number; deliver: () => void }[] = [];
  // Each worker of the pool, its own reader (its own blocks and prepared layers), and when
  // it is free next.
  const workerFree = new Array<number>(WORKERS).fill(0);
  const readers = Array.from({ length: WORKERS }, () => readerOf(reliefs));
  let workerBusy = 0;
  let built = 0;
  const builtKeys = new Set<number>();
  let now = 0;

  const reached = { highest: 0 };
  const streamer = new TileStreamer<ReliefTile>(
    {
      load: key =>
        new Promise<ReliefTile>(done => jobs.push({ key, queued: now, done })),
      bytes: tile =>
        tile.heights.byteLength +
        tile.normals.byteLength +
        tile.layers.byteLength,
    },
    {
      budget: Math.floor(SLOTS * STREAM_SHARE) * TILE_BYTES,
      onLoad: (_, tile) => {
        reached.highest = Math.max(reached.highest, tile.max);
      },
    },
  );
  const transitions = new TileTransitions(TRANSITION, false);
  const commits = new TileCommits(TRANSITION, SETTLE);
  const swaps = BY_TILE ? transitions : commits;
  let split = new Set<number>();
  const isIn = (key: number) => streamer.get(key) !== undefined;
  // What is drawn of what is shown, as the stage draws it (one slot for every tile in).
  const display = createReliefDisplay();
  const instances = {
    tiles: new Float32Array(4 * MAX_TILES),
    chis: new Float32Array(3 * MAX_TILES),
    skirts: new Float32Array(MAX_TILES),
    froms: new Float32Array(4 * MAX_TILES),
    blends: new Float32Array(MAX_TILES),
    edges: new Float32Array(2 * MAX_TILES),
  };

  // What was drawn, per key, last frame: for what changed.
  let lastDrawn = new Map<number, TileTransitionDraw>();
  const lastKeyAt = new Float64Array(samples.lon.length).fill(-1);
  const lastSea = new Int8Array(samples.lon.length).fill(-1);
  const m = {
    framesMeasured: 0,
    newTiles: 0,
    blendStarts: 0,
    jumps: 0,
    framesWithChange: 0,
    lastChange: 0,
    coastFlipMetres: 0,
    framesWithCoastFlip: 0,
    lastCoastFlip: 0,
    swapsPerSample: new Uint16Array(samples.lon.length),
    flipsPerSample: new Uint16Array(samples.lon.length),
    // Of the tiles drawn, those drawn from a tile two or more levels coarser (a fill's
    // source): the worst frame's share and the mean over frames, and the most levels.
    coarseShareMax: 0,
    coarseShareSum: 0,
    coarseGapMax: 0,
    // The furthest step the budget took (`RELIEF_BUDGET_STEPS`; 0 as asked).
    budgetStepMax: 0,
    // The most tiles shown in a frame with their data not in: holes.
    missingMax: 0,
    // How far `heightAt` stood off the ground drawn: the worst before the camera stopped and
    // after (pixels and metres), frames with a point over a pixel and the last of them, and
    // in the last frame the share of points over a pixel and the worst.
    standMovingPx: 0,
    standMovingM: 0,
    standAfterPx: 0,
    standAfterM: 0,
    framesStandOff: 0,
    standShareMax: 0,
    lastStandOff: NaN,
    standFinalShare: 0,
    standFinalPx: 0,
    standFinalM: 0,
    // Frames that showed tiles more than a level apart beside one the choice did not tell, and
    // the most such touches in a frame.
    framesApart: 0,
    apartMax: 0,
    // Frames that changed what was shown after the view had first settled.
    changesAfterSettle: 0,
  };
  let firstSettled = NaN;
  // The near part of the view (tiles whose middle lies in the screen's lower half): when
  // the last of its tiles came in, against when the whole view settled.
  let nearReadyAt = NaN;
  let nearPendingBefore = -1;
  const nearPoint = new Vector3();
  const isNear = (key: number) => {
    const [west, north, span] = geoTileRegion(key);
    globe.geodetic(north - span / 2, west + span / 2, 0, nearPoint);
    nearPoint.project(camera);
    return nearPoint.z < 1 && nearPoint.y < 0;
  };
  const timeline: Report[] = [];
  const stop = scenario.keys[scenario.keys.length - 1].t;
  let settledSince = -1;
  let settledAt = NaN;
  let peakResident = 0;
  let finalDraw: TileTransitionDraw[] = [];

  for (let frame = 0; frame < MAX_FRAMES; frame++) {
    now = frame * FRAME_MS;
    // What the worker finished by now comes in.
    for (let k = out.length - 1; k >= 0; k--) {
      if (out[k].at <= now) {
        out[k].deliver();
        out.splice(k, 1);
      }
    }
    await new Promise(r => setImmediate(r));

    // The stage's frame: the camera, the choice, the swaps, the streamer.
    place(globe, camera, poseAt(scenario.keys, now));
    const eyeAt = globe.geographic(camera.position, {
      latitude: 0,
      longitude: 0,
    });
    const altitude = globe.altitude(camera.position);
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    setFrustumFromMatrix(frustum, matrix, camera);
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(altitude, 0) + altitude * altitude) +
      Math.sqrt(2 * R * Math.max(reached.highest, 0));
    layoutView.eye.copy(camera.position);
    layoutView.eyeAt = eyeAt;
    layoutView.altitude = altitude;
    layoutView.seen = Math.min(REACH, horizon);
    // The stage's own choice (`chooseReliefTiles`), with no overview past the reach, no pins,
    // no hollow and no ground handed out; within the same budget.
    const keep = new Set<number>(swaps.keep);
    for (const key of streamer.keys())
      if (tileDepth(key) <= streamer.keptDepth) keep.add(key);
    const choice = chooseReliefTiles({
      y: altitude,
      perUnit,
      seen: layoutView.seen,
      reach: REACH,
      horizon,
      level: 0,
      wet: true,
      under: false,
      pixelError: PIXEL_ERROR,
      cellPixels: CELL_PIXELS,
      detail: DETAIL,
      layout,
      neighbours: geoTileNeighbours,
      tile: key => streamer.get(key),
      resident: key => streamer.get(key),
      hidden: () => false,
      handed: [],
      pinned: [],
      overview: null,
      history: {
        split,
        overviewSplit: new Set(),
        overviewLowest: 0,
        overviewPixels: RELIEF_OVERVIEW_CELL_PIXELS,
      },
      budget: { capacity: Math.floor(SLOTS * STREAM_SHARE), keep },
    });
    const selection = choice.near;
    m.budgetStepMax = Math.max(m.budgetStepMax, choice.budget.step);
    split = selection.split;
    const fillSource = new Map<number, number>();
    for (const fill of selection.fills) fillSource.set(fill.key, fill.source);
    const draw = BY_TILE
      ? transitions.update(
          [...selection.draw.filter(isIn), ...fillSource.keys()],
          now,
          { isIn, proxy: key => fillSource.get(key) ?? null },
        )
      : commits.update(selection, now, {
          isIn,
          neighbours: geoTileNeighbours,
        });
    streamer.update(
      [
        ...selection.draw,
        ...selection.split,
        ...(choice.prefetching ? selection.prefetched : []),
        ...swaps.keep,
      ],
      choice.want,
    );
    reliefTileDisplay(
      {
        shown: draw,
        tile: key => streamer.get(key),
        slot: key => (isIn(key) ? 0 : -1),
        neighbour: geoTileNeighbour,
        place: (key, into, at, chiInto, chiAt) =>
          geoTileOffsets(globe, key, into, at, chiInto, chiAt),
        cellWidth: key => geoTileWidth(globe, key) / RELIEF_TILE_CELLS,
        maxTiles: MAX_TILES,
        perUnit: (key, tile) =>
          perUnit(layout.distance(key, tile.min, tile.max)),
        pixelError: PIXEL_ERROR,
      },
      instances,
      display,
    );
    m.missingMax = Math.max(m.missingMax, display.missing);

    // The workers build what they have time for in this frame, each one at a time, a job
    // to the first free.
    for (;;) {
      let w = 0;
      for (let i = 1; i < WORKERS; i++)
        if (workerFree[i] < workerFree[w]) w = i;
      if (jobs.length === 0 || workerFree[w] >= now + FRAME_MS) break;
      const job = jobs.shift()!;
      const start = Math.max(workerFree[w], job.queued);
      const t0 = performance.now();
      const tile = await buildGeoReliefTile(
        readers[w],
        SOURCE,
        job.key,
        RELIEF_TILE_CELLS * DETAIL,
        false,
        DETAIL,
      );
      const took = performance.now() - t0;
      workerBusy += took;
      built++;
      builtKeys.add(job.key);
      workerFree[w] = start + took + MESSAGE_MS;
      out.push({ at: workerFree[w], deliver: () => job.done(tile) });
    }

    peakResident = Math.max(peakResident, streamer.stats.resident);
    // What changed on screen.
    const measuring = now >= scenario.from;
    const drawn = new Map<number, TileTransitionDraw>();
    for (const entry of draw) drawn.set(entry.key, entry);
    let changed = false;
    for (const entry of draw) {
      const before = lastDrawn.get(entry.key);
      if (!before) {
        changed = true;
        if (measuring) m.newTiles++;
      }
      if (entry.from !== null && entry.blend < 1) {
        changed = true;
        if (!before || before.from === null || before.blend >= 1) {
          if (measuring) m.blendStarts++;
          // Its source was itself well short of its own look last frame: what it starts
          // from is not what was drawn, a jump.
          const source = lastDrawn.get(entry.from);
          if (
            measuring &&
            source &&
            source.from !== null &&
            source.blend < 0.95
          )
            m.jumps++;
        }
      }
    }
    if (draw.length !== lastDrawn.size) changed = true;
    if (measuring && changed) {
      m.framesWithChange++;
      m.lastChange = now;
      if (!Number.isNaN(firstSettled)) m.changesAfterSettle++;
    }
    if (measuring && draw.length > 0) {
      // By the data drawn over each tile, as the stage draws it.
      const depthOf = display.depth;
      for (const [key, depth] of depthOf)
        m.coarseGapMax = Math.max(m.coarseGapMax, tileDepth(key) - depth);
      const share = display.coarse / draw.length;
      m.coarseShareMax = Math.max(m.coarseShareMax, share);
      m.coarseShareSum += share;
      // Tiles shown more than a level apart (by the data drawn) beside a tile the choice did
      // not tell it leaves so (`unbalanced`): where seams can open.
      const told = new Set(selection.unbalanced);
      let apart = 0;
      for (const [key, depth] of depthOf) {
        for (const next of geoTileNeighbours(key)) {
          let cover = next;
          while (!depthOf.has(cover) && tileDepth(cover) > 0)
            cover = tileParent(cover);
          const theirs = depthOf.get(cover);
          if (theirs === undefined || theirs >= depth - 1 || told.has(cover))
            continue;
          apart++;
        }
      }
      if (apart > 0) m.framesApart++;
      m.apartMax = Math.max(m.apartMax, apart);
    }
    // The coast along the transects, as drawn (a blend as the shader mixes it).
    let flips = 0;
    let wrong = 0;
    let seen = 0;
    const heightOf = (key: number, s: number) => {
      const tile = streamer.get(key);
      return tile
        ? geoReliefTileHeightAt(tile, samples.lon[s], samples.lat[s])
        : NaN;
    };
    for (let s = 0; s < samples.lon.length; s++) {
      let entry: TileTransitionDraw | undefined;
      for (let d = MAX_DEPTH; d >= 0 && !entry; d--)
        entry = drawn.get(samples.keys[s * (MAX_DEPTH + 1) + d]);
      if (!entry) {
        lastKeyAt[s] = -1;
        lastSea[s] = -1;
        continue;
      }
      let height: number;
      if (entry.proxy !== undefined) height = heightOf(entry.proxy, s);
      else {
        height = heightOf(entry.key, s);
        if (entry.from !== null && entry.blend < 1)
          height = lerp(heightOf(entry.from, s), height, entry.blend);
      }
      if (!(height === height)) continue;
      const sea = height < 0 ? 1 : 0;
      const shownKey = entry.proxy ?? entry.key;
      seen++;
      if (sea !== samples.reference[s]) wrong++;
      if (measuring && lastKeyAt[s] >= 0 && lastKeyAt[s] !== shownKey)
        m.swapsPerSample[s]++;
      if (lastSea[s] >= 0 && lastSea[s] !== sea) {
        flips++;
        if (measuring) m.flipsPerSample[s]++;
      }
      lastKeyAt[s] = shownKey;
      lastSea[s] = sea;
    }
    if (measuring) {
      m.framesMeasured++;
      m.coastFlipMetres += flips * samples.metres;
      if (flips > 0) {
        m.framesWithCoastFlip++;
        m.lastCoastFlip = now;
      }
    }
    // How far `heightAt` (the hub's: the finest tile in, on its triangles) stands off the
    // ground drawn (a blend as the shader mixes it), at the middle of each tile drawn and of
    // its quarters, on screen: where a symbol or a tube on the relief floats or sinks.
    {
      let worst = 0;
      let worstM = 0;
      let off = 0;
      let points = 0;
      const shownAt = (key: number, lon: number, lat: number) => {
        const tile = streamer.get(key);
        return tile ? geoReliefTileHeightAt(tile, lon, lat, true) : NaN;
      };
      // Each point weighed once its tile drawn is found: the tiles drawn, and every tile in
      // finer than the one drawn over it (where `heightAt` answers from finer ground), in view.
      const weigh = (entry: TileTransitionDraw, key: number) => {
        const [west, north, span] = geoTileRegion(key);
        for (const [u, v] of STAND_POINTS) {
          const lon = west + u * span;
          const lat = north - v * span;
          let shown: number;
          if (entry.proxy !== undefined) shown = shownAt(entry.proxy, lon, lat);
          else {
            shown = shownAt(entry.key, lon, lat);
            if (entry.from !== null && entry.blend < 1)
              shown = lerp(shownAt(entry.from, lon, lat), shown, entry.blend);
          }
          let finest = NaN;
          for (let d = MAX_DEPTH; d >= 0 && !(finest === finest); d--) {
            const tile = streamer.get(geoTileKeyAt(d, lon, lat));
            if (tile) finest = geoReliefTileHeightAt(tile, lon, lat, true);
          }
          if (!(shown === shown) || !(finest === finest)) continue;
          globe.geodetic(lat, lon, shown, standPoint);
          if (!frustum.containsPoint(standPoint)) continue;
          const metres = Math.abs(finest - shown);
          const px = metres * perUnit(camera.position.distanceTo(standPoint));
          points++;
          if (px > 1) off++;
          if (px > worst) {
            worst = px;
            worstM = metres;
          }
        }
      };
      for (const entry of draw) weigh(entry, entry.key);
      for (const key of streamer.keys()) {
        if (drawn.has(key)) continue;
        for (let at = key; tileDepth(at) > 0; ) {
          at = tileParent(at);
          const entry = drawn.get(at);
          if (entry) {
            weigh(entry, key);
            break;
          }
        }
      }
      const after = now >= stop;
      if (measuring) {
        if (after ? worst > m.standAfterPx : worst > m.standMovingPx) {
          if (after) {
            m.standAfterPx = worst;
            m.standAfterM = worstM;
          } else {
            m.standMovingPx = worst;
            m.standMovingM = worstM;
          }
        }
        if (points > 0)
          m.standShareMax = Math.max(m.standShareMax, off / points);
        if (off > 0) {
          m.framesStandOff++;
          m.lastStandOff = now;
        }
      }
      m.standFinalShare = points ? off / points : 0;
      m.standFinalPx = worst;
      m.standFinalM = worstM;
    }
    lastDrawn = drawn;

    let deepest = 0;
    for (const entry of draw) deepest = Math.max(deepest, tileDepth(entry.key));
    const wanted = selection.want.filter(w => w.priority >= 0).length;
    if (frame % 6 === 0)
      timeline.push({
        ms: Math.round(now),
        altitude: Math.round(altitude),
        drawn: draw.length,
        fills: selection.fills.length,
        deepest,
        wanted,
        queued: jobs.length + streamer.stats.queued,
        built,
        coastSeenKm: +((seen * samples.metres) / 1000).toFixed(1),
        coastWrongM: Math.round(wrong * samples.metres),
        coastFlipM: Math.round(flips * samples.metres),
      });

    // Settled: the camera still, nothing the view wants (prefetches aside), nothing
    // loading for it, no swap under way.
    const settled =
      now >= stop &&
      wanted === 0 &&
      !swaps.active &&
      out.length === 0 &&
      !changed;
    if (process.env.RELIEF_PROBE_DEBUG && frame % 60 === 59)
      console.log(
        JSON.stringify({
          frame,
          draw: selection.draw.length,
          fills: selection.fills.length,
          wantByPriority: selection.want.reduce<Record<string, number>>(
            (counts, w) => {
              const k = w.priority < 0 ? '<0' : w.priority === 0 ? '0' : '>0';
              counts[k] = (counts[k] ?? 0) + 1;
              return counts;
            },
            {},
          ),
          fillInStreamer: selection.fills.filter(f => isIn(f.key)).length,
          shown: draw.length,
          jobs: jobs.length,
          queued: streamer.stats.queued,
          loading: streamer.stats.loading,
        }),
      );
    // A run ends once what was fetched ahead is in too, and anything it changed has settled.
    const idle =
      jobs.length === 0 &&
      out.length === 0 &&
      streamer.stats.queued === 0 &&
      streamer.stats.loading === 0;
    if (settled && Number.isNaN(firstSettled)) firstSettled = now;
    if (Number.isNaN(firstSettled)) {
      let nearPending = 0;
      for (const { key, priority } of selection.want)
        if (priority >= 0 && isNear(key)) nearPending++;
      if (nearPending === 0 && nearPendingBefore !== 0) nearReadyAt = now;
      nearPendingBefore = nearPending;
    }
    if (settled) {
      if (settledSince < 0) {
        settledSince = frame;
        settledAt = now;
      }
      if (idle && frame - settledSince >= SETTLED_FRAMES) {
        finalDraw = draw;
        break;
      }
    } else {
      settledSince = -1;
      settledAt = NaN;
    }
    finalDraw = draw;
  }

  // Of the tiles built, those the settled view draws, and those on the way to them.
  const finalKeys = new Set(finalDraw.map(entry => entry.key));
  const ancestors = new Set<number>();
  for (const key of finalKeys)
    for (let at = key; tileDepth(at) > 0; ) {
      at = tileParent(at);
      ancestors.add(at);
    }
  let ladder = 0;
  for (const key of builtKeys) if (ancestors.has(key)) ladder++;
  let finalWrong = 0;
  let finalSeen = 0;
  for (let s = 0; s < samples.lon.length; s++) {
    if (lastSea[s] < 0) continue;
    finalSeen++;
    if (lastSea[s] !== samples.reference[s]) finalWrong++;
  }
  const perSample = (counts: Uint16Array) => {
    const seen = Array.from(counts).filter((_, s) => lastSea[s] >= 0);
    seen.sort((a, b) => a - b);
    return seen.length
      ? `${seen[Math.floor(seen.length / 2)]} / ${seen[Math.floor(seen.length * 0.95)]} / ${seen[seen.length - 1]}`
      : '-';
  };
  const depths = new Map<number, number>();
  for (const key of finalKeys)
    depths.set(tileDepth(key), (depths.get(tileDepth(key)) ?? 0) + 1);
  const coastDepths = new Set<number>();
  for (let s = 0; s < samples.lon.length; s++) {
    for (let d = MAX_DEPTH; d >= 0; d--) {
      if (finalKeys.has(samples.keys[s * (MAX_DEPTH + 1) + d])) {
        coastDepths.add(d);
        break;
      }
    }
  }
  const leaves = [...finalKeys].filter(key => streamer.get(key)?.leaf).length;
  // The most error a tile drawn as its own shows from the final pose, and the leaves over the
  // limit (never split by their error until 2026-12-02).
  let worstShown = 0;
  let leavesOver = 0;
  // The patch each tile is drawn with (`reliefTilePatch`), as the display last chose: tiles per
  // patch, and the triangles of their grids, as all drawn full and as chosen.
  const patches = display.patchCount;
  const fullTriangles =
    patches.reduce((a, b) => a + b, 0) * 2 * RELIEF_TILE_CELLS ** 2;
  const patchTriangles = patches.reduce(
    (sum, n, p) =>
      sum + n * 2 * (RELIEF_TILE_CELLS / RELIEF_PATCH_STEPS[p]) ** 2,
    0,
  );
  for (const entry of finalDraw) {
    const tile =
      entry.proxy === undefined ? streamer.get(entry.key) : undefined;
    if (!tile) continue;
    const shown =
      tile.error * perUnit(layout.distance(entry.key, tile.min, tile.max));
    worstShown = Math.max(worstShown, shown);
    if (tile.leaf && shown > PIXEL_ERROR) leavesOver++;
  }
  return {
    report: {
      scenario: scenario.name,
      settled: Number.isNaN(settledAt) ? 'never' : Math.round(settledAt),
      settledAfterStop: Number.isNaN(settledAt)
        ? 'never'
        : Math.round(settledAt - stop),
      lastVisibleChange: Math.round(m.lastChange - stop),
      lastCoastFlip: m.lastCoastFlip ? Math.round(m.lastCoastFlip - stop) : '-',
      built,
      workerMs: Math.round(workerBusy),
      peakResident: `${peakResident} of ${SLOTS}`,
      drawnFinal: finalKeys.size,
      leavesFinal: leaves,
      worstErrorPx: +worstShown.toFixed(1),
      leavesOverLimit: leavesOver,
      patchesFinal: `32:${patches[0]} 16:${patches[1]} 8:${patches[2]}`,
      patchTrianglesFinal: `${fullTriangles} -> ${patchTriangles}`,
      depthsFinal: [...depths]
        .sort((a, b) => a[0] - b[0])
        .map(([d, c]) => `${d}:${c}`)
        .join(' '),
      coastDepths: [...coastDepths].sort((a, b) => a - b).join(','),
      ladderBuilt: ladder,
      otherBuilt: built - ladder - finalKeys.size,
      framesWithChange: m.framesWithChange,
      newTiles: m.newTiles,
      blendStarts: m.blendStarts,
      jumps: m.jumps,
      changesAfterSettle: m.changesAfterSettle,
      nearReadyAfterStop: Number.isNaN(nearReadyAt)
        ? '-'
        : Math.round(nearReadyAt - stop),
      firstSettledAfterStop: Number.isNaN(firstSettled)
        ? 'never'
        : Math.round(firstSettled - stop),
      coarseShareMax: +m.coarseShareMax.toFixed(2),
      coarseShareMean: +(
        m.coarseShareSum / Math.max(m.framesMeasured, 1)
      ).toFixed(3),
      coarseGapMax: m.coarseGapMax,
      budgetStepMax: m.budgetStepMax,
      missingMax: m.missingMax,
      standOffMoving: `${m.standMovingPx.toFixed(1)} px (${m.standMovingM.toFixed(1)} m)`,
      standOffAfterStop: `${m.standAfterPx.toFixed(1)} px (${m.standAfterM.toFixed(1)} m)`,
      framesStandOff: m.framesStandOff,
      standOffShareMax: `${(100 * m.standShareMax).toFixed(1)} %`,
      lastStandOffAfterStop: Number.isNaN(m.lastStandOff)
        ? '-'
        : Math.round(m.lastStandOff - stop),
      standOffFinal: `${(100 * m.standFinalShare).toFixed(1)} % over 1 px, worst ${m.standFinalPx.toFixed(1)} px (${m.standFinalM.toFixed(1)} m)`,
      framesApart: m.framesApart,
      apartMax: m.apartMax,
      swapsPerSample: perSample(m.swapsPerSample),
      coastFlipsPerSample: perSample(m.flipsPerSample),
      framesWithCoastFlip: m.framesWithCoastFlip,
      coastTravelKm: +(m.coastFlipMetres / 1000).toFixed(1),
      coastSeenKm: +((finalSeen * samples.metres) / 1000).toFixed(1),
      coastWrongFinalM: Math.round(finalWrong * samples.metres),
    },
    timeline,
  };
}

// Over the Jæren coast (58.71°N 5.53°E).
const AT: [number, number] = [58.71, 5.53];
const SCENARIOS: Scenario[] = [
  {
    // From 300 km straight down to 8 km over two seconds, as a wheel zooms.
    name: 'zoom-in',
    keys: [
      { t: 0, lat: AT[0], lon: AT[1], altitude: 300_000 },
      { t: 2000, lat: AT[0], lon: AT[1], altitude: 8_000 },
    ],
    from: 0,
  },
  {
    // From nothing, 2.5 km over the sea west of the coast, looking at it.
    name: 'cold-oblique',
    keys: [{ t: 0, lat: AT[0], lon: 5.38, altitude: 2_500, look: AT }],
    from: 0,
  },
  {
    // Settled at 8 km, then out to 120 km over a second.
    name: 'zoom-out',
    keys: [
      { t: 0, lat: AT[0], lon: AT[1], altitude: 8_000 },
      { t: 6000, lat: AT[0], lon: AT[1], altitude: 8_000 },
      { t: 7000, lat: AT[0], lon: AT[1], altitude: 120_000 },
    ],
    from: 6000,
  },
  {
    // From nothing, 1.5 km over Lysefjorden, looking east along its walls (600 m cliffs).
    name: 'cold-lysefjord',
    keys: [
      { t: 0, lat: 58.99, lon: 6.12, altitude: 1_500, look: [58.985, 6.2] },
    ],
    from: 0,
  },
];

describe.skipIf(!RUN || !HAS_DATA)('relief tile ladder (probe)', () => {
  it('settles the demo reliefs over the Jæren coast', async () => {
    const reliefs = loadReliefs();
    const samples = await makeSamples(reliefs);
    const only = process.env.RELIEF_PROBE_SCENARIO;
    const reports: Report[] = [];
    for (const scenario of SCENARIOS) {
      if (only && scenario.name !== only) continue;
      const { report, timeline } = await run(scenario, reliefs, samples);
      reports.push(report);
      console.log(
        `\n${scenario.name} (transition ${TRANSITION} ms, detail ${DETAIL}, ${BY_TILE ? 'tile by tile' : `settled regions, timeout ${SETTLE} ms`})`,
      );
      console.table(timeline);
    }
    for (const report of reports) console.log(report);
    expect(reports.length).toBeGreaterThan(0);
  }, 900_000);
});
