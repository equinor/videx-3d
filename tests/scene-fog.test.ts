import { Fog, Scene } from 'three';
import { SCENE_FOG_PRIORITY, SceneFog } from '../src/sdk/utils/scene-fog';

describe('SceneFog', () => {
  it('is the scene fog while claimed, and draws nothing while no claim wants fog', () => {
    const scene = new Scene();
    const sceneFog = SceneFog.of(scene);
    const claim = sceneFog.claim(SCENE_FOG_PRIORITY.void);
    expect(scene.fog).toBe(sceneFog.fog);
    expect(sceneFog.fog.near).toBeGreaterThan(1e19);
    expect(claim.shown).toBe(false);

    claim.set('#000000', 50000, 100000);
    expect(claim.shown).toBe(true);
    expect([sceneFog.fog.near, sceneFog.fog.far]).toEqual([50000, 100000]);

    claim.clear();
    expect(claim.shown).toBe(false);
    expect(sceneFog.fog.near).toBeGreaterThan(1e19);

    claim.release();
    expect(scene.fog).toBeNull();
  });

  it('draws the highest priority claim wanting fog, and the next once it lets go', () => {
    const scene = new Scene();
    const sceneFog = SceneFog.of(scene);
    const voidClaim = sceneFog.claim(SCENE_FOG_PRIORITY.void);
    const mediumClaim = sceneFog.claim(SCENE_FOG_PRIORITY.medium);
    voidClaim.set('#000000', 50000, 100000);
    mediumClaim.set('#ff0000', 0, 700);
    expect(mediumClaim.shown).toBe(true);
    expect(voidClaim.shown).toBe(false);
    expect(sceneFog.fog.far).toBe(700);
    expect(sceneFog.fog.color.getHexString()).toBe('ff0000');

    mediumClaim.clear();
    expect(voidClaim.shown).toBe(true);
    expect(sceneFog.fog.far).toBe(100000);

    mediumClaim.release();
    expect(scene.fog).toBe(sceneFog.fog);
    voidClaim.release();
    expect(scene.fog).toBeNull();
  });

  it('fades a claim into the one under it, never clearer than both', () => {
    const scene = new Scene();
    const sceneFog = SceneFog.of(scene);
    const { fog } = sceneFog;
    const rock = sceneFog.claim(SCENE_FOG_PRIORITY.medium);
    const water = sceneFog.claim(SCENE_FOG_PRIORITY.water);
    water.set('#0000ff', 0, 15);
    // Leaving the rock for the water: its fog, dense from the start, closes in as the rock's goes.
    let last = Infinity;
    for (const share of [1, 0.6, 0.3, 0.1, 0.01, 0]) {
      rock.set('#ff0000', 0, 700, share);
      expect(rock.shown).toBe(true);
      expect(fog.far).toBeLessThan(last);
      last = fog.far;
    }
    expect(fog.near).toBe(0);
    expect(fog.far).toBeCloseTo(15, 9);
    expect(fog.color.getHexString()).toBe('0000ff');
    // Without one under it, into clear view.
    water.clear();
    rock.set('#ff0000', 0, 700, 0.1);
    expect(fog.far).toBeCloseTo(7000, 6);
    expect(fog.color.getHexString()).toBe('ff0000');
    rock.set('#ff0000', 0, 700, 0);
    expect(fog.far).toBeGreaterThan(1e19);
    rock.release();
    water.release();
  });

  it('leaves a fog the host set on the scene alone', () => {
    const scene = new Scene();
    const hostFog = new Fog(0xffffff, 10, 20);
    scene.fog = hostFog;
    const claim = SceneFog.of(scene).claim(SCENE_FOG_PRIORITY.void);
    claim.set('#000000', 50000, 100000);
    expect(scene.fog).toBe(hostFog);
    expect(claim.shown).toBe(false);
    claim.release();
    expect(scene.fog).toBe(hostFog);
  });

  it('keeps the fog edges apart', () => {
    const scene = new Scene();
    const sceneFog = SceneFog.of(scene);
    const claim = sceneFog.claim(0);
    claim.set('#000000', 0, 0);
    expect(sceneFog.fog.far).toBeGreaterThan(sceneFog.fog.near);
    claim.set('#000000', 1e5, 1e5);
    expect(Math.fround(sceneFog.fog.far)).toBeGreaterThan(
      Math.fround(sceneFog.fog.near),
    );
    claim.release();
  });

  it('draws a near edge behind the camera as given, fogging what is at the camera', () => {
    const scene = new Scene();
    const sceneFog = SceneFog.of(scene);
    const claim = sceneFog.claim(0);
    claim.set('#000000', -100000, 100000);
    expect(sceneFog.fog.near).toBe(-100000);
    expect(sceneFog.fog.far).toBe(100000);
    claim.release();
  });
});
