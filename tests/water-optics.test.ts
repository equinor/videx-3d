import { describe, expect, it } from 'vitest';
import { Color } from 'three';
import {
  DEFAULT_WATER_OPTICS,
  WATER_FADE,
  WATER_OPACITY_DEPTH,
  waterColorOf,
  waterDeepColorInto,
  waterExtinctionOf,
  waterLightFallOf,
  waterOpticsOf,
  waterTransmittance,
} from '../src/sdk/weather/water-optics';
import type { Vec3 } from '../src/sdk/types/common';

const COLOR = DEFAULT_WATER_OPTICS.color;
// A slider's range, murky to as clear as water gets, and beyond.
const CLARITIES = [1, 5, 15, 40, 100, 300, 750];

const mean = (v: Vec3) => (v[0] + v[1] + v[2]) / 3;

describe('water optics', () => {
  it('shows nothing from the clarity on, and turns what it shows green, at any clarity', () => {
    for (const clarity of CLARITIES) {
      const extinction = waterExtinctionOf({ color: COLOR, clarity });
      const at = (share: number) =>
        waterTransmittance(extinction, share * clarity);
      expect(at(0)).toEqual([1, 1, 1]);
      expect(Math.max(...at(1))).toBeLessThan(1e-9);
      expect(at(4)).toEqual([0, 0, 0]);
      const half = at(0.5);
      expect(half[0]).toBeLessThan(half[2]);
      expect(half[2]).toBeLessThan(half[1]);
      expect(half[1]).toBeGreaterThan(0.1);
    }
  });

  it('scales with the clarity alone: no value on a slider where the water turns into another', () => {
    const at = (clarity: number) =>
      waterExtinctionOf({ color: COLOR, clarity }).map(e => e * clarity);
    let worst = 0;
    for (const clarity of CLARITIES)
      at(clarity).forEach((e, i) => {
        worst = Math.max(worst, Math.abs(e - at(1)[i]));
      });
    expect(worst).toBeLessThan(1e-9);
    // Its colour is its own: another tint sees as far.
    expect(waterExtinctionOf({ color: '#a03010', clarity: 15 })).toEqual(
      waterExtinctionOf({ color: COLOR, clarity: 15 }),
    );
  });

  it('takes what is left out from the default, or the deprecated deep colour and fog density', () => {
    expect(waterOpticsOf()).toEqual(DEFAULT_WATER_OPTICS);
    expect(waterOpticsOf({ clarity: 750 })).toEqual({
      color: COLOR,
      clarity: 750,
    });
    const legacy = waterOpticsOf(undefined, {
      deepColor: '#102030',
      bodyFogDensity: 0.004,
    });
    expect(legacy.color).toBe('#102030');
    expect(legacy.clarity).toBeCloseTo(WATER_FADE / 0.004, 9);
    // Its own wins over both.
    expect(
      waterOpticsOf({ clarity: 30 }, { bodyFogDensity: 0.004 }).clarity,
    ).toBe(30);
  });

  it('takes a deprecated waterOpacity as the clarity that hides that share over 10 m', () => {
    const optics = waterOpticsOf(undefined, { waterOpacity: 0.7 });
    const shown = Math.exp(-waterExtinctionOf(optics)[1] * WATER_OPACITY_DEPTH);
    expect(shown).toBeCloseTo(0.3, 6);
    // Clamped at the ends; the fog density wins over it.
    expect(waterOpticsOf(undefined, { waterOpacity: 0 }).clarity).toBe(1000);
    expect(waterOpticsOf(undefined, { waterOpacity: 1 }).clarity).toBe(1);
    expect(
      waterOpticsOf(undefined, { waterOpacity: 0.7, bodyFogDensity: 0.05 })
        .clarity,
    ).toBeCloseTo(WATER_FADE / 0.05, 9);
  });

  it('darkens evenly from the surface to the seabed, however murky, never to black', () => {
    const seabed = 100;
    for (const clarity of CLARITIES) {
      const fall = waterLightFallOf({ color: COLOR, clarity }, seabed);
      const left = (depth: number) => Math.exp(-mean(fall) * depth);
      expect(left(seabed)).toBeGreaterThan(Math.exp(-2) - 1e-9);
      // Half the darkening half way down, rather than all of it in the first metres.
      expect(left(seabed / 2)).toBeCloseTo(Math.sqrt(left(seabed)), 9);
    }
    // Clear water keeps more of its light than murky.
    const fallAt = (clarity: number) =>
      mean(waterLightFallOf({ color: COLOR, clarity }, seabed));
    expect(fallAt(750)).toBeLessThan(fallAt(15));
  });

  it('lights deep water by the daylight left at the depth, brighter the further up one looks', () => {
    const optics = { color: COLOR, clarity: 40 };
    const deep = (depth: number, daylight = 1, facing = 0) =>
      waterDeepColorInto(
        new Color(),
        optics,
        depth,
        daylight,
        100,
        facing,
      ).toArray() as Vec3;
    const color = waterColorOf(optics);
    // Its own colour looking down at the surface by day, three times as bright level.
    deep(0, 1, -1).forEach((c, i) => expect(c).toBeCloseTo(color[i], 9));
    deep(0).forEach((c, i) => expect(c).toBeCloseTo(color[i] * 3, 9));
    // As the light falls down the water (waterLightFallOf), no darker under the seabed.
    const fall = waterLightFallOf(optics, 100);
    deep(60).forEach((c, i) =>
      expect(c).toBeCloseTo(color[i] * 3 * Math.exp(-fall[i] * 60), 9),
    );
    expect(deep(100)).toEqual(deep(5000));
    // Night keeps 15 % of the day's.
    expect(deep(10, 0)[2]).toBeCloseTo(deep(10)[2] * 0.15, 9);
  });
});
