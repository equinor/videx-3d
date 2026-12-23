import { RefObject } from 'react';
import { Matrix4 } from 'three';
import { Vec2, Vec3 } from '../../sdk';

/**
 * An annotation: a label for a point in the scene. Add them to a layer with `useAnnotations`.
 * @expand
 */
export type AnnotationProps = {
  /** Its name in its layer and scope; must be unique there. */
  id: string;
  /** Its text, in the default label. */
  name: string;
  /** The point it belongs to: in the world, or in the coordinates of `matrixWorld`'s object. */
  position: Vec3;
  /**
   * The `matrixWorld` of the object `position` is measured in. The annotation then follows the
   * object.
   */
  matrixWorld?: Matrix4;
  /** What it belongs to, such as a wellbore's id. Set by `useAnnotations`. */
  scope?: string;
  /** Anything its label or click handler needs. */
  data?: any;
  /** Added to its layer's priority. */
  priority?: number;
  /**
   * The way what it belongs to runs at the point, such as along a wellbore. The label is placed
   * to the side of it.
   */
  direction?: Vec3;
};

/**
 * What a label component is given: the annotation, and an id for this instance of it.
 * @expand
 */
export type AnnotationComponentProps = AnnotationProps & {
  /** Its id among all annotations. */
  instanceId: string;
};

/**
 * How the annotations of one kind look and behave.
 */
export type AnnotationLayer = {
  /** The name annotations are added to it by. */
  id: string;
  /** A name to show for it. */
  name: string;
  /** Show its annotations. Default true. */
  visible: boolean;
  /** Which layer wins where labels meet: the higher one. Default 0. */
  priority: number;
  /** How far from the camera its labels keep their size; higher is farther. Default 100. */
  distanceFactor: number;
  /** The nearest to the camera they show, in metres. Default 10. */
  minDistance: number;
  /** The farthest from the camera they show, in metres. Default 5000. */
  maxDistance: number;
  /** How far a label lies from its point, in pixels. Default 100. */
  labelOffset: number;
  /**
   * How large an area about the point is tested for being hidden behind the scene, in pixels:
   * the label goes when it is. Default 15.
   */
  anchorOcclusionRadius: number;
  /** The size of the dot at the point. Default 0.25. */
  anchorSize: number;
  /** The colour of the dot. Default white. */
  anchorColor: string;
  /** The width of the line from the point to the label. Default 1. */
  connectorWidth: number;
  /** The colour of the line. Default the dot's. */
  connectorColor: string;
  /** Called with the annotation whose label is clicked. */
  onClick?: (annotation: AnnotationComponentProps) => void;
  /** A component of your own for the labels. Keep it the same between renders. */
  labelComponent?: (props: AnnotationComponentProps) => React.JSX.Element;
  //annotations: AnnotationProps[],
};

/**
 * Where an annotation is on screen, and how far it has come in appearing or going away. Kept by
 * the library between frames.
 */
export type AnnotationInstanceState = {
  visible: boolean;
  health: number;
  distance: number;
  position: Vec3;
  inViewSpace?: boolean;
  occluded?: boolean;
  inTransition?: boolean;
  transitionTime?: number;
  quadrant?: number;
  positionSlot?: number;
  screenPosition: Vec2;
  labelPosition?: Vec2;
  scaledOffset?: Vec2;
  anchorPosition?: Vec2;
  prevAnchorPosition?: Vec2;
  prevLabelPosition?: Vec2;
  prevQuadrant?: number;
  scaleFactor?: number;
  labelHovered?: boolean;
  boost?: boolean;
  kill?: boolean;
  cooldown?: number;
  opacity?: number;
  labelWidth: number;
  labelHeight: number;
  labelX?: number;
  labelY?: number;
  anchorX?: number;
  anchorY?: number;
  zIndex: number;
  capped?: boolean;
  _visibility?: string;
  _opacity?: string;
  _zIndex?: string;
  _transform?: string;
  // The numbers the style strings above were made from: made again only as these change.
  _styleX?: number;
  _styleY?: number;
  _styleScale?: number;
  _styleOpacity?: number;
  _styleZIndex?: number;
  _needsUpdate?: boolean;
  // Previous-frame anchor screen position (pixels), used by the overlay pass
  // to estimate per-frame screen motion for the connector length gate.
  _connPrevX?: number;
  _connPrevY?: number;
};

/**
 * An annotation as it is placed on screen: its element, its layer, its rank among the others
 * and where it is.
 */
export type AnnotationInstance = {
  /** The annotation's `instanceId`. */
  id: string;
  /** The element its label is drawn in. */
  ref: RefObject<HTMLDivElement | null> | null;
  layer: AnnotationLayer;
  annotation: AnnotationProps;
  /** Its layer's priority and its own. */
  priority: number;
  /** How it ranks among the others now: the higher is placed first. */
  rank: number;
  state: AnnotationInstanceState;
};
