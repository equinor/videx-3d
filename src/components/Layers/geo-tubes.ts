import {
  Color,
  DynamicDrawUsage,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  ShaderMaterial,
  Uniform,
  Vector2,
  type IUniform,
  type Texture,
} from 'three';
import { attachOitVariants } from '../../rendering/oit-material';
import { createTubeSegmentGeometry } from '../../sdk/geometries/tube-segment-geometry';
import {
  GEO_TUBE_NODE_STRIDE,
  type GeoTubeNodeArrays,
  type GeoTubeNodesLaid,
} from '../../sdk/layers/geo-tubes';
import type { Globe } from '../../sdk/projection/globe';
import type { DataTileDrawnPoints } from '../../sdk/tiles/data-tile-drawn-points';
import type { SceneryMaterial } from '../Scenery/scenery-material';
import { scenerySeaDefines } from '../Scenery/scenery-stage';
import { GeoTileStyles } from './geo-tile-layer';
import fragmentShader from './shaders/geo-tube-fragment.glsl';
import vertexShader from './shaders/geo-tube-vertex.glsl';

/** The nodes of a layer's tubes, laid about the camera. */
export class GeoTubeNodes {
  readonly capacity: number;
  readonly nodes: InstancedInterleavedBuffer;
  /** each node's longitude and latitude, distance along its part, and whether near (see `GeoTubeNodeArrays`) */
  readonly lonLat: Float64Array;
  readonly along: Float64Array;
  readonly near: Uint8Array;
  count = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    // One node more: the last segment's end reads a stride past its start.
    this.nodes = new InstancedInterleavedBuffer(
      new Float32Array((capacity + 1) * GEO_TUBE_NODE_STRIDE),
      GEO_TUBE_NODE_STRIDE,
    );
    this.nodes.setUsage(DynamicDrawUsage);
    this.lonLat = new Float64Array(capacity * 2);
    this.along = new Float64Array(capacity);
    this.near = new Uint8Array(capacity);
  }

  /** The node arrays, for `liftGeoTubeNodes`. */
  get arrays(): GeoTubeNodeArrays {
    return {
      capacity: this.capacity,
      nodes: this.nodes.array as Float32Array,
      lonLat: this.lonLat,
      along: this.along,
      near: this.near,
    };
  }

  /** Take nodes laid (`geoTubeNodesAround`): as many as fit. */
  set(laid: GeoTubeNodesLaid) {
    const count = Math.min(laid.count, this.capacity);
    this.count = count;
    (this.nodes.array as Float32Array).set(
      laid.nodes.subarray(0, count * GEO_TUBE_NODE_STRIDE),
    );
    this.lonLat.set(laid.lonLat.subarray(0, count * 2));
    this.along.set(laid.along.subarray(0, count));
    this.near.set(laid.near.subarray(0, count));
    if (count > 0) this.upload(0, count);
  }

  /** Upload nodes `first`…`last` (and the one after: the last segment's end). */
  upload(first: number, last: number) {
    this.nodes.addUpdateRange(
      first * GEO_TUBE_NODE_STRIDE,
      (last - first + 2) * GEO_TUBE_NODE_STRIDE,
    );
    this.nodes.needsUpdate = true;
  }
}

/**
 * The tubes' geometry: the shared ring (`createTubeSegmentGeometry`), instanced per segment
 * between two consecutive nodes — A a node, B the next, a stride further.
 */
export function createGeoTubeGeometry(
  radialSegments: number,
  nodes: GeoTubeNodes,
): InstancedBufferGeometry {
  const geometry = createTubeSegmentGeometry(radialSegments);
  const n = GEO_TUBE_NODE_STRIDE;
  const attributes: [string, InstancedInterleavedBuffer, number, number][] = [
    ['tubeNodeA', nodes.nodes, 4, 0],
    ['tubeTangentA', nodes.nodes, 4, 4],
    ['tubeIdA', nodes.nodes, 1, 8],
    ['tubeNodeB', nodes.nodes, 4, n],
    ['tubeTangentB', nodes.nodes, 4, n + 4],
  ];
  for (const [name, buffer, size, offset] of attributes)
    geometry.setAttribute(
      name,
      new InterleavedBufferAttribute(buffer, size, offset),
    );
  return geometry;
}

/**
 * The tubes' material: on `globe`, coloured by `styles` (two texels a feature: its colour
 * and opacity, and its diameter), on the data tiles' triangles as drawn with `drawn` (a point a
 * node, in the nodes' order), seen through the sea with `sky`. Opaque unless `translucent`, wired for an
 * `OITRenderPass` either way. With `only`, the features of that kind alone (by their style's
 * opacity): for opaque and see-through features drawn apart.
 */
export function createGeoTubeMaterial({
  globe,
  styles,
  drawn = null,
  scenery,
  translucent,
  only,
}: {
  globe: Globe;
  styles: Texture;
  drawn?: DataTileDrawnPoints | null;
  scenery: SceneryMaterial | null;
  translucent: boolean;
  only?: 'opaque' | 'translucent';
}): ShaderMaterial {
  const defines: Record<string, unknown> = scenery
    ? scenerySeaDefines(scenery)
    : {};
  const own: Record<string, IUniform> = {
    ...globe.uniforms,
    resolution: new Uniform(new Vector2(1, 1)),
    uTubeExaggeration: new Uniform(1),
    uTubeMinPixels: new Uniform(2),
    uTubeStyles: new Uniform(styles),
    uTubeStylesWidth: new Uniform(GeoTileStyles.WIDTH),
    uTubeOpacity: new Uniform(1),
    // Revealed as a map (geo-reveal.glsl): not, all of it shown.
    uGeoReveal: new Uniform(new Vector2(0, 1)),
    shadingColor: new Uniform(new Color(0, 0, 0)),
    shadingStrength: new Uniform(0.6),
    shadingFalloff: new Uniform(2),
  };
  if (drawn) {
    defines.GEO_TUBE_DATA = '';
    // Uniforms of its own: set from the points drawn each frame, which are one of two (the
    // other made ready aside), and whose textures grow.
    own.uDataTilePoints = new Uniform(drawn.uniforms.uDataTilePoints.value);
    own.uDataTilePointDraws = new Uniform(
      drawn.uniforms.uDataTilePointDraws.value,
    );
    // On the ground as drawn now: 0 (1 where the swaps end, 2 where they start).
    own.uTubeDrawn = new Uniform(0);
  }
  if (scenery) defines.GEO_TUBE_WATER = '';
  if (!translucent) defines.OPAQUE = '';
  if (only === 'opaque') defines.GEO_TUBE_ONLY_OPAQUE = '';
  if (only === 'translucent') defines.GEO_TUBE_ONLY_TRANSLUCENT = '';
  // The sky's own uniform objects, inherited rather than copied, as its other materials do.
  const uniforms = scenery
    ? Object.assign(
        Object.create(scenery.uniforms) as Record<string, IUniform>,
        own,
      )
    : own;
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    defines,
    transparent: translucent,
    depthWrite: !translucent,
    lights: !!scenery,
    // Seen through a sea, by the scene's fog from in its water (geo-water.glsl).
    fog: !!scenery,
  });
  // Alpha is per fragment: below 1, so OITRenderPass routes it as transparent.
  if (translucent) material.opacity = 0.999;
  return attachOitVariants(material);
}
