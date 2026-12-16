import { useEffect, useMemo, useState } from 'react';
import {
  colorRampOf,
  colorRampVector,
  resolveColorRamp,
  sampleColorRamp,
  type ColorRampRef,
} from '../../common/color-ramps';
import type { GeoGrid, GeoValuePoint } from '../../sdk/layers/geo-value-tiles';
import { get, getBinary } from '../dependencies/api';

// The demo's heat map data over the northern North Sea and southern Norway, 0–12°E, 54–64°N
// (npm run generate-heat-data; public/data/heat/NOTICE.md): GlobSed's sediment thickness, a grid
// (CC0), and the Global Heat Flow Database's heat flow at its sites, points, and kriged on a grid of
// half a degree over a wider box, 10°W–30°E, 50–72°N (both CC BY 4.0).

/** A demo dataset: its values, what they are, and whom to credit. */
export type DemoValues<T> = {
  data: T;
  name: string;
  units: string;
  attribution: string;
};

let sediments: Promise<DemoValues<GeoGrid> | null> | null = null;
let krigedHeatFlow: Promise<DemoValues<GeoGrid> | null> | null = null;
let heatFlow: Promise<DemoValues<GeoValuePoint[]> | null> | null = null;

// A grid written by generate-heat-data: its `.json` (where it lies, credit) and `.bin` (float32).
function loadGrid(name: string): Promise<DemoValues<GeoGrid> | null> {
  return Promise.all([
    get(`/data/heat/${name}.json`),
    getBinary(`/data/heat/${name}.bin`),
  ]).then(([meta, bytes]) =>
    meta && bytes
      ? {
          data: {
            west: meta.west,
            north: meta.north,
            cell: meta.cell,
            nx: meta.nx,
            ny: meta.ny,
            values: new Float32Array(bytes),
          },
          name: meta.name,
          units: meta.units,
          attribution: meta.attribution,
        }
      : null,
  );
}

function loadSediments() {
  sediments ??= loadGrid('globsed-north-sea');
  return sediments;
}

function loadKrigedHeatFlow() {
  krigedHeatFlow ??= loadGrid('ghfdb-kriged');
  return krigedHeatFlow;
}

function loadHeatFlow() {
  heatFlow ??= get('/data/heat/ghfdb-north-sea.json').then(found =>
    found
      ? {
          data: (found.points as [number, number, number][]).map(
            ([longitude, latitude, value]) => ({ longitude, latitude, value }),
          ),
          name: found.name,
          units: found.units,
          attribution: found.attribution,
        }
      : null,
  );
  return heatFlow;
}

function useLoaded<T>(load: () => Promise<T | null>, wanted: boolean) {
  const [data, setData] = useState<T | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    load().then(found => {
      if (live) setData(found);
    });
    return () => {
      live = false;
    };
  }, [load, wanted]);
  return wanted ? data : null;
}

/** GlobSed's total sediment thickness, metres, once loaded (and while `wanted`). */
export const useDemoSediments = (wanted = true) =>
  useLoaded(loadSediments, wanted);

/** The Global Heat Flow Database's heat flow kriged on a grid of half a degree, mW/m², once loaded (and while `wanted`). */
export const useDemoKrigedHeatFlow = (wanted = true) =>
  useLoaded(loadKrigedHeatFlow, wanted);

/** The Global Heat Flow Database's heat flow, mW/m², once loaded (and while `wanted`). */
export const useDemoHeatFlow = (wanted = true) =>
  useLoaded(loadHeatFlow, wanted);

/** One row of a {@link ValueLegend}. */
export type ValueLegendRow = {
  title: string;
  units: string;
  colorRamp: ColorRampRef;
  min: number;
  max: number;
  reverse?: boolean;
  attribution?: string;
};

const STOPS = 16;

// The ramp from `min` (left) to `max` as a CSS gradient, as the layer's shader reads it.
function gradientOf({ colorRamp, min, max, reverse }: ValueLegendRow) {
  const ramp = colorRampOf(resolveColorRamp(colorRamp));
  if (!ramp) return 'none';
  const backwards = colorRampVector(
    colorRamp,
    min,
    max,
    reverse,
    [min, max],
    [0, 0, 0, 0],
  )[3];
  const stops: string[] = [];
  for (let s = 0; s < STOPS; s++) {
    const t = s / (STOPS - 1);
    const [r, g, b] = sampleColorRamp(ramp, backwards ? 1 - t : t);
    stops.push(`rgb(${r}, ${g}, ${b}) ${(100 * t).toFixed(1)}%`);
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

const number = (value: number) =>
  Math.abs(value) >= 100 ? value.toFixed(0) : value.toPrecision(3);

/** The value layers' ramps, a row each: a bar from its least to its greatest value, and its credit. */
export const ValueLegend = ({ rows }: { rows: ValueLegendRow[] }) => {
  const shown = useMemo(
    () => rows.map(row => ({ ...row, gradient: gradientOf(row) })),
    [rows],
  );
  if (shown.length === 0) return null;
  return (
    <div
      style={{
        background: 'rgba(16, 20, 28, 0.78)',
        color: '#e8ecf2',
        font: '12px system-ui, sans-serif',
        padding: '8px 10px',
        borderRadius: 6,
        width: 260,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {shown.map(row => (
        <div key={row.title}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>
            {row.title} ({row.units})
          </div>
          <div
            style={{
              height: 10,
              borderRadius: 2,
              background: row.gradient,
            }}
          />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              marginTop: 2,
            }}
          >
            <span>{number(row.min)}</span>
            <span>{number(row.max)}</span>
          </div>
          {row.attribution && (
            <div style={{ fontSize: 9, opacity: 0.7, marginTop: 3 }}>
              {row.attribution}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
