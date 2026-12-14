import { Matrix4, PerspectiveCamera } from 'three';
import { describe, expect, it } from 'vitest';
import {
  RELIEF_CHOICE_ARRIVALS_MS,
  ReliefChoiceGate,
} from '../src/components/Scenery/scenery-relief-gate';

describe('ReliefChoiceGate', () => {
  // A camera 1 km over the ground, looking ahead.
  const camera = () => {
    const c = new PerspectiveCamera(50, 1.5, 1, 1e6);
    c.position.set(0, 1000, 0);
    c.updateMatrixWorld();
    return c;
  };

  it('chooses again only once the camera has turned and moved through its margin', () => {
    const gate = new ReliefChoiceGate();
    const c = camera();
    expect(gate.due('k', [], c, 0, 0)).toBe(true);
    gate.choose('k', [], c, 1000, 0, 0, new Matrix4());
    // Moved under the margin over its height: as chosen.
    c.position.x += 0.5 * gate.margin * 1000;
    expect(gate.due('k', [], c, 0, 0)).toBe(false);
    // Turned the rest of the way and more.
    c.rotateY(0.6 * gate.margin);
    expect(gate.due('k', [], c, 0, 0)).toBe(true);
    // Other settings: at once.
    expect(gate.due('other', [], camera(), 0, 0)).toBe(true);
  });

  it('chooses again for tiles come in after `arrivalsMs`, at once with 0', () => {
    const c = camera();
    const throttled = new ReliefChoiceGate();
    const immediate = new ReliefChoiceGate(1, 0);
    for (const gate of [throttled, immediate])
      gate.choose('k', [], c, 1000, 0, 0, new Matrix4());
    expect(throttled.due('k', [], c, 1, 1)).toBe(false);
    expect(throttled.due('k', [], c, 1, RELIEF_CHOICE_ARRIVALS_MS)).toBe(true);
    expect(immediate.due('k', [], c, 1, 1)).toBe(true);
    immediate.reset();
    expect(immediate.due('k', [], c, 0, 0)).toBe(true);
  });
});
