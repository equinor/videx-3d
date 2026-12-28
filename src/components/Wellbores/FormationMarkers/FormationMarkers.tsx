import {
  ForwardedRef,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Color, CylinderGeometry, Group, Matrix4, Vector3 } from 'three';
import { CommonComponentProps } from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { createLayers, LAYERS } from '../../../layers/layers';
import { SymbolsType } from '../../../sdk/data/types/Symbol';
import { TubeMaterial } from '../../../sdk/materials/tube-material';
import { Vec3 } from '../../../sdk/types/common';
import { useAnnotations } from '../../Annotations/annotations-state';
import { AnnotationProps } from '../../Annotations/types';
import { Symbols } from '../../Symbol/Symbol';
import { formationMarkerSymbols } from './formation-markers-defs';
import { useWaterTint } from '../../../hooks/useWaterTint';

const transform = new Matrix4();
const origin = new Vector3();
const color = new Color();

/**
 * FormationMarker props
 * @expand
 */
export type FormationMarkerProps = CommonComponentProps & {
  /** The number of sides of each marker. Default 8. */
  radialSegments?: number;
  /** The markers' radius, in metres. Default 10. */
  baseRadius?: number;
  /** Which requests to the generators go first when they are busy: the higher ones. Default 0. */
  priority?: number;
  /** The stratigraphic column to take the units from. */
  stratColumnId: string;
  /** Write each unit's name, in the annotation layer `formation-markers`. Default true. */
  showAnnotations?: boolean;
};

/**
 * Formation tops along a wellbore: a marker where the trajectory enters each unit of the strat
 * column (`stratColumnId`), and with `showAnnotations` its name as an annotation. Must be a
 * child of the `Wellbore` component. This uses the `Symbols` component internally.
 *
 * @example
 * <Wellbore id={wellboreId}>
 *  <FormationMarkers showAnnotations stratColumnId="abcd" />
 * </Wellbore>
 *
 * @see {@link Wellbore}
 * @see {@link Symbols}
 *
 * @group Components
 */
export const FormationMarkers = forwardRef(
  (
    {
      radialSegments = 8,
      baseRadius = 10,
      stratColumnId,
      showAnnotations = true,
      name,
      userData,
      position,
      visible,
      renderOrder,
      layers = createLayers(LAYERS.NOT_EMITTER),
      castShadow,
      receiveShadow,
      priority = 0,
    }: FormationMarkerProps,
    fref: ForwardedRef<Group>,
  ) => {
    const ref = useRef<Group>(null);

    const { id, fromMsl } = useWellboreContext();
    const generator = useGenerator<SymbolsType>(
      formationMarkerSymbols,
      priority,
    );
    const { addAnnotations } = useAnnotations('formation-markers', id);

    const [data, setData] = useState<SymbolsType | null>(null);

    useImperativeHandle(fref, () => ref.current!);

    const geometry = useMemo(() => {
      //const g = new RingGeometry(1, 0.5, radialSegments, radialSegments)
      const g = new CylinderGeometry(1, 1, 0.1, radialSegments, 1, false);
      //g.rotateX(-PI2)
      return g;
    }, [radialSegments]);

    const material = useMemo(() => {
      // const m = new MeshBasicMaterial({
      //   side: DoubleSide,
      // })
      const m = new TubeMaterial();
      return m;
    }, []);
    useWaterTint(material);

    // Dispose the library-created geometry when it changes or on unmount.
    useEffect(() => {
      return () => {
        geometry.dispose();
      };
    }, [geometry]);

    // Dispose the library-created material on unmount.
    useEffect(() => {
      return () => {
        material.dispose();
      };
    }, [material]);

    useEffect(() => {
      if (generator && id) {
        generator(id, stratColumnId, fromMsl, baseRadius).then(response => {
          setData(response);
        });
      }
    }, [generator, id, fromMsl, baseRadius, stratColumnId]);

    useEffect(() => {
      if (showAnnotations && data?.data) {
        const annotations = data.data.map((d, i) => {
          transform.fromArray(data.transformations, i * 16);
          origin.setFromMatrixPosition(transform);
          color.fromArray(data.colors!, i * 3);
          const annotation: AnnotationProps = {
            id: d.id as string,
            name: d.name as string,
            position: origin.toArray(),
            matrixWorld: ref.current?.matrixWorld,
            direction: d.direction as Vec3,
            priority: d.level as number,
            data: {
              depth: d.depth,
              tvd: d.tvd,
              color: color.getHexString(),
            },
          };
          return annotation;
        });
        return addAnnotations(annotations);
      }
      return undefined;
    }, [data, addAnnotations, showAnnotations]);

    return (
      <group ref={ref} layers={layers}>
        {data && (
          <Symbols
            name={name}
            userData={userData}
            renderOrder={renderOrder}
            visible={visible}
            position={position}
            data={data}
            geometry={geometry}
            material={material}
            layers={layers}
            castShadow={castShadow}
            receiveShadow={receiveShadow}
          />
        )}
      </group>
    );
  },
);
