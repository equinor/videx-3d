import type { EventEmitterCallbackEvent } from '../../components/EventEmitter';
import { CameraFocusAtPointEvent } from '../../events/camera-events';

/**
 * A pick handler (`onPointerClick`) for the stories: Shift+click flies the camera to the point
 * picked, at most 1000 m off; Shift+Ctrl+click goes there at once. A plain click is left alone.
 */
export const flyToOnShiftClick = (event: EventEmitterCallbackEvent) => {
  if (!event.position || !event.keys.shiftKey) return;
  dispatchEvent(
    new CameraFocusAtPointEvent({
      point: event.position,
      distance: 1000,
      transition: !event.keys.ctrlKey,
    }),
  );
};
