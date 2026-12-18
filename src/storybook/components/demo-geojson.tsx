import { useCallback, useMemo } from 'react';
import { create } from 'zustand';
import type { GeoMapJsonLayerProps } from '../../components/Html/GeoMap/layers/GeoMapFeatureLayers';
import type { GeoJsonLayerProps } from '../../components/Layers/GeoJsonLayer';
import type { GeoLineStyle } from '../../components/Layers/GeoLines';
import type { GeoPointStyle } from '../../components/Layers/GeoPoints';
import type {
  GeoFeaturePointerEvent,
  GeoPolygonStyle,
} from '../../components/Layers/GeoPolygons';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import { useDemoCollection } from './demo-pipelines';

// The demo GeoJSON (`npm run generate-overlays`): the Norwegian continental shelf's structural
// elements, fields, faults and wellbores (Sodir, NLOD 2.0), and the world's countries, rivers and
// towns in one collection (Natural Earth, public domain), described once for a scene's
// `GeoJsonLayer` and a map's `GeoMapJsonLayer`; and the feature under the pointer, in either.

type Structure = {
  name: string;
  level: number;
  topography: string;
  age: string | null;
};
type Field = { name: string; status: string; hcType: string };
type Fault = { theme: string; legend: string };
type Wellbore = {
  name: string;
  type: string;
  purpose: string;
  content: string | null;
  status: string;
  year: number | null;
};
type NaturalEarth = {
  layer: 'country' | 'river' | 'place';
  name: string;
  color?: number;
  rank?: number;
  kind?: string;
  population?: number;
};

// The structural elements by what they are: basins hatched, highs dotted, terraces hatched the
// other way, platforms plain.
const TOPOGRAPHY: Record<string, GeoPolygonStyle> = {
  'Deep Cretaceous Basin': { fill: '#1c7ed6', pattern: 'hatch' },
  'Shallow Cretaceous Basin in Platform': {
    fill: '#74c0fc',
    pattern: 'hatch',
    patternSpacing: 12,
  },
  'Pre-Jurassic Basin in Platform': { fill: '#0ca678', pattern: 'crosshatch' },
  'Cretaceous High': { fill: '#a0522d', pattern: 'dots' },
  'Palaeozoic High in Platform': { fill: '#e8590c', pattern: 'dots' },
  'Terraces and Intra-Basinal Elevations': {
    fill: '#c9a227',
    pattern: 'hatch',
    patternAngle: 135,
  },
  Platform: { fill: '#868e96' },
  'Marginal Volcanic High': { fill: '#e03131', pattern: 'crosshatch' },
  Volcanics: { fill: '#e03131', pattern: 'crosshatch' },
};
const HC_COLORS: Record<string, string> = {
  OIL: '#2fbf4a',
  GAS: '#e5383b',
  'OIL/GAS': '#f59f00',
  'GAS/CONDENSATE': '#c44dff',
  'OIL/CONDENSATE': '#82c91e',
};
const CONTENT_COLORS: Record<string, string> = {
  OIL: '#2fbf4a',
  GAS: '#e5383b',
  'OIL/GAS': '#f59f00',
  'GAS/CONDENSATE': '#c44dff',
  'OIL/GAS/CONDENSATE': '#f59f00',
  DRY: '#dee2e6',
  WATER: '#4dabf7',
};
// Natural Earth's seven map colours, muted.
const MAP_COLORS = [
  '#a9c6a0',
  '#e3c98f',
  '#d9a3a3',
  '#a3b8d9',
  '#c9b3d9',
  '#e0b48a',
  '#b3d1c4',
];

// The feature under the pointer: its layer, its `index` (the events' `instanceIndex`), its name.
export type Pointed = { layer: string; index: number; label: string };
export type Properties = Record<string, unknown>;

// Kept out of the stories' tree, so a hover draws again only the layers whose highlight changes
// and the label: never the scene.
export const usePointed = create<{
  pointed: Pointed | null;
  point: (pointed: Pointed | null) => void;
}>(set => ({ pointed: null, point: pointed => set({ pointed }) }));

// A layer's pointer handlers, in the scene or on a map: hovered, its feature highlighted and
// named, found in the layer's data (the events' `ref`) by its index.
export function pointerHandlers(
  layer: string,
  label: (properties: Properties) => string,
) {
  const { point } = usePointed.getState();
  const featureOf = (event: GeoFeaturePointerEvent) =>
    (event.ref as GeoJsonFeatureCollection<Properties> | null)?.features[
      event.instanceIndex ?? -1
    ];
  return {
    onPointerEnter: (event: GeoFeaturePointerEvent) => {
      const feature = featureOf(event);
      point({
        layer,
        index: event.instanceIndex ?? -1,
        label: feature ? label(feature.properties) : '?',
      });
    },
    onPointerLeave: () => point(null),
  };
}

// The name of the feature under the pointer: white on dark, wherever it is placed.
export const PointedLabel = () => {
  const pointed = usePointed(state => state.pointed);
  if (!pointed) return null;
  return (
    <div
      style={{
        padding: '4px 8px',
        background: 'rgba(0, 0, 0, 0.6)',
        color: '#ffffff',
        fontFamily: 'verdana, sans-serif',
        borderRadius: 4,
        fontSize: 12,
      }}
    >
      {pointed.layer}: {pointed.label} (#{pointed.index})
    </div>
  );
};

// What the shelf's layers show.
export type SodirOptions = {
  structures: boolean;
  structureLevel: 'all' | '2' | '3';
  patternOpacity: number;
  fields: boolean;
  faults: boolean;
  wellbores: boolean;
  /** pixels the wellbores are thinned to */
  pointSpacing: number;
};

// What the world's layer shows.
export type NaturalEarthOptions = {
  /** pixels the towns are thinned to */
  pointSpacing: number;
  points: boolean;
};

const nameOf = (properties: Properties) => String(properties.name ?? '');
const faultOf = (properties: Properties) =>
  String(properties.legend ?? properties.theme ?? 'fault');
const earthOf = (properties: Properties) =>
  `${String(properties.name ?? '')} (${String(properties.layer ?? '')})`;

// A layer of a dataset: what a scene's `GeoJsonLayer` and a map's `GeoMapJsonLayer` both take,
// the same object, and how its features are named.
export type Described = {
  layer: string;
  label: (properties: Properties) => string;
  props: GeoJsonLayerProps<Properties> & GeoMapJsonLayerProps<Properties>;
};

// Typed by its own properties where it is made.
const describe = <P,>(
  layer: string,
  label: (properties: Properties) => string,
  props: GeoJsonLayerProps<P> & GeoMapJsonLayerProps<P>,
): Described => ({
  layer,
  label,
  props: props as unknown as Described['props'],
});

// The shelf's layers, a file each, loaded while `on`.
export function useSodirLayers(
  on: boolean,
  {
    structures,
    structureLevel,
    patternOpacity,
    fields,
    faults,
    wellbores,
    pointSpacing,
  }: SodirOptions,
): Described[] {
  const structureData = useDemoCollection<Structure>(
    on ? '/data/overlays/structural-elements.json' : null,
  );
  const fieldData = useDemoCollection<Field>(
    on ? '/data/overlays/fields.json' : null,
  );
  const faultData = useDemoCollection<Fault>(
    on ? '/data/overlays/faults.json' : null,
  );
  const wellboreData = useDemoCollection<Wellbore>(
    on ? '/data/overlays/wellbores.json' : null,
  );

  const structureStyle = useCallback(
    (f: GeoFeature<Structure>): GeoPolygonStyle => ({
      fillOpacity: 0.15,
      strokeOpacity: 0.8,
      strokeWidth: 1,
      patternOpacity,
      ...(TOPOGRAPHY[f.properties.topography] ?? { fill: '#adb5bd' }),
    }),
    [patternOpacity],
  );
  const structureFilter = useCallback(
    (f: GeoFeature<Structure>) =>
      structureLevel === 'all' || String(f.properties.level) === structureLevel,
    [structureLevel],
  );
  const fieldStyle = useCallback(
    (f: GeoFeature<Field>): GeoPolygonStyle => ({
      fill: HC_COLORS[f.properties.hcType] ?? '#999999',
      fillOpacity: 0.55,
      strokeWidth: 1.5,
      pattern: f.properties.status === 'Shut down' ? 'crosshatch' : undefined,
      patternColor: '#1b1b1b',
      patternOpacity: 0.5,
    }),
    [],
  );
  // Faults thin and dark; the elements' borders and other boundaries dashed.
  const faultStyle = useCallback((f: GeoFeature<Fault>): GeoLineStyle => {
    const theme = f.properties.theme?.trim();
    if (theme === 'faults' || theme === 'Borders and faults')
      return { color: '#212529', width: theme === 'faults' ? 1 : 1.75 };
    if (theme === 'Geol. boundaries')
      return { color: '#7048e8', width: 1.25, dash: [6, 4] };
    return { color: '#495057', width: 1, dash: [3, 3] };
  }, []);
  // Exploration wells triangles, development circles, the rest crosses; by what they found.
  const wellboreStyle = useCallback(
    (f: GeoFeature<Wellbore>): GeoPointStyle => {
      const { type, content } = f.properties;
      return {
        shape:
          type === 'EXPLORATION'
            ? 'triangle'
            : type === 'DEVELOPMENT'
              ? 'circle'
              : 'cross',
        color: CONTENT_COLORS[content ?? ''] ?? '#ced4da',
        size: type === 'EXPLORATION' ? 4.5 : 3,
        outline: '#1b1b1b',
      };
    },
    [],
  );
  // Exploration first, wildcats before appraisals; then development.
  const wellborePriority = useCallback(
    (f: GeoFeature<Wellbore>) =>
      f.properties.type === 'EXPLORATION'
        ? f.properties.purpose === 'WILDCAT'
          ? 3
          : 2
        : f.properties.type === 'DEVELOPMENT'
          ? 1
          : 0,
    [],
  );

  return useMemo(() => {
    const layers: Described[] = [];
    if (structures)
      layers.push(
        describe('structures', nameOf, {
          data: structureData,
          polygons: structureStyle,
          filter: structureFilter,
        }),
      );
    if (fields)
      layers.push(
        describe('fields', nameOf, { data: fieldData, polygons: fieldStyle }),
      );
    if (faults)
      layers.push(
        describe('faults', faultOf, { data: faultData, lines: faultStyle }),
      );
    if (wellbores)
      layers.push(
        describe('wellbores', nameOf, {
          data: wellboreData,
          points: wellboreStyle,
          pointSpacing,
          pointPriority: wellborePriority,
        }),
      );
    return layers;
  }, [
    structures,
    fields,
    faults,
    wellbores,
    structureData,
    fieldData,
    faultData,
    wellboreData,
    structureStyle,
    structureFilter,
    fieldStyle,
    faultStyle,
    wellboreStyle,
    wellborePriority,
    pointSpacing,
  ]);
}

// The world's countries, rivers and towns, one collection and one layer, loaded while `on`.
export function useNaturalEarthLayers(
  on: boolean,
  { pointSpacing, points }: NaturalEarthOptions,
): Described[] {
  const data = useDemoCollection<NaturalEarth>(
    on ? '/data/overlays/natural-earth.json' : null,
  );
  const polygons = useCallback(
    (f: GeoFeature<NaturalEarth>): GeoPolygonStyle => ({
      fill: MAP_COLORS[((f.properties.color ?? 1) - 1) % MAP_COLORS.length],
      fillOpacity: 0.45,
      stroke: '#ffffff',
      strokeWidth: 1,
    }),
    [],
  );
  // The larger rivers wider.
  const lines = useCallback(
    (f: GeoFeature<NaturalEarth>): GeoLineStyle => ({
      color: '#4dabf7',
      width: Math.max(0.75, 2.5 - 0.25 * (f.properties.rank ?? 5)),
    }),
    [],
  );
  // Capitals squares, towns circles by their size.
  const pointStyle = useCallback(
    (f: GeoFeature<NaturalEarth>): GeoPointStyle => {
      const capital = f.properties.kind?.startsWith('Admin-0 capital');
      const people = f.properties.population ?? 1e5;
      return {
        shape: capital ? 'square' : 'circle',
        color: capital ? '#ffffff' : '#ffd43b',
        size: capital ? 4 : Math.min(4, Math.max(2, Math.log10(people) - 3)),
        outline: '#1b1b1b',
      };
    },
    [],
  );
  const priority = useCallback(
    (f: GeoFeature<NaturalEarth>) => f.properties.population ?? 0,
    [],
  );
  return useMemo(
    () => [
      describe('natural-earth', earthOf, {
        data,
        polygons,
        lines,
        points: points ? pointStyle : false,
        pointSpacing,
        pointPriority: priority,
      }),
    ],
    [data, polygons, lines, points, pointStyle, pointSpacing, priority],
  );
}
