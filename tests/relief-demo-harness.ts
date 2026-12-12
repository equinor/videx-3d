// The demo reliefs (`npm run generate-relief`) and the screen, globe and poses the data tiles'
// harness (data-tile-harness.ts) and their tests run on: the tiles' layers read for real, the
// camera placed over the Earth, and the screen sampled for holes.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PerspectiveCamera, Ray, Vector3 } from 'three';
import { reliefWindow } from '../src/sdk/data/relief/relief-window';
import type {
  ReliefData,
  ReliefMeta,
  ReliefWindow,
} from '../src/sdk/data/types/ReliefMeta';
import {
  ReliefReader,
  type ReliefLayersSource,
} from '../src/sdk/geometries/relief-tiles';
import { getProjectionDefFromUtmZone } from '../src/sdk/projection/crs';
import { Globe } from '../src/sdk/projection/globe';
import { geoTileKeyAt } from '../src/sdk/tiles/geo-tile-keys';
import { tileDepth, tileParent } from '../src/sdk/tiles/tile-keys';

const DATA = join(__dirname, '..', 'public', 'relief');
export const HAS_RELIEF_DATA = existsSync(join(DATA, 'relief-meta.json'));

// The screen and the reach the sessions run at: past the horizon from anywhere.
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
// Screen samples for holes: a grid this many across and down.
const SAMPLES_X = 32;
const SAMPLES_Y = 18;
// The deepest tile a sample is looked for under: finer than any drawn.
const SAMPLE_DEPTH = 20;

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

let reader: ReliefReader | null = null;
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
      let key = geoTileKeyAt(SAMPLE_DEPTH, longitude, latitude);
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
