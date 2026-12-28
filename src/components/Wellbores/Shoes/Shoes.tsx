import {
  ForwardedRef,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Color, ConeGeometry, Group, Matrix4, Vector3 } from 'three';
import { CommonComponentProps } from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { SymbolsType } from '../../../sdk/data/types/Symbol';
import { TubeMaterial } from '../../../sdk/materials/tube-material';
import { Vec3 } from '../../../sdk/types/common';
import { useAnnotations } from '../../Annotations/annotations-state';
import { AnnotationProps } from '../../Annotations/types';
import { Symbols } from '../../Symbol/Symbol';
import { shoeSymbols } from './shoes-defs';
import { useWaterTint } from '../../../hooks/useWaterTint';

const transform = new Matrix4();
const origin = new Vector3();

/**
 * Shoes props
 * @expand
 */
export type ShoesProps = CommonComponentProps & {
  /** The number of sides of each shoe. Default 16. */
  radialSegments?: number;
  /** How many times larger than they are they are drawn. Default 10. */
  sizeMultiplier?: number;
  /** Their colour. Default orange. */
  color?: string | number | Color;
  /** Which requests to the generators go first when they are busy: the higher ones. Default 0. */
  priority?: number;
};

/**
 * Casing shoes along a wellbore: a marker at the foot of each casing, `sizeMultiplier` times
 * its real size, with its name as an annotation. Must be a child of the `Wellbore` component.
 * This uses the `Symbols` component internally.
 *
 * @example
 * <Wellbore id={wellboreId}>
 *  <Shoes />
 * </Wellbore>
 *
 * @remarks
 * A filtered set of the casing data is used by default to render shoes.
 *
 * @see {@link Wellbore}
 * @see {@link Symbols}
 *
 * @group Components
 */
export const Shoes = forwardRef(
  (
    {
      name,
      userData,
      position,
      visible,
      renderOrder,
      layers,
      castShadow,
      receiveShadow,
      radialSegments = 16,
      sizeMultiplier = 10,
      color = '#ffbb00',
      priority = 0,
    }: ShoesProps,
    fref: ForwardedRef<Group>,
  ) => {
    const ref = useRef<Group>(null);
    const { id, fromMsl } = useWellboreContext();
    const generator = useGenerator<SymbolsType>(shoeSymbols, priority);
    const { addAnnotations } = useAnnotations('shoes', id);

    const [data, setData] = useState<SymbolsType | null>(null);

    useImperativeHandle(fref, () => ref.current!);

    const geometry = useMemo(() => {
      const g = new ConeGeometry(1, 2, radialSegments || 16, 1, false);
      g.translate(0, 1, 0);
      return g;
    }, [radialSegments]);

    const material = useMemo(() => {
      const m = new TubeMaterial();
      m.color.set(color);

      return m;
    }, [color]);
    useWaterTint(material);

    // Dispose the library-created geometry when it changes or on unmount.
    useEffect(() => {
      return () => {
        geometry.dispose();
      };
    }, [geometry]);

    // Dispose the library-created material when it changes or on unmount.
    useEffect(() => {
      return () => {
        material.dispose();
      };
    }, [material]);

    useEffect(() => {
      if (generator && id) {
        generator(id, fromMsl, sizeMultiplier).then(response => {
          setData(response);
        });
      }
    }, [generator, id, fromMsl, sizeMultiplier]);

    useEffect(() => {
      if (data) {
        const annotations = data.data!.map((d, i) => {
          transform.fromArray(data.transformations, i * 16);
          origin.setFromMatrixPosition(transform);

          const annotation: AnnotationProps = {
            id: d.id as string,
            name: d.name as string,
            position: origin.toArray(),
            matrixWorld: ref.current?.matrixWorld,
            direction: d.direction as Vec3,
          };
          return annotation;
        });
        return addAnnotations(annotations);
      }
      return undefined;
    }, [data, addAnnotations]);

    return (
      <group ref={ref}>
        {data && data.transformations.length && (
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
