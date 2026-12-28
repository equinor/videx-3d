import type { CameraControls } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Fragment, useEffect, useMemo } from 'react';
import {
  BufferAttribute,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  MeshStandardMaterial,
  Quaternion,
  TubeGeometry,
  Vector3,
} from 'three';
import type { Boundary } from '../../sdk/geometries/boundary';
import type { Vec3 } from '../../sdk/types/common';
import {
  reportReliefProgress,
  reportSceneryProgress,
  sceneryDecorators,
  sceneryHiddenArgTypes,
  sceneryProgressArgs,
} from '../../storybook/components/scenery-controls';
import { StoryOitPipeline } from '../../storybook/components/scenery-story-rendering';
import { SubseaTemplate } from '../../storybook/components/SubseaTemplate';
import { Tanker } from '../../storybook/components/Tanker/Tanker';
import {
  waterClarityArgType,
  waterClaritySwitchArgType,
  waterClaritySwitchOf,
  waterColorArgType,
  waterTintByArgType,
  type WaterClaritySwitch,
} from '../../storybook/components/water-optics-controls';
import { demoFrame } from '../../storybook/data/demo-crs';
import {
  SHORE_DEPTH,
  SHORE_RELIEF_ID,
  shoreHeight,
} from '../../storybook/data/relief-sources';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { DataProviderDecorator } from '../../storybook/decorators/data-provider-decorator';
import { GeneratorsProviderDecorator } from '../../storybook/decorators/generators-provider-decorator';
import type { ProgressArgs } from '../../storybook/decorators/progress-decorator';
import { SceneryGenerators } from '../../storybook/decorators/scenery-generators';
import storyArgs from '../../storybook/story-args.json';
import { GeoRelief } from '../Layers/GeoRelief';
import { Trajectory } from '../Wellbores/Trajectory/Trajectory';
import { Wellbore } from '../Wellbores/Wellbore/Wellbore';
import { World } from '../World/World';
import type { WaterTintBy } from '../../sdk/weather/water-optics';
import { Scenery } from './Scenery';
import { SceneryInWater } from './SceneryInWater';
import { ScenerySea } from './ScenerySea';
import { SceneryStage } from './SceneryStage';

const AREA: Boundary = { centre: [0, 0], radius: 8000 };
const LAYERS = [{ id: SHORE_RELIEF_ID, feather: 500 }];

// Where the objects stand, scene X/Z: the water deepens by 12 m every 100 m along X.
const POLES = Array.from({ length: 13 }, (_, i) => 50 + 75 * i);
const JACKET: [number, number] = [560, -95];
const TEMPLATE: [number, number] = [700, 95];
const GLASS: Vec3 = [430, -28, 65];
const TANKER: Vec3 = [760, 0, -330];
const WELL_RAISED = storyArgs.waterDepth + 18;

const BAND = 10;
const BANDS = [new Color('#ff7a1a'), new Color('#f4f1e6')];

/** A pole's depth bands: a new colour every 10 m down from the sea's level. */
const createPole = (x: number) => {
  const top = -1;
  const foot = shoreHeight(x, 0) - 2;
  const height = top - foot;
  // A ring of vertices either side of every band's edge, so no colour runs into the next.
  const edges = [top];
  for (let y = -BAND; y > foot; y -= BAND) edges.push(y, y);
  edges.push(foot);
  const geometry = new CylinderGeometry(
    1.6,
    1.6,
    height,
    20,
    edges.length - 1,
    true,
  );
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  const perRing = position.count / edges.length;
  for (let ring = 0; ring < edges.length; ring++) {
    // Two rings to a band: the one that opens it and the one that closes it.
    const color = BANDS[Math.floor(ring / 2) % 2];
    for (let i = 0; i < perRing; i++) {
      const at = ring * perRing + i;
      position.setY(at, edges[ring]);
      color.toArray(colors, at * 3);
    }
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
};

const Poles = () => {
  const geometries = useMemo(() => POLES.map(createPole), []);
  const material = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
    [],
  );
  useEffect(
    () => () => {
      geometries.forEach(geometry => geometry.dispose());
      material.dispose();
    },
    [geometries, material],
  );
  return (
    <>
      {geometries.map((geometry, i) => (
        <mesh
          key={POLES[i]}
          geometry={geometry}
          material={material}
          position={[POLES[i], 0, 0]}
        />
      ))}
    </>
  );
};

const UP = new Vector3(0, 1, 0);

/** A round member between two points. */
const Member = ({
  from,
  to,
  radius,
  material,
}: {
  from: Vec3;
  to: Vec3;
  radius: number;
  material: MeshStandardMaterial;
}) => {
  const { position, quaternion, length } = useMemo(() => {
    const a = new Vector3(...from);
    const along = new Vector3(...to).sub(a);
    return {
      position: a.clone().addScaledVector(along, 0.5),
      quaternion: new Quaternion().setFromUnitVectors(
        UP,
        along.clone().normalize(),
      ),
      length: along.length(),
    };
  }, [from, to]);
  return (
    <mesh position={position} quaternion={quaternion} material={material}>
      <cylinderGeometry args={[radius, radius, length, 12]} />
    </mesh>
  );
};

/** A platform's jacket, from the seabed up through the surface, and its deck. */
const Jacket = () => {
  const [x, z] = JACKET;
  const material = useMemo(
    () =>
      new MeshStandardMaterial({
        color: '#e8c04a',
        roughness: 0.6,
        metalness: 0.2,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  const members = useMemo(() => {
    const foot = shoreHeight(x, z);
    const top = 18;
    const half = (y: number) => 13 + (9 * (top - y)) / (top - foot);
    const corner = (i: number, y: number): Vec3 => {
      const h = half(y);
      return [i === 1 || i === 2 ? h : -h, y, i > 1 ? h : -h];
    };
    const levels = [top, -8, -30, -52, foot];
    const parts: { from: Vec3; to: Vec3; radius: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      parts.push({
        from: corner(i, foot - 2),
        to: corner(i, top),
        radius: 1.1,
      });
      levels.forEach((y, k) => {
        if (k > 0 && k < levels.length - 1)
          parts.push({ from: corner(i, y), to: corner(j, y), radius: 0.55 });
        if (k > 0)
          parts.push({
            from: corner(i, y),
            to: corner(j, levels[k - 1]),
            radius: 0.5,
          });
      });
    }
    return parts;
  }, [x, z]);
  return (
    <group position={[x, 0, z]}>
      {members.map((member, i) => (
        <Member key={i} {...member} material={material} />
      ))}
      <mesh position={[0, 22, 0]}>
        <boxGeometry args={[36, 8, 36]} />
        <meshStandardMaterial color="#d8dde2" />
      </mesh>
    </group>
  );
};

/** A pipeline along the seabed, from the template up to the shore. */
const Flowline = () => {
  const geometry = useMemo(() => {
    const [x, z] = TEMPLATE;
    const radius = 1.2;
    const points: Vector3[] = [];
    for (let at = x - 14; at >= -90; at -= 12) {
      const across = z + 22 * Math.sin((x - at) / 130);
      points.push(new Vector3(at, shoreHeight(at, across) + radius, across));
    }
    return new TubeGeometry(
      new CatmullRomCurve3(points),
      points.length * 3,
      radius,
      12,
    );
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color="#c8402a" roughness={0.7} />
    </mesh>
  );
};

/**
 * What stands, lies and floats in the sea, all in stock three.js materials but the well: each in a
 * `SceneryInWater` of its own, or left as three.js draws it.
 */
const Objects = ({ inWater }: { inWater: boolean }) => {
  const In = inWater ? SceneryInWater : Fragment;
  return (
    <>
      <In>
        <Poles />
      </In>
      <In>
        <Jacket />
      </In>
      <In>
        <group
          position={[
            TEMPLATE[0],
            shoreHeight(TEMPLATE[0], TEMPLATE[1]),
            TEMPLATE[1],
          ]}
        >
          <SubseaTemplate />
        </group>
      </In>
      <In>
        <Flowline />
      </In>
      <In>
        <mesh position={GLASS}>
          <sphereGeometry args={[14, 48, 32]} />
          <meshStandardMaterial
            color="#7fe0ff"
            transparent
            opacity={0.45}
            roughness={0.2}
          />
        </mesh>
      </In>
      <In>
        <Tanker position={TANKER} heading={0.12} />
      </In>
    </>
  );
};

type View = 'above' | 'over the surface' | 'under the surface' | 'deep';

const VIEWS: Record<View, { position: Vec3; target: Vec3 }> = {
  above: { position: [330, 130, 330], target: [540, -40, -60] },
  'over the surface': { position: [395, 3, 150], target: [560, -45, -60] },
  'under the surface': { position: [395, -3, 150], target: [560, -45, -60] },
  deep: { position: [560, -42, 128], target: [760, -76, 0] },
};

/** Puts the camera where `view` says, whenever it changes. */
const ViewFrom = ({ view }: { view: View }) => {
  const controls = useThree(
    state => state.controls,
  ) as unknown as CameraControls | null;
  useEffect(() => {
    const { position, target } = VIEWS[view] ?? VIEWS.above;
    void controls?.setLookAt(...position, ...target, true);
  }, [controls, view]);
  return null;
};

type ObjectsInWaterArgs = {
  tintBy: WaterTintBy;
  inWater: boolean;
  clarity: number;
  claritySwitch: WaterClaritySwitch;
  color: string;
  view: View;
  windSpeed: number;
  pipeline: 'default' | 'oit';
} & ProgressArgs;

const ObjectsInWaterStory = ({
  tintBy,
  inWater,
  clarity,
  color,
  view,
  windSpeed,
  pipeline,
}: ObjectsInWaterArgs) => {
  const optics = useMemo(() => ({ color, clarity }), [color, clarity]);
  return (
    <World frame={demoFrame} boundary={AREA}>
      <SceneryGenerators>
        <Scenery onProgress={reportSceneryProgress}>
          <ScenerySea
            level={0}
            depth={SHORE_DEPTH}
            optics={optics}
            tintBy={tintBy}
            windSpeed={windSpeed}
          />
          <SceneryStage />
          <Objects inWater={inWater} />
        </Scenery>
        <GeoRelief
          layers={LAYERS}
          depth={SHORE_DEPTH}
          onProgress={reportReliefProgress}
        />
      </SceneryGenerators>
      {/* Its data starts at its own field's seabed: raised to run from the deck down through the water. */}
      <group position={[JACKET[0], WELL_RAISED, JACKET[1]]}>
        <Wellbore id={storyArgs.defaultWellbore}>
          <Trajectory radius={1.5} color="#3fd07a" />
        </Wellbore>
      </group>
      <ViewFrom view={view} />
      {pipeline === 'oit' && <StoryOitPipeline />}
    </World>
  );
};

/**
 * A platform, a subsea template, a pipeline, poles with a new colour every 10 m and a well, standing,
 * lying and floating in the sea. **tintBy** chooses what makes them look as if they are in the water:
 *
 * | `tintBy` | Seen from above | With the camera in the water |
 * | --- | --- | --- |
 * | `surface` (default) | The sea's surface covers them with one tint, by how deep the seabed is there | The scene's fog hides what is far off |
 * | `depth` | Each object fades by how deep it lies | Each object fades by how far off it is; the water darkens toward the seabed |
 *
 * `surface` is the cheapest, and needs nothing of the objects. It cannot know how deep each part of them lies,
 * so a pole has the same tint all the way down. With `depth`, look at the poles:
 * the orange goes first, and their feet disappear.
 *
 * Try **view**: *over* and *under* look at the same objects from just above and just below the surface. Lower
 * **clarity** to see less far. Turn off **inWater** to see what `depth` does to an object left out of a
 * `SceneryInWater`.
 *
 * Read more in [Objects in the water](https://equinor.github.io/videx-3d/docs/documents/water.html#objects-in-the-water).
 */
const meta = {
  title: 'Components/Scenery/Objects in water',
  component: ObjectsInWaterStory,
  decorators: [
    Canvas3dDecorator,
    // The seabed's tiles and the well, built by generators.
    GeneratorsProviderDecorator,
    DataProviderDecorator,
    ...sceneryDecorators,
  ],
  parameters: {
    scale: 1000,
    far: 3000000,
    autoClear: true,
    cameraPosition: VIEWS.above.position,
    cameraTarget: VIEWS.above.target,
    // The Scenery lights the scene.
    ownLighting: () => true,
  },
  args: {
    ...sceneryProgressArgs,
    tintBy: 'surface',
    inWater: true,
    clarity: 300,
    claritySwitch: waterClaritySwitchOf(300),
    color: '#102c3a',
    view: 'above',
    windSpeed: 3,
    pipeline: 'default',
  },
  argTypes: {
    tintBy: waterTintByArgType('Water'),
    inWater: {
      control: { type: 'boolean' },
      description:
        'The objects, in stock three.js materials, each in a `SceneryInWater`. Off, they are left as three.js draws them: with `depth` nothing tints them.',
      table: { category: 'Water' },
    },
    clarity: waterClarityArgType('Water'),
    claritySwitch: waterClaritySwitchArgType('Water'),
    color: waterColorArgType('Water'),
    windSpeed: {
      control: { type: 'range', min: 0, max: 25, step: 1 },
      description: 'The wind over the sea, in m/s: calm water shows most.',
      table: { category: 'Water' },
    },
    view: {
      control: { type: 'select' },
      options: Object.keys(VIEWS),
      description:
        'Where the camera looks from. Just over and just under the surface show the same objects through the same water.',
      table: { category: 'View' },
    },
    pipeline: {
      control: { type: 'inline-radio' },
      options: ['default', 'oit'],
      description:
        'React Three Fiber\u2019s own render loop, or the order-independent transparency pipeline.',
      table: { category: 'View' },
    },
    ...sceneryHiddenArgTypes(sceneryProgressArgs),
  },
} satisfies Meta<typeof ObjectsInWaterStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
