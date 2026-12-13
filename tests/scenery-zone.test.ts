import { describe, expect, it } from 'vitest';
import { Color, MathUtils, Vector3 } from 'three';
import {
  skyStarFrame,
  scenerySubsurfaceColors,
  scenerySubsurfaceLightPosition,
  skyMoonColor,
  skyMoonSize,
  skySpaceSun,
  skySunColor,
  skyThroughAir,
  skyTwilight,
  sceneryWaterDimming,
  sceneryLidOverCamera,
  sceneryZone,
  SceneryZoneLevels,
} from '../src/components/Scenery/scenery-model';
import type { Vec3 } from '../src/sdk/types/common';
import { directionFromCompass } from '../src/sdk/utils/vector-operations';

const sea: SceneryZoneLevels = {
  sea: true,
  seaLevel: 0,
  seaDepth: 100,
  seaWater: true,
  // As Scenery sets it: the ocean turns the abyss on at its seabed.
  void: true,
  voidLevel: -100,
  background: true,
};

describe('sceneryZone', () => {
  it('is air over the sea, water in it and the subsurface below its seabed', () => {
    expect(sceneryZone(500, sea)).toBe('air');
    expect(sceneryZone(-50, sea)).toBe('water');
    expect(sceneryZone(-150, sea)).toBe('subsurface');
  });

  it('is air down to the seabed where the sea is dry', () => {
    expect(sceneryZone(-50, { ...sea, seaWater: false })).toBe('air');
    expect(sceneryZone(-150, { ...sea, seaWater: false })).toBe('subsurface');
  });

  it('never puts the camera in the water with a cutaway', () => {
    const cut = { ...sea, cutaway: true };
    expect(sceneryZone(500, cut)).toBe('air');
    expect(sceneryZone(-50, cut)).toBe('air');
    expect(sceneryZone(-150, cut)).toBe('subsurface');
  });

  it('follows the void level without a sea', () => {
    const voidOnly = { ...sea, sea: false, voidLevel: 20 };
    expect(sceneryZone(30, voidOnly)).toBe('air');
    expect(sceneryZone(10, voidOnly)).toBe('subsurface');
    expect(sceneryZone(-1e6, { ...voidOnly, void: false })).toBe('air');
  });

  it("takes a stage's ground under the camera for the sea's", () => {
    // Inside a hill rising above the sea's seabed: in the ground.
    expect(sceneryZone(-60, { ...sea, seaGround: -20 })).toBe('subsurface');
    // In a valley sunk below it: in the water.
    expect(sceneryZone(-120, { ...sea, seaGround: -150 })).toBe('water');
    // Deep in a trench, far below the sea's depth: in the water, the subsurface under its floor.
    expect(sceneryZone(-280, { ...sea, seaGround: -300 })).toBe('water');
    expect(sceneryZone(-320, { ...sea, seaGround: -300 })).toBe('subsurface');
    expect(sceneryZone(-60, { ...sea, seaGround: null })).toBe('water');
    // Inside land above the sea: in the ground; over it, in the air.
    expect(sceneryZone(600, { ...sea, seaGround: 830 })).toBe('subsurface');
    expect(sceneryZone(900, { ...sea, seaGround: 830 })).toBe('air');
  });

  it('is all subsurface when the sky is not drawn', () => {
    expect(sceneryZone(500, { ...sea, background: false })).toBe('subsurface');
  });
});

describe('sceneryLidOverCamera', () => {
  it("is the ground over a camera in it — a stage's, else the sea's seabed — and null over it", () => {
    expect(sceneryLidOverCamera(-50, sea)).toBeNull();
    expect(sceneryLidOverCamera(-150, sea)).toBe(-100);
    // Inside a hill above the sea's seabed; in a trench below it, over its floor.
    expect(sceneryLidOverCamera(-60, { ...sea, seaGround: -20 })).toBe(-20);
    expect(sceneryLidOverCamera(-280, { ...sea, seaGround: -300 })).toBeNull();
    expect(sceneryLidOverCamera(-320, { ...sea, seaGround: -300 })).toBe(-300);
    // Inside land above the sea.
    expect(sceneryLidOverCamera(600, { ...sea, seaGround: 830 })).toBe(830);
  });

  it('is null without a sea: no lid', () => {
    expect(sceneryLidOverCamera(-1e6, { ...sea, sea: false })).toBeNull();
  });
});

describe('sceneryWaterDimming', () => {
  it('is 1 down to the water bake and dims as the sea dims its seabed', () => {
    expect(sceneryWaterDimming(0.5, 0.004)).toBe(1);
    expect(sceneryWaterDimming(101, 0.004)).toBeCloseTo(Math.exp(-100 * 0.002));
    expect(sceneryWaterDimming(101, 0)).toBe(1);
  });
});

describe('skyTwilight', () => {
  it('glows about sunrise and sunset only, most with the sun near the horizon', () => {
    expect(skyTwilight(35)).toBe(0);
    expect(skyTwilight(-25)).toBe(0);
    expect(skyTwilight(0)).toBe(1);
    expect(skyTwilight(-2)).toBe(1);
    expect(skyTwilight(-8)).toBeGreaterThan(0);
    expect(skyTwilight(-8)).toBeLessThan(1);
    expect(skyTwilight(6)).toBeGreaterThan(0);
    expect(skyTwilight(6)).toBeLessThan(skyTwilight(0));
  });
});

describe('skySunColor', () => {
  it('runs from red-orange on the horizon to near white high up, without a jump', () => {
    const low = skySunColor(-2);
    const high = skySunColor(40);
    expect(low.r / low.b).toBeGreaterThan(high.r / high.b);
    expect(high.equals(skySunColor(25))).toBe(true);
    const below = skySunColor(5.999);
    const above = skySunColor(6.001);
    expect(Math.abs(below.g - above.g)).toBeLessThan(1e-3);
  });
});

describe('skyThroughAir', () => {
  it('leaves all of it overhead, a quarter at 10°, 2% at 3°, reddening it the lower', () => {
    const overhead = skyThroughAir(90);
    expect([overhead.r, overhead.g, overhead.b]).toEqual([1, 1, 1]);
    const luminance = (c: Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    // About 0.3 magnitudes per air mass, as at sea level; a low sun's colour temperatures:
    // about 4000 K at 10°, 2000 K on the horizon.
    const ten = skyThroughAir(10);
    expect(luminance(ten)).toBeGreaterThan(0.2);
    expect(luminance(ten)).toBeLessThan(0.35);
    expect(ten.g / ten.r).toBeGreaterThan(0.75);
    expect(ten.b / ten.r).toBeGreaterThan(0.4);
    const three = skyThroughAir(3);
    expect(luminance(three)).toBeGreaterThan(0.01);
    expect(luminance(three)).toBeLessThan(0.04);
    const horizon = skyThroughAir(0);
    expect(horizon.g / horizon.r).toBeLessThan(0.3);
    expect(horizon.b / horizon.r).toBeLessThan(0.01);
    let last = -1;
    let worst = Infinity;
    for (let elevation = 0; elevation <= 85; elevation += 0.5) {
      const b = skyThroughAir(elevation).b;
      worst = Math.min(worst, b - last);
      last = b;
    }
    expect(worst).toBeGreaterThan(0);
  });
});

describe('skyMoonColor', () => {
  it('keeps the moon’s colour, dimmed as the screen shows the air’s dimming', () => {
    const color = new Color(0.55, 0.63, 0.74);
    const high = skyMoonColor(color, 90);
    expect(high.r).toBeCloseTo(color.r, 6);
    expect(high.b).toBeCloseTo(color.b, 6);
    const low = skyMoonColor(color, 3);
    expect(low.r / low.b).toBeCloseTo(color.r / color.b, 6);
    expect(low.g / low.b).toBeCloseTo(color.g / color.b, 6);
    // The cube root of 2%.
    expect(low.r / high.r).toBeCloseTo(0.27, 1);
  });
});

describe('skyMoonSize', () => {
  it('is the real moon’s angular radius at its mean, nearest and farthest', () => {
    expect(skyMoonSize(384400)).toBeCloseTo(0.259, 3);
    expect(skyMoonSize(356500)).toBeCloseTo(0.279, 3);
    expect(skyMoonSize(406700)).toBeCloseTo(0.245, 3);
  });
});

describe('skyStarFrame', () => {
  const apply = (rows: Vec3[], dir: Vec3) =>
    rows.map(r => r[0] * dir[0] + r[1] * dir[1] + r[2] * dir[2]);
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // A day's suns at 58° N, by azimuth and elevation.
  const suns: [number, number][] = [
    [90, 5],
    [135, 25],
    [180, 32],
    [225, 25],
    [270, 5],
    [0, -10],
  ];

  it('is a rotation', () => {
    for (const [az, el] of suns) {
      const rows = skyStarFrame(az, el, 58);
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++)
          expect(dot(rows[i], rows[j])).toBeCloseTo(i === j ? 1 : 0, 9);
      }
    }
  });

  it('keeps the sun on one meridian of the star sphere', () => {
    for (const [az, el] of suns) {
      const [x, y] = apply(
        skyStarFrame(az, el, 58),
        directionFromCompass(az, el),
      );
      expect(y).toBeCloseTo(0, 9);
      expect(x).toBeGreaterThanOrEqual(0);
    }
  });

  it('turns about the celestial pole, which stays put', () => {
    const pole = directionFromCompass(0, 58);
    for (const [az, el] of suns)
      expect(apply(skyStarFrame(az, el, 58), pole)[2]).toBeCloseTo(1, 9);
    // The zenith is a different place on the sphere morning and evening.
    const zenith: Vec3 = [0, 1, 0];
    const morning = apply(skyStarFrame(90, 5, 58), zenith);
    const evening = apply(skyStarFrame(270, 5, 58), zenith);
    expect(
      Math.hypot(morning[0] - evening[0], morning[1] - evening[1]),
    ).toBeGreaterThan(1);
  });
});

describe('scenerySubsurfaceLightPosition', () => {
  it('is fixed by default, whatever the sun does', () => {
    for (const [az, el] of [
      [90, 5],
      [200, 35],
      [0, -40],
    ])
      expect(scenerySubsurfaceLightPosition(az, el)).toEqual({
        azimuth: 200,
        elevation: 45,
      });
    expect(
      scenerySubsurfaceLightPosition(90, 5, { azimuth: 120, elevation: 70 }),
    ).toEqual({ azimuth: 120, elevation: 70 });
  });

  it('follows the sun’s bearing, its elevation held within the range', () => {
    const follow = { followSun: true };
    expect(scenerySubsurfaceLightPosition(135, 45, follow)).toEqual({
      azimuth: 135,
      elevation: 45,
    });
    // Below the horizon at night, and high at noon: held at 30 and 60.
    expect(scenerySubsurfaceLightPosition(0, -40, follow).elevation).toBe(30);
    expect(scenerySubsurfaceLightPosition(180, 75, follow).elevation).toBe(60);
    // A range given either way round.
    expect(
      scenerySubsurfaceLightPosition(180, 5, {
        ...follow,
        elevationRange: [50, 20],
      }).elevation,
    ).toBe(20);
  });
});

describe('skySpaceSun', () => {
  const up = new Vector3(0, 1, 0);
  // The sun at `elevation` degrees over the level under `up`, toward +X.
  const sunAt = (elevation: number) => {
    const e = MathUtils.degToRad(elevation);
    return new Vector3(Math.cos(e), Math.sin(e), 0);
  };
  const elevationOf = (v: Vector3) =>
    MathUtils.radToDeg(Math.asin(MathUtils.clamp(v.dot(up), -1, 1)));

  it('leaves the sun as it is while the night side is shown', () => {
    let worst = 0;
    for (let e = -90; e <= 90; e++) {
      const sun = sunAt(e);
      worst = Math.max(worst, skySpaceSun(sun, up, 0).distanceTo(sun));
    }
    expect(worst).toBeLessThan(1e-9);
  });

  it('hidden, raises it where it is low or down: never below some 17°, overhead opposite it', () => {
    let lowest = { elevation: 90, at: NaN };
    let moved = 0;
    for (let e = -90; e <= 90; e += 0.5) {
      const raised = skySpaceSun(sunAt(e), up, 1);
      const elevation = elevationOf(raised);
      if (elevation < lowest.elevation) lowest = { elevation, at: e };
      // From 30° up, as it is.
      if (e >= 30) moved = Math.max(moved, raised.distanceTo(sunAt(e)));
    }
    expect(
      lowest.elevation,
      `lowest at the sun's ${lowest.at}°`,
    ).toBeGreaterThan(17);
    expect(moved).toBeLessThan(1e-9);
    expect(elevationOf(skySpaceSun(sunAt(-90), up, 1))).toBeCloseTo(90, 6);
  });

  it('is a unit vector halfway hidden opposite the sun, where the mix passes through nothing', () => {
    const raised = skySpaceSun(sunAt(-90), up, 0.5);
    expect(raised.length()).toBeCloseTo(1, 9);
  });
});

describe('scenerySubsurfaceColors', () => {
  it('lights the panels below as those above unless told apart', () => {
    const colors = scenerySubsurfaceColors({ panels: { intensity: 2 } });
    expect(colors.below.equals(colors.above)).toBe(true);
    expect(colors.above.r).toBeCloseTo(2, 6);
    const apart = scenerySubsurfaceColors({
      panels: { intensity: 2, below: { intensity: 1 } },
    });
    expect(apart.below.r).toBeCloseTo(1, 6);
  });
});
