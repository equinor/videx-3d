import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Sphere,
  TypedArray,
  Vector3,
} from 'three';
// TODO: Add support for InterleavedBufferAttribute and InstancedBufferGeometry
/**
 * A stretch of a geometry's indices.
 *
 * @group Geometries
 */
export type BufferAttributeDrawRange = {
  start: number;
  count: number;
};

/**
 * Stretches of a geometry's indices, each with a material of its own.
 *
 * @group Geometries
 */
export type BufferAttributeGroups = (BufferAttributeDrawRange & {
  materialIndex?: number | undefined;
})[];

/**
 * A vertex attribute without three.js.
 *
 * @group Geometries
 */
export type BufferAttributeLike = {
  /** The numbers. */
  array: TypedArray;
  /** How many belong to a vertex. */
  itemSize: number;
  /** Integers that stand for −1 to 1, or 0 to 1. */
  normalized?: boolean;
};

/**
 * A geometry without three.js, for `packBufferGeometryLike`.
 *
 * @group Geometries
 */
export type BufferGeometryLike = {
  [index: string]: any;
  drawRange?: BufferAttributeDrawRange | undefined;
  groups?: BufferAttributeGroups | undefined;
  attributes: Record<string, BufferAttributeLike>;
  index?: ArrayBufferLike | undefined;
  userData?: any;
};

/**
 * A vertex attribute, packed for sending between threads.
 *
 * @group Geometries
 */
export type PackedBufferAttribute = {
  buffer: ArrayBufferLike;
  attributeType: string;
  itemSize: number;
  /** integer components that read back as [-1,1] / [0,1] (see `BufferAttribute.normalized`) */
  normalized?: boolean;
};

/**
 * Packed vertex attributes, by name.
 *
 * @group Geometries
 */
export type PackedAttributes = Record<string, PackedBufferAttribute>;

/**
 * A geometry's bounding volumes, serialized as plain numbers so they survive a
 * pack/transfer. Carried because a geometry that has no `position` attribute (a
 * split-cap layout that assembles its position in the shader) cannot have three
 * derive one on the main thread — without it the mesh is frustum-culled the
 * moment the local origin leaves the view.
 */
export type PackedBounds = {
  sphere?: { center: [number, number, number]; radius: number };
  box?: {
    min: [number, number, number];
    max: [number, number, number];
  };
};

/**
 * A geometry, packed for sending between threads. `unpackBufferGeometry` makes a geometry of it
 * again.
 *
 * @group Geometries
 */
export type PackedBufferGeometry = {
  /** What of it is drawn. */
  drawRange: BufferAttributeDrawRange;
  /** Its groups. */
  groups: BufferAttributeGroups;
  /** Its attributes. */
  attributes: PackedAttributes;
  /** Its indices. */
  index: ArrayBufferLike | undefined;
  /** The typed array the indices are. */
  indexType: string | undefined;
  /** Its `userData`. */
  userData?: any;
  /** Its bounding box and sphere, where it has them. */
  bounds?: PackedBounds;
};

/**
 * Packed geometries, by name.
 *
 * @group Geometries
 */
export type PackedBufferGeometryCollection = Record<
  string,
  PackedBufferGeometry
>;

/**
 * The name of a typed array's class, such as `'Float32Array'`.
 *
 * @group Geometries
 */
export function getTypedArrayType(array: ArrayBufferLike | TypedArray) {
  if (array.constructor === Uint8Array) return 'Uint8Array';
  if (array.constructor === Uint16Array) return 'Uint16Array';
  if (array.constructor === Uint32Array) return 'Uint32Array';
  if (array.constructor === Int8Array) return 'Int8Array';
  if (array.constructor === Int16Array) return 'Int16Array';
  if (array.constructor === Int32Array) return 'Int32Array';
  if (array.constructor === Float32Array) return 'Float32Array';
  if (array.constructor === Float64Array) return 'Float64Array';
  throw Error('Unsupported typed array!');
}

/**
 * A typed array over a buffer, by the name of its class.
 *
 * @group Geometries
 */
export function getTypedArrayFromBuffer(buffer: ArrayBufferLike, type: string) {
  switch (type) {
    case 'Uint8Array':
      return new Uint8Array(buffer);
    case 'Uint16Array':
      return new Uint16Array(buffer);
    case 'Uint32Array':
      return new Uint32Array(buffer);
    case 'Int8Array':
      return new Int8Array(buffer);
    case 'Int16Array':
      return new Int16Array(buffer);
    case 'Int32Array':
      return new Int32Array(buffer);
    case 'Float32Array':
      return new Float32Array(buffer);
    case 'Float64Array':
      return new Float64Array(buffer);
    default:
      throw Error('Unsupported typed array!');
  }
}

/**
 * A typed array as a packed vertex attribute.
 *
 * @group Geometries
 */
export function packAttribute(
  typedArray: TypedArray,
  itemSize: number = 1,
  normalized = false,
): PackedBufferAttribute {
  const packed = {
    buffer: typedArray.buffer,
    attributeType: getTypedArrayType(typedArray),
    itemSize: itemSize,
    normalized,
  };
  return packed;
}

/** Serialize a geometry's bounding volumes, or `undefined` if it has none. */
function packBounds(geometry: BufferGeometry): PackedBounds | undefined {
  const { boundingSphere, boundingBox } = geometry;
  if (!boundingSphere && !boundingBox) return undefined;
  const bounds: PackedBounds = {};
  if (boundingSphere) {
    const { center, radius } = boundingSphere;
    bounds.sphere = { center: [center.x, center.y, center.z], radius };
  }
  if (boundingBox) {
    const { min, max } = boundingBox;
    bounds.box = {
      min: [min.x, min.y, min.z],
      max: [max.x, max.y, max.z],
    };
  }
  return bounds;
}

/** Restore packed bounding volumes onto a geometry (see {@link packBounds}). */
function unpackBounds(
  geometry: BufferGeometry,
  bounds: PackedBounds | undefined,
): void {
  if (!bounds) return;
  if (bounds.sphere) {
    const { center, radius } = bounds.sphere;
    geometry.boundingSphere = new Sphere(
      new Vector3(center[0], center[1], center[2]),
      radius,
    );
  }
  if (bounds.box) {
    const { min, max } = bounds.box;
    geometry.boundingBox = new Box3(
      new Vector3(min[0], min[1], min[2]),
      new Vector3(max[0], max[1], max[2]),
    );
  }
}

/**
 * As `packBufferGeometry`, for a geometry made without three.js.
 *
 * @group Geometries
 */
export function packBufferGeometryLike(
  geometry: BufferGeometryLike,
): [PackedBufferGeometry, ArrayBufferLike[]] {
  const transferrables: ArrayBufferLike[] = [];
  const packed: PackedBufferGeometry = {
    drawRange: geometry.drawRange || { start: 0, count: Infinity },
    groups: geometry.groups || [],
    attributes: {},
    index: geometry.index,
    indexType: geometry.index ? getTypedArrayType(geometry.index) : undefined,
    userData: geometry.userData
      ? structuredClone(geometry.userData)
      : undefined,
  };

  for (const name in geometry.attributes) {
    packed.attributes[name] = packAttribute(
      geometry.attributes[name].array,
      geometry.attributes[name].itemSize,
      geometry.attributes[name].normalized,
    );
    transferrables.push(packed.attributes[name].buffer);
  }

  return [packed, transferrables];
}

/**
 * Pack a geometry for sending between threads. Returns it and the buffers to hand to Comlink's
 * `transfer`, which moves them rather than copies them.
 *
 * @group Geometries
 */
export function packBufferGeometry(
  bufferGeometry: BufferGeometry,
): [PackedBufferGeometry, ArrayBufferLike[]] {
  const transferrables: ArrayBufferLike[] = [];
  const packed: PackedBufferGeometry = {
    drawRange: bufferGeometry.drawRange,
    groups: bufferGeometry.groups,
    attributes: {},
    index: undefined,
    indexType: undefined,
  };
  const indexAttr = bufferGeometry.getIndex();

  if (indexAttr) {
    packed.index = indexAttr.array.buffer;
    packed.indexType = getTypedArrayType(indexAttr.array);
  }

  for (const name in bufferGeometry.attributes) {
    const attr = bufferGeometry.getAttribute(name);
    packed.attributes[name] = {
      buffer: attr.array.buffer,
      attributeType: getTypedArrayType(attr.array),
      itemSize: attr.itemSize,
      normalized: attr.normalized,
    };
    transferrables.push(packed.attributes[name].buffer);
  }

  if (bufferGeometry.userData) {
    packed.userData = structuredClone(bufferGeometry.userData);
  }

  packed.bounds = packBounds(bufferGeometry);

  return [packed, transferrables];
}

/**
 * Pack several geometries, by name, and gather their buffers.
 *
 * @group Geometries
 */
export function packBufferGeometries(
  bufferGeometries: Record<string, BufferGeometry>,
) {
  const data: PackedBufferGeometryCollection = {};
  const transferrables: ArrayBufferLike[] = [];

  for (const key in bufferGeometries) {
    const bufferGeometry = bufferGeometries[key];
    const packed = packBufferGeometry(bufferGeometry);
    data[key] = packed[0];
    if (packed[1].length) {
      transferrables.push(...packed[1]);
    }
  }
  return { data, transferrables };
}

/**
 * @param shared attributes already unpacked, by buffer. Pass the same map for
 *   geometries that shared attributes when packed: structured clone keeps a shared
 *   BUFFER shared, but three uploads per attribute OBJECT, so wrapping it anew per
 *   geometry uploads it once per geometry.
 */
/**
 * Make a geometry of one packed with `packBufferGeometry`. Dispose of it when you no longer
 * need it.
 *
 * @group Geometries
 */
export function unpackBufferGeometry(
  packed: PackedBufferGeometry,
  shared?: Map<ArrayBufferLike, BufferAttribute>,
) {
  const bufferGeometry = new BufferGeometry();
  const attribute = (
    buffer: ArrayBufferLike,
    type: string,
    itemSize: number,
    normalized = false,
  ) => {
    const known = shared?.get(buffer);
    if (
      known &&
      known.itemSize === itemSize &&
      known.normalized === normalized &&
      getTypedArrayType(known.array) === type
    ) {
      return known;
    }
    const created = new BufferAttribute(
      getTypedArrayFromBuffer(buffer, type),
      itemSize,
      normalized,
    );
    shared?.set(buffer, created);
    return created;
  };

  if (packed.index) {
    bufferGeometry.setIndex(
      attribute(packed.index, packed.indexType || 'Uint32Array', 1),
    );
  }

  for (const name in packed.attributes) {
    const { buffer, attributeType, itemSize, normalized } =
      packed.attributes[name];
    bufferGeometry.setAttribute(
      name,
      attribute(buffer, attributeType, itemSize, normalized),
    );
  }

  bufferGeometry.drawRange = packed.drawRange;
  bufferGeometry.groups = packed.groups;

  if (packed.userData) {
    bufferGeometry.userData = packed.userData;
  }

  unpackBounds(bufferGeometry, packed.bounds);

  return bufferGeometry;
}

/**
 * Make geometries of those packed with `packBufferGeometries`.
 *
 * @group Geometries
 */
export function unpackBufferGeometries(data: PackedBufferGeometryCollection) {
  const geometries: Record<string, BufferGeometry> = {};

  for (const key in data) {
    const bufferGeometry = new BufferGeometry();

    if (data[key].index) {
      const index = getTypedArrayFromBuffer(
        data[key].index!,
        data[key].indexType || 'Uint32Array',
      );
      const indexAttr = new BufferAttribute(index!, 1);
      bufferGeometry.setIndex(indexAttr);
    }

    for (const name in data[key].attributes) {
      const attr = new BufferAttribute(
        getTypedArrayFromBuffer(
          data[key].attributes[name].buffer,
          data[key].attributes[name].attributeType,
        ),
        data[key].attributes[name].itemSize,
      );
      bufferGeometry.setAttribute(name, attr);
    }

    bufferGeometry.drawRange = data[key].drawRange;
    bufferGeometry.groups = data[key].groups;
    geometries[key] = bufferGeometry;
  }

  return geometries;
}
