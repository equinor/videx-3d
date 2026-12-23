import { useMemo } from 'react';
import {
  AdditiveBlending,
  Blending,
  Color,
  DoubleSide,
  InstancedMesh,
  Line,
  Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
} from 'three';
import { LAYERS } from '../../layers/layers';
import { useHighlightState } from './highlight-state';

const instanceMatrix = new Matrix4();

/**
 * Highlighter props
 * @expand
 */
export type HighlighterProps = {
  /** The highlight's colour. */
  color?: string | number | Color;
  /** How it is blended. Default additive, which brightens what it covers. */
  blending?: Blending;
  /**
   * Opacity of the default ghost material (0..1, default `1`). Components that supply
   * their own `userData.highlightMaterial` (e.g. `Trajectory`) manage their own opacity
   * and are not affected by this.
   */
  opacity?: number;
  /** The `renderOrder` of the highlights. */
  renderOrder?: number;
};

/**
 * Highlights objects by drawing a "ghost" over each: its geometry in place, in a flat `color`
 * blended additively by default (`blending`), so it brightens what it covers. Objects are
 * highlighted and cleared with the `useHighlighter` hook, from a pointer handler, say; an
 * instanced mesh is highlighted whole or one instance at a time. A component whose shape is
 * made in its shader (the `Trajectory` tube) gives a ghost material of its own
 * (`userData.highlightMaterial`).
 *
 * In an `OITRenderPass` the ghosts are drawn between the opaque and the transparent objects
 * (`LAYERS.EMISSIVE`), so transparent surfaces in front dim them.
 *
 * @example
 * <Highlighter />
 *
 * @remarks
 * This component manages highlights in a global state and needs to be added to
 * enable it as a feature. To interact with this component, you must use the
 * `useHighlighter` hook from another component.
 *
 * @see {@link useHighlighter}
 * @see {@link EventEmitter}
 *
 * @group Components
 */
export const Highlighter = ({
  color,
  blending,
  opacity,
  renderOrder,
}: HighlighterProps) => {
  const { highlighted } = useHighlightState();

  const material = useMemo(() => {
    return new MeshBasicMaterial({
      color: color ?? 0x404040,
      depthTest: true,
      depthWrite: false,
      transparent: true,
      opacity: opacity ?? 1,
      blending: blending ?? AdditiveBlending,
      side: DoubleSide,
    });
  }, [color, blending, opacity]);

  const highlightObjects = useMemo(() => {
    return highlighted.map(item => {
      let primitiveObject: Mesh | Line | InstancedMesh;
      const geometry = item.object.geometry;

      // Objects whose geometry needs a custom shader (e.g. the instanced Trajectory
      // tube, whose shape is reconstructed in its vertex shader) can supply a
      // compatible ghost material via userData.highlightMaterial. Everything else
      // falls back to the shared MeshBasicMaterial.
      const ghostMaterial =
        (item.object.userData.highlightMaterial as Material | undefined) ||
        material;

      if (item.object instanceof InstancedMesh) {
        const instanced = item.object as InstancedMesh;
        if (item.instanceIndex !== undefined) {
          primitiveObject = new Mesh(geometry, ghostMaterial);
          instanced.updateWorldMatrix(true, false);
          instanced.getMatrixAt(item.instanceIndex, instanceMatrix);
          primitiveObject.matrixAutoUpdate = false;
          primitiveObject.matrix
            .copy(instanced.matrixWorld)
            .multiply(instanceMatrix);
        } else {
          const imesh = new InstancedMesh(
            geometry,
            ghostMaterial,
            instanced.count,
          );
          instanced.updateWorldMatrix(true, false);
          imesh.matrixAutoUpdate = false;
          imesh.matrix.copy(instanced.matrixWorld);
          imesh.instanceMatrix = instanced.instanceMatrix;
          primitiveObject = imesh;
        }
      } else if (item.object instanceof Mesh) {
        primitiveObject = new Mesh(geometry, ghostMaterial);
        item.object.updateWorldMatrix(true, false);
        primitiveObject.matrixAutoUpdate = false;
        primitiveObject.matrix.copy(item.object.matrixWorld);
      } else {
        primitiveObject = new Line(geometry, ghostMaterial);
        item.object.updateWorldMatrix(true, false);
        primitiveObject.matrixAutoUpdate = false;
        primitiveObject.matrix.copy(item.object.matrixWorld);
      }
      primitiveObject.visible = item.object.visible;
      // Tag as an additive overlay so the OITRenderPass draws it in the emissive
      // pass (between the opaque and transparent layers).
      primitiveObject.layers.enable(LAYERS.EMISSIVE);
      return primitiveObject;
    });
  }, [highlighted, material]);

  return (
    <group renderOrder={renderOrder}>
      {highlightObjects.map(po => (
        <primitive key={po.uuid} object={po} />
      ))}
    </group>
  );
};
