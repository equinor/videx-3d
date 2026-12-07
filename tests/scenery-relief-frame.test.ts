// The relief's frame on the companion (sceneryReliefFrame): plain data in, instances out, its
// state kept between runs, over a MessageChannel as across a worker (inputs and outputs
// cloned and moved).

import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  sceneryReliefFrame,
  type ReliefFrameInput,
  type ReliefFrameOutput,
  type ReliefFrameTile,
} from '../src/components/Scenery/scenery-relief-frame';
import { Companion } from '../src/sdk/companion/companion';
import { getProjectionDefFromUtmZone } from '../src/sdk/projection/crs';
import { Globe } from '../src/sdk/projection/globe';
import { tileKey } from '../src/sdk/tiles/tile-keys';

const until = async (done: () => boolean) => {
  for (let t = 0; t < 200 && !done(); t++)
    await new Promise(resolve => setTimeout(resolve, 10));
};

const globe = new Globe();
globe.setDisc([-8000, -8000, 8000, 8000]);
globe.setFrame({
  projection: getProjectionDefFromUtmZone('31N'),
  origin: [434500, 6478000],
});

// Flat, settled tiles: drawn as they are, nothing finer wanted.
const flat = (slot: number): ReliefFrameTile => ({
  min: 0,
  max: 100,
  error: 0,
  leaf: true,
  edge: false,
  patchErrors: [0, 0],
  slot,
});
const roots = [tileKey(0, 0, 0), tileKey(0, 1, 0)];

// From 5 km over 58.5° N 6° E, looking down 45°.
function inputFor(over: Partial<ReliefFrameInput> = {}): ReliefFrameInput {
  const camera = new PerspectiveCamera(50, 1.5, 1, 1e9);
  const eye = globe.geodetic(58.5, 6, 5000, new Vector3());
  camera.position.copy(eye);
  globe.upAt(eye, camera.up);
  camera.lookAt(globe.geodetic(58.55, 6, 0, new Vector3()));
  camera.updateMatrixWorld();
  const view = new Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse,
  );
  return {
    now: 0,
    choose: true,
    tilesIn: [],
    tilesOut: [],
    keptDepth: 0,
    eye: eye.toArray(),
    altitude: 5000,
    y: 5000,
    direction: camera.getWorldDirection(new Vector3()).toArray(),
    height: 5000,
    margin: 0.1,
    level: 0,
    floor: 0,
    seen: 2e6,
    reach: 2e6,
    horizon: 3e6,
    wet: true,
    under: false,
    view: view.toArray(),
    reversedDepth: false,
    perUnit: {
      scale: 1000 / (2 * Math.tan((50 * Math.PI) / 360)),
      perspective: true,
    },
    pixelError: 2,
    cellPixels: 8,
    detail: 2,
    transition: 300,
    settleTimeout: 0,
    capacity: 900,
    overview: false,
    handover: 0.8,
    handed: [],
    pinned: [],
    seeThrough: null,
    hollow: null,
    manual: null,
    capture: false,
    ...over,
  };
}

describe('sceneryReliefFrame', () => {
  it('draws the tiles it is told are in, keeps them, and lets one told gone go', async () => {
    const companion = new Companion({ tasks: [sceneryReliefFrame] });
    let next = inputFor({
      globe: globe.state(),
      tilesIn: roots.map((key, slot) => [key, flat(slot)]),
    });
    const frame = companion.open(
      sceneryReliefFrame,
      { maxTiles: 64 },
      { build: () => next },
    );
    let out: ReliefFrameOutput | undefined;
    const run = async (input: ReliefFrameInput) => {
      next = input;
      frame.due();
      await until(() => !frame.busy);
      out = frame.take()?.output;
      return out!;
    };
    const first = await run(next);
    expect(frame.error).toBeNull();
    // Over the North Sea: the eastern root, drawn as it is, in slot 1 (the western, out of
    // view within reach, drawn too: `aside`).
    const at = Array.from(first.keys).indexOf(roots[1]);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(first.data[at]).toBe(roots[1]);
    expect(first.tiles.length).toBe(4 * first.count);
    expect(first.tiles[4 * at + 3]).toBe(1);
    expect(Array.from(first.keep)).toContain(roots[1]);
    // Told gone, a tile drawn is drawn no more; the globe kept from before.
    const second = await run(inputFor({ now: 1000, tilesOut: [roots[1]] }));
    expect(frame.error).toBeNull();
    expect(Array.from(second.data)).not.toContain(roots[1]);
    companion.dispose();
  });

  it('keeps its last choice when not asked to choose, the camera moved or not', async () => {
    const companion = new Companion({ tasks: [sceneryReliefFrame] });
    let next = inputFor({
      globe: globe.state(),
      tilesIn: roots.map((key, slot) => [key, flat(slot)]),
    });
    const frame = companion.open(
      sceneryReliefFrame,
      { maxTiles: 64 },
      { build: () => next },
    );
    frame.due();
    await until(() => !frame.busy);
    const chosen = Array.from(frame.take()!.output.keys);
    // Looking away from both roots, but not choosing: what was chosen stands.
    next = inputFor({ now: 100, choose: false, view: new Matrix4().toArray() });
    frame.due();
    await until(() => !frame.busy);
    expect(Array.from(frame.take()!.output.keys)).toEqual(chosen);
    companion.dispose();
  });
});
