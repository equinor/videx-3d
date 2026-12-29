import { useThree } from '@react-three/fiber';
import type { ArgTypes } from '@storybook/react-vite';
import { useMemo } from 'react';
import type { ParticlesProps } from '../../components/Particles/Particles';
import type { Pass } from '../../rendering/Pass';
import {
  type OITAntialiasMode,
  OITRenderPass,
} from '../../rendering/passes/OITRenderPass';
import { OutputPass } from '../../rendering/passes/OutputPass';
import { RenderingPipeline } from '../../rendering/RenderingPipeline';

/** `Particles` as story args, and how the story is rendered. */
export type ParticleStoryArgs = {
  count: number;
  color: string;
  opacity: number;
  size: number;
  minPixels: number;
  maxPixels: number;
  speed: number;
  disturbance: number;
  flicker: number;
  pipeline: 'default' | 'oit';
  antialias: OITAntialiasMode;
};

export const PARTICLE_ARGS: ParticleStoryArgs = {
  count: 24000,
  color: '#b8b2a8',
  opacity: 0.12,
  size: 2.5,
  minPixels: 1.5,
  maxPixels: 16,
  speed: 0.01,
  disturbance: 0.3,
  flicker: 0.3,
  pipeline: 'default',
  antialias: 'taa',
};

const PARTICLES = { category: 'Particles' };
const RENDERING = { category: 'Rendering' };

export const PARTICLE_ARG_TYPES: ArgTypes<ParticleStoryArgs> = {
  count: {
    control: { type: 'range', min: 300, max: 60000, step: 300 },
    description:
      'How many there are, in all: a few in a hundred are in view at a time.',
    table: PARTICLES,
  },
  color: { control: { type: 'color' }, table: PARTICLES },
  opacity: {
    control: { type: 'range', min: 0, max: 1, step: 0.01 },
    description: 'How solid the most solid of them are.',
    table: PARTICLES,
  },
  size: {
    control: { type: 'range', min: 0.5, max: 30, step: 0.5 },
    description: 'Pixels across, at the distance the camera looks at.',
    table: PARTICLES,
  },
  minPixels: {
    control: { type: 'range', min: 0, max: 10, step: 0.5 },
    description:
      'The least they are drawn across: smaller ones grow fainter instead.',
    table: PARTICLES,
  },
  maxPixels: {
    control: { type: 'range', min: 2, max: 100, step: 1 },
    description: 'The most they are drawn across.',
    table: PARTICLES,
  },
  speed: {
    control: { type: 'range', min: -0.1, max: 0.1, step: 0.001 },
    description:
      'How fast they rise: the share of the distance the camera looks at each second.',
    table: PARTICLES,
  },
  disturbance: {
    control: { type: 'range', min: 0, max: 2, step: 0.05 },
    description: 'How far they stray sideways for each metre they rise.',
    table: PARTICLES,
  },
  flicker: {
    control: { type: 'range', min: 0, max: 1, step: 0.05 },
    description: 'How much their opacity comes and goes.',
    table: PARTICLES,
  },
  pipeline: {
    control: { type: 'inline-radio' },
    options: ['default', 'oit'],
    description:
      '`default` = the canvas’ own rendering; `oit` = an `OITRenderPass`, for see-through objects.',
    table: RENDERING,
  },
  antialias: {
    control: { type: 'select' },
    options: ['none', 'temporal', 'smaa', 'temporal-smaa', 'taa', 'fxaa'],
    if: { arg: 'pipeline', eq: 'oit' },
    description: 'The `OITRenderPass`’ smoothing of edges.',
    table: RENDERING,
  },
};

/** The `Particles` props among a story's args, the rendering left out. */
export const particlesFromArgs = (
  args: Omit<ParticleStoryArgs, 'pipeline' | 'antialias'>,
): ParticlesProps => ({
  count: args.count,
  color: args.color,
  opacity: args.opacity,
  size: args.size,
  minPixels: args.minPixels,
  maxPixels: args.maxPixels,
  speed: args.speed,
  disturbance: args.disturbance,
  flicker: args.flicker,
});

const OitPipeline = ({ antialias }: { antialias: OITAntialiasMode }) => {
  const scene = useThree(state => state.scene);
  const camera = useThree(state => state.camera);
  const passes = useMemo<Pass[]>(() => {
    const base = new OITRenderPass(scene, camera);
    base.antialias = antialias;
    return [base, new OutputPass()];
  }, [scene, camera, antialias]);
  return <RenderingPipeline passes={passes} />;
};

/** The story's rendering, by its args. */
export const ParticlesStoryPipeline = ({
  pipeline,
  antialias,
}: Pick<ParticleStoryArgs, 'pipeline' | 'antialias'>) =>
  pipeline === 'oit' ? <OitPipeline antialias={antialias} /> : null;
