import { ReactElement, useEffect, useMemo, useState } from 'react';
import {
  BufferGeometry,
  Material,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Object3D,
} from 'three';
import {
  CommonComponentProps,
  CustomMaterialProps,
} from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { unpackBufferGeometry } from '../../../sdk/geometries/packing';
import {
  completionTools,
  CompletionToolsGeneratorResponse,
} from './completion-tools-defs';
import { ScreenMaterial } from './Screen/screen-material';
import { useWaterTint } from '../../../hooks/useWaterTint';

/**
 * CompletionTools props
 * @expand
 */
export type CompletionToolsProps = CommonComponentProps &
  CustomMaterialProps & {
    /** The number of sides. Default 16. */
    radialSegments?: number;
    /** How many times wider than they are they are drawn. Default 1. */
    sizeMultiplier?: number;
    /** Points per metre along them. Default the `Wellbore`'s. */
    overrideSegmentsPerMeter?: number;
    /** How straight a stretch must be for its points to be left out. Default the `Wellbore`'s. */
    overrideSimplificationThreshold?: number;
    /** What to draw where the wellbore has no completion. */
    fallback?: () => ReactElement<Object3D>;
    /**
     * Which requests to the generators go first when they are busy: the higher ones. Default 0.
     */
    priority?: number;
  };

/**
 * Generic render of completion tools based on depths, diameters and type. Must be a child of the `Wellbore` component.
 *
 * @example
 * <Wellbore id={wellbore.id}>
 *  <CompletionTools sizeMultiplier={5} />
 * </Wellbore>
 *
 * @remarks
 * The `fallback` prop may be used to render a different component if there is no completion tool data available for the wellbore.
 *
 * @see {@link Wellbore}
 *
 * @group Components
 */
export const CompletionTools = ({
  name,
  userData,
  renderOrder,
  layers,
  position,
  visible,
  castShadow,
  receiveShadow,
  customMaterial,
  customDepthMaterial,
  customDistanceMaterial,
  radialSegments = 16,
  sizeMultiplier = 1,
  overrideSegmentsPerMeter,
  overrideSimplificationThreshold,
  priority = 0,
  fallback,
}: CompletionToolsProps) => {
  const {
    id,
    fromMsl,
    segmentsPerMeter: defaultSegmentsPerMeter,
    simplificationThreshold: defaultSimplificationThreshold,
  } = useWellboreContext();

  const generator = useGenerator<CompletionToolsGeneratorResponse>(
    completionTools,
    priority,
  );
  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [useFallback, setUseFallback] = useState(false);

  const { segmentsPerMeter, simplificationThreshold } = useMemo(() => {
    return {
      segmentsPerMeter:
        overrideSegmentsPerMeter !== undefined
          ? overrideSegmentsPerMeter
          : defaultSegmentsPerMeter || 0.1,
      simplificationThreshold:
        overrideSimplificationThreshold !== undefined
          ? overrideSimplificationThreshold
          : defaultSimplificationThreshold || 0,
    };
  }, [
    defaultSegmentsPerMeter,
    defaultSimplificationThreshold,
    overrideSegmentsPerMeter,
    overrideSimplificationThreshold,
  ]);

  const material = useMemo<Material | Material[]>(() => {
    if (customMaterial) {
      return customMaterial;
    }

    const m = [
      // blank pipe
      new MeshStandardMaterial({
        color: '#999',
        metalness: 1,
        roughness: 0.25,
      }),
      // tube
      new MeshStandardMaterial({
        color: '#999',
        metalness: 0.8,
        roughness: 0.5,
      }),
      // packer
      new MeshStandardMaterial({
        color: '#000',
        metalness: 0,
        roughness: 0.95,
      }),
      // gauge
      new MeshStandardMaterial({
        color: '#097',
        metalness: 0,
        roughness: 1,
      }),
      // plug
      new MeshStandardMaterial({
        color: '#444',
        metalness: 0.2,
        roughness: 1,
      }),
      // pbr
      new MeshStandardMaterial({
        color: '#ff0000',
        metalness: 0,
        roughness: 1,
        transparent: true,
        opacity: 0.9,
      }),
      // safety valve
      new MeshStandardMaterial({
        color: '#c00',
        metalness: 0.5,
        roughness: 0.75,
      }),
      // spm
      new MeshStandardMaterial({
        color: '#4e3e86',
        metalness: 0.5,
        roughness: 0.75,
      }),
      // screen
      new ScreenMaterial({
        color1: '#777',
        color2: '#fff',
      }),
      // tracer
      new ScreenMaterial({
        color1: '#777',
        color2: 'orange',
      }),
      // unknown
      new MeshLambertMaterial({
        color: '#ccc',
      }),
    ];

    return m;
  }, [customMaterial]);
  useWaterTint(customMaterial ? null : material);

  useEffect(() => {
    if (generator && id) {
      generator(
        id,
        fromMsl,
        radialSegments,
        sizeMultiplier,
        segmentsPerMeter,
        simplificationThreshold,
      ).then(response => {
        if (response) {
          setGeometry(unpackBufferGeometry(response));
        } else {
          setGeometry(null);
          setUseFallback(true);
        }
      });
    }
  }, [
    generator,
    id,
    fromMsl,
    sizeMultiplier,
    segmentsPerMeter,
    simplificationThreshold,
    radialSegments,
  ]);

  // Dispose the library-created geometry when it is replaced or on unmount.
  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  // Dispose the library-created materials on unmount (skip user-supplied material).
  useEffect(() => {
    return () => {
      if (!customMaterial) {
        const materials = Array.isArray(material) ? material : [material];
        materials.forEach(m => m.dispose());
      }
    };
  }, [material, customMaterial]);

  return (
    <group
      name={name}
      userData={userData}
      renderOrder={renderOrder}
      visible={visible}
      position={position}
    >
      {geometry && (
        <mesh
          key={geometry.uuid}
          geometry={geometry}
          material={material}
          layers={layers}
          castShadow={castShadow}
          receiveShadow={receiveShadow}
          customDepthMaterial={customDepthMaterial}
          customDistanceMaterial={customDistanceMaterial}
        />
      )}
      {useFallback && fallback && fallback()}
    </group>
  );
};
