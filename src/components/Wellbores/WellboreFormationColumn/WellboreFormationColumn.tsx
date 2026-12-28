import { useEffect, useMemo, useState } from 'react';
import {
  BackSide,
  BufferGeometry,
  FrontSide,
  ShaderLib,
  ShaderMaterial,
  Uniform,
  UniformsUtils,
} from 'three';
import { CommonComponentProps } from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { createLayers, LAYERS } from '../../../layers/layers';
import { makeOitCompatible } from '../../../rendering/oit-material';
import { unpackBufferGeometry } from '../../../sdk';
import fragmentShader from './shaders/fragment.glsl';
import vertexShader from './shaders/vertex.glsl';
import {
  wellboreFormationColumn,
  WellboreFormationColumnResponse,
} from './wellbore-formation-column-defs';
import { useWaterTint } from '../../../hooks/useWaterTint';

/**
 * WellboreFormationColumn props
 * @expand
 */
export type WellboreFormationColumnProps = CommonComponentProps & {
  /** The stratigraphic column to take the units from. */
  stratColumnId: string;
  /** Draw only the units with these names. */
  units?: string[];
  /** Draw only the units of these types. */
  unitTypes?: string[];
  /** Draw the inside of the tube, so that the wellbore in it shows. Default true. */
  inverted?: boolean;
  /** How solid it is, 0 to 1. Default 1. */
  opacity?: number;
  /** The number of sides. Default 16. */
  radialSegments?: number;
  /** Added to `formationWidth` for the tube's radius, in metres. Default 0.5. */
  startRadius?: number;
  /** Added to `startRadius` for the tube's radius, in metres. Default 1. */
  formationWidth?: number;
  /** Which requests to the generators go first when they are busy: the higher ones. Default 0. */
  priority?: number;
};

/**
 * Formations along a wellbore: a coloured tube around the trajectory for each formation
 * interval of the strat column (`stratColumnId`) it passes through, `startRadius +
 * formationWidth` metres in radius. `units` and `unitTypes` pick which units are drawn. Must be
 * a child of the `Wellbore` component.
 *
 * @example
 * <Wellbore id={wellboreId}>
 *  <WellboreFormationColumn stratColumnId="abcde" />
 * </Wellbore>
 *
 * @see [Storybook](/videx-3d/?path=/docs/components-wellbores-wellboreformationcolumn--docs)
 * @see {@link Wellbore}
 *
 * @group Components
 */
export const WellboreFormationColumn = ({
  name,
  userData,
  position,
  opacity = 1,
  castShadow,
  receiveShadow,
  renderOrder,
  layers = createLayers(LAYERS.NOT_EMITTER),
  visible,
  stratColumnId,
  units,
  unitTypes,
  inverted = true,
  radialSegments = 16,
  startRadius = 0.5,
  formationWidth = 1,
  priority = 0,
}: WellboreFormationColumnProps) => {
  const { id, fromMsl, segmentsPerMeter, simplificationThreshold } =
    useWellboreContext();
  const generator = useGenerator<WellboreFormationColumnResponse>(
    wellboreFormationColumn,
    priority,
  );

  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);

  const uniforms = useMemo(
    () =>
      UniformsUtils.merge([
        UniformsUtils.clone(ShaderLib['basic'].uniforms),
        {
          opacity: new Uniform(1),
        },
      ]),
    [],
  );

  // Imperative material so it can be made OIT-capable (the shader has no
  // vViewPosition, so makeOitCompatible auto-injects it). No-op outside an
  // OITRenderPass; under OIT it is resolved as transparent geometry instead of
  // occluding trajectories behind it.
  const side = inverted ? BackSide : FrontSide;
  const material = useMemo(() => {
    const m = new ShaderMaterial({
      vertexColors: true,
      side,
      vertexShader,
      fragmentShader,
      uniforms,
      depthTest: true,
      depthWrite: true,
      fog: true,
    });
    return makeOitCompatible(m, { side });
  }, [uniforms, side]);
  useWaterTint(material);

  useEffect(() => {
    uniforms.opacity.value = opacity;
    material.transparent = opacity === undefined || opacity < 1;
  }, [opacity, uniforms, material]);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  useEffect(() => {
    if (generator) {
      generator(
        id,
        stratColumnId,
        segmentsPerMeter,
        fromMsl,
        units,
        unitTypes,
        startRadius,
        formationWidth,
        !inverted,
        radialSegments,
        simplificationThreshold,
      ).then((response: any) => {
        let bufferGeometry: BufferGeometry | null = null;
        if (response) {
          bufferGeometry = unpackBufferGeometry(response);
        }
        setGeometry(bufferGeometry);
      });
    }
  }, [
    generator,
    id,
    stratColumnId,
    fromMsl,
    units,
    unitTypes,
    segmentsPerMeter,
    simplificationThreshold,
    startRadius,
    formationWidth,
    radialSegments,
    inverted,
  ]);

  // Dispose the library-created geometry when it is replaced or on unmount.
  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (!geometry) return null;

  return (
    <mesh
      name={name}
      position={position}
      userData={userData}
      renderOrder={renderOrder}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      visible={visible}
      layers={layers}
      geometry={geometry}
      material={material}
    />
  );
};
