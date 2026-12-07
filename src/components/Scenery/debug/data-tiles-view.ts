// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug view, not exported.

import {
  BufferAttribute,
  BufferGeometry,
  ClampToEdgeWrapping,
  DataTexture,
  Group,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  RedFormat,
  RGFormat,
  ShaderMaterial,
  Uniform,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import type { CompanionInstance } from '../../../sdk/companion/companion';
import {
  DATA_TILE_CELLS,
  type DataTile,
} from '../../../sdk/geometries/data-tile';
import type { Globe } from '../../../sdk/projection/globe';
import type {
  DataTileDraw,
  DataTileFrameInit,
  DataTileFrameInput,
  DataTileFrameOutput,
} from '../../../sdk/tiles/data-tile-frame';
import { DataTileHost } from '../../../sdk/tiles/data-tile-host';
import { geoTileOffsets } from '../../../sdk/tiles/geo-tile-globe';
import { geoTileKeyAt } from '../../../sdk/tiles/geo-tile-keys';
import { tileAddress, tileDepth } from '../../../sdk/tiles/tile-keys';
import { pixelsPerUnit } from '../../../sdk/utils/lod';
import { ReliefChoiceGate } from '../scenery-relief-gate';
import fragmentShader from './shaders/data-tile-fragment.glsl';
import vertexShader from './shaders/data-tile-vertex.glsl';

/** What the debug views tint: nothing, each tile by its depth, by its mesh, or by depth with the morph and swaps in red. */
export type DataTilesDebug = 'none' | 'depth' | 'mesh' | 'morph';

/** What the data tiles drew and hold, for a debug display. */
export type DataTilesStats = {
  drawn: number;
  fills: number;
  triangles: number;
  deepest: number;
  resident: number;
  bytes: number;
  loading: number;
  /** the companion's last run, ms, and the budget's step it took */
  companionMs: number;
  step: number;
  /** swaps under way */
  blending: number;
  /** ms the last frame's update took on the main thread (its draws not counted) */
  updateMs: number;
};

type Gpu = {
  tile: DataTile;
  /** per mesh, a geometry over the tile's shared attributes */
  geometries: BufferGeometry[];
  start: BufferAttribute;
  /** the start heights last written into `start` */
  started: Float32Array | null;
  texture: DataTexture;
  normals: DataTexture;
  longitude: Vector2;
  chi: Vector3;
  globeVersion: number;
};

type Drawn = { mesh: Mesh; material: ShaderMaterial };

// A tile's grid as a texture: its nodes and their border of one, read between them.
function gridTexture(texture: DataTexture): DataTexture {
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.unpackAlignment = 2;
  texture.needsUpdate = true;
  return texture;
}

// Chosen again halfway through the margin: the companion's answer comes a frame later.
const CHOOSE_AHEAD = 0.5;
const scratchLon = new Float32Array(2);
const scratchChi = new Float32Array(3);

/**
 * The data tiles prototype drawn (DataTilesRelief): the frame on the companion
 * (`dataTileFrameTask`), chosen for a view wider than the camera's and again once the camera
 * leaves it (`ReliefChoiceGate`); the tiles loaded and kept by a `DataTileHost`; each drawn as one
 * of its meshes, its vertices morphing, swapping and snapping in the vertex shader
 * (data-tile-vertex.glsl), shaded per pixel from its grid (data-tile-fragment.glsl).
 */
export class DataTilesView {
  readonly group = new Group();
  readonly host: DataTileHost;
  debug: DataTilesDebug = 'none';
  wireframe = false;
  private readonly gate = new ReliefChoiceGate(CHOOSE_AHEAD);
  private readonly chosenView = new Matrix4();
  private readonly chosenEye = new Vector3();
  private chosenSeen = 0;
  private perUnit = 1;
  private changes = 0;
  private due = true;
  private highest = 0;
  private companionMs = 0;
  private readonly gpu = new Map<number, Gpu>();
  private readonly drawn = new Map<number, Drawn>();
  private readonly pool: Drawn[] = [];
  stats: DataTilesStats | null = null;

  constructor(
    private readonly globe: Globe,
    load: (key: number) => Promise<DataTile | null>,
    init: DataTileFrameInit,
  ) {
    this.group.name = 'data-tiles';
    this.host = new DataTileHost({
      load,
      budget: init.budget,
      onLoad: (key, tile) => {
        this.highest = Math.max(this.highest, tile.max);
        this.gpu.set(key, this.upload(tile));
        this.changes++;
      },
      onEvict: key => {
        const gpu = this.gpu.get(key);
        if (gpu) {
          for (const geometry of gpu.geometries) geometry.dispose();
          gpu.texture.dispose();
          gpu.normals.dispose();
        }
        this.gpu.delete(key);
        this.changes++;
      },
    });
  }

  private upload(tile: DataTile): Gpu {
    const coord = new BufferAttribute(tile.coords, 2);
    const height = new BufferAttribute(tile.heights, 1);
    const coarser = new BufferAttribute(tile.coarser, 1);
    const snap = new BufferAttribute(tile.snap, 1);
    const border = new BufferAttribute(tile.border, 1);
    const start = new BufferAttribute(tile.heights.slice(), 1);
    const geometries = tile.meshes.map(({ triangles }) => {
      const geometry = new BufferGeometry();
      // three draws a wireframe only of a geometry with a position.
      geometry.setAttribute('position', coord);
      geometry.setAttribute('height', height);
      geometry.setAttribute('coarser', coarser);
      geometry.setAttribute('snapHeight', snap);
      geometry.setAttribute('border', border);
      geometry.setAttribute('start', start);
      geometry.setIndex(new BufferAttribute(triangles, 1));
      return geometry;
    });
    const side = DATA_TILE_CELLS + 3;
    const texture = gridTexture(
      new DataTexture(tile.grid, side, side, RedFormat, HalfFloatType),
    );
    const normals = gridTexture(
      new DataTexture(tile.normals, side, side, RGFormat, UnsignedByteType),
    );
    return {
      tile,
      geometries,
      start,
      started: null,
      texture,
      normals,
      longitude: new Vector2(),
      chi: new Vector3(),
      globeVersion: -1,
    };
  }

  private make(): Drawn {
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        ...this.globe.uniforms,
        uTileLongitude: new Uniform(new Vector2()),
        uTileChi: new Uniform(new Vector3()),
        uCells: new Uniform(DATA_TILE_CELLS),
        uMorph: new Uniform(new Vector2()),
        uAdded: new Uniform(0),
        uBlend: new Uniform(1),
        uSnap: new Uniform(0),
        uGrid: new Uniform(null),
        uNormals: new Uniform(null),
        uClip: new Uniform(new Vector4()),
        uDebug: new Uniform(0),
        uTint: new Uniform(new Vector3(1, 1, 1)),
      },
    });
    const mesh = new Mesh(undefined, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    return { mesh, material };
  }

  /** The frame's next input: the view chosen for, and the tiles come and gone. */
  input(generation: number): DataTileFrameInput {
    return this.host.input(
      {
        now: performance.now(),
        globe: this.globe,
        eye: this.chosenEye,
        view: this.chosenView,
        perUnit: this.perUnit,
        seen: this.chosenSeen,
      },
      generation,
    );
  }

  /**
   * One frame: the frame's answer taken, chosen again where the camera left the view chosen for,
   * the frame run where due, and the tiles drawn.
   */
  update(
    camera: PerspectiveCamera,
    heightPixels: number,
    reach: number,
    instance: CompanionInstance<
      DataTileFrameInit,
      DataTileFrameInput,
      DataTileFrameOutput
    > | null,
  ) {
    const { host, globe } = this;
    const now = performance.now();
    const began = now;
    const result = instance?.take();
    if (result) {
      this.companionMs = result.ms;
      if (!host.take(result.output)) this.due = true;
    }

    const altitude = globe.altitude(camera.position);
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(altitude, 0) + altitude * altitude) +
      Math.sqrt(2 * R * Math.max(this.highest, 0));
    if (this.gate.due('data', [], camera, this.changes, now)) {
      this.gate.choose(
        'data',
        [],
        camera,
        Math.max(altitude - this.groundUnder(camera), 1),
        this.changes,
        now,
        this.chosenView,
      );
      this.chosenEye.copy(camera.position);
      this.chosenSeen = Math.min(reach, horizon);
      this.perUnit = pixelsPerUnit(camera, heightPixels)(1);
      this.due = true;
    }
    if (instance && (this.due || host.pending || host.active)) {
      this.due = false;
      instance.due();
    }
    this.draw();
    if (this.stats) this.stats.updateMs = performance.now() - began;
  }

  // The highest the ground may be under the camera: the deepest tile in there's highest.
  private groundUnder(camera: PerspectiveCamera): number {
    const at = this.globe.geographic(camera.position, {
      latitude: 0,
      longitude: 0,
    });
    for (let depth = 20; depth >= 0; depth--) {
      const tile = this.host.streamer.get(
        geoTileKeyAt(depth, at.longitude, at.latitude),
      );
      if (tile) return Math.max(tile.max, 0);
    }
    return 0;
  }

  private draw() {
    const { host, drawn, pool, group, globe } = this;
    const draws = host.shown?.draws ?? [];
    const seen = new Set<number>();
    let triangles = 0;
    let fills = 0;
    let deepest = 0;
    let blending = 0;
    for (const draw of draws) {
      const gpu = this.gpu.get(draw.data);
      if (!gpu) continue;
      seen.add(draw.key);
      let entry = drawn.get(draw.key);
      if (!entry) {
        entry = pool.pop() ?? this.make();
        drawn.set(draw.key, entry);
        group.add(entry.mesh);
      }
      if (gpu.globeVersion !== globe.version) {
        geoTileOffsets(globe, draw.data, scratchLon, 0, scratchChi, 0);
        gpu.longitude.set(scratchLon[0], scratchLon[1]);
        gpu.chi.set(scratchChi[0], scratchChi[1], scratchChi[2]);
        gpu.globeVersion = globe.version;
      }
      const { mesh, material } = entry;
      const tile = gpu.tile;
      mesh.geometry = gpu.geometries[draw.mesh];
      material.wireframe = this.wireframe;
      const u = material.uniforms;
      u.uTileLongitude.value.copy(gpu.longitude);
      u.uTileChi.value.copy(gpu.chi);
      u.uGrid.value = gpu.texture;
      u.uNormals.value = gpu.normals;
      u.uMorph.value.set(
        Math.min(draw.morph[0], 1e30),
        Math.min(draw.morph[1], 1e30),
      );
      u.uAdded.value = draw.mesh > 0 ? tile.meshes[draw.mesh - 1].count : 1e9;
      u.uSnap.value = draw.snap;
      this.blend(draw, gpu, u);
      if (u.uBlend.value < 1) blending++;
      this.clip(draw, u.uClip.value);
      if (draw.data !== draw.key) fills++;
      u.uDebug.value =
        this.debug === 'none' ? 0 : this.debug === 'morph' ? 2 : 1;
      this.tint(
        this.debug === 'mesh' ? draw.mesh : tileDepth(draw.key),
        u.uTint.value,
      );
      triangles += tile.meshes[draw.mesh].triangles.length / 3;
      deepest = Math.max(deepest, tileDepth(draw.key));
    }
    for (const [key, entry] of drawn) {
      if (seen.has(key)) continue;
      drawn.delete(key);
      group.remove(entry.mesh);
      pool.push(entry);
    }
    const { resident, bytes, loading, queued } = host.streamer.stats;
    this.stats = {
      drawn: seen.size,
      fills,
      triangles,
      deepest,
      resident,
      bytes,
      loading: loading + queued,
      companionMs: this.companionMs,
      step: host.shown?.step ?? 0,
      blending,
      updateMs: 0,
    };
  }

  // A swap under way: its vertices from where they started (the replaced tile's surface).
  private blend(draw: DataTileDraw, gpu: Gpu, u: ShaderMaterial['uniforms']) {
    if (draw.from === null || draw.blend >= 1) {
      u.uBlend.value = 1;
      return;
    }
    const heights = this.host.startHeights(draw);
    if (!heights) {
      u.uBlend.value = 1;
      return;
    }
    if (gpu.started !== heights) {
      const array = gpu.start.array as Float32Array;
      array.set(gpu.tile.heights);
      array.set(heights);
      gpu.start.needsUpdate = true;
      gpu.started = heights;
    }
    u.uBlend.value = draw.blend;
  }

  // A fill: the square of `key` in the grid of the tile drawn there; its own, all of it.
  private clip(draw: DataTileDraw, target: Vector4) {
    if (draw.data === draw.key) {
      target.set(-1, -1, DATA_TILE_CELLS + 1, DATA_TILE_CELLS + 1);
      return;
    }
    const [depth, column, row] = tileAddress(draw.key);
    const [dataDepth, dataColumn, dataRow] = tileAddress(draw.data);
    const scale = 2 ** (depth - dataDepth);
    const size = DATA_TILE_CELLS / scale;
    const x = (column - dataColumn * scale) * size;
    const y = (row - dataRow * scale) * size;
    target.set(x, y, x + size, y + size);
  }

  // A tint per value: hues around the wheel.
  private tint(value: number, target: Vector3) {
    const hue = (value * 0.618034) % 1;
    const k = (n: number) => (n + hue * 6) % 6;
    const f = (n: number) => 1 - Math.max(0, Math.min(k(n), 4 - k(n), 1)) * 0.8;
    target.set(f(5), f(3), f(1));
  }

  dispose() {
    for (const gpu of this.gpu.values()) {
      for (const geometry of gpu.geometries) geometry.dispose();
      gpu.texture.dispose();
      gpu.normals.dispose();
    }
    this.gpu.clear();
    for (const entry of [...this.drawn.values(), ...this.pool])
      entry.material.dispose();
    this.drawn.clear();
    this.pool.length = 0;
    this.group.clear();
    this.host.streamer.dispose();
  }
}
