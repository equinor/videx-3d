import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Group,
  ShaderMaterial,
  Texture,
  Uniform,
  UniformsLib,
  UniformsUtils,
} from 'three';
import { createSeismicTexture } from '../../../common/seismic-texture';
import { colorRampTexture } from '../../../common/color-ramps';
import { CommonComponentProps } from '../../../common/types';
import {
  EventEmitterCallback,
  useEventEmitter,
} from '../../EventEmitter/EventEmitterContext';
import { PointerEvents } from '../../../events/interaction-events';
import { useGenerator } from '../../../hooks/useGenerator';
import { createLayers, LAYERS } from '../../../layers/layers';
import { attachOitVariants } from '../../../rendering/oit-material';
import { useSharedTextures } from '../../../hooks/useSharedTextures';
import { unpackBufferGeometry } from '../../../sdk';
import fragmentShader from './shaders/frag.glsl';
import vertexShader from './shaders/vert.glsl';
import {
  wellboreSeismicSection,
  WellboreSeismicSectionGeneratorResponse,
} from './wellbore-seismic-section-defs';
import { useWaterTint } from '../../../hooks/useWaterTint';

/**
 * WellboreSeismicSection props
 * @expand
 */
export type WellboreSeismicSectionProps = CommonComponentProps &
  PointerEvents & {
    /** The wellbore's id in the store. */
    id: string;
    /** How solid it is, 0 to 1. Default 1. */
    opacity?: number;
    /** Metres between the columns of the seismic. Default 3. */
    stepSize?: number;
    /** The least it is long, in metres. Default 0. */
    minSize?: number;
    /** How far it runs on past the end of the wellbore, in metres. Default 0. */
    extension?: number;
    /** Widens (above 0) or narrows (below 0) the range of values the colours span. Default 0. */
    rangeOffset?: number;
    /** The colour ramp: its place in `builtInColorRamps`. Default 6, `'seismic'`. */
    colorRampIndex?: number;
    /** The way it runs where the wellbore is vertical and shows none, in degrees. Default 0. */
    defaultExtensionAngle?: number;
    /**
     * Which requests to the generators go first when they are busy: the higher ones. Default 0.
     */
    priority?: number;
  };

/**
 * A seismic section along a wellbore: the seismic data sampled on a vertical curtain that
 * follows the trajectory in plan, a column every `stepSize` metres. The curtain runs on
 * `extension` metres past the trajectory's end, and in both directions to at least `minSize`
 * metres in all (along `defaultExtensionAngle` where the trajectory is too straight to say
 * which way). It is coloured by a colour ramp (`colorRampIndex`), `rangeOffset` widening or
 * narrowing the range it spans. It takes the wellbore by `id` and needs no `Wellbore` around it.
 *
 * @example
 * <WellboreSeismicSection
 *   id={wellbore.id}
 *   stepSize={3}
 *   extension={1000}
 *   minSize={1000}
 *   opacity={0.9}
 * />
 *
 * @see [Storybook](/videx-3d/?path=/docs/components-wellbores-seismicsection--docs)
 * @see {@link Wellbore}
 *
 * @group Components
 */
export const WellboreSeismicSection = ({
  id,
  opacity = 1,
  stepSize = 3,
  extension = 0,
  minSize = 0,
  rangeOffset = 0,
  colorRampIndex = 6,
  defaultExtensionAngle = 0,
  priority = 0,
  name,
  userData,
  receiveShadow,
  castShadow,
  layers,
  position,
  renderOrder,
  visible = true,
  onPointerClick,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
}: WellboreSeismicSectionProps) => {
  const ref = useRef<Group>(null);

  const [geometry, setGeometry] = useState<BufferGeometry | null>(null);
  const [dataTexture, setDataTexture] = useState<DataTexture | null>(null);
  const [minMax, setMinMax] = useState([-1, 1]);

  const generator = useGenerator<WellboreSeismicSectionGeneratorResponse>(
    wellboreSeismicSection,
    priority,
  );

  const uniforms = useMemo(
    () => ({
      ...UniformsUtils.clone(UniformsLib.fog),
      opacity: new Uniform<number>(1),
      data: new Uniform<Texture | null>(null),
      colorRampTexture: new Uniform<Texture>(colorRampTexture),
      colorRamps: new Uniform<number>(colorRampTexture.height),
      colorRampMin: new Uniform<number>(-1),
      colorRampMax: new Uniform<number>(1),
      colorRampIndex: new Uniform<number>(6),
    }),
    [],
  );

  // Imperative material so it can be made OIT-capable. No-op outside an
  // OITRenderPass; under OIT it is resolved as transparent geometry.
  const material = useMemo(() => {
    const m = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms,
      side: DoubleSide,
      fog: true,
    });
    return attachOitVariants(m, { side: DoubleSide });
  }, [uniforms]);
  useWaterTint(material);
  // Its ramp is the shared one, drawn through the OIT variants too.
  useSharedTextures();

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  const range = useMemo(
    () => Math.max(Math.abs(minMax[0]), Math.abs(minMax[1])),
    [minMax],
  );

  useEffect(() => {
    generator(id, stepSize, minSize, extension, defaultExtensionAngle).then(
      response => {
        if (response) {
          const bufferGeometry = unpackBufferGeometry(response.geometry);
          setGeometry(bufferGeometry);

          const amplitude = Math.max(
            Math.abs(response.data.min),
            Math.abs(response.data.max),
          );
          const texture = createSeismicTexture(
            response.data.array,
            response.data.width,
            response.data.height,
            amplitude,
          );
          texture.flipY = true;

          const scale = amplitude > 0 ? 1 / amplitude : 1;
          setMinMax([response.data.min * scale, response.data.max * scale]);

          setDataTexture(texture);
        }
      },
    );
  }, [generator, id, stepSize, minSize, extension, defaultExtensionAngle]);

  // Dispose the library-created geometry when it is replaced or on unmount.
  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  // Dispose the generated data texture when it is replaced or on unmount.
  useEffect(() => {
    return () => {
      dataTexture?.dispose();
    };
  }, [dataTexture]);

  const notEmitterLayers = useMemo(() => createLayers(LAYERS.NOT_EMITTER), []);

  useEffect(() => {
    uniforms.data.value = dataTexture;
    uniforms.opacity.value = opacity;
    material.transparent = opacity < 1;
  }, [uniforms, material, opacity, dataTexture]);

  useEffect(() => {
    const offsetRange = range + range * rangeOffset;
    uniforms.colorRampMin.value = -offsetRange;
    uniforms.colorRampMax.value = offsetRange;
    uniforms.colorRampIndex.value = colorRampIndex;
  }, [uniforms, range, rangeOffset, colorRampIndex]);

  const eventHandler = useEventEmitter();
  // register event handlers
  useEffect(() => {
    let unregister: (() => void) | null = null;
    if (eventHandler && ref.current) {
      const handlers: Record<string, EventEmitterCallback> = {};

      if (onPointerClick) handlers.click = onPointerClick;
      if (onPointerEnter) handlers.enter = onPointerEnter;
      if (onPointerLeave) handlers.leave = onPointerLeave;
      if (onPointerMove) handlers.move = onPointerMove;

      if (Object.keys(handlers).length) {
        unregister = eventHandler.register({
          object: ref.current,
          handlers,
          ref: id,
        });
      }
    }

    return () => {
      if (unregister) unregister();
    };
  }, [
    eventHandler,
    onPointerClick,
    onPointerEnter,
    onPointerLeave,
    onPointerMove,
    id,
  ]);
  return (
    <group
      ref={ref}
      name={name}
      visible={visible}
      renderOrder={renderOrder}
      position={position}
      userData={userData}
    >
      {geometry && (
        <mesh
          castShadow={castShadow}
          receiveShadow={receiveShadow}
          geometry={geometry}
          material={material}
          layers={layers || notEmitterLayers}
        />
      )}
    </group>
  );
};
