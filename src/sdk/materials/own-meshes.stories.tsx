import { useFrame, useThree } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import {
  CatmullRomCurve3,
  type Group,
  Matrix4,
  MeshStandardMaterial,
  TubeGeometry,
  Vector3,
} from 'three';
import { GeoRelief } from '../../components/Layers/GeoRelief';
import { Scenery } from '../../components/Scenery/Scenery';
import { ScenerySea } from '../../components/Scenery/ScenerySea';
import { Wgs84Position } from '../../components/UtmArea/Wgs84Position';
import { useWorld } from '../../components/World/world-context';
import { World } from '../../components/World/World';
import {
  reportSceneryProgress,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../storybook/components/scenery-controls';
import { SceneryGlobalRelief } from '../../storybook/components/scenery-features';
import { demoFrame } from '../../storybook/data/demo-crs';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import { SceneryGenerators } from '../../storybook/decorators/scenery-generators';
import { greatCircleSteps, type LonLat } from '../layers/geo-lines';
import {
  geoFrameLocation,
  geoFrameLonLat,
  geoFrameXZ,
  placeGeoPoint,
} from '../projection/geo-frame';
import {
  geoFrameMatrix,
  globeUprightMatrix,
  releaseObjectMatrix,
  setObjectMatrix,
} from '../projection/place-frame';
import type { Boundary } from '../geometries/boundary';
import type { Vec3 } from '../types/common';
import { applyGlobe } from './apply-globe';
import type { WaterTintBy } from '../weather/water-optics';
import { waterTintByArgType } from '../../storybook/components/water-optics-controls';
import { SceneryInWater } from '../../components/Scenery/SceneryInWater';
import { SceneryStage } from '../../components/Scenery/SceneryStage';
import { applyWaterTint, sceneWaterBody } from './water-body';

// Where the globe is cut flat for the demo field: what lies in it is drawn as it is.
const FIELD: Boundary = { centre: [0, 0], radius: 8000 };
const ORANGE = '#ff7a1a';

const { longitude, latitude } = geoFrameLocation(demoFrame);
const FIELD_LON_LAT: LonLat = [longitude, latitude];

/**
 * How to draw three.js meshes of your own under a `Scenery`. The seabed and the geographic layers
 * follow the Earth's curve by themselves, and a mesh of yours knows nothing of it, so far from the
 * field it floats over the sea. Nor does it know of the water, where the sea leaves its tint to what
 * lies in it (its `tintBy` `'depth'`): there it stands out bright and clear. Each helper here mends
 * one of those:
 *
 * | Your mesh is | Use |
 * | --- | --- |
 * | long, and leaves the field (a pipeline, a route) | `applyGlobe` on its material |
 * | in the sea | `SceneryInWater` around it; or, on its material alone, `applyWaterTint` |
 * | an object far away | `Wgs84Position`; or, without React, `geoFrameMatrix` and `setObjectMatrix` |
 *
 * ```tsx
 * import { applyGlobe, applyWaterTint, sceneWaterBody } from '@equinor/videx-3d/sdk';
 *
 * const { globe } = useWorld();
 * const scene = useThree(state => state.scene);
 *
 * // Once, where the material is made: nothing to update each frame.
 * const material = useMemo(() => {
 *   const material = new MeshStandardMaterial();
 *   applyGlobe(material, globe);
 *   applyWaterTint(material, sceneWaterBody(scene));
 *   return material;
 * }, [globe, scene]);
 * ```
 *
 * Over the field itself, the `World`'s `boundary`, the globe is flat, and nothing needs placing.
 */
const meta = {
  title: 'SDK/Own meshes in a Scenery',
  decorators: [
    Canvas3dDecorator,
    // The seabed's tiles, built by a generator.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 3000000,
    autoClear: true,
    // The Scenery lights the scene.
    ownLighting: () => true,
  },
} satisfies Meta;

export default meta;

const HELPER = 'Helper';
const hiddenProgress = sceneryHiddenArgTypes(sceneryProgressArgs);

type RouteArgs = { applyGlobe: boolean } & ProgressArgs;

// Kårstø, on the coast.
const LANDFALL: LonLat = [5.51, 59.28];
const ROUTE: LonLat[] = [
  FIELD_LON_LAT,
  ...greatCircleSteps(FIELD_LON_LAT, LANDFALL, 2000),
];
const ROUTE_RADIUS = 500;
// The posts along it, one every 30 km or so, and one at its end.
const POSTS = ROUTE.filter((_, i) => i > 0 && i % 15 === 0).concat([LANDFALL]);
const POST_HEIGHT = 5000;

const Route = ({ placed }: { placed: boolean }) => {
  const globe = useWorld()!.globe;

  const geometry = useMemo(() => {
    const toXZ = geoFrameXZ(demoFrame);
    // Flat, as on a map: scene X/Z, and the height over the sea as Y.
    const points = ROUTE.map(([lon, lat]) => {
      const [x, z] = toXZ(lon, lat);
      return new Vector3(x, ROUTE_RADIUS, z);
    });
    return new TubeGeometry(
      new CatmullRomCurve3(points),
      points.length,
      ROUTE_RADIUS,
      12,
    );
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(() => {
    const material = new MeshStandardMaterial({ color: ORANGE });
    return placed ? applyGlobe(material, globe) : material;
  }, [placed, globe]);
  useEffect(() => () => material.dispose(), [material]);

  // Not culled: three.js would test where the tube lies flat, not where the globe has it.
  return <mesh geometry={geometry} material={material} frustumCulled={false} />;
};

const RouteStory = ({ applyGlobe: placed }: RouteArgs) => (
  <World frame={demoFrame} boundary={FIELD}>
    <SceneryGenerators>
      <Scenery onProgress={reportSceneryProgress}>
        <ScenerySea level={0} depth={100} />
      </Scenery>
      <SceneryGlobalRelief depth={100} />
    </SceneryGenerators>
    <Route placed={placed} />
    {POSTS.map(([long, lat]) => (
      <Wgs84Position key={long} long={long} lat={lat}>
        <mesh position={[0, POST_HEIGHT / 2, 0]}>
          <cylinderGeometry args={[350, 350, POST_HEIGHT, 16]} />
          <meshStandardMaterial color="#ffffff" />
        </mesh>
      </Wgs84Position>
    ))}
  </World>
);

/**
 * A route from the demo field to the coast, 230 km long: a plain tube, its points along the
 * great circle (`greatCircleSteps`) and laid out flat as on a map. The white posts stand on the
 * Earth along it, 5 km tall. With `applyGlobe` on the tube's material it lies on the sea at every
 * post. Turn it off and the sea curves away under the tube, which reaches the coast some 4 km up
 * in the air.
 */
export const LongRoute: StoryObj<RouteArgs> = {
  args: { ...sceneryProgressArgs, applyGlobe: true },
  argTypes: {
    ...hiddenProgress,
    applyGlobe: {
      control: { type: 'boolean' },
      description:
        'The tube\u2019s material placed on the globe, vertex by vertex (`applyGlobe(material, globe)`), or left as three.js draws it.',
      table: { category: HELPER },
    },
  },
  parameters: {
    cameraPosition: [150000, 14000, 40000],
    cameraTarget: [160000, -2500, -70000],
  },
  render: args => <RouteStory {...args} />,
};

type InTheWaterArgs = {
  tintBy: WaterTintBy;
  helper: 'SceneryInWater' | 'applyWaterTint' | 'none';
  clarity: number;
} & ProgressArgs;

const WATER_DEPTH = 60;
// Two rows of poles from the seabed to just under the surface, away from the camera.
const POLES: Vec3[] = Array.from({ length: 24 }, (_, i) => [
  12 + 10 * Math.floor(i / 2),
  -WATER_DEPTH / 2 - 2,
  i % 2 ? 7 : -7,
]);

const Poles = ({ tinted }: { tinted: boolean }) => {
  const scene = useThree(state => state.scene);
  const material = useMemo(() => {
    const material = new MeshStandardMaterial({ color: '#f2ead8' });
    return tinted ? applyWaterTint(material, sceneWaterBody(scene)) : material;
  }, [tinted, scene]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <>
      {POLES.map(position => (
        <mesh key={position.join()} position={position} material={material}>
          <cylinderGeometry args={[1, 1, WATER_DEPTH - 4, 24]} />
        </mesh>
      ))}
    </>
  );
};

const InTheWaterStory = ({ tintBy, helper, clarity }: InTheWaterArgs) => {
  const optics = useMemo(() => ({ clarity }), [clarity]);
  return (
    <World frame={demoFrame} boundary={FIELD}>
      <SceneryGenerators>
        <Scenery onProgress={reportSceneryProgress}>
          <ScenerySea
            level={0}
            depth={WATER_DEPTH}
            optics={optics}
            tintBy={tintBy}
          />
          {/* What lies under the sea is seen through it over a stage alone. */}
          <SceneryStage />
        </Scenery>
        {/* No layers: the flat seabed alone. */}
        <GeoRelief depth={WATER_DEPTH} />
      </SceneryGenerators>
      {helper === 'SceneryInWater' ? (
        <SceneryInWater>
          <Poles tinted={false} />
        </SceneryInWater>
      ) : (
        <Poles tinted={helper === 'applyWaterTint'} />
      )}
    </World>
  );
};

/**
 * Seen from in the water: two rows of poles from the seabed to just under the surface, in a stock
 * three.js material, in a sea that leaves its tint to what lies in it (`tintBy` `'depth'`). In a
 * `SceneryInWater`, or with `applyWaterTint` on their material, they darken with depth and fade into
 * the water with distance, as the seabed under them does. With neither, every pole is as clear as
 * the first, down to the seabed. `sceneWaterBody(scene)` is the water `applyWaterTint` reads:
 * whichever sea the scene draws keeps it up to date, so a change of its `clarity` reaches the poles
 * too. With `tintBy` `'surface'`, the default of a sea, the scene's fog does it for every mesh, and
 * neither helper touches a material.
 */
export const InTheWater: StoryObj<InTheWaterArgs> = {
  args: {
    ...sceneryProgressArgs,
    tintBy: 'depth',
    helper: 'SceneryInWater',
    clarity: 40,
  },
  argTypes: {
    ...hiddenProgress,
    tintBy: waterTintByArgType('Scene'),
    helper: {
      control: { type: 'inline-radio' },
      options: ['SceneryInWater', 'applyWaterTint', 'none'],
      description:
        'What has the poles take the water: a `SceneryInWater` around them, `applyWaterTint(material, sceneWaterBody(scene))` on their material, or nothing, as three.js draws them.',
      table: { category: HELPER },
    },
    clarity: {
      control: { type: 'range', min: 5, max: 300, step: 5 },
      description:
        'How far one sees in the sea, metres (`ScenerySea`\u2019s `optics.clarity`). The poles are told nothing: they read the scene\u2019s water.',
      table: { category: 'Scene' },
    },
  },
  parameters: {
    cameraPosition: [-8, -22, 1],
    cameraTarget: [60, -28, 0],
  },
  render: args => <InTheWaterStory {...args} />,
};

type FarAwayArgs = {
  placement: 'flat' | 'geoFrameMatrix' | 'globeUprightMatrix';
} & ProgressArgs;

// 70 km west of the field, over open sea.
const FAR_LON_LAT = geoFrameLonLat(demoFrame)(-70000, 0) as LonLat;

const toPoint = new Matrix4();

/** Its children, drawn about the origin, put at a longitude and latitude. */
const Placed = ({
  lonLat: [lon, lat],
  placement,
  children,
}: {
  lonLat: LonLat;
  placement: FarAwayArgs['placement'];
  children: ReactNode;
}) => {
  const { globe, frame } = useWorld()!;
  const group = useRef<Group>(null);
  const place = useMemo(
    () => ({
      flat: placeGeoPoint(lon, lat, frame),
      matrix: new Matrix4(),
      point: new Vector3(),
    }),
    [lon, lat, frame],
  );

  useEffect(() => {
    const object = group.current;
    return () => {
      if (object) releaseObjectMatrix(object);
    };
  }, []);

  // Every frame, as the globe may change under it: a few vector operations, and
  // `setObjectMatrix` does nothing while the matrix is the same.
  useFrame(() => {
    if (!group.current) return;
    const { flat, matrix, point } = place;
    if (placement === 'globeUprightMatrix') {
      // Drawn flat at its X/Z, then stood upright on the globe there.
      globe.geodetic(lat, lon, 0, point);
      globeUprightMatrix(globe, point, matrix);
      matrix.multiply(toPoint.makeTranslation(point.x, globe.level, point.z));
    } else {
      // Drawn about its own origin: flat, or on the globe.
      geoFrameMatrix(flat, placement === 'flat' ? null : globe, matrix);
    }
    setObjectMatrix(group.current, matrix);
  });

  return <group ref={group}>{children}</group>;
};
const LEGS: Vec3[] = [
  [-35, 20, -35],
  [35, 20, -35],
  [35, 20, 35],
  [-35, 20, 35],
];

/** A platform of plain meshes, its foot at the origin. */
const Platform = () => (
  <group>
    {LEGS.map(position => (
      <mesh key={position.join()} position={position}>
        <cylinderGeometry args={[6, 6, 40, 16]} />
        <meshStandardMaterial color="#e8c04a" />
      </mesh>
    ))}
    <mesh position={[0, 52, 0]}>
      <boxGeometry args={[110, 24, 110]} />
      <meshStandardMaterial color={ORANGE} />
    </mesh>
    <mesh position={[25, 114, 25]}>
      <cylinderGeometry args={[3, 14, 100, 4]} />
      <meshStandardMaterial color="#d8dde2" />
    </mesh>
  </group>
);

const FarAwayStory = ({ placement }: FarAwayArgs) => (
  <World frame={demoFrame} boundary={FIELD}>
    <SceneryGenerators>
      <Scenery onProgress={reportSceneryProgress}>
        <ScenerySea level={0} depth={100} />
      </Scenery>
      <GeoRelief depth={100} />
    </SceneryGenerators>
    <Placed lonLat={FAR_LON_LAT} placement={placement}>
      <Platform />
    </Placed>
  </World>
);

/**
 * A platform 70 km from the field, where the sea lies some 380 m below the field's.
 * `geoFrameMatrix`, given where the point lies (`placeGeoPoint`), makes the matrix that stands it
 * on the sea there, upright and facing true north; `globeUprightMatrix` does the same for what
 * is drawn at its place on the map already. `setObjectMatrix` gives either to an object, which
 * three.js then leaves alone. Set `placement` to `flat` and the platform hangs high over the sea.
 *
 * In React, a `Wgs84Position` in the `World` does all of this for you.
 */
export const FarAway: StoryObj<FarAwayArgs> = {
  args: { ...sceneryProgressArgs, placement: 'geoFrameMatrix' },
  argTypes: {
    ...hiddenProgress,
    placement: {
      options: ['flat', 'geoFrameMatrix', 'globeUprightMatrix'],
      control: { type: 'inline-radio' },
      description:
        'How the platform is placed. `flat`: at its X/Z on the map, at the field\u2019s sea level. `geoFrameMatrix`: drawn about its own origin, then put on the globe. `globeUprightMatrix`: drawn at its X/Z, then stood upright on the globe; it holds anywhere on the Earth.',
      table: { category: HELPER },
    },
  },
  parameters: {
    cameraPosition: [-69500, -330, 750],
    cameraTarget: [-70000, -160, 0],
  },
  render: args => <FarAwayStory {...args} />,
};
