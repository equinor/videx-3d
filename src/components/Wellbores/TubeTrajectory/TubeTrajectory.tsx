import { useEffect, useMemo, useState } from 'react';
import { BufferGeometry, Color, Material } from 'three';
import {
  CommonComponentProps,
  CustomMaterialProps,
} from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { unpackBufferGeometry } from '../../../sdk/geometries/packing';
import { TubeMaterial } from '../../../sdk/materials/tube-material';
import {
  tubeTrajectory,
  tubeTrajectoryGeneratorResponse,
} from './tube-geometry-defs';
import { useWaterTint } from '../../../hooks/useWaterTint';

/**
 * TubeTrajectory props
 * @expand
 */
export type TubeTrajectoryProps = CommonComponentProps &
  CustomMaterialProps & {
    /** The tube's radius, in metres. */
    radius?: number;
    /** The tube's colour. */
    color?: string;
    /** The number of sides. */
    radialSegments?: number;
    /**
     * Which requests to the generators go first when they are busy: the higher ones. Default 0.
     */
    priority?: number;
  };

/**
 * Renders a trajectory as a tube geometry.
 *
 * @deprecated Use {@link Trajectory} instead. `TubeTrajectory` bakes `radius` and
 * `radialSegments` into the generated geometry (so changing them rebuilds it) and has
 * no screen-space line floor. The unified {@link Trajectory} covers the same use case
 * with radius as a shader uniform and a ~1 px field-scale floor from a single geometry.
 * See the [migration guide](/videx-3d/docs/documents/trajectory-migration.html).
 *
 * @example
 * <Wellbore id={wellboreId}>
 *  <TubeTrajectory radius={2} color="cyan" radialSegments={36} />
 * </Wellbore>
 *
 * @see [Storybook](/videx-3d/?path=/docs/components-wellbores-tubetrajectory--docs)
 * @see {@link Wellbore}
 *
 * @group Components
 */
export const TubeTrajectory = ({
  name,
  userData,
  position,
  castShadow,
  receiveShadow,
  layers,
  renderOrder,
  visible,
  customDepthMaterial,
  customDistanceMaterial,
  customMaterial,
  onMaterialPropertiesChange,
  color = 'red',
  radius = 0.5,
  radialSegments = 16,
  priority = 0,
}: TubeTrajectoryProps) => {
  const { id, fromMsl, segmentsPerMeter, simplificationThreshold } =
    useWellboreContext();

  const generator = useGenerator<tubeTrajectoryGeneratorResponse>(
    tubeTrajectory,
    priority,
  );

  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);

  const onPropsChange = useMemo(() => {
    return onMaterialPropertiesChange
      ? onMaterialPropertiesChange
      : (props: Record<string, any>, material: Material | Material[]) => {
          const m = material as TubeMaterial;
          m.color = new Color(props.color);
        };
  }, [onMaterialPropertiesChange]);

  const material = useMemo(() => {
    if (customMaterial) {
      return customMaterial;
    }
    return new TubeMaterial();
  }, [customMaterial]);
  useWaterTint(customMaterial ? null : material);

  useEffect(() => {
    onPropsChange(
      {
        color,
        radius,
      },
      material,
    );
  }, [color, radius, material, onPropsChange]);

  useEffect(() => {
    if (generator) {
      generator(
        id,
        segmentsPerMeter,
        simplificationThreshold,
        fromMsl,
        radius,
        radialSegments,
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
    fromMsl,
    segmentsPerMeter,
    simplificationThreshold,
    radius,
    radialSegments,
  ]);

  // Dispose the library-created geometry when it is replaced or on unmount.
  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  // Dispose the library-created material on unmount (skip user-supplied material).
  useEffect(() => {
    return () => {
      if (!customMaterial) {
        const materials = Array.isArray(material) ? material : [material];
        materials.forEach(m => m.dispose());
      }
    };
  }, [material, customMaterial]);

  if (!geometry) return null;

  return (
    <mesh
      name={name}
      position={position}
      userData={userData}
      renderOrder={renderOrder}
      layers={layers}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      visible={visible}
      geometry={geometry}
      material={material}
      customDepthMaterial={customDepthMaterial}
      customDistanceMaterial={customDistanceMaterial}
    />
  );
};
