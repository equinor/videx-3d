import { useThree } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { scaleOrdinal } from 'd3-scale';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { ContourColorMode } from '../../common/types';
import { useAnnotationsState } from '../../components/Annotations/annotations-state';
import { CameraTargetMarker } from '../../components/CameraTargetMarker/CameraTargetMarker';
import { BoxGrid } from '../../components/Grids/BoxGrid/BoxGrid';
import { useHighlighter } from '../../components/Highlighter/highlight-state.ts';
import { Highlighter } from '../../components/Highlighter/Highlighter.tsx';
import {
  useOutputPanel,
  useOutputPanelState,
} from '../../components/Html/OutputPanel/output-panel-state';
import { ObservableGroup } from '../../components/ObservableGroup/ObservableGroup';
import { Surface } from '../../components/Surfaces/Surface';
import { UtmArea } from '../../components/UtmArea/UtmArea';
import { UtmPosition } from '../../components/UtmArea/UtmPosition';
import { BasicTrajectory } from '../../components/Wellbores/BasicTrajectory/BasicTrajectory';
import { Casings } from '../../components/Wellbores/Casings/Casings.tsx';
import { DepthMarkers } from '../../components/Wellbores/DepthMarkers/DepthMarkers';
import { FormationMarkers } from '../../components/Wellbores/FormationMarkers/FormationMarkers';
import { Perforations } from '../../components/Wellbores/Perforations/Perforations';
import { Trajectory } from '../../components/Wellbores/Trajectory/Trajectory';
import { Wellbore } from '../../components/Wellbores/Wellbore/Wellbore';
import { WellboreLabel } from '../../components/Wellbores/WellboreLabel/WellboreLabel';
import { WellboreSeismicSection } from '../../components/Wellbores/WellboreSeismicSection/WellboreSeismicSection.tsx';
import { Wells } from '../../components/Wellbores/Wells/Wells';
import {
  WellboreSelectedEvent,
  wellboreSelectedEventType,
} from '../../events/wellbore-events';
import {
  CameraFocusAtPointEvent,
  CompletionTools,
  Distance,
  EventEmitterCallbackEvent,
  Shoes,
  WellboreBounds,
  WellboreFormationColumn,
} from '../../main';
import { CRS } from '../../sdk/projection/crs';
import {
  SURFACE_DETAIL_PRESET_NAMES,
  SurfaceDetailPreset,
} from '../../sdk/materials/surface-detail';
import { Vec2, Vec3 } from '../../sdk/types/common';
import { AnnotationsDecorator } from '../decorators/annotations-decorator.tsx';
import { Canvas3dDecorator } from '../decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../decorators/data-provider-decorator';
import { EventEmitterDecorator } from '../decorators/event-emitter-decorator.tsx';
import { GeneratorsProviderDecorator } from '../decorators/generators-provider-decorator';
import { OutputPanelDecorator } from '../decorators/output-panel-decorator';
import { PerformanceDecorator } from '../decorators/performance-decorator';
import { WellMapDecorator } from '../decorators/well-map-decorator';
import { useSurfaceMetaDict } from '../hooks/useSurfaceMeta';
import { useWellboreHeaders } from '../hooks/useWellboreHeaders';
import storyArgs from '../story-args.json';
//import { PerformanceDecorator } from '../decorators/performance-decorator'

const colorScale = scaleOrdinal([
  'tomato',
  '#4e79a7',
  '#f28e2c',
  '#76b7b2',
  '#59a14f',
  '#edc949',
  '#af7aa1',
  '#ff9da7',
  '#9c755f',
  '#86a68c',
  'darkgreen',
  'purple',
  '#c3b380',
]);

const utmZone = storyArgs.utmZone;
const origin = storyArgs.origin as Vec2;
const stratColumnId = storyArgs.defaultStratColumn;

const v = new Vector3();

type ExampleProps = {
  selected?: string;
  surfaceId?: string;
  useColorRamp: boolean;
  reverseRamp: boolean;
  color?: string;
  colorRamp: number;
  opacity: number;
  maxError: number;
  wireframe: boolean;
  /** the surface's procedural relief (`detail`), or none */
  surfaceDetail: SurfaceDetailPreset | 'none';
  showContours: boolean;
  contoursInterval: number;
  contoursColorMode: ContourColorMode;
  contoursColorModeFactor: number;
  contoursThickness: number;
  contoursColor: string;
  depthMarkerInterval: number;
  showFormationMarkers: boolean;
  showFormationColumns: boolean;
  showShoes: boolean;
  showDepthMarkers: boolean;
  showCasingAndCompletion: boolean;
  showPerforations: boolean;
  showSeismic: boolean;
  showCameraTarget: boolean;
  casingOpacity: number;
  sizeMultiplier: number;
  gridCellSize: number;
  segmentsPerMeter: number;
  simplificationThreshold: number;
  colors: {
    wellbore: string;
    gridColorMajor?: string;
    gridColorMinor?: string;
    gridBackground?: string;
    axesColor?: string;
  };
};

const Example = (args: ExampleProps) => {
  const [selected, setSelected] = useState(args.selected);
  const crsRef = useRef<CRS>(null);

  const [gridSize, setGridSize] = useState<Vec3>([0, 0, 0]);
  const [gridPosition, setGridPosition] = useState<Vec3>([0, 0, 0]);

  const highlighter = useHighlighter();
  const outputPanel = useOutputPanel();

  const camera = useThree(state => state.camera);

  const toggleVisibility = useAnnotationsState(state => state.toggleVisibility);

  const wellbores = useWellboreHeaders();
  const surfaceMeta = useSurfaceMetaDict();

  const included = useMemo(() => wellbores.map(d => d.id), [wellbores]);

  const surface = useMemo(() => {
    return args.surfaceId ? surfaceMeta[args.surfaceId] : null;
  }, [args.surfaceId, surfaceMeta]);

  useEffect(() => {
    function onKeyPress(event: KeyboardEvent) {
      if (event.code === 'Space') {
        toggleVisibility();
      }
    }
    addEventListener('keypress', onKeyPress);
    return () => removeEventListener('keypress', onKeyPress);
  }, [toggleVisibility]);

  useEffect(() => {
    if (outputPanel) {
      if (!outputPanel.has('selected')) {
        outputPanel.add('selected', {
          label: 'Selected',
          value: '(none)',
          color: 'tomato',
          order: 2,
          details: {
            status: { label: 'Status', value: '-' },
            depth: { label: 'Total Depth (Md Msl)', value: '-' },
            kickoff: { label: 'Kickoff (Md Msl)', value: '-' },
            easting: { label: 'Easting (wellhead)', value: '-' },
            northing: { label: 'Northing (wellhead)', value: '-' },
            depthRef: { label: 'Depth ref. (Msl)', value: '-' },
          },
        });
      }
      if (!outputPanel.has('readout')) {
        outputPanel.add('readout', {
          label: 'Readout',
          color: 'orange',
          value: '(none)',
          order: 1,
          details: {
            easting: { label: 'Easting', value: '-' },
            northing: { label: 'Northing', value: '-' },
            depth: { label: 'TVD (Msl)', value: '-' },
            distance: { label: 'Distance (m)', value: '-' },
          },
        });
      }
    }
  }, [outputPanel]);

  // Remove what this story added so a later story does not inherit stale rows.
  useEffect(
    () => () =>
      useOutputPanelState.getState().set(state => {
        const groups = { ...state.groups };
        delete groups.selected;
        delete groups.readout;
        return { groups };
      }),
    [],
  );

  useEffect(() => {
    if (args.selected)
      dispatchEvent(new WellboreSelectedEvent({ id: args.selected }));
  }, [args.selected]);

  useEffect(() => {
    function onSelect(event: WellboreSelectedEvent) {
      setSelected(event.detail.id);
      const wellbore = wellbores.find(d => d.id === event.detail.id);
      if (wellbore) {
        outputPanel.update('selected', wellbore.name, {
          status: wellbore.status,
          depth: wellbore.depthMdMsl.toFixed(1),
          kickoff: wellbore.kickoffDepthMsl?.toFixed(1) || '-',
          easting: wellbore.easting.toFixed(1),
          northing: wellbore.northing.toFixed(1),
          depthRef: wellbore.depthReferenceElevation.toFixed(1),
        });
      }
    }
    addEventListener(wellboreSelectedEventType, onSelect);

    return () => removeEventListener(wellboreSelectedEventType, onSelect);
  }, [outputPanel, wellbores]);

  useEffect(() => {
    return () => {
      highlighter.removeAll();
    };
  }, [highlighter]);

  return (
    <>
      <Highlighter />

      <UtmArea ref={crsRef} origin={origin} utmZone={utmZone}>
        {args.showCameraTarget && <CameraTargetMarker renderOrder={999} />}
        {!surface && (
          <BoxGrid
            size={gridSize}
            cellSize={args.gridCellSize}
            originValue={[origin[0], 0, origin[1]]}
            gridScale={[1, -1, -1]}
            position={gridPosition}
            gridLineWidth={6 / args.gridCellSize}
            backgroundOpacity={0.1}
            axesColor={args.colors.axesColor}
            background={args.colors.gridBackground}
            gridColorMajor={args.colors.gridColorMajor}
            gridColorMinor={args.colors.gridColorMinor}
            renderOrder={10}
          />
        )}

        {surface && (
          <UtmPosition
            easting={surface.header.xori}
            northing={surface.header.yori}
          >
            <Surface
              name="Surface"
              meta={surface}
              color={args.color}
              useColorRamp={args.useColorRamp}
              reverseRamp={args.reverseRamp}
              colorRamp={args.colorRamp}
              rampMin={surface.displayMin}
              rampMax={surface.displayMax}
              opacity={args.opacity}
              priority={9}
              renderOrder={10}
              maxError={args.maxError}
              wireframe={args.wireframe}
              contours={
                args.showContours && {
                  interval: args.contoursInterval,
                  major: 0,
                  colorMode: args.contoursColorMode,
                  factor: args.contoursColorModeFactor,
                  thickness: args.contoursThickness,
                  color: args.contoursColor,
                }
              }
              detail={
                args.surfaceDetail === 'none' ? undefined : args.surfaceDetail
              }
              doubleSide
              onPointerClick={(e: EventEmitterCallbackEvent) => {
                if (e.position && e.keys.shiftKey) {
                  dispatchEvent(
                    new CameraFocusAtPointEvent({
                      point: e.position,
                      distance: 1000,
                    }),
                  );
                }
              }}
            />
          </UtmPosition>
        )}

        <ObservableGroup
          updateRate={1000}
          snapTo={args.gridCellSize}
          padding={{ x0: 1000, x1: 1000, z0: 1000, z1: 1000, y0: 500 }}
          onChange={state => {
            setGridPosition(state.center);
            setGridSize(state.size);
          }}
        >
          <Wells
            wellbores={wellbores}
            included={included}
            selected={selected}
            renderWellbore={(wellbore, fromMsl, isSelected, isActiveWell) => {
              const color = isActiveWell
                ? colorScale(wellbore.name.replace(wellbore.well, '') || 'Main')
                : args.colors.wellbore;

              return (
                <UtmPosition
                  easting={wellbore.easting}
                  northing={wellbore.northing}
                >
                  <Wellbore
                    segmentsPerMeter={args.segmentsPerMeter}
                    simplificationThreshold={args.simplificationThreshold}
                    id={wellbore.id}
                    fromMsl={fromMsl}
                    onPointerClick={(event: EventEmitterCallbackEvent) => {
                      setSelected(event.ref);
                      dispatchEvent(
                        new WellboreSelectedEvent({
                          id: event.ref,
                          position: event.position,
                          flyTo: !event.keys.ctrlKey,
                        }),
                      );
                      console.log(event.ref);
                    }}
                    onPointerEnter={(event: EventEmitterCallbackEvent) => {
                      if (!isSelected) {
                        highlighter.highlight(event.target);
                      }
                      event.domElement.style.cursor = 'pointer';
                    }}
                    onPointerLeave={(event: EventEmitterCallbackEvent) => {
                      event.domElement.style.cursor = '';
                      highlighter.removeAll();
                      outputPanel.update('readout', '(none)', {
                        easting: '-',
                        northing: '-',
                        depth: '-',
                        distance: '-',
                      });
                    }}
                    onPointerMove={(event: EventEmitterCallbackEvent) => {
                      if (crsRef.current && event.position) {
                        const utmPos = crsRef.current.worldToUtm(
                          ...event.position,
                        );
                        let distance = '-';
                        if (event.position) {
                          v.set(
                            event.position[0],
                            event.position[1],
                            event.position[2],
                          );
                          distance = v.distanceTo(camera.position).toFixed(1);
                        }
                        outputPanel.update('readout', wellbore.name, {
                          easting: utmPos.easting.toFixed(1),
                          northing: utmPos.northing.toFixed(1),
                          depth: (-utmPos.altitude).toFixed(1),
                          distance,
                        });
                      }
                    }}
                  >
                    <WellboreBounds id={wellbore.id} fromMsl={fromMsl}>
                      <Distance
                        min={args.showCasingAndCompletion ? 10 : 0}
                        max={Infinity}
                      >
                        <Trajectory
                          name="Trajectory"
                          radius={0.1 * args.sizeMultiplier}
                          color={color}
                          priority={8}
                          radialSegments={8}
                        />
                      </Distance>
                      {args.showShoes && (
                        <Distance
                          min={args.showCasingAndCompletion ? 10 : 0}
                          max={2000}
                        >
                          <Shoes
                            radialSegments={32}
                            sizeMultiplier={args.sizeMultiplier * 1.3}
                            color={isSelected ? color : 'orange'}
                          />
                        </Distance>
                      )}
                      {(args.showFormationColumns ||
                        args.showFormationMarkers ||
                        args.showPerforations) && (
                        <Distance min={0} max={40000} onDemand>
                          {args.showFormationColumns && (
                            <WellboreFormationColumn
                              stratColumnId={stratColumnId}
                              startRadius={3}
                            />
                          )}
                          {args.showFormationMarkers && (
                            <FormationMarkers
                              stratColumnId={stratColumnId}
                              radialSegments={16}
                              baseRadius={4}
                              showAnnotations={isActiveWell}
                            />
                          )}
                          {args.showPerforations && (
                            <Perforations
                              renderOrder={10}
                              sizeMultiplier={args.sizeMultiplier}
                            />
                          )}
                        </Distance>
                      )}
                      {args.showCasingAndCompletion && (
                        <Distance min={0} max={10} onDemand>
                          <BasicTrajectory color={color} priority={8} />
                          <Casings
                            name="Casings"
                            radialSegments={16}
                            autoSlicePosition={true}
                            sliceAngle={Math.PI}
                            sizeMultiplier={args.sizeMultiplier}
                            shoeFactor={1.3}
                            opacity={args.casingOpacity}
                          />
                          <CompletionTools
                            name="Completion"
                            radialSegments={16}
                            sizeMultiplier={args.sizeMultiplier}
                          />
                        </Distance>
                      )}
                    </WellboreBounds>

                    {args.showDepthMarkers && isActiveWell && (
                      <DepthMarkers
                        interval={args.depthMarkerInterval}
                        priority={10}
                        depthReferencePoint="MSL"
                      />
                    )}
                    <WellboreLabel color="cyan" size={16} />
                  </Wellbore>
                  {isSelected && args.showSeismic && (
                    <WellboreSeismicSection
                      id={wellbore.id}
                      stepSize={3}
                      extension={1000}
                      minSize={1000}
                      opacity={args.opacity}
                    />
                  )}
                </UtmPosition>
              );
            }}
          />
        </ObservableGroup>
      </UtmArea>
    </>
  );
};

/**
 * Every wellbore of the demo field, laid out by `Wells`, with the components a field overview
 * typically uses. Each `Wellbore` has a `Trajectory`, its casing `Shoes`, its `Perforations` and a
 * `WellboreLabel`, and can add `FormationMarkers`, a `WellboreFormationColumn` and `DepthMarkers`.
 * Close up, `Casings` and `CompletionTools` take over from the trajectory
 * (`showCasingAndCompletion`): each part is shown only within its own range of distances
 * (`Distance`).
 *
 * Hover a wellbore to highlight it and read the position under the pointer in the output panel;
 * click it to select it and fly to it (ctrl+click selects it without moving). The output panel
 * then lists the selected wellbore's details, and the `WellMap` on the left lays out its well.
 * Space shows or hides the labels. A `BoxGrid` follows the wells (`ObservableGroup`) until you
 * pick a depth surface to draw instead (`surfaceId`).
 */
const meta = {
  title: 'Examples/Wells',
  loaders: [
    async () => {
      useOutputPanelState.setState({ groups: {} });
    },
  ],
  component: Example,
  argTypes: {
    surfaceId: {
      options: [undefined, ...Object.keys(storyArgs.surfaceOptions)],
      control: {
        type: 'select',
        labels: { undefined: '(none)', ...storyArgs.surfaceOptions },
      },
    },
    colorRamp: {
      options: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      control: {
        type: 'select',
        labels: {
          '0': 'rainbow',
          '1': 'jet',
          '2': 'portland',
          '3': 'earth',
          '4': 'plasma',
          '5': 'salinity',
          '6': 'seismic',
          '7': 'seismic2',
          '8': 'spectrum',
          '9': 'gray',
        },
      },
    },
    color: {
      control: {
        type: 'color',
      },
    },
    opacity: {
      control: {
        type: 'range',
        min: 0,
        max: 1,
        step: 0.01,
      },
    },
    maxError: {
      control: {
        type: 'range',
        min: 0.1,
        max: 10,
        step: 0.01,
      },
    },
    surfaceDetail: {
      options: ['none', ...SURFACE_DETAIL_PRESET_NAMES],
      control: { type: 'select' },
      description:
        'The surface\u2019s procedural relief up close (`Surface` `detail`): anchored in the scene, so nothing is set up per surface.',
    },
    contoursInterval: {
      options: [1, 2, 5, 10, 25, 50, 100, 250, 500],
      control: {
        type: 'select',
      },
    },
    contoursColorMode: {
      options: [0, 1, 2],
      control: {
        type: 'radio',
        labels: { '0': 'darken', '1': 'lighten', '2': 'mixed' },
      },
    },
    contoursThickness: {
      control: {
        type: 'range',
        min: 0.5,
        max: 5,
        step: 0.1,
      },
    },
    contoursColor: {
      control: {
        type: 'color',
      },
    },
    casingOpacity: {
      control: {
        type: 'range',
        min: 0,
        max: 1,
        step: 0.01,
      },
    },
    gridCellSize: {
      options: [250, 500, 1000],
      control: {
        type: 'select',
      },
    },
    segmentsPerMeter: {
      control: { type: 'range', min: 0.1, max: 2, step: 0.1 },
    },
    simplificationThreshold: {
      control: { type: 'range', min: 0, max: 0.0001, step: 0.000001 },
    },
    colors: { control: { disable: true } },
  },
  decorators: [
    PerformanceDecorator,
    EventEmitterDecorator,
    AnnotationsDecorator,
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    WellMapDecorator,
    OutputPanelDecorator,
    DataProviderDecorator,
  ],
} satisfies Meta<typeof Example>;

type Story = StoryObj<typeof meta>;

const commonArgs = {
  surfaceId: undefined,
  useColorRamp: true,
  reverseRamp: false,
  color: 'white',
  colorRamp: 0,
  opacity: 0.98,
  maxError: 5,
  wireframe: false,
  surfaceDetail: 'sand' as const,
  showContours: false,
  contoursColorMode: ContourColorMode.darken,
  contoursColorModeFactor: 0.5,
  contoursInterval: 10,
  contoursThickness: 0.8,
  contoursColor: '#000000',
  depthMarkerInterval: 250,
  showFormationMarkers: false,
  showFormationColumns: false,
  showShoes: true,
  showDepthMarkers: false,
  showCasingAndCompletion: false,
  showPerforations: true,
  showSeismic: false,
  showCameraTarget: false,
  sizeMultiplier: 3,
  casingOpacity: 1,
  gridCellSize: 500,
  segmentsPerMeter: 0.1,
  simplificationThreshold: 0,
};

/**
 * The demo field on a dark background. Pick a surface (`surfaceId`) and try its colours
 * (`useColorRamp`, `colorRamp`, `opacity`), contours (`showContours`) and close-up relief
 * (`surfaceDetail`); Shift+click the surface to fly to that point. `showSeismic` draws a seismic
 * section along the selected wellbore.
 */
export const Default: Story = {
  args: {
    ...commonArgs,
    colors: {
      wellbore: '#444',
      axesColor: '#eee',
    },
  },
  parameters: {
    scale: 1000,
    cameraPosition: [0, 15000, 20000],
    cameraTarget: [0, 0, 0],
    colorScale,
    //background: '#000'
  },
};

/** The Default story on a light background, with a light grid and darker axes. */
export const Light: Story = {
  args: {
    ...commonArgs,
    colors: {
      wellbore: '#565656',
      gridColorMajor: '#ddd',
      gridColorMinor: '#eee',
      gridBackground: '#fff',
      axesColor: '#555',
    },
  },
  parameters: {
    scale: 1000,
    cameraPosition: [0, 15000, 20000],
    cameraTarget: [0, 0, 0],
    colorScale,
    background: '#eee',
  },
};

export default meta;
