import { useCallback, useMemo, useRef } from 'react';
import { layerExtentVisibilityAt } from '../../../../sdk/layers/layer-visibility';
import type { LayerExtentVisibility } from '../../../../sdk/layers/layer-visibility';
import {
  drawMapLabel,
  mapClipRect,
  mapViewLonLatBox,
  paintMapPath,
  traceMapPixels,
} from '../../../../sdk/layers/map-draw';
import {
  graticuleMeridianThinning,
  graticuleStep,
  type GraticuleStyle,
} from '../../../../sdk/materials/graticule';
import { cacheLonLatXZ } from '../../../../sdk/projection/geo-frame';
import {
  mapViewLonLatRuns,
  mapViewLonLatToPixel,
  type MapView,
} from '../../../../sdk/projection/map-view';
import type { Vec2 } from '../../../../sdk/types/common';
import { graticuleLabelText } from '../../../Layers/graticule-labels';
import {
  graticuleStyles,
  type GeoGraticuleOptions,
} from '../../../Layers/graticule-options';
import {
  timeZoneCells,
  utmZoneCells,
  type GraticuleZoneCell,
} from '../../../Layers/graticule-zone-labels';
import {
  useGeoMapCanvasLayer,
  type GeoMapCanvasDraw,
} from '../geo-map-context';
import { METRES_PER_DEGREE } from '../geo-map-view';
import { cssColor } from './geo-map-features';

/**
 * GeoMapGraticule props: as `GeoGraticule`'s, give the same object to both.
 * @expand
 */
export type GeoMapGraticuleProps = GeoGraticuleOptions &
  LayerExtentVisibility & {
    /** the names' size in CSS pixels. Default 10 */
    fontSize?: number;
    /** among the map's canvas layers: lower is drawn first. Default -50, under the data */
    order?: number;
  };

// A line of latitude's points, as many to a step of the lines: on the same longitudes wherever
// the map is, so a pan carries none of them through the scene's map again (`cacheLonLatXZ`).
const PARALLEL_SAMPLES = 4;
// The most points along a line of latitude: fewer, coarser, past it.
const PARALLEL_POINTS = 512;

type ToXZ = (longitude: number, latitude: number) => Vec2;

// The points from `a` to `b` in longitude and latitude, `n` steps.
function lonLatLine(a: Vec2, b: Vec2, n: number): Vec2[] {
  const points: Vec2[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return points;
}

type Box = [number, number, number, number];

// The lines of latitude and longitude every `step` degrees over `box`, the meridians thinned
// toward the poles as the scene's graticule thins them; with where to name each. Their points
// lie on the same longitudes and latitudes for a step wherever the map is: whole bands, a
// line of latitude every quarter step.
function latLonLines(view: MapView, toXZ: ToXZ, box: Box, step: number) {
  const runsOf = (line: Vec2[]) => mapViewLonLatRuns(view, line, toXZ);
  const [west, south, east, north] = box;
  const lines: { runs: Vec2[][]; text: string; meridian: boolean }[] = [];
  const top = Math.min(north, 90);
  const bottom = Math.max(south, -90);
  let along = step / PARALLEL_SAMPLES;
  while (Math.ceil(east / along) - Math.floor(west / along) > PARALLEL_POINTS)
    along *= 2;
  const westmost = Math.floor(west / along);
  const eastmost = Math.ceil(east / along);
  for (let k = Math.ceil(bottom / step); k * step <= top + 1e-9; k++) {
    const lat = k * step;
    if (Math.abs(lat) >= 90) continue;
    const line: Vec2[] = [];
    for (let i = westmost; i <= eastmost; i++) line.push([i * along, lat]);
    lines.push({
      runs: runsOf(line),
      text: graticuleLabelText(lat, step, 'lat'),
      meridian: false,
    });
  }
  const first = Math.floor(bottom / step);
  const last = Math.ceil(top / step);
  for (let k = Math.ceil(west / step); k * step <= east + 1e-9; k++) {
    const lon = k * step;
    // Its runs between parallels where it is kept, joined where they meet.
    let run: Vec2[] = [];
    let named = false;
    const flush = () => {
      if (run.length > 1) {
        lines.push({
          runs: runsOf(run),
          text: named ? '' : graticuleLabelText(wrap(lon), step, 'lon'),
          meridian: true,
        });
        named = true;
      }
      run = [];
    };
    for (let band = first; band < last; band++) {
      const thin = graticuleMeridianThinning(step, band);
      if (!thin || ((k % thin) + thin) % thin !== 0) {
        flush();
        continue;
      }
      const from = Math.max(band * step, -90);
      const to = Math.min((band + 1) * step, 90);
      if (to <= from) continue;
      const part = lonLatLine([lon, from], [lon, to], 8);
      run.push(...(run.length ? part.slice(1) : part));
    }
    flush();
  }
  return lines;
}

const wrap = (longitude: number) =>
  longitude - 360 * Math.floor((longitude + 180) / 360);

type ZoneMeridian = { id: number; line: Vec2[] };
type ZoneCellLines = {
  cell: GraticuleZoneCell;
  meridians: [ZoneMeridian, ZoneMeridian];
  south: Vec2[] | null;
};

// The zones' cells' edges in longitude and latitude, made once: each cell's two meridians, one
// shared by two cells of a band the same (numbered, so drawn once), and, unless
// `meridiansOnly`, its south.
function zoneCellLines(
  cells: GraticuleZoneCell[],
  meridiansOnly: boolean,
): ZoneCellLines[] {
  const made = new Map<string, ZoneMeridian>();
  const meridian = (lon: number, south: number, north: number) => {
    const key = `${lon}:${south}`;
    let line = made.get(key);
    if (!line) {
      line = { id: made.size, line: lonLatLine([lon, south], [lon, north], 8) };
      made.set(key, line);
    }
    return line;
  };
  return cells.map(cell => ({
    cell,
    meridians: [
      meridian(cell.west, cell.south, cell.north),
      meridian(cell.east, cell.south, cell.north),
    ],
    south: meridiansOnly
      ? null
      : lonLatLine([cell.west, cell.south], [cell.east, cell.south], 8),
  }));
}

/**
 * A `GeoGraticule`'s lines on a {@link GeoMap}: latitude and longitude following the map's
 * zoom by the same steps (`graticuleStep`), the meridians thinned toward the poles as the
 * scene's are; the UTM zones' edges; the nautical time zones' meridians — each named, when
 * asked, along the map's edges or in its cells. The same options as the scene's graticule,
 * drawn on the map's canvas in any projection.
 *
 * @group Components
 */
export const GeoMapGraticule = ({
  latLon,
  utm,
  timeZones,
  labels,
  fontSize = 10,
  order = -50,
  visible,
  minHeight,
  maxHeight,
  fade,
  minExtent,
  maxExtent,
}: GeoMapGraticuleProps) => {
  const optionsKey = JSON.stringify({ latLon, utm, timeZones, labels });
  const { styles, named } = useMemo(() => {
    const options = JSON.parse(optionsKey) as GeoGraticuleOptions;
    const all = options.labels;
    const asked = (kind: 'latLon' | 'utm' | 'timeZones') =>
      !!(typeof all === 'object' ? all[kind] : all);
    return {
      styles: graticuleStyles(options),
      named: {
        latLon: asked('latLon'),
        utm: asked('utm'),
        timeZones: asked('timeZones'),
      },
    };
  }, [optionsKey]);
  const utmLines = useMemo(
    () => (styles.utm ? zoneCellLines(utmZoneCells(), false) : []),
    [styles.utm],
  );
  const timeLines = useMemo(
    () => (styles.timeZones ? zoneCellLines(timeZoneCells(), true) : []),
    [styles.timeZones],
  );
  // The lines' points carried through the scene's map once, for as long as its frame lasts;
  // and what each drawing keeps from the last: the meridians drawn, the cells shown.
  const carried = useRef<{ toXZ: ToXZ; cached: ToXZ } | null>(null);
  const [drawn, shownCells] = useMemo(
    () => [new Set<number>(), [] as GraticuleZoneCell[]] as const,
    [],
  );

  const draw = useCallback<GeoMapCanvasDraw>(
    (ctx, state) => {
      const shown = layerExtentVisibilityAt(
        state.extent,
        { visible, minHeight, maxHeight, fade, minExtent, maxExtent },
        state.heightPerExtent,
      );
      if (shown <= 0) return;
      // Lines spanning the world: drawn about the map's middle, cut at its edge.
      const view = state.worldView;
      if (carried.current?.toXZ !== state.toXZ)
        carried.current = {
          toXZ: state.toXZ,
          cached: cacheLonLatXZ(state.toXZ),
        };
      const toXZ = carried.current.cached;
      const [width, height] = view.size;
      const middle = view.lonLat ?? state.toLonLat(...view.center);
      const box: Box = mapViewLonLatBox(view, state.toLonLat) ?? [
        middle[0] - 180,
        -85,
        middle[0] + 180,
        85,
      ];
      const clip = mapClipRect(view);
      const trace = (line: Vec2[]) => {
        for (const run of mapViewLonLatRuns(view, line, toXZ))
          traceMapPixels(ctx, run, false, clip);
      };
      const spacer = state.labelSpacer;
      const stroke = (style: GraticuleStyle, alpha: number) =>
        paintMapPath(ctx, {
          stroke: cssColor(style.color, '#ffffff'),
          strokeOpacity: style.opacity * alpha * shown,
          strokeWidth: style.thickness,
        });
      const label = (
        text: string,
        at: Vec2,
        color: string,
        align: 'center' | 'right',
      ) =>
        drawMapLabel(
          ctx,
          text,
          at[0],
          at[1],
          { fontSize, color, align, offset: 0 },
          spacer,
        );

      // The zones under latitude and longitude: their cells' edges, then their names.
      const meets = (cell: GraticuleZoneCell, shift: number) =>
        cell.west + shift <= box[2] && cell.east + shift >= box[0];
      const zones = (
        cells: ZoneCellLines[],
        style: GraticuleStyle,
        name: boolean,
      ) => {
        ctx.beginPath();
        drawn.clear();
        shownCells.length = 0;
        for (const { cell, meridians, south } of cells) {
          if (
            cell.north < box[1] ||
            cell.south > box[3] ||
            !(meets(cell, 0) || meets(cell, 360) || meets(cell, -360))
          )
            continue;
          shownCells.push(cell);
          for (const { id, line } of meridians) {
            if (drawn.has(id)) continue;
            drawn.add(id);
            trace(line);
          }
          if (south) trace(south);
        }
        stroke(style, 1);
        if (!name) return;
        const color = cssColor(style.color, '#ffffff');
        for (const cell of shownCells) {
          const at = mapViewLonLatToPixel(
            view,
            (cell.west + cell.east) / 2,
            (cell.south + cell.north) / 2,
            toXZ,
          );
          if (at[0] < 0 || at[1] < 0 || at[0] > width || at[1] > height)
            continue;
          label(cell.text, at, color, 'center');
        }
      };
      if (styles.utm) zones(utmLines, styles.utm, named.utm);
      if (styles.timeZones) zones(timeLines, styles.timeZones, named.timeZones);

      const latLonStyle = styles.latLon;
      if (latLonStyle) {
        // The step by how far the map is zoomed: degrees a pixel spans in its plane (Web
        // Mercator's held as it pans), so the lines do not change step under a pan.
        const fixed = latLonStyle.interval ?? 0;
        const step =
          fixed > 0
            ? { step: fixed, finer: fixed, weight: 0 }
            : graticuleStep(
                (view.metresPerPixel * (view.projected?.scale ?? 1)) /
                  METRES_PER_DEGREE,
                latLonStyle.minSpacing,
              );
        if (step.weight > 0 && step.finer !== step.step) {
          ctx.beginPath();
          for (const line of latLonLines(view, toXZ, box, step.finer))
            for (const run of line.runs) traceMapPixels(ctx, run, false, clip);
          stroke(latLonStyle, step.weight);
        }
        const lines = latLonLines(view, toXZ, box, step.step);
        ctx.beginPath();
        for (const line of lines)
          for (const run of line.runs) traceMapPixels(ctx, run, false, clip);
        stroke(latLonStyle, 1);
        if (named.latLon) {
          const color = cssColor(latLonStyle.color, '#ffffff');
          // A parallel's name at the map's left, a meridian's at its bottom.
          for (const line of lines) {
            if (!line.text) continue;
            let best: Vec2 | null = null;
            for (const run of line.runs)
              for (const [x, y] of run) {
                if (x < 0 || y < 0 || x > width || y > height) continue;
                if (!best || (line.meridian ? y > best[1] : x < best[0]))
                  best = [x, y];
              }
            if (!best) continue;
            label(
              line.text,
              line.meridian
                ? [best[0], Math.min(best[1], height - 18)]
                : [Math.max(best[0], 4), best[1]],
              color,
              line.meridian ? 'center' : 'right',
            );
          }
        }
      }
    },
    [
      styles,
      named,
      utmLines,
      timeLines,
      drawn,
      shownCells,
      fontSize,
      visible,
      minHeight,
      maxHeight,
      fade,
      minExtent,
      maxExtent,
    ],
  );
  useGeoMapCanvasLayer(draw, { order });
  return null;
};
