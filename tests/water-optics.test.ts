import { describe, expect, it } from 'vitest';
import {
  PURE_WATER_ABSORPTION,
  WATER_FADE,
  WATER_OPACITY_DEPTH,
  WATER_OPTICS_PRESETS,
  waterColorOf,
  waterDeepColor,
  waterExtinctionOf,
  waterOpticsOf,
  waterTransmittance,
} from '../src/sdk/weather/water-optics';

describe('water optics', () => {
  it('leaves 5 % of what lies a clarity away, red first in blue water', () => {
    const optics = WATER_OPTICS_PRESETS.realistic;
    const shown = waterTransmittance(waterExtinctionOf(optics), optics.clarity);
    const mean = Math.exp(
      (Math.log(shown[0]) + Math.log(shown[1]) + Math.log(shown[2])) / 3,
    );
    expect(mean).toBeCloseTo(0.05, 6);
    expect(shown[0]).toBeLessThan(shown[1]);
    expect(shown[1]).toBeLessThan(shown[2]);
    // Red goes many times as fast as blue, pure water's own absorption under any colour.
    const extinction = waterExtinctionOf(optics);
    expect(extinction[0] / extinction[2]).toBeGreaterThan(5);
    // Grey water shares out the rest alike: red first by the water itself, no further.
    const grey = waterExtinctionOf({ color: '#808080', clarity: 10 });
    expect(grey[0] - grey[2]).toBeCloseTo(
      PURE_WATER_ABSORPTION[0] - PURE_WATER_ABSORPTION[2],
      9,
    );
    // Clearer than pure water allows: its shape, scaled to the clarity.
    const clear = WATER_OPTICS_PRESETS.clear;
    const clearExtinction = waterExtinctionOf(clear);
    expect(
      (clearExtinction[0] + clearExtinction[1] + clearExtinction[2]) / 3,
    ).toBeCloseTo(WATER_FADE / clear.clarity, 9);
    expect(clearExtinction[0] / clearExtinction[2]).toBeCloseTo(
      PURE_WATER_ABSORPTION[0] / PURE_WATER_ABSORPTION[2],
      9,
    );
  });

  it('takes a preset by name, else the deprecated deep colour and fog density', () => {
    expect(waterOpticsOf('clear')).toEqual(WATER_OPTICS_PRESETS.clear);
    expect(waterOpticsOf()).toEqual(WATER_OPTICS_PRESETS.realistic);
    const legacy = waterOpticsOf(undefined, {
      deepColor: '#102030',
      bodyFogDensity: 0.004,
    });
    expect(legacy.color).toBe('#102030');
    expect(legacy.clarity).toBeCloseTo(WATER_FADE / 0.004, 9);
    // Its own wins over both, what it leaves out from the default preset.
    expect(
      waterOpticsOf({ clarity: 30 }, { bodyFogDensity: 0.004 }).clarity,
    ).toBe(30);
  });

  it('takes a deprecated waterOpacity as the clarity that hides that share over 10 m', () => {
    const optics = waterOpticsOf(undefined, { waterOpacity: 0.7 });
    const shown = waterTransmittance(
      waterExtinctionOf(optics),
      WATER_OPACITY_DEPTH,
    );
    const mean = Math.exp(
      (Math.log(shown[0]) + Math.log(shown[1]) + Math.log(shown[2])) / 3,
    );
    expect(mean).toBeCloseTo(0.3, 6);
    // Clamped at the ends; the fog density wins over it.
    expect(waterOpticsOf(undefined, { waterOpacity: 0 }).clarity).toBe(1000);
    expect(waterOpticsOf(undefined, { waterOpacity: 1 }).clarity).toBe(1);
    expect(
      waterOpticsOf(undefined, { waterOpacity: 0.7, bodyFogDensity: 0.05 })
        .clarity,
    ).toBeCloseTo(WATER_FADE / 0.05, 9);
  });

  it('lights deep water looking level by the daylight left at the depth, no darker than its floor', () => {
    const optics = WATER_OPTICS_PRESETS.realistic;
    const color = waterColorOf(optics);
    // At the surface by day, three times its colour: the light scattered toward a level sight line.
    waterDeepColor(optics, 0, 1).forEach((c, i) =>
      expect(c).toBeCloseTo(color[i] * 3, 9),
    );
    // Darker down, red first; past the depth its light is taken at, no darker.
    const deep = waterDeepColor(optics, 10, 1);
    const shallow = waterDeepColor(optics, 0, 1);
    expect(deep[0] / shallow[0]).toBeLessThan(deep[2] / shallow[2]);
    expect(waterDeepColor(optics, 1000, 1)).toEqual(
      waterDeepColor(optics, 5000, 1),
    );
    // Night keeps 15 % of the day's.
    expect(waterDeepColor(optics, 10, 0)[2]).toBeCloseTo(deep[2] * 0.15, 9);
  });
});
