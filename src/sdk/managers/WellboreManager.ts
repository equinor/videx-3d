import { Object3D, Vector3 } from 'three';
import {
  WellboreAddedEvent,
  wellboreAddedEventType,
  WellboreRemovedEvent,
  wellboreRemovedEventType,
} from '../../events/wellbore-events';
import { Vec3 } from '../types/common';

/**
 * A mounted wellbore.
 *
 * @group Managers
 */
export type WellboreManagerRecord = {
  /** Its id. */
  wellboreId: string;
  /** Its three.js object. */
  object: Object3D;
};

const position = new Vector3();
/**
 * Finds the three.js object of a mounted `Wellbore` by its id.
 *
 * @group Managers
 */
export class WellboreManager {
  // ⚠️ WEAK on purpose: this is a lookup, not an owner. A wellbore unmounted
  // without dispatching its removal event would otherwise keep its whole subtree —
  // geometries and materials included — alive for the life of the page.
  private map: Map<string, WeakRef<Object3D>> = new Map();

  constructor() {
    this.onWellboreAdded = this.onWellboreAdded.bind(this);
    this.onWellboreRemoved = this.onWellboreRemoved.bind(this);

    addEventListener(wellboreAddedEventType, this.onWellboreAdded);
    addEventListener(wellboreRemovedEventType, this.onWellboreRemoved);
  }

  private onWellboreAdded(event: WellboreAddedEvent) {
    this.map.set(event.detail.id, new WeakRef(event.detail.object));
  }

  private onWellboreRemoved(event: WellboreRemovedEvent) {
    this.map.delete(event.detail.id);
  }

  /**
   * A mounted wellbore's object, and where its head is in the world. Undefined if it is not
   * mounted.
   */
  getInfo(id: string) {
    const object = this.map.get(id)?.deref();
    if (!object) {
      // Collected: drop the empty reference rather than keep answering `undefined`.
      this.map.delete(id);
      return;
    }
    object.getWorldPosition(position);
    return {
      wellboreId: id,
      object,
      position: position.toArray() as Vec3,
    };
  }

  /** Free what it holds on the GPU. It cannot be used after. */
  dispose() {
    removeEventListener(wellboreAddedEventType, this.onWellboreAdded);
    removeEventListener(wellboreRemovedEventType, this.onWellboreRemoved);
    this.map.clear();
  }
}
