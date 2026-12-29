import type { Meta, StoryObj } from '@storybook/react-vite';
import { useEffect, useMemo } from 'react';
import {
  CanvasTexture,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  SRGBColorSpace,
} from 'three';
import {
  PARTICLE_ARG_TYPES,
  PARTICLE_ARGS,
  type ParticleStoryArgs,
  ParticlesStoryPipeline,
  particlesFromArgs,
} from '../../storybook/components/particles-controls';
import { Canvas3dDecorator } from '../../storybook/decorators/canvas-3d-decorator';
import { OitMaterial } from '../../rendering/OitMaterial';
import { Particles } from './Particles';

type ParticlesArgs = ParticleStoryArgs & {
  look: 'dust' | 'texture' | 'shape';
  extent: number;
  boxes: 'solid' | 'seeThrough';
};

// A soft ring, for a texture of its own.
function createRingTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d')!;
  context.strokeStyle = '#fff';
  context.lineWidth = 7;
  context.shadowColor = '#fff';
  context.shadowBlur = 6;
  context.beginPath();
  context.arc(32, 32, 20, 0, 2 * Math.PI);
  context.stroke();
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

const TexturedParticles = ({ args }: { args: ParticlesArgs }) => {
  const texture = useMemo(createRingTexture, []);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
      }),
    [texture],
  );
  material.color.set(args.color);
  material.opacity = Math.min(args.opacity, 0.999);
  useEffect(
    () => () => {
      material.dispose();
      texture.dispose();
    },
    [material, texture],
  );
  return (
    <Particles
      {...particlesFromArgs(args)}
      extent={args.extent || undefined}
      material={material}
    />
  );
};

const ShapedParticles = ({ args }: { args: ParticlesArgs }) => {
  const geometry = useMemo(() => new OctahedronGeometry(0.5), []);
  const material = useMemo(
    () => new MeshStandardMaterial({ roughness: 0.6, flatShading: true }),
    [],
  );
  material.color.set(args.color);
  useEffect(
    () => () => {
      material.dispose();
      geometry.dispose();
    },
    [material, geometry],
  );
  return (
    <Particles
      {...particlesFromArgs(args)}
      extent={args.extent || undefined}
      geometry={geometry}
      material={material}
    />
  );
};

const Boxes = ({ seeThrough }: { seeThrough: boolean }) => (
  <>
    {[
      { size: 40, color: '#54708a' },
      ...(seeThrough
        ? [
            { size: 28, color: '#b0563c' },
            { size: 16, color: '#4f9a5b' },
          ]
        : []),
    ].map(({ size, color }) => (
      <mesh key={size}>
        <boxGeometry args={[size, size, size]} />
        {seeThrough ? (
          <>
            <meshStandardMaterial
              color={color}
              transparent
              opacity={0.5}
              depthWrite={false}
            />
            <OitMaterial />
          </>
        ) : (
          <meshStandardMaterial color={color} />
        )}
      </mesh>
    ))}
  </>
);

const ParticlesStory = (args: ParticlesArgs) => (
  <>
    <Boxes key={args.boxes} seeThrough={args.boxes === 'seeThrough'} />
    {args.look === 'dust' && (
      <Particles
        {...particlesFromArgs(args)}
        extent={args.extent || undefined}
      />
    )}
    {args.look === 'texture' && <TexturedParticles args={args} />}
    {args.look === 'shape' && <ShapedParticles args={args} />}
    <ParticlesStoryPipeline
      pipeline={args.pipeline}
      antialias={args.antialias}
    />
  </>
);

/**
 * Particles all about the camera (`<Particles>`), rising with slight disturbances, in one draw
 * call: their own look, a texture, or a shape and a lit material of your own. By default they are
 * sized by how far off the camera looks and seen at any scale; with an `extent` they are of a real
 * size and speed, in metres.
 */
const meta = {
  title: 'Components/Particles/Particles',
  component: ParticlesStory,
  decorators: [Canvas3dDecorator],
  parameters: { scale: 100 },
  args: {
    ...PARTICLE_ARGS,
    opacity: 0.4,
    look: 'dust',
    extent: 0,
    boxes: 'solid',
  },
  argTypes: {
    ...PARTICLE_ARG_TYPES,
    look: {
      control: { type: 'inline-radio' },
      options: ['dust', 'texture', 'shape'],
      description:
        '`dust` = their own look; `texture` = a `MeshBasicMaterial` with a texture; `shape` = a geometry and a lit `MeshStandardMaterial`.',
      table: { category: 'Particles' },
    },
    boxes: {
      control: { type: 'inline-radio' },
      options: ['solid', 'seeThrough'],
      description:
        'What is in the middle: a solid box, or three see-through ones inside each other, for the `oit` pipeline.',
      table: { category: 'Scene' },
    },
    extent: {
      control: { type: 'range', min: 0, max: 1000, step: 10 },
      description:
        'The edge of a box about the camera they fill, in metres: `size` and `speed` are then in metres. 0 = they follow how far the camera looks.',
      table: { category: 'Particles' },
    },
  },
} satisfies Meta<typeof ParticlesStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Their own look, about a box 40 m across. */
export const Default: Story = {};

/** A texture of your own, on a material of three.js. */
export const Textured: Story = {
  args: { look: 'texture', size: 14, maxPixels: 40 },
};

/** A geometry of your own, lit and solid. */
export const Shaped: Story = {
  args: { look: 'shape', size: 10, maxPixels: 40, count: 3000 },
};

/** Rain: drops of a real size, falling at 9 m/s in a box 200 m across. */
export const Rain: Story = {
  args: {
    extent: 200,
    size: 0.15,
    speed: -9,
    disturbance: 0.03,
    flicker: 0,
    count: 30000,
    color: '#a9bccb',
    opacity: 0.6,
  },
  argTypes: {
    speed: { control: { type: 'range', min: -20, max: 20, step: 0.5 } },
    size: { control: { type: 'range', min: 0.01, max: 2, step: 0.01 } },
  },
};
