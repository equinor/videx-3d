import { useFrame } from '@react-three/fiber';
import {
  ForwardedRef,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AdditiveBlending,
  ConeGeometry,
  Group,
  Material,
  NoBlending,
  ShaderMaterial,
  Uniform,
} from 'three';
import {
  CommonComponentProps,
  CustomMaterialProps,
} from '../../../common/types';
import { useGenerator } from '../../../hooks/useGenerator';
import { useWellboreContext } from '../../../hooks/useWellboreContext';
import { createLayers, LAYERS } from '../../../layers/layers';
import { SymbolsType } from '../../../sdk/data/types/Symbol';
import { Symbols } from '../../Symbol/Symbol';
import { perforationSymbols } from './perforations-defs';
import fragmentShader from './shaders/fragment.glsl';
import vertexShader from './shaders/vertex.glsl';

/**
 * Perforations props
 * @expand
 */
export type PerforationsProps = CommonComponentProps &
  CustomMaterialProps & {
    /** The number of sides of each jet. Default 8. */
    radialSegments?: number;
    /** The jets' radius at the wellbore, in metres. Default 0.1. */
    baseRadius?: number;
    /** The jets' length, in metres. Default 1. */
    length?: number;
    /** How many times larger they are drawn. Default 1. */
    sizeMultiplier?: number;
    /**
     * Which requests to the generators go first when they are busy: the higher ones. Default 0.
     */
    priority?: number;
  };

/**
 * Generic render of perforation intervals based on depths, phase and density. Must be a child of the `Wellbore` component.
 *
 * @example
 * <Wellbore id={wellbore.id}>
 *  <Perforations sizeMultiplier={5} />
 * </Wellbore>
 *
 * @see {@link Wellbore}
 *
 * @group Components
 */
export const Perforations = forwardRef(
  (
    {
      name,
      userData,
      renderOrder,
      layers = createLayers(LAYERS.NOT_EMITTER, LAYERS.EMISSIVE),
      position,
      visible,
      castShadow,
      receiveShadow,
      customMaterial,
      customDepthMaterial,
      customDistanceMaterial,
      onMaterialPropertiesChange,
      radialSegments = 8,
      baseRadius = 0.1,
      length = 1,
      sizeMultiplier = 1,
      priority = 0,
    }: PerforationsProps,
    fref: ForwardedRef<Group>,
  ) => {
    const ref = useRef<Group>(null);
    const matProps = useRef<Record<string, any>>({
      time: 0,
      baseRadius: 0,
      lenght: 0,
    });
    const { id, fromMsl } = useWellboreContext();
    const generator = useGenerator<SymbolsType>(perforationSymbols, priority);

    const [data, setData] = useState<SymbolsType | null>(null);

    useImperativeHandle(fref, () => ref.current!);

    const geometry = useMemo(() => {
      const g = new ConeGeometry(baseRadius, length, radialSegments);
      g.translate(0, length / 2, 0);

      return g;
    }, [baseRadius, length, radialSegments]);

    const material = useMemo(() => {
      if (customMaterial) return customMaterial;

      // Shared animation uniforms, referenced by both the additive display material
      // and the optional depth-stamp variant so a single update drives both.
      const uniforms = {
        uTime: new Uniform(0),
        uRadius: new Uniform(0),
        uLength: new Uniform(0),
      };

      const display = new ShaderMaterial({
        uniforms,
        vertexShader: vertexShader,
        fragmentShader: fragmentShader,
        depthTest: true,
        depthWrite: false,
        blending: AdditiveBlending,
        transparent: true,
      });

      // Opt-in depth-only stamp consumed by `OITRenderPass.emitterDepthStamp`: writes
      // depth where the jet is dense (strength >= uOcclusionThreshold) so transparent
      // surfaces behind the core are depth-rejected and don't wash it out. The pass
      // drives `uOcclusionThreshold`; the geometry/uniforms are shared with the
      // display material.
      const occlusionDepthMaterial = new ShaderMaterial({
        uniforms: {
          ...uniforms,
          uOcclusionThreshold: new Uniform(0.75),
        },
        vertexShader: vertexShader,
        fragmentShader: fragmentShader,
        defines: { OCCLUSION_STAMP: '' },
        depthTest: true,
        depthWrite: true,
        colorWrite: false,
        blending: NoBlending,
        transparent: false,
      });
      display.userData.occlusionDepthMaterial = occlusionDepthMaterial;

      return display;
    }, [customMaterial]);

    // Dispose the paired depth-stamp material alongside the display material.
    useEffect(() => {
      const stamp = Array.isArray(material)
        ? undefined
        : (material.userData as { occlusionDepthMaterial?: Material })
            .occlusionDepthMaterial;
      return () => {
        stamp?.dispose();
      };
    }, [material]);

    // Dispose the library-created geometry when it changes or on unmount.
    useEffect(() => {
      return () => {
        geometry.dispose();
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

    const onPropsChange = useMemo(() => {
      return onMaterialPropertiesChange
        ? onMaterialPropertiesChange
        : (props: Record<string, any>, target: Material | Material[]) => {
            const m = target as ShaderMaterial;
            m.uniforms.uTime.value = props.time;
            m.uniforms.uRadius.value = props.baseRadius;
            m.uniforms.uLength.value = props.length;
          };
    }, [onMaterialPropertiesChange]);

    useEffect(() => {
      matProps.current.baseRadius = baseRadius;
      matProps.current.length = length;
      onPropsChange(matProps.current, material);
    }, [baseRadius, length, material, onPropsChange]);

    useEffect(() => {
      if (generator && id) {
        generator(id, fromMsl, sizeMultiplier).then(response => {
          setData(response);
        });
      }
    }, [generator, id, fromMsl, sizeMultiplier]);

    useFrame(({ clock }) => {
      matProps.current.time = clock.elapsedTime;
      onPropsChange(matProps.current, material);
    });

    return (
      <group ref={ref}>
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
            customDepthMaterial={customDepthMaterial}
            customDistanceMaterial={customDistanceMaterial}
          />
        )}
      </group>
    );
  },
);
