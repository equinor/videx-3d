import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useMemo, useState } from 'react';
import type { GeoMapPointerEvent } from './layers/geo-map-features';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../../sdk/layers/geo-features';
import { geoFrameLonLat } from '../../../sdk/projection/geo-frame';
import {
  demoFacilityStyle,
  demoPipelineStyle,
  useDemoFacilities,
  useDemoPipelines,
  type DemoFacility,
} from '../../../storybook/components/demo-pipelines';
import {
  pointerHandlers,
  PointedLabel,
  useNaturalEarthLayers,
  usePointed,
  useSodirLayers,
  type Properties,
} from '../../../storybook/components/demo-geojson';
import { SCENERY_DEMO_RELIEF_LAYERS } from '../../../storybook/components/scenery-controls';
import { demoFrame } from '../../../storybook/data/demo-crs';
import { DataProviderDecorator } from '../../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../../storybook/decorators/generators-provider-decorator';
import { SceneryGenerators } from '../../../storybook/decorators/scenery-generators';
import { get } from '../../../storybook/dependencies/api';
import {
  useDemoHeatFlow,
  useDemoKrigedHeatFlow,
  useDemoSediments,
} from '../../../storybook/components/demo-heat';
import type { GeoPolygonStyle } from '../../Layers/GeoPolygons';
import { GeoMap, type GeoMapProps } from './GeoMap';
import {
  GeoMapJsonLayer,
  GeoMapLabels,
  GeoMapPolygons,
  GeoMapSymbols,
  GeoMapTubes,
  type GeoMapJsonLayerProps,
  type GeoMapPolygonsProps,
  type GeoMapTubesProps,
} from './layers/GeoMapFeatureLayers';
import { GeoMapGraticule } from './layers/GeoMapGraticule';
import { GeoMapScenePoints } from './layers/GeoMapLayers';
import {
  GeoMapGridLayer,
  GeoMapPointHeatMap,
} from './layers/GeoMapValueLayers';

// A map of its own, filling the page, with no 3D view: the demo reliefs about Volve (npm run
// generate-relief), the discoveries on the Norwegian continental shelf (npm run
// generate-overlays) and the demo pipelines, with the same props the scene's layers take.
// Drag to pan, wheel or pinch to zoom about the pointer, double-click to zoom in (Shift:
// out), the arrow keys and + / − once focused.

const DEPTH = 100;
const CENTER = geoFrameLonLat(demoFrame)(0, 0);

type Discovery = {
  name: string;
  hcType: 'OIL' | 'GAS' | 'OIL/GAS' | 'GAS/CONDENSATE';
};

const HC_COLORS: Record<Discovery['hcType'], string> = {
  OIL: '#2fbf4a',
  GAS: '#e5383b',
  'OIL/GAS': '#f59f00',
  'GAS/CONDENSATE': '#c44dff',
};

const discoveryStyle = (feature: GeoFeature<Discovery>): GeoPolygonStyle => ({
  fill: HC_COLORS[feature.properties.hcType] ?? '#999999',
});
const discoveryName = (feature: GeoFeature<Discovery>) =>
  feature.properties.name;
const discoveryLabel = (properties: Properties) =>
  String(properties.name ?? '');
const atSurface = (feature: GeoFeature<DemoFacility>) =>
  feature.properties.surface === 'Y' ||
  feature.properties.kind === 'ONSHORE FACILITY';

function useDiscoveries() {
  const [data, setData] = useState<GeoJsonFeatureCollection<Discovery> | null>(
    null,
  );
  useEffect(() => {
    let live = true;
    get('/data/overlays/discoveries.json').then(found => {
      if (live) setData(found);
    });
    return () => {
      live = false;
    };
  }, []);
  return data;
}

type GeoMapArgs = Pick<
  GeoMapProps,
  | 'mode'
  | 'projection'
  | 'globalProjection'
  | 'wheel'
  | 'pan'
  | 'rotate'
  | 'cellPixels'
  | 'maxPixels'
> & {
  relief: boolean;
  contours: boolean;
  graticule: boolean;
  utm: boolean;
  latLng: boolean;
  discoveries: boolean;
  labels: boolean;
  pipelines: boolean;
  geojson: 'none' | 'sodir' | 'natural-earth';
  heat: 'none' | 'sediments' | 'heat-flow' | 'kriged';
  pointer: boolean;
};

// The shelf's layers and the world's, as the GeoJsonLayer story shows them.
const SODIR = {
  structures: true,
  structureLevel: '3',
  patternOpacity: 0.6,
  fields: true,
  faults: true,
  wellbores: true,
  pointSpacing: 10,
} as const;
const NATURAL_EARTH = { pointSpacing: 24, points: true };

const NO_POINTER = {};
const pipeName = (properties: Properties) => String(properties.name ?? '');
// A click, told: the feature, where, and with which button.
const clicked = (layer: string) => (event: GeoMapPointerEvent) =>
  console.info('GeoMap: clicked', layer, event.instanceIndex, {
    lonLat: event.lonLat,
    button: event.button,
    keys: event.keys,
  });

// A twin's pointer props while `pointer`: its feature under the pointer highlighted and named
// (the same store as the GeoJsonLayer story's), a click told. `label` a stable function.
function usePointedProps(
  pointer: boolean,
  layer: string,
  label: (properties: Properties) => string,
) {
  const highlight = usePointed(state =>
    state.pointed?.layer === layer ? state.pointed.index : null,
  );
  const handlers = useMemo(
    () =>
      pointer
        ? { ...pointerHandlers(layer, label), onPointerClick: clicked(layer) }
        : NO_POINTER,
    [pointer, layer, label],
  );
  return { ...handlers, highlight: pointer ? highlight : null };
}

type Pointing = {
  pointer: boolean;
  layer: string;
  label: (properties: Properties) => string;
};

const PointedPolygons = <P,>({
  pointer,
  layer,
  label,
  ...props
}: GeoMapPolygonsProps<P> & Pointing) => {
  const pointed = usePointedProps(pointer, layer, label);
  return <GeoMapPolygons {...props} {...pointed} />;
};

const PointedTubes = <P,>({
  pointer,
  layer,
  label,
  ...props
}: GeoMapTubesProps<P> & Pointing) => {
  const pointed = usePointedProps(pointer, layer, label);
  return <GeoMapTubes {...props} {...pointed} />;
};

const PointedJson = <P,>({
  pointer,
  layer,
  label,
  ...props
}: GeoMapJsonLayerProps<P> & Pointing) => {
  const pointed = usePointedProps(pointer, layer, label);
  return <GeoMapJsonLayer {...props} {...pointed} />;
};

const GeoMapStory = ({
  relief,
  contours,
  graticule,
  utm,
  latLng,
  discoveries,
  labels,
  pipelines,
  geojson,
  heat,
  pointer,
  ...args
}: GeoMapArgs) => {
  const sediments = useDemoSediments(heat === 'sediments');
  const heatFlow = useDemoHeatFlow(heat === 'heat-flow');
  const kriged = useDemoKrigedHeatFlow(heat === 'kriged');
  const discovered = useDiscoveries();
  const pipes = useDemoPipelines();
  const facilities = useDemoFacilities();
  const sodir = useSodirLayers(geojson === 'sodir', SODIR);
  const earth = useNaturalEarthLayers(
    geojson === 'natural-earth',
    NATURAL_EARTH,
  );
  const described =
    geojson === 'sodir' ? sodir : geojson === 'natural-earth' ? earth : [];
  const view = useMemo(() => ({ center: CENTER, extent: 400000 }), []);
  // Nothing under a pointer turned off, nor once the story is left.
  useEffect(() => {
    if (!pointer) usePointed.getState().point(null);
  }, [pointer]);
  useEffect(() => () => usePointed.getState().point(null), []);
  return (
    <SceneryGenerators>
      <div style={{ position: 'fixed', inset: 0, background: '#0b1622' }}>
        <GeoMap
          {...args}
          frame={demoFrame}
          layers={relief ? SCENERY_DEMO_RELIEF_LAYERS : []}
          depth={DEPTH}
          contours={contours}
          defaultView={view}
          background="#0b1622"
          onViewChange={next => console.info('GeoMap: view', next)}
        >
          {heat === 'sediments' && (
            <GeoMapGridLayer
              grid={sediments?.data ?? null}
              colorRamp="plasma"
              rampMin={0}
              rampMax={10000}
              opacity={0.85}
            />
          )}
          {heat === 'heat-flow' && (
            <GeoMapPointHeatMap
              points={heatFlow?.data ?? null}
              radius={50000}
              minWeight={1.5}
              colorRamp="rainbow"
              rampMin={35}
              rampMax={85}
              opacity={0.85}
            />
          )}
          {heat === 'kriged' && (
            <GeoMapGridLayer
              grid={kriged?.data ?? null}
              colorRamp="rainbow"
              rampMin={30}
              rampMax={110}
              opacity={0.85}
            />
          )}
          {graticule && <GeoMapGraticule latLon={latLng} utm={utm} labels />}
          {described.map(({ layer, label, props }) => (
            <PointedJson
              key={layer}
              layer={layer}
              label={label}
              pointer={pointer}
              {...props}
            />
          ))}
          {discoveries && (
            <PointedPolygons
              layer="discoveries"
              label={discoveryLabel}
              pointer={pointer}
              data={discovered}
              style={discoveryStyle}
            />
          )}
          {pipelines && (
            <PointedTubes
              layer="pipelines"
              label={pipeName}
              pointer={pointer}
              data={pipes}
              style={demoPipelineStyle}
            />
          )}
          {pipelines && (
            <GeoMapSymbols
              data={facilities}
              style={demoFacilityStyle}
              filter={atSurface}
              maxExtent={1200000}
            />
          )}
          {discoveries && labels && (
            <GeoMapLabels
              data={discovered}
              text={discoveryName}
              maxExtent={600000}
            />
          )}
          <GeoMapScenePoints points={[{ at: [0, 0], label: 'Volve' }]} />
        </GeoMap>
        {pointer && (
          <div style={{ position: 'absolute', left: 48, top: 12 }}>
            <PointedLabel />
          </div>
        )}
      </div>
    </SceneryGenerators>
  );
};

/**
 * `GeoMap` is a 2D map of the Earth that needs no 3D view: the relief drawn top-down from the
 * same data tiles a `GeoRelief` uses, in the scene's own map or a projection of the whole world,
 * with layers of its own over it (points, lines, polygons, symbols, labels, a graticule, value
 * layers).
 * Outside a `World`, give it a `frame` and a `GeneratorsProvider` with the `dataTile`
 * generator.
 *
 * The stories fill the page with one over the demo reliefs, the discoveries on the Norwegian
 * continental shelf and the demo pipelines, each switched in the Data group. Drag to pan,
 * wheel or pinch to zoom about the pointer, double-click to zoom in (Shift: out), or use the
 * arrow keys and + / − once the map has focus.
 */
const meta = {
  title: 'Components/Html/GeoMap',
  component: GeoMapStory,
  decorators: [GeneratorsProviderDecorator, DataProviderDecorator],
  parameters: { layout: 'fullscreen' },
  argTypes: {
    relief: {
      description: 'The demo reliefs, merged as a `GeoRelief` merges them.',
      table: { category: 'Data' },
    },
    discoveries: {
      description:
        'The discoveries as a `GeoPolygons` takes them (`GeoMapPolygons`), coloured by what they hold.',
      table: { category: 'Data' },
    },
    labels: {
      description:
        'Their names (`GeoMapLabels`), up to 600 km across, left out where they would meet.',
      table: { category: 'Data' },
    },
    pipelines: {
      description:
        'The demo pipelines (`GeoMapTubes`) and the facilities at the surface (`GeoMapSymbols`), as their scene layers take them.',
      table: { category: 'Data' },
    },
    geojson: {
      control: { type: 'inline-radio' },
      options: ['none', 'sodir', 'natural-earth'],
      description:
        'The GeoJsonLayer story\u2019s data as its twins draw it (`GeoMapJsonLayer`): Sodir\u2019s structural elements (patterned), fields, faults (dashed boundaries) and wellbores (shapes, thinned), or Natural Earth\u2019s countries, rivers and towns.',
      table: { category: 'Data' },
    },
    heat: {
      control: { type: 'inline-radio' },
      options: ['none', 'sediments', 'heat-flow', 'kriged'],
      description:
        'The GeoHeatMap story\u2019s value layers as their twins draw them, in the map\u2019s own WebGL context over the relief: GlobSed\u2019s sediment thickness (`GeoMapGridLayer`), the heat flow at the Global Heat Flow Database\u2019s sites (`GeoMapPointHeatMap`, 50 km), or kriged on a grid (`GeoMapGridLayer`).',
      table: { category: 'Data' },
    },
    pointer: {
      description:
        'Pointer events on the vector twins (`onPointerEnter`, `onPointerLeave`, `onPointerClick`): the feature drawn on top under the pointer highlighted (`highlight`) and named, top left; a click logged to the console.',
      table: { category: 'Interaction' },
    },
    graticule: {
      description:
        'Latitude and longitude following the zoom (`GeoMapGraticule`), named along the edges.',
      table: { category: 'Data' },
    },
    latLng: {
      description: 'The latitude and longitude lines, named along the edges.',
      table: { category: 'Data' },
    },
    utm: {
      description: 'The UTM zones, named in their cells.',
      table: { category: 'Data' },
    },
    mode: {
      control: { type: 'inline-radio' },
      options: ['shaded', 'outline'],
      table: { category: 'Look' },
    },
    contours: { table: { category: 'Look' } },
    projection: {
      control: { type: 'inline-radio' },
      options: [
        'scene',
        'web-mercator',
        'equal-earth',
        'lambert-conformal-conic',
        'auto',
      ],
      description:
        'What the map is drawn in. AUTO: the scene’s map up to 2000 km across, the global projection past it. Its middle is a longitude and latitude, so a world map pans anywhere.',
      table: { category: 'Projection' },
    },
    globalProjection: {
      control: { type: 'inline-radio' },
      options: ['web-mercator', 'equal-earth', 'lambert-conformal-conic'],
      table: { category: 'Projection' },
    },
    wheel: {
      control: { type: 'inline-radio' },
      options: ['smooth', 'steps', 'none'],
      description:
        'SMOOTH zooms about the pointer; STEPS halves or doubles the extent a notch at a time.',
      table: { category: 'Interaction' },
    },
    pan: {
      description: 'Drag (or a finger) pans it.',
      table: { category: 'Interaction' },
    },
    rotate: {
      description:
        'Turn it: two fingers twisted, a drag with the right button or Ctrl and the left, Shift with \u2190 and \u2192. Let go near north, it turns north up; the compass turns it back.',
      table: { category: 'Interaction' },
    },
    cellPixels: {
      control: { type: 'range', min: 1, max: 8, step: 0.5 },
      description:
        'The most device pixels a cell of the relief spans: lower is sharper, for more tiles.',
      table: { category: 'Performance' },
    },
    maxPixels: {
      control: { type: 'range', min: 500000, max: 16000000, step: 500000 },
      description:
        'The most device pixels the relief is drawn with: past it, at a lower pixel ratio.',
      table: { category: 'Performance' },
    },
  },
  args: {
    relief: true,
    discoveries: true,
    labels: true,
    pipelines: true,
    geojson: 'none',
    heat: 'none',
    pointer: true,
    graticule: true,
    utm: false,
    latLng: true,
    mode: 'shaded',
    contours: false,
    projection: 'auto',
    globalProjection: 'web-mercator',
    wheel: 'smooth',
    pan: true,
    rotate: true,
    cellPixels: 2,
    maxPixels: 4000000,
  },
} satisfies Meta<typeof GeoMapStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The map 400 km across about the demo field, in the scene's own map; zoom out past 2000 km and
 * it turns to the `globalProjection`. Draw the relief as lines (`mode: outline`, `contours`),
 * fix the `projection`, and try how the wheel zooms (`wheel`).
 */
export const Default: Story = {};

/**
 * The map in Equal Earth at every zoom, the UTM zones over it: zoom out to the whole world and
 * pan to the other side of the Earth.
 */
export const World: Story = {
  args: { projection: 'equal-earth', utm: true, latLng: false },
};
