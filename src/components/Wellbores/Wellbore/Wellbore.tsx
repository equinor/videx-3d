import { ReactNode, useEffect, useMemo, useRef } from 'react';
import { Object3D, Vector3 } from 'three';
import { WellboreContext } from './WellboreContext';

import { PointerEvents } from '../../../events/interaction-events';
import {
  WellboreAddedEvent,
  WellboreRemovedEvent,
} from '../../../events/wellbore-events';
import { Vec3 } from '../../../sdk/types/common';
import {
  EventEmitterCallback,
  useEventEmitter,
} from '../../EventEmitter/EventEmitterContext';

/**
 * Wellbore props
 * @expand
 */
export type WellboreProps = {
  /** The wellbore's id in the store. */
  id: string;
  /**
   * The depth to draw it from: measured depth below mean sea level, in metres. Default its top.
   */
  fromMsl?: number;
  /** How finely its parts follow the path, in points per metre. Default 0.1. */
  segmentsPerMeter?: number;
  /** Above 0, points are left out where the path is nearly straight. Default 0. */
  simplificationThreshold?: number;
  /** Where its head is, in its parent's coordinates. Default the origin. */
  position?: Vec3;
  /** Draw it. Default true. */
  visible?: boolean;
  /** How far beside it still counts as a hit by the pointer, in pixels. Default 3. */
  emitterThreshold?: number;
  /** Its parts: `Trajectory`, `Casings` and so on. */
  children?: ReactNode;
} & PointerEvents;

const vec = new Vector3();
const defaultPosition: Vec3 = [0, 0, 0];

/**
 * The `Wellbore` component serves as a provider/container component only. It does not visualize anything alone!
 * Visualization components, such as the `Trajectory`, `Casings`, `CompletionTools` etc. must be
 * added as child components, which will get the data needed from the `WellboreContext` provided this component.
 *
 * @example
 * <Wellbore id={wellboreId}>
 *  <Trajectory color="red" radius={1} />
 * </Wellbore>
 *
 * @see {@link WellboreContext}
 * @see {@link Trajectory}
 * @see {@link BasicTrajectory}
 * @see {@link TubeTrajectory}
 * @see {@link Casings}
 * @see {@link CasingAnnotations}
 * @see {@link CompletionTools}
 * @see {@link CompletionAnnotations}
 * @see {@link DepthMarkers}
 * @see {@link Perforations}
 * @see {@link Perimeter}
 * @see {@link FormationMarkers}
 * @see {@link Shoes}
 * @see {@link WellboreBounds}
 * @see {@link WellboreLabel}
 *
 * @group Components
 */
export const Wellbore = ({
  id,
  fromMsl,
  segmentsPerMeter = 0.1,
  simplificationThreshold = 0,
  position = defaultPosition,
  visible = true,
  onPointerClick,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  emitterThreshold = 3,
  children,
}: WellboreProps) => {
  const wellboreRef = useRef<Object3D>(null!);
  const wellboreContext = useMemo(() => {
    return {
      id,
      fromMsl,
      segmentsPerMeter,
      simplificationThreshold,
    };
  }, [fromMsl, id, segmentsPerMeter, simplificationThreshold]);

  const eventHandler = useEventEmitter();

  // register event handlers
  useEffect(() => {
    let unregister: (() => void) | null = null;
    if (eventHandler) {
      const handlers: Record<string, EventEmitterCallback> = {};

      if (onPointerClick) handlers.click = onPointerClick;
      if (onPointerEnter) handlers.enter = onPointerEnter;
      if (onPointerLeave) handlers.leave = onPointerLeave;
      if (onPointerMove) handlers.move = onPointerMove;

      if (Object.keys(handlers).length) {
        unregister = eventHandler.register({
          object: wellboreRef.current,
          handlers,
          ref: id,
          threshold: emitterThreshold,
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
    emitterThreshold,
    id,
  ]);

  useEffect(() => {
    wellboreRef.current.getWorldPosition(vec);
    dispatchEvent(
      new WellboreAddedEvent({
        id,
        object: wellboreRef.current,
      }),
    );

    return () => {
      dispatchEvent(new WellboreRemovedEvent({ id }));
    };
  }, [id]);

  return (
    <WellboreContext.Provider value={wellboreContext}>
      <object3D
        name="wellbore"
        position={position}
        visible={visible}
        ref={wellboreRef}
      >
        {children}
      </object3D>
    </WellboreContext.Provider>
  );
};
