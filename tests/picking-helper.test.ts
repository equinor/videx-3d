import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene } from 'three';
import { PickingHelper } from '../src/components/EventEmitter/picking-helper';
import { LAYERS } from '../src/layers/layers';

const mesh = () => new Mesh(new BoxGeometry(), new MeshBasicMaterial());

describe('PickingHelper ids', () => {
  // One mesh drawing many things per pixel (a vector layer's features) reports which as its index.
  it('reserves the ids an object claims (`userData.emitterIds`) before the next object’s', () => {
    const scene = new Scene();
    const group = new Group();
    const features = mesh();
    const after = mesh();
    features.userData.emitterIds = 5;
    group.add(features, after);
    scene.add(group);
    const helper = new PickingHelper();
    helper.addListener({ object: group, handlers: {} });
    helper.updateListeners(scene);
    expect(features.userData.__emitterID).toBe(1);
    expect(after.userData.__emitterID).toBe(6);
  });

  it('picks a listener’s `objects` outside the scene with it, and forgets them with it', () => {
    const scene = new Scene();
    const group = new Group();
    scene.add(group);
    const outside = new Scene();
    const drawnAside = mesh();
    outside.add(drawnAside);
    const helper = new PickingHelper();
    helper.addListener({ object: group, objects: [drawnAside], handlers: {} });
    helper.updateListeners(scene);
    expect(drawnAside.userData.__emitterID).toBe(1);
    expect(drawnAside.layers.isEnabled(LAYERS.EMITTER)).toBe(true);
    helper.removeListener(group.id);
    expect(drawnAside.userData.__emitterID).toBeUndefined();
    expect(drawnAside.layers.isEnabled(LAYERS.EMITTER)).toBe(false);
  });
});
