import proj4 from 'proj4';
import { Matrix3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  earthFrame,
  groundLevelFrame,
  groundLevelFromWorld,
  groundLevelHold,
} from '../src/components/Scenery/scenery-ground';
import { conformalOffset } from '../src/sdk/projection/conformal-sphere';
import {
  getProjectionDefFromUtmZone,
  wgs84Def,
} from '../src/sdk/projection/crs';
import type { GeoFrame } from '../src/sdk/projection/geo-frame';
import { Globe } from '../src/sdk/projection/globe';

// The demo field's frame (UTM 31N), the stage's disc 8 km across about its origin.
const UTM31 = getProjectionDefFromUtmZone('31N');
const FRAME: GeoFrame = { projection: UTM31, origin: [434500, 6478000] };

const latLonAt = (x: number, z: number) => {
  const [lon, lat] = proj4(UTM31, wgs84Def, [
    FRAME.origin[0] + x,
    FRAME.origin[1] - z,
  ]);
  return { lat, lon };
};

// The map's texels across its side, as the scenery's fine level has.
const TEXELS = 512;

describe('SceneryGround: where a world point lies on its maps', () => {
  // ground-map.glsl's read, in 64-bit: from the Earth's centre, into the square.
  const across = (globe: Globe, fromWorld: Matrix3, p: Vector3) => {
    const q = p
      .clone()
      .sub(globe.discCentre)
      .addScaledVector(globe.up, globe.centreDepth);
    const v = q.applyMatrix3(fromWorld);
    return [v.x / v.z, v.y / v.z];
  };

  it('finds each point where the map drew its latitude and longitude, on the disc, past it and under the ground', () => {
    const globe = new Globe();
    globe.setDisc([-4000, -4000, 4000, 4000]);
    globe.setFrame(FRAME);
    globe.enabled = true;
    const origin = globe.conformalOrigin!;
    const toEarth = earthFrame(globe, new Matrix3());
    const toWorld = toEarth.clone().transpose();

    const middle = latLonAt(5000, -3000);
    const frame = groundLevelFrame(origin, middle.lat, middle.lon);
    const reach = 15000 / globe.radius;
    const fromWorld = groundLevelFromWorld(
      frame,
      reach,
      toWorld,
      new Matrix3(),
    );

    let worst = 0;
    let where = '';
    let worstTurn = 0;
    for (const [x, z, height] of [
      [0, 0, 0],
      [3000, -2500, 0],
      [5000, -3000, -80],
      [14000, 9000, 0],
      [-9000, -12000, -300],
    ]) {
      const { lat, lon } = latLonAt(x, z);
      const p = globe.geodetic(lat, lon, height, new Vector3());
      // Where the generator drew it (ground-terrain.glsl): its direction fixed on the Earth.
      const [offset, delta] = conformalOffset(origin, lat, lon);
      const chi = origin.sphere.chi0 + offset;
      const lambda = origin.longitude0 + delta;
      const d = new Vector3(
        Math.cos(chi) * Math.cos(lambda),
        Math.cos(chi) * Math.sin(lambda),
        Math.sin(chi),
      );
      const drawn = [
        d.dot(frame.east) / (d.dot(frame.centre) * reach),
        d.dot(frame.north) / (d.dot(frame.centre) * reach),
      ];
      const read = across(globe, fromWorld, p);
      const texels =
        Math.hypot(read[0] - drawn[0], read[1] - drawn[1]) * (TEXELS / 2);
      if (texels > worst) {
        worst = texels;
        where = `${x}, ${z}, ${height}`;
      }
      // The Earth's map, by direction.
      const q = p
        .clone()
        .sub(globe.discCentre)
        .addScaledVector(globe.up, globe.centreDepth)
        .applyMatrix3(toEarth)
        .normalize();
      worstTurn = Math.max(worstTurn, q.distanceTo(d));
    }
    expect(worst, `at ${where}`).toBeLessThan(0.01);
    expect(worstTurn).toBeLessThan(1e-9);
  });

  it('shows nothing of a map drawn anew about another place: it holds about the camera, not its middle', () => {
    const globe = new Globe();
    globe.setDisc([-4000, -4000, 4000, 4000]);
    globe.setFrame(FRAME);
    globe.enabled = true;
    const origin = globe.conformalOrigin!;
    const toWorld = earthFrame(globe, new Matrix3()).transpose();
    const reach = 15000;
    const move = 0.2;
    const smoothstep = (a: number, b: number, x: number) => {
      const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
      return t * t * (3 - 2 * t);
    };
    // Drawn about scene X, 0, the camera over `cameraX`: ground-map.glsl's weight at a point.
    const drawnAbout = (x: number, cameraX: number) => {
      const { lat, lon } = latLonAt(x, 0);
      const fromWorld = groundLevelFromWorld(
        groundLevelFrame(origin, lat, lon),
        reach / globe.radius,
        toWorld,
        new Matrix3(),
      );
      const over = latLonAt(cameraX, 0);
      const eye = globe
        .geodetic(over.lat, over.lon, 8000, new Vector3())
        .sub(globe.discCentre)
        .addScaledVector(globe.up, globe.centreDepth);
      const hold = groundLevelHold(fromWorld, eye, move, new Vector3());
      return (p: Vector3) => {
        const [u, v] = across(globe, fromWorld, p);
        const off = Math.max(Math.abs(u - hold.x), Math.abs(v - hold.y));
        const side = Math.max(Math.abs(u), Math.abs(v));
        return (
          (1 - smoothstep(0.85, 1, off * hold.z)) *
          (1 - smoothstep(0.97, 1, side))
        );
      };
    };
    // The camera as far off the map's middle as it goes: as drawn before, and drawn anew there.
    const cameraX = move * reach;
    const before = drawnAbout(0, cameraX);
    const after = drawnAbout(cameraX, cameraX);
    let worst = 0;
    let where = '';
    let shown = 0;
    for (let x = -18000; x <= 24000; x += 500)
      for (let z = -18000; z <= 18000; z += 500) {
        const { lat, lon } = latLonAt(x, z);
        const p = globe.geodetic(lat, lon, 0, new Vector3());
        const jump = Math.abs(before(p) - after(p));
        if (after(p) > 0.99) shown++;
        if (jump > worst) {
          worst = jump;
          where = `${x}, ${z}`;
        }
      }
    expect(worst, `at ${where}`).toBeLessThan(0.05);
    // And it does hold, some 10 km all round.
    expect(shown).toBeGreaterThan(1500);
  });
});
