import type { Meta, StoryObj } from '@storybook/react-vite';
import { useCallback, useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import { useDemoCollection } from '../../storybook/components/demo-pipelines';
import { flyToOnShiftClick } from '../../storybook/components/fly-to-on-shift-click';
import { orderControls } from '../../storybook/components/order-controls';
import {
  reportReliefProgress,
  SCENERY_DEMO_RELIEF_LAYERS,
} from '../../storybook/components/scenery-controls';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { EventEmitterDecorator } from '../../storybook/decorators/event-emitter-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import { SceneryGenerators } from '../../storybook/decorators/scenery-generators';
import type { EventEmitterCallbackEvent } from '../EventEmitter/EventEmitterContext';
import { GeoMapCameraMarker } from '../Html/GeoMap/GeoMapMarkers';
import { GeoMapJsonLayer } from '../Html/GeoMap/layers/GeoMapFeatureLayers';
import { Minimap } from '../Html/Minimap/Minimap';
import { Overlay } from '../Html/Overlay/Overlay';
import { OverlayItem } from '../Html/Overlay/OverlayItem';
import { RenderStats } from '../Html/RenderStats/RenderStats';
import { Scenery } from '../Scenery/Scenery';
import { ScenerySea } from '../Scenery/ScenerySea';
import { SceneryStage } from '../Scenery/SceneryStage';
import { World } from '../World/World';
import { GeoJsonLayer, type GeoJsonLayerProps } from './GeoJsonLayer';
import type { GeoLineStyle } from './GeoLines';
import type { GeoPointStyle } from './GeoPoints';
import type { GeoPolygonStyle, GeoStrokeAlign } from './GeoPolygons';
import { GeoRelief } from './GeoRelief';
import type { GeoTileSide } from './GeoTileLayer';

// GeoJSON drawn per pixel (GeoJsonLayer): the Norwegian continental shelf's structural elements,
// fields, faults and wellbores (Sodir, NLOD 2.0), and the world's countries, rivers and towns in
// one collection (Natural Earth, public domain). `npm run generate-overlays`.

const LEVEL = 0;
const DEPTH = 100;
const STAGE_BOUNDS: [number, number, number, number] = [
  -8000, -8000, 8000, 8000,
];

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

type JsonArgs = {
  relief: boolean;
  sea: boolean;
  sky: boolean;
  hideNightSideFromSpace: boolean;
  drape: boolean;
  drapeShade: 'off' | 'hillshade' | 'scene';
  drapeShadeStrength: number;
  height: number;
  side: GeoTileSide;
  opacity: number;
  strokeAlign: GeoStrokeAlign;
  pointer: boolean;
  minimap: boolean;
  stats: boolean;
  dataset: 'sodir' | 'natural-earth';
  structures: boolean;
  structureLevel: 'all' | '2' | '3';
  patternOpacity: number;
  fields: boolean;
  faults: boolean;
  wellbores: boolean;
  pointSpacing: number;
  points: boolean;
};

// The feature under the pointer: its layer, its `index` (the events' `instanceIndex`), its name.
type Pointed = { layer: string; index: number; label: string };
type Properties = Record<string, unknown>;
const NO_POINTER = {};

// Kept out of the stories' tree, so a hover draws again only the layers whose highlight changes
// and the label: never the scene.
const usePointed = create<{
  pointed: Pointed | null;
  point: (pointed: Pointed | null) => void;
}>(set => ({ pointed: null, point: pointed => set({ pointed }) }));

// A layer's pointer handlers: hovered, its feature highlighted and named, found in the layer's
// data (the events' `ref`) by its index; Shift+click flies there.
function pointerHandlers(
  layer: string,
  label: (properties: Properties) => string,
) {
  const { point } = usePointed.getState();
  const featureOf = (event: EventEmitterCallbackEvent) =>
    (event.ref as GeoJsonFeatureCollection<Properties> | null)?.features[
      event.instanceIndex ?? -1
    ];
  return {
    onPointerEnter: (event: EventEmitterCallbackEvent) => {
      const feature = featureOf(event);
      point({
        layer,
        index: event.instanceIndex ?? -1,
        label: feature ? label(feature.properties) : '?',
      });
    },
    onPointerLeave: () => point(null),
    onPointerClick: flyToOnShiftClick,
  };
}

// A GeoJsonLayer answering the pointer while `pointer`, its feature under it highlighted. `label`
// a stable function (a module's).
const PointedLayer = <P,>({
  pointer,
  layer,
  label,
  ...props
}: GeoJsonLayerProps<P> & {
  pointer: boolean;
  layer: string;
  label: (properties: Properties) => string;
}) => {
  const highlight = usePointed(state =>
    state.pointed?.layer === layer ? state.pointed.index : null,
  );
  const handlers = useMemo(
    () => (pointer ? pointerHandlers(layer, label) : NO_POINTER),
    [pointer, layer, label],
  );
  return (
    <GeoJsonLayer
      {...props}
      {...handlers}
      highlight={pointer ? highlight : null}
    />
  );
};

// The name of the feature under the pointer.
const PointedLabel = () => {
  const pointed = usePointed(state => state.pointed);
  if (!pointed) return null;
  return (
    <div
      style={{
        padding: '4px 8px',
        background: 'rgba(0, 0, 0, 0.6)',
        borderRadius: 4,
        fontSize: 12,
      }}
    >
      {pointed.layer}: {pointed.label} (#{pointed.index})
    </div>
  );
};

const nameOf = (properties: Properties) => String(properties.name ?? '');
const faultOf = (properties: Properties) =>
  String(properties.legend ?? properties.theme ?? 'fault');
const earthOf = (properties: Properties) =>
  `${String(properties.name ?? '')} (${String(properties.layer ?? '')})`;

// A layer of a dataset: what the scene's `GeoJsonLayer` and the minimap's `GeoMapJsonLayer` both
// take, the same object, and how its features are named.
type Described = {
  layer: string;
  label: (properties: Properties) => string;
  props: GeoJsonLayerProps<Properties>;
};

// Typed by its own properties where it is made.
const describe = <P,>(
  layer: string,
  label: (properties: Properties) => string,
  props: GeoJsonLayerProps<P>,
): Described => ({
  layer,
  label,
  props: props as unknown as GeoJsonLayerProps<Properties>,
});

// The shelf's layers, a file each, loaded while `on`.
function useSodirLayers(
  on: boolean,
  {
    structures,
    structureLevel,
    patternOpacity,
    fields,
    faults,
    wellbores,
    pointSpacing,
  }: Pick<
    JsonArgs,
    | 'structures'
    | 'structureLevel'
    | 'patternOpacity'
    | 'fields'
    | 'faults'
    | 'wellbores'
    | 'pointSpacing'
  >,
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
function useNaturalEarthLayers(
  on: boolean,
  { pointSpacing, points }: Pick<JsonArgs, 'pointSpacing' | 'points'>,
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

const JsonStory = ({
  relief,
  sea,
  sky,
  hideNightSideFromSpace,
  drape,
  drapeShade,
  drapeShadeStrength,
  height,
  side,
  opacity,
  strokeAlign,
  pointer,
  minimap,
  stats,
  dataset,
  structures,
  structureLevel,
  patternOpacity,
  fields,
  faults,
  wellbores,
  pointSpacing,
  points,
}: JsonArgs) => {
  const layers = relief ? SCENERY_DEMO_RELIEF_LAYERS : [];
  const placed = {
    drape,
    height,
    side,
    opacity,
    strokeAlign,
    water: 'clear' as const,
  };
  const sodir = useSodirLayers(dataset === 'sodir', {
    structures,
    structureLevel,
    patternOpacity,
    fields,
    faults,
    wellbores,
    pointSpacing,
  });
  const earth = useNaturalEarthLayers(dataset === 'natural-earth', {
    pointSpacing,
    points,
  });
  const described = dataset === 'sodir' ? sodir : earth;
  // Nothing under a pointer turned off, nor once the story is left.
  useEffect(() => {
    if (!pointer) usePointed.getState().point(null);
  }, [pointer]);
  useEffect(() => () => usePointed.getState().point(null), []);
  return (
    <World frame={demoFrame}>
      <SceneryGenerators>
        <Scenery sky={sky} hideNightSideFromSpace={hideNightSideFromSpace}>
          <ScenerySea level={LEVEL} depth={DEPTH} water={sea} />
          <SceneryStage boundary={STAGE_BOUNDS} />
          <GeoRelief
            layers={layers}
            depth={DEPTH}
            color={{ ramp: 'terrain' }}
            drape={{
              shade:
                drapeShade === 'off'
                  ? false
                  : { light: drapeShade, strength: drapeShadeStrength },
            }}
            onProgress={reportReliefProgress}
          />
          {described.map(({ layer, label, props }) => (
            <PointedLayer
              key={layer}
              layer={layer}
              label={label}
              pointer={pointer}
              {...props}
              {...placed}
            />
          ))}
        </Scenery>
      </SceneryGenerators>
      {(pointer || minimap) && (
        <Overlay>
          {pointer && (
            <OverlayItem anchor="top-left">
              <PointedLabel />
            </OverlayItem>
          )}
          {minimap && (
            <Minimap
              layers={layers}
              depth={DEPTH}
              level={LEVEL}
              anchor="bottom-right"
            >
              {described.map(({ layer, props }) => (
                <GeoMapJsonLayer
                  key={layer}
                  {...props}
                  opacity={opacity}
                  strokeAlign={strokeAlign}
                />
              ))}
              <GeoMapCameraMarker />
            </Minimap>
          )}
        </Overlay>
      )}
      {stats && <RenderStats origin="bottom-left" />}
    </World>
  );
};

/**
 * GeoJSON of any kind drawn per pixel by `GeoJsonLayer`: each kind with a style of its own,
 * per feature here, on the relief (`drape`) or flat at a height.
 *
 * - **Sodir**: the Norwegian continental shelf (NLOD 2.0), a `GeoJsonLayer` per file. Its
 *   structural elements patterned by what they are (deep basins hatched blue, shallow ones wider,
 *   highs dotted, terraces hatched the other way, platforms plain), its fields filled by what they
 *   hold (shut down crosshatched), its faults (dark) and other boundaries (dashed), and its 9 831
 *   wellbores (exploration triangles, development circles, others crosses; coloured by what they
 *   found), thinned as you zoom out, exploration kept first.
 * - **Natural Earth**: the world's countries, rivers and towns in one collection, one
 *   layer: polygons, lines and points each styled by its own function (capitals squares, towns by
 *   their population, kept first where thinned).
 *
 * A `Minimap` draws the same layers from the same props (`GeoMapJsonLayer`).
 */
const meta = {
  title: 'Components/Geo layers/GeoJsonLayer',
  component: JsonStory,
  decorators: [
    EventEmitterDecorator,
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
  ],
  parameters: {
    scale: 1000,
    far: 5000000,
    autoClear: true,
    cameraPosition: [60000, 220000, 160000],
    cameraTarget: [60000, -DEPTH, 0],
    ownLighting: () => true,
  },
  ...orderControls<JsonArgs>(
    {
      args: {
        relief: true,
        sea: true,
        sky: true,
        hideNightSideFromSpace: true,
        drape: true,
        drapeShade: 'off',
        drapeShadeStrength: 0.5,
        height: 0,
        side: 'front',
        opacity: 1,
        strokeAlign: 'center',
        pointer: true,
        minimap: true,
        stats: false,
        dataset: 'sodir',
        structures: true,
        structureLevel: '3',
        patternOpacity: 0.6,
        fields: true,
        faults: true,
        wellbores: true,
        pointSpacing: 10,
        points: true,
      },
      argTypes: {
        relief: {
          description: 'The relief (`GeoRelief`) the layers are draped on.',
          table: { category: 'Scene' },
        },
        sea: {
          description: 'The sea\u2019s water (`ScenerySea`\u2019s `water`).',
          table: { category: 'Scene' },
        },
        sky: {
          description:
            'The sky (`Scenery`\u2019s `sky`): off, the scene is lit as for data, by a steady sun, and what is behind the scene shows in its place.',
          table: { category: 'Scene' },
        },
        hideNightSideFromSpace: {
          description:
            'From space, the Earth lit all round, with no night side (`Scenery`\u2019s `hideNightSideFromSpace`): from 100 km up, more of it the higher. With the sky on or off.',
          table: { category: 'Scene' },
        },
        drape: {
          description:
            'On the relief (`drape`), composited into its colour; off, flat at `height`.',
          table: { category: 'Layers' },
        },
        drapeShade: {
          control: { type: 'inline-radio' },
          options: ['off', 'hillshade', 'scene'],
          description:
            'Shade the draped layers as the ground under them (`GeoRelief`\u2019s `drape.shade`): HILLSHADE by a light of its own from the north-west on the relief\u2019s normals, level ground keeping the layers\u2019 colours; SCENE lit by the scene\u2019s lights as the ground is.',
          table: { category: 'Layers' },
          if: { arg: 'drape' },
        },
        drapeShadeStrength: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          description:
            'How much the draped layers are shaded (`drape.shade.strength`).',
          table: { category: 'Layers' },
          if: { arg: 'drapeShade', neq: 'off' },
        },
        height: {
          control: { type: 'range', min: -4000, max: 2000, step: 10 },
          description: 'Metres over the sea\u2019s level, flat.',
          table: { category: 'Layers' },
          if: { arg: 'drape', truthy: false },
        },
        side: {
          control: 'inline-radio',
          options: ['front', 'back', 'both'],
          description:
            'Flat: seen from above (the default), from below, or both (from under a layer at a height, or from the subsurface).',
          table: { category: 'Layers' },
          if: { arg: 'drape', truthy: false },
        },
        opacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          table: { category: 'Layers' },
        },
        strokeAlign: {
          control: 'inline-radio',
          options: ['inside', 'center', 'outside'],
          description:
            'Where the polygons\u2019 outlines lie about their edges (`strokeAlign`): astride them, so neighbours sharing an edge (the structural elements, the countries) draw one line; within each polygon; or round it.',
          table: { category: 'Layers' },
        },
        pointer: {
          description:
            'Pointer events (an `EventEmitter`, `onPointerEnter`, `onPointerLeave`, `onPointerClick`): the feature drawn on top under the pointer highlighted (`highlight`) and named, found in the layer\u2019s data by the events\u2019 `instanceIndex`; Shift+click flies to the point picked.',
          table: { category: 'Layers' },
        },
        minimap: {
          description:
            'The same layers on a `Minimap`, from the same props as the scene\u2019s (`GeoMapJsonLayer`): drawn on its canvas as the scene draws them, patterns, dashes and shapes alike.',
          table: { category: 'Minimap' },
        },
        stats: {
          description:
            'Frame stats (`RenderStats`), bottom left: GPU time, frame time, draw calls and triangles.',
          table: { category: 'Diagnostics' },
        },
        dataset: {
          control: 'inline-radio',
          options: ['sodir', 'natural-earth'],
          description:
            'Sodir\u2019s shelf, a layer per file; or Natural Earth\u2019s world, polygons, lines and points in one collection and one layer.',
          table: { category: 'Data' },
        },
        structures: {
          description:
            'The structural elements (polygons), patterned by their topography.',
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        structureLevel: {
          control: 'inline-radio',
          options: ['all', '2', '3'],
          description:
            'Their level: 2 the regions, 3 the elements in them (`filter`); all, overlapping.',
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        patternOpacity: {
          control: { type: 'range', min: 0, max: 1, step: 0.05 },
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        fields: {
          description:
            'The fields (polygons), by what they hold; shut down crosshatched.',
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        faults: {
          description:
            'Faults (dark) and the elements\u2019 borders and other boundaries (dashed): lines.',
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        wellbores: {
          description:
            'Every wellbore\u2019s top (points): exploration triangles, development circles, the rest crosses; by what they found.',
          table: { category: 'Sodir' },
          if: { arg: 'dataset', eq: 'sodir' },
        },
        pointSpacing: {
          control: { type: 'range', min: 0, max: 40, step: 1 },
          description:
            'Points thinned as you zoom out, about this many pixels apart (0: all).',
          table: { category: 'Data' },
        },
        points: {
          description: 'The towns (points), in the same layer.',
          table: { category: 'Natural Earth' },
          if: { arg: 'dataset', eq: 'natural-earth' },
        },
      },
    },
    'alphabetical',
  ),
} satisfies Meta<typeof JsonStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The shelf about the demo field: structural elements, fields, faults and wellbores. */
export const Sodir: Story = {
  name: 'Sodir',
};

/** The world's countries, rivers and towns in one collection, seen over Europe from about 2000 km. */
export const NaturalEarth: Story = {
  name: 'Natural Earth',
  args: { dataset: 'natural-earth', pointSpacing: 24 },
  parameters: {
    cameraPosition: [300000, 2200000, 1400000],
    cameraTarget: [300000, -DEPTH, -600000],
  },
};
