import { Path, Shape, Vector2 } from 'three';
import { Vec2 } from '../types/common';
import { clamp } from '../utils/numbers';

/**
 * What a `PlanarGeometry` holds.
 *
 * @group Geometries
 */
export type PlanarGeometryType = 'point2d' | 'line2d' | 'polygon2d';

/**
 * Points in the horizontal plane.
 *
 * @group Geometries
 */
export type Coordinates2D = Vec2[];

/**
 * Points.
 *
 * @group Geometries
 */
export type PlanarPointCoordinates = Coordinates2D;
/**
 * Lines, each a list of points.
 *
 * @group Geometries
 */
export type PlanarLineCoordinates = Coordinates2D[];
/**
 * Polygons, each a list of rings: the outline first, then its holes.
 *
 * @group Geometries
 */
export type PlanarPolygonCoordinates = Coordinates2D[][];

/**
 * The coordinates of any `PlanarGeometry`.
 *
 * @group Geometries
 */
export type PlanarGeometryCoordinates =
  | PlanarPointCoordinates
  | PlanarLineCoordinates
  | PlanarPolygonCoordinates;

/**
 * Turns a point into another: from longitude and latitude to the scene, say.
 *
 * @group Geometries
 */
export type CoordinatesTransformFunction = (coord: Vec2) => Vec2;

/**
 * A simple abstraction for defining 2D points, lines or polygons,
 * primarily for making it easier to work with GeoJson in videx-3d.
 */
export abstract class PlanarGeometry {
  /** What it holds. */
  type: PlanarGeometryType;
  /** Its points, less its `offset`. */
  coordinates: PlanarGeometryCoordinates;
  private _min: Vec2 | null = null;
  private _max: Vec2 | null = null;
  private _size: Vec2 | null = null;
  protected _offset: Vec2 = [0, 0];

  constructor(
    type: PlanarGeometryType,
    coordinates: PlanarGeometryCoordinates,
    offset?: Vec2,
  ) {
    this.type = type;
    this.coordinates = coordinates;
    if (offset) {
      this._offset[0] = offset[0];
      this._offset[1] = offset[1];
    }
  }

  static fromPointCoordinates(
    coordinates: PlanarPointCoordinates,
    transform?: CoordinatesTransformFunction,
  ) {
    const transformedCoordinates = transform
      ? coordinates.map(transform)
      : coordinates;
    return new PlanarPointGeometry(transformedCoordinates);
  }

  static fromLineCoordinates(
    coordinates: PlanarLineCoordinates,
    transform?: CoordinatesTransformFunction,
  ) {
    const transformedCoordinates = transform
      ? coordinates.map(l => l.map(transform))
      : coordinates;
    return new PlanarLineGeometry(transformedCoordinates);
  }

  static fromPolygonCoordinates(
    coordinates: PlanarPolygonCoordinates,
    transform?: CoordinatesTransformFunction,
  ) {
    const transformedCoordinates = transform
      ? coordinates.map(p => p.map(r => r.map(transform)))
      : coordinates;
    return new PlanarPolygonGeometry(transformedCoordinates);
  }

  /** Call a function with each point. Changing the point changes the geometry. */
  abstract forEachCoordinate(callback: (pos: Vec2) => void): void;

  private _calculateBounds() {
    const min: Vec2 = [Infinity, Infinity];
    const max: Vec2 = [-Infinity, -Infinity];

    const compareBounds = (pos: Vec2) => {
      if (pos[0] < min[0]) {
        min[0] = pos[0];
      }
      if (pos[0] > max[0]) {
        max[0] = pos[0];
      }
      if (pos[1] < min[1]) {
        min[1] = pos[1];
      }
      if (pos[1] > max[1]) {
        max[1] = pos[1];
      }
    };

    this.forEachCoordinate(compareBounds);

    this._min = min;
    this._max = max;
    this._size = [max[0] - min[0], max[1] - min[1]];
  }

  /** The least coordinates it holds. */
  get min(): Vec2 {
    if (!this._min) {
      this._calculateBounds();
    }
    return [...this._min!];
  }

  /** The greatest coordinates it holds. */
  get max(): Vec2 {
    if (!this._max) {
      this._calculateBounds();
    }
    return [...this._max!];
  }

  /** The middle of its bounds. */
  get center() {
    if (!this._min || !this._max || !this._size) {
      this._calculateBounds();
    }

    const center: Vec2 = [
      this.min[0] + this.size[0] / 2,
      this.min[1] + this.size[1] / 2,
    ];

    return center;
  }

  /** The size of its bounds. */
  get size(): Vec2 {
    if (!this._size) {
      this._calculateBounds();
    }
    return [...this._size!];
  }

  /** What has been taken from its coordinates, and must be added to have them as they were. */
  get offset(): Vec2 {
    return [...this._offset];
  }

  /** Take `offset` from every point, and remember it. */
  setOffset(offset: Vec2) {
    this.forEachCoordinate(pos => {
      pos[0] -= offset[0];
      pos[1] -= offset[1];
    });

    if (this._min) {
      this._min[0] -= offset[0];
      this._min[1] -= offset[1];
    }
    if (this._max) {
      this._max[0] -= offset[0];
      this._max[1] -= offset[1];
    }

    this._offset[0] += offset[0];
    this._offset[1] += offset[1];
  }

  /** Put the coordinates back as they were. */
  removeOffset() {
    if (this._offset[0] !== 0 || this._offset[1] !== 0) {
      this.forEachCoordinate(pos => {
        pos[0] += this._offset[0];
        pos[1] += this._offset[1];
      });

      this._min = null;
      this._max = null;
      this._size = null;
      this._offset = [0, 0];
    }
  }

  /** Move it so that its middle is at 0, 0, and remember by how much. */
  centralize() {
    this.setOffset(this.center);
  }

  /** Fit it to 0 to 1 each way, times `scale` and moved by `offset`. */
  normalize(scale: Vec2 = [1, 1], offset: Vec2 = [0, 0]) {
    this.centralize();
    const bounds = this.getBounds();

    this.forEachCoordinate(pos => {
      pos[0] =
        clamp((pos[0] - bounds.min[0]) / bounds.size[0]) * scale[0] + offset[0];
      pos[1] =
        clamp((pos[1] - bounds.min[1]) / bounds.size[1]) * scale[1] + offset[1];
    });
  }

  /** Turn every point into another. */
  transform(transformFunc: CoordinatesTransformFunction) {
    if (this._offset[0] !== 0 || this._offset[1] !== 0) {
      this.removeOffset();
    }

    this.forEachCoordinate(pos => {
      const transformed = transformFunc(pos);
      pos[0] = transformed[0];
      pos[1] = transformed[1];
    });

    this._min = null;
    this._max = null;
    this._size = null;
  }

  /** A copy of it. */
  abstract clone(): PlanarGeometry;

  /** A copy of it as plain data. */
  toObject() {
    return {
      type: this.type.toString(),
      coordinates: structuredClone(this.coordinates),
      offset: this.offset,
    };
  }

  /** Its points as three.js vectors, in a list for each line or ring. */
  abstract getPoints(): Vector2[][];

  /** Its points as three.js vectors, in one list. */
  getPointsFlattened() {
    const points: Vector2[] = [];
    this.forEachCoordinate(p => {
      points.push(new Vector2(p[0], p[1]));
    });
    return points;
  }

  /** The least and greatest coordinates it holds, and its size. */
  getBounds() {
    return {
      min: this.min,
      max: this.max,
      size: this.size,
    };
  }
}

/**
 * One or more points in the horizontal plane.
 *
 * @group Geometries
 */
export class PlanarPointGeometry extends PlanarGeometry {
  constructor(coordinates: PlanarPointCoordinates, offset?: Vec2) {
    super('point2d', coordinates, offset);
  }

  forEachCoordinate(callback: (pos: Vec2) => void): void {
    const pointCoords = this.coordinates as PlanarPointCoordinates;
    pointCoords.forEach(i => callback(i));
  }

  getPoints() {
    const pointCoordinates = this.coordinates as PlanarPointCoordinates;
    return pointCoordinates.map(d => [new Vector2(d[0], d[1])]);
  }

  clone() {
    const clone = new PlanarPointGeometry(
      structuredClone(this.coordinates) as PlanarPointCoordinates,
      this.offset,
    );

    return clone;
  }
}

/**
 * One or more lines in the horizontal plane.
 *
 * @group Geometries
 */
export class PlanarLineGeometry extends PlanarGeometry {
  constructor(coordinates: PlanarLineCoordinates, offset?: Vec2) {
    super('line2d', coordinates, offset);
  }

  forEachCoordinate(callback: (pos: Vec2) => void): void {
    const lineCoords = this.coordinates as PlanarLineCoordinates;
    lineCoords.forEach(i => i.forEach(j => callback(j)));
  }

  getPoints() {
    const lineCoordinates = this.coordinates as PlanarLineCoordinates;
    return lineCoordinates.map(line => line.map(d => new Vector2(d[0], d[1])));
  }

  clone() {
    const clone = new PlanarLineGeometry(
      structuredClone(this.coordinates) as PlanarLineCoordinates,
      this.offset,
    );
    return clone;
  }
}

/**
 * One or more polygons in the horizontal plane, with holes.
 *
 * @group Geometries
 */
export class PlanarPolygonGeometry extends PlanarGeometry {
  constructor(coordinates: PlanarPolygonCoordinates, offset?: Vec2) {
    super('polygon2d', coordinates, offset);
  }

  forEachCoordinate(callback: (pos: Vec2) => void): void {
    const polygonCoords = this.coordinates as PlanarPolygonCoordinates;
    polygonCoords.forEach(i => i.forEach(j => j.forEach(k => callback(k))));
  }

  getPoints() {
    const polygonCoordinates = this.coordinates as PlanarPolygonCoordinates;
    return polygonCoordinates.map(polygon =>
      polygon.reduce<Vector2[]>(
        (acc, ring) => acc.concat(ring.map(d => new Vector2(d[0], d[1]))),
        [],
      ),
    );
  }

  clone() {
    const clone = new PlanarPolygonGeometry(
      structuredClone(this.coordinates) as PlanarPolygonCoordinates,
      this._offset,
    );
    return clone;
  }

  /** Its polygons as three.js shapes, to fill or extrude. */
  toShapes(): Shape[] {
    const shapes: Shape[] = [];

    const addToPath = (path: Path, coords: Coordinates2D) => {
      path.moveTo(coords[0][0], coords[0][1]);
      for (let i = 1; i < coords.length; i++) {
        path.lineTo(coords[i][0], coords[i][1]);
      }
      path.closePath();
    };

    const polygonCoordinates = this.coordinates as PlanarPolygonCoordinates;

    polygonCoordinates.forEach(p => {
      const shape = new Shape();
      const polygon = p[0];
      addToPath(shape, polygon);

      // holes
      for (let i = 1; i < p.length; i++) {
        const path = new Path();
        addToPath(path, p[i]);
        shape.holes.push(path);
      }

      shapes.push(shape);
    });

    return shapes;
  }
}
