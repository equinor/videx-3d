import { Line } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Color,
  DoubleSide,
  type Mesh,
  type MeshBasicMaterial,
  ShapeGeometry,
} from 'three';
import { Grid } from '../../components/Grids/Grid/Grid';
import { Surface } from '../../components/Surfaces/Surface';
import { UtmArea } from '../../components/UtmArea/UtmArea';
import { UtmPosition } from '../../components/UtmArea/UtmPosition';
import { demoCrs, demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import { useStoreRecord } from '../../storybook/hooks/useStoreRecord';
import { useWellborePaths } from '../../storybook/hooks/useWellborePaths';
import storyArgs from '../../storybook/story-args.json';
import type { SurfaceMeta } from '../data/types/SurfaceMeta';
import type { Vec2, Vec3 } from '../types/common';
import {
  type Boundary,
  boundaryOutline,
  enclosingCircle,
  orientedBounds,
} from './boundary';
import {
  type PlanarPolygonCoordinates,
  PlanarGeometry,
  type PlanarPolygonGeometry,
} from './planar-geometry';
import { pointInPolygon } from './polygon-outline';
import { createSurfaceOutline } from './surface-outline';
import { createWellboreOutline } from './wellbore-outline';

const OUTLINE_COLOR = '#ffffff';
const BOUNDS_COLOR = '#f06292';
const WELL_COLOR = '#ffb74d';
const INSIDE = new Color('#76ff03');
const OUTSIDE = new Color('#ff5252');

// Shapes are drawn in the XY plane, north up, and laid down on the ground by a turn about X.
const northUp = ([x, z]: Vec2): Vec2 => [x, -z];
const onGround = (ring: Vec2[]): Vec3[] => {
  const points = ring.map(([x, z]): Vec3 => [x, 0, z]);
  points.push(points[0]);
  return points;
};

const BOUNDS = {
  none: null,
  box: (points: Vec2[]): Boundary => orientedBounds(points),
  circle: (points: Vec2[]): Boundary => enclosingCircle(points),
};

type OutlineArgs = {
  bounds: keyof typeof BOUNDS;
  probe: boolean;
};

/** An outline, filled, with the bounds about it and a probe that follows the pointer. */
const Outline = ({
  polygon,
  bounds,
  probe,
}: OutlineArgs & { polygon: PlanarPolygonGeometry }) => {
  const rings = useMemo(() => boundaryOutline(polygon), [polygon]);

  const fill = useMemo(() => {
    const flipped = PlanarGeometry.fromPolygonCoordinates(
      polygon.coordinates as PlanarPolygonCoordinates,
      northUp,
    ) as PlanarPolygonGeometry;
    return new ShapeGeometry(flipped.toShapes()).rotateX(-Math.PI / 2);
  }, [polygon]);
  useEffect(() => () => fill.dispose(), [fill]);

  const around = useMemo(() => {
    const find = BOUNDS[bounds];
    return find ? boundaryOutline(find(rings.flat()), 96)[0] : null;
  }, [bounds, rings]);

  const marker = useRef<Mesh>(null);
  const move = useCallback(
    ({ point }: ThreeEvent<PointerEvent>) => {
      if (!marker.current) return;
      const inside = pointInPolygon(
        point.x,
        point.z,
        polygon.coordinates as PlanarPolygonCoordinates,
      );
      marker.current.visible = true;
      marker.current.position.set(point.x, 0, point.z);
      (marker.current.material as MeshBasicMaterial).color.copy(
        inside ? INSIDE : OUTSIDE,
      );
    },
    [polygon],
  );

  return (
    <>
      <mesh geometry={fill} renderOrder={1}>
        <meshBasicMaterial
          color={OUTLINE_COLOR}
          side={DoubleSide}
          transparent
          opacity={0.12}
          depthWrite={false}
          depthTest={false}
        />
      </mesh>
      {rings.map((ring, i) => (
        <Line
          key={i}
          points={onGround(ring)}
          color={OUTLINE_COLOR}
          lineWidth={2.5}
          depthTest={false}
          transparent
          renderOrder={2}
        />
      ))}
      {around && (
        <Line
          points={onGround(around)}
          color={BOUNDS_COLOR}
          lineWidth={1.5}
          depthTest={false}
          transparent
          renderOrder={2}
        />
      )}
      {probe && (
        <>
          <mesh rotation-x={-Math.PI / 2} onPointerMove={move}>
            <planeGeometry args={[100000, 100000]} />
            <meshBasicMaterial visible={false} />
          </mesh>
          <mesh ref={marker} visible={false} renderOrder={3}>
            <sphereGeometry args={[60, 24, 12]} />
            <meshBasicMaterial depthTest={false} transparent />
          </mesh>
        </>
      )}
    </>
  );
};

const HELPER = 'Helper';
const AROUND = 'The outline';

const outlineArgs: OutlineArgs = { bounds: 'none', probe: true };

const outlineArgTypes = {
  bounds: {
    options: Object.keys(BOUNDS),
    control: {
      type: 'inline-radio',
      labels: {
        none: 'none',
        box: 'orientedBounds',
        circle: 'enclosingCircle',
      },
    },
    description:
      'The smallest turned box (`orientedBounds`) or circle (`enclosingCircle`) that holds the outline, in pink. Either is a `boundary` a `World` or a `SceneryStage` takes.',
    table: { category: AROUND },
  },
  probe: {
    control: { type: 'boolean' },
    description:
      'A dot under the pointer: green where `pointInPolygon` says it is inside, red outside, holes included.',
    table: { category: AROUND },
  },
} as const;

/**
 * Turn data into a polygon: the outline of a field from its wells (`createWellboreOutline`), or
 * of a surface from where it has data (`createSurfaceOutline`). Both give a
 * `PlanarPolygonGeometry` in the scene's X/Z, with as many parts and holes as the data has, and
 * that polygon is what the rest of the library takes: a `ZoneStack`'s, a `SceneryStage`'s or a
 * `World`'s `boundary`, or the mask of `createClippedSurface`.
 *
 * ```ts
 * import { createWellboreOutline, orientedBounds, pointInPolygon } from '@equinor/videx-3d/sdk';
 *
 * // A polyline per well, [x, z] in the scene.
 * const outline = createWellboreOutline(paths, { radius: 500 });
 *
 * pointInPolygon(x, z, outline.coordinates); // true or false
 * ```
 *
 * Move the pointer over an outline to test points against it, and draw the smallest box or
 * circle about it with `bounds`.
 */
const meta = {
  title: 'SDK/Outlines',
  decorators: [
    Canvas3dDecorator,
    GeneratorsProviderDecorator,
    DataProviderDecorator,
  ],
  parameters: {
    scale: 1000,
    autoClear: true,
    background: '#10161c',
    // Straight down, but for a hair that keeps north up.
    cameraPosition: [1300, 6000, 101],
    cameraTarget: [1300, 0, 100],
  },
} satisfies Meta;

export default meta;

type WellboresArgs = OutlineArgs & {
  radius: number;
  cellSize: number;
  simplify: number;
  feather: number;
  smoothing: number;
};

const WellboresStory = ({
  radius,
  cellSize,
  simplify,
  feather,
  smoothing,
  ...look
}: WellboresArgs) => {
  const paths = useWellborePaths();
  const outline = useMemo(
    () =>
      createWellboreOutline(paths, {
        radius,
        cellSize,
        simplify,
        feather,
        smoothing,
      }),
    [paths, radius, cellSize, simplify, feather, smoothing],
  );
  return (
    <>
      <Grid
        plane="xz"
        size={[24000, 24000]}
        cellSize={1000}
        subDivisions={2}
        backgroundOpacity={0}
      />
      {paths.map((path, i) => (
        <Line
          key={i}
          points={path.map(([x, z]): Vec3 => [x, 0, z])}
          color={WELL_COLOR}
          lineWidth={1.5}
          depthTest={false}
          renderOrder={1}
        />
      ))}
      {outline && <Outline polygon={outline} {...look} />}
    </>
  );
};

/**
 * The demo field's outline from its wells, seen from above: every trajectory (orange) given a
 * margin of `radius` metres, and the margins joined where they meet. Shrink the `radius` below
 * 100 m and the outline follows each well, with holes between them. `cellSize` and `simplify`
 * trade detail for speed; `feather` and `smoothing` round it.
 */
export const Wellbores: StoryObj<WellboresArgs> = {
  args: {
    radius: 500,
    cellSize: 100,
    simplify: 60,
    feather: 1,
    smoothing: 2,
    ...outlineArgs,
  },
  argTypes: {
    radius: {
      control: { type: 'range', min: 50, max: 2500, step: 50 },
      description: 'The margin about each trajectory, metres (`radius`).',
      table: { category: HELPER },
    },
    cellSize: {
      control: { type: 'range', min: 10, max: 500, step: 10 },
      description:
        'The cells the outline is traced on, metres (`cellSize`): never more than a third of the `radius`, whatever is asked for.',
      table: { category: HELPER },
    },
    simplify: {
      control: { type: 'range', min: 0, max: 500, step: 10 },
      description:
        'How far a trajectory may be moved to save points before it is given its margin, metres (`simplify`): 0 keeps every point. Default an eighth of the `radius`.',
      table: { category: HELPER },
    },
    feather: {
      control: { type: 'range', min: 0, max: 6, step: 1 },
      description: 'Passes of blur that round its corners (`feather`).',
      table: { category: HELPER },
    },
    smoothing: {
      control: { type: 'range', min: 0, max: 10, step: 1 },
      description: 'How strongly the traced line is smoothed (`smoothing`).',
      table: { category: HELPER },
    },
    ...outlineArgTypes,
  },
  render: args => <WellboresStory {...args} />,
};

type SurfaceArgs = OutlineArgs & {
  surfaceId: string;
  below: number;
  smoothing: number;
  minRingArea: number;
  showSurface: boolean;
};

// The top of the Hugin formation: the demo field's reservoir.
const HUGIN = '1f7c7090ce5eaa5b2aa31e8093c7c3f7';

const SurfaceStory = ({
  surfaceId,
  below,
  smoothing,
  minRingArea,
  showSurface,
  ...look
}: SurfaceArgs) => {
  const surface = useStoreRecord<SurfaceMeta>('surface-meta', surfaceId);
  const values = useStoreRecord<Float32Array>('surface-values', surfaceId);

  // Metres above the surface's deepest point: how the store holds its values.
  const level = surface ? (surface.max - surface.min) * (1 - below / 100) : 0;

  const outline = useMemo(() => {
    if (!surface || !values) return null;
    // What lies deeper is marked as having no data (-1), and so is left out.
    const shallow = values.map(value => (value < level ? -1 : value));
    // Where the surface's `UtmPosition` puts its grid's origin.
    const at = demoCrs.utmToWorld(surface.header.xori, surface.header.yori, 0);
    return createSurfaceOutline(shallow, surface.header, {
      worldPosition: [at.x, at.z],
      smoothing,
      minRingArea: minRingArea * 1e6,
    });
  }, [surface, values, level, smoothing, minRingArea]);

  return (
    <UtmArea frame={demoFrame}>
      {surface && showSurface && (
        <UtmPosition
          easting={surface.header.xori}
          northing={surface.header.yori}
          altitude={surface.max - level}
        >
          <Surface
            meta={surface}
            useColorRamp
            contours={{ interval: 25, major: 4 }}
          />
        </UtmPosition>
      )}
      {outline && <Outline polygon={outline} {...look} />}
    </UtmArea>
  );
};

/**
 * The outline of the part of a surface above a level, as a fluid contact cuts a reservoir: the
 * grid's deeper nodes are marked as having no data, and `createSurfaceOutline` traces what is
 * left. At `below` 100 nothing is cut, and the outline is that of the surface's own data. Raise
 * the level and it follows the contours up, splitting where the structure has more than one top.
 */
export const SurfaceData: StoryObj<SurfaceArgs> = {
  name: 'Surface',
  args: {
    surfaceId: HUGIN,
    below: 45,
    smoothing: 1,
    minRingArea: 0.02,
    showSurface: true,
    ...outlineArgs,
  },
  argTypes: {
    surfaceId: {
      options: Object.keys(storyArgs.surfaceOptions),
      control: { type: 'select', labels: storyArgs.surfaceOptions },
      description: 'The surface, from the demo store.',
      table: { category: HELPER },
    },
    below: {
      control: { type: 'range', min: 5, max: 100, step: 1 },
      description:
        'How far down from its top the surface is kept, in percent of its height: 100 keeps all of it.',
      table: { category: HELPER },
    },
    smoothing: {
      control: { type: 'range', min: 0, max: 10, step: 1 },
      description:
        'How strongly the traced line is smoothed (`smoothing`): 0 follows the grid\u2019s cells exactly, in steps.',
      table: { category: HELPER },
    },
    minRingArea: {
      control: { type: 'range', min: 0, max: 1, step: 0.01 },
      description:
        'Parts and holes smaller than this are left out, km\u00b2 (`minRingArea`).',
      table: { category: HELPER },
    },
    showSurface: {
      control: { type: 'boolean' },
      description: 'The surface under its outline, coloured by depth.',
      table: { category: AROUND },
    },
    ...outlineArgTypes,
  },
  parameters: {
    cameraPosition: [1300, 8000, -599],
    cameraTarget: [1300, 0, -600],
  },
  render: args => <SurfaceStory {...args} />,
};
