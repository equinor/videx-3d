import {
  Box3,
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Scene,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  addInWater,
  type InWaterSea,
  inWaterShows,
  showInWater,
} from '../src/components/Scenery/scenery-in-water';
import { sceneWaterBody } from '../src/sdk/materials/water-body';

const RADIUS = 6371000;

// A sea at Y = 0 with no stage, or one that draws it within `stage` metres of the origin.
const sea = (stage = 0, globe = true): InWaterSea => ({
  heightOf: p => p.y,
  seaLevel: 0,
  globe: {
    enabled: globe,
    radius: RADIUS,
    upAt: (p, target) => target.set(p.x, p.y + RADIUS, p.z).normalize(),
  },
  stageDraws: (_, p) => Math.hypot(p.x, p.z) < stage,
});

const box = (x: number, bottom: number, top: number) =>
  new Box3(new Vector3(x - 5, bottom, -5), new Vector3(x + 5, top, 5));

const above = new Vector3(0, 100, 0);

describe('inWaterShows', () => {
  it.each([
    [
      'wholly under a sea drawn as a background',
      sea(),
      above,
      box(500, -80, -20),
      false,
    ],
    [
      'wholly under one a stage draws',
      sea(1000),
      above,
      box(500, -80, -20),
      true,
    ],
    [
      'wholly under, past the stage',
      sea(1000),
      above,
      box(2000, -80, -20),
      false,
    ],
    ['reaching out of the water', sea(), above, box(500, -80, 10), true],
    // 100 m up sees 36 km over the sea, and 10 m up 11 km more.
    [
      'reaching out of it, before the horizon',
      sea(),
      above,
      box(45000, -80, 10),
      true,
    ],
    [
      'reaching out of it, past the horizon',
      sea(),
      above,
      box(50000, -80, 10),
      false,
    ],
    [
      'past where the horizon would be, on a flat sea',
      sea(0, false),
      above,
      box(50000, -80, 10),
      true,
    ],
    [
      'seen from in the water',
      sea(),
      new Vector3(0, -10, 0),
      box(500, -80, -20),
      true,
    ],
    ['with nothing in it yet', sea(), above, new Box3(), true],
  ])('%s', (_, over, camera, object, shows) => {
    expect(inWaterShows(over, camera, object)).toBe(shows);
  });
});

describe('addInWater', () => {
  const submerged = () => {
    const mesh = new Mesh(
      new BoxGeometry(10, 10, 10),
      new MeshStandardMaterial(),
    );
    mesh.position.set(500, -50, 0);
    return mesh;
  };

  it('tints what is in it, and what comes in later', () => {
    const scene = new Scene();
    sceneWaterBody(scene).tintBy = 'depth';
    const group = new Group();
    const first = submerged();
    group.add(first);
    const held = addInWater(scene, group);
    const later = submerged();
    group.add(later);
    const tinted = (mesh: Mesh) =>
      (mesh.material as MeshStandardMaterial)
        .customProgramCacheKey()
        .includes('water');
    expect(tinted(first)).toBe(true);
    expect(tinted(later)).toBe(false);
    held.update();
    expect(tinted(later)).toBe(true);
  });

  it('is hidden under a sea without a stage, until let go of or no sea is drawn', () => {
    const scene = new Scene();
    const group = new Group();
    group.add(submerged());
    const held = addInWater(scene, group);
    showInWater(scene, sea(), above);
    expect(group.visible).toBe(false);
    showInWater(scene, null, above);
    expect(group.visible).toBe(true);
    showInWater(scene, sea(), above);
    held.release();
    expect(group.visible).toBe(true);
    showInWater(scene, sea(), above);
    expect(group.visible).toBe(true);
  });
});
