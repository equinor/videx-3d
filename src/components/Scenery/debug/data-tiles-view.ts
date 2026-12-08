// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug view, not exported.

import {
  Frustum,
  Group,
  Matrix4,
  Vector3,
  type PerspectiveCamera,
  type ShaderMaterial,
} from 'three';
import type { CompanionInstance } from '../../../sdk/companion/companion';
import {
  DATA_TILE_CELLS,
  DATA_TILE_DETAIL,
  type DataTile,
} from '../../../sdk/geometries/data-tile';
import { geoReliefTileHeightAt } from '../../../sdk/geometries/relief-tiles';
import type { Globe } from '../../../sdk/projection/globe';
import type {
  DataTileDraw,
  DataTileFrameInit,
  DataTileFrameInput,
  DataTileFrameOutput,
} from '../../../sdk/tiles/data-tile-frame';
import { DataTileHost } from '../../../sdk/tiles/data-tile-host';
import {
  geoTileDistance,
  geoTileInView,
  geoTileOffsets,
} from '../../../sdk/tiles/geo-tile-globe';
import { GEO_TILE_ROOTS, geoTileKeyAt } from '../../../sdk/tiles/geo-tile-keys';
import { TileCoverage } from '../../../sdk/tiles/tile-coverage';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileParent,
} from '../../../sdk/tiles/tile-keys';
import { pixelsPerUnit } from '../../../sdk/utils/lod';
import {
  ReliefChoiceGate,
  reliefChoiceCovers,
  type ReliefChoicePose,
} from '../scenery-relief-gate';
import { SceneryReliefTileTextures } from '../scenery-relief-tiles';
import {
  DATA_DRAW_TEXELS,
  DataTileBatch,
  type DataTileBatchDraw,
} from './data-tile-batch';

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
  /** draws left out for want of a texture slot */
  slotless: number;
  /** squares drawn from the base level, where nothing the frame chose is drawn */
  cover: number;
  /** answers left untaken so far: chosen for a view the camera had left */
  skipped: number;
  /** ms the last frame's update took on the main thread (its draws not counted) */
  updateMs: number;
};

/** The materials the data tiles are drawn with (`createSceneryReliefTileMaterial`'s, their vertex shader swapped). */
export type DataTilesMaterials = {
  above: ShaderMaterial;
  /** the undersides, the void's lid, from under the ground; none without a sky */
  below: ShaderMaterial | null;
  /** the triangles as lines over the faces; none unless asked for */
  wire: ShaderMaterial | null;
};

// Chosen again halfway through the margin: the companion's answer comes a frame later.
const CHOOSE_AHEAD = 0.5;
// Texture slots: a tile's heights, normals and layers each, today's relief's format. As many
// as a view draws and swaps from, with room: the least recently drawn let go first.
const SLOTS = 512;
// The poses of the inputs sent and not answered yet, kept at most.
const SENT_KEPT = 32;
const scratchLon = new Float32Array(2);
const scratchChi = new Float32Array(3);

/**
 * The data tiles prototype drawn (DataTilesRelief): the frame on the companion
 * (`dataTileFrameTask`), chosen for a view wider than the camera's and again once the camera
 * leaves it (`ReliefChoiceGate`); the tiles loaded and kept by a `DataTileHost`; drawn as one
 * batched draw (`DataTileBatch`) with today's relief materials, their vertex shader the data
 * meshes' (data-tile-mesh-vertex.glsl), each tile's heights, normals and layers in today's
 * texture slots (`SceneryReliefTileTextures`), so it is shaded exactly as today's tiles are.
 *
 * An answer chosen for a view the camera has left is not taken while the one drawn still covers
 * the camera (a jump away and back). Wherever nothing the frame chose is drawn in view (a jump, a
 * tile gone), the base level (`DataTileHost.baseDepth`, always in) is drawn instead, clipped to
 * the squares left bare: never a hole.
 */
export class DataTilesView {
  readonly group = new Group();
  readonly host: DataTileHost;
  readonly textures = new SceneryReliefTileTextures(
    DATA_TILE_CELLS,
    SLOTS,
    DATA_TILE_DETAIL,
  );
  private readonly gate = new ReliefChoiceGate(CHOOSE_AHEAD);
  private readonly chosenView = new Matrix4();
  private readonly chosenEye = new Vector3();
  private chosenSeen = 0;
  private chosenPose: ReliefChoicePose | null = null;
  // Per input sent (its `now`), where it was chosen; and where the answer drawn was.
  private readonly sent = new Map<number, ReliefChoicePose | null>();
  private shownPose: ReliefChoicePose | null = null;
  private skipped = 0;
  private readonly pixelError: number;
  // The camera this frame, for the cover.
  private readonly frustum = new Frustum();
  private readonly frustumMatrix = new Matrix4();
  private eyeAt = { latitude: 0, longitude: 0 };
  private eyeHeight = 0;
  // The base level's deepest squares: drawn from where nothing else is.
  private readonly baseKeys: number[];
  private perUnit = 1;
  private changes = 0;
  private due = true;
  private highest = 0;
  private companionMs = 0;
  private frames = 0;
  /** per tile, its texture slot and when it was last drawn or swapped from */
  private readonly slots = new Map<number, { slot: number; used: number }>();
  /** per tile, where it lies on the sphere, and for which globe */
  private readonly placed = new Map<
    number,
    { lon: [number, number]; chi: [number, number, number]; version: number }
  >();
  private materials: DataTilesMaterials | null = null;
  private faces: DataTileBatch | null = null;
  private wire: DataTileBatch | null = null;
  // The undersides' material on a batch of nothing: compiled with the rest, never drawn.
  private belowStandIn: DataTileBatch | null = null;
  private under = false;
  stats: DataTilesStats | null = null;

  constructor(
    private readonly globe: Globe,
    load: (key: number) => Promise<DataTile | null>,
    init: DataTileFrameInit,
  ) {
    this.group.name = 'data-tiles';
    this.pixelError = init.pixelError ?? 2;
    this.host = new DataTileHost({
      load,
      budget: init.budget,
      onLoad: (_key, tile) => {
        this.highest = Math.max(this.highest, tile.max);
        this.changes++;
      },
      onEvict: key => {
        const held = this.slots.get(key);
        if (held) this.textures.release(held.slot);
        this.slots.delete(key);
        this.placed.delete(key);
        this.faces?.forget(key);
        this.wire?.forget(key);
        this.changes++;
      },
    });
    let level = [...GEO_TILE_ROOTS];
    for (let d = 0; d < this.host.baseDepth; d++)
      level = level.flatMap(key => tileChildren(key));
    this.baseKeys = level;
  }

  /**
   * The materials to draw with: the faces' (from above, or from below under the ground) on one
   * batch, the wireframe's on another while there is one. Each reads its batch's draws.
   */
  setMaterials(materials: DataTilesMaterials, onBeforeDraw?: BatchHook) {
    this.materials = materials;
    if (!this.faces) {
      this.faces = new DataTileBatch(materials.above);
      this.group.add(this.faces.mesh);
    }
    materials.above.uniforms.uDataDraws = { value: this.faces.draws };
    if (materials.below) {
      if (!this.belowStandIn) {
        this.belowStandIn = new DataTileBatch(materials.below, 1, 3, 3);
        this.belowStandIn.mesh.visible = false;
        this.group.add(this.belowStandIn.mesh);
      }
      this.belowStandIn.mesh.material = materials.below;
    } else if (this.belowStandIn) {
      this.group.remove(this.belowStandIn.mesh);
      this.belowStandIn.dispose();
      this.belowStandIn = null;
    }
    if (materials.wire) {
      if (!this.wire) {
        this.wire = new DataTileBatch(materials.wire);
        this.group.add(this.wire.mesh);
      }
      this.wire.mesh.material = materials.wire;
      // Its own draws: its own uniform, over the faces' it inherits.
      materials.wire.uniforms.uDataDraws = { value: this.wire.draws };
    } else if (this.wire) {
      this.group.remove(this.wire.mesh);
      this.wire.dispose();
      this.wire = null;
    }
    for (const batch of [this.faces, this.wire, this.belowStandIn])
      if (batch) hook(batch, onBeforeDraw);
    this.faces.mesh.material =
      this.under && materials.below ? materials.below : materials.above;
  }

  /** The frame's next input: the view chosen for, and the tiles come and gone. */
  input(generation: number): DataTileFrameInput {
    const now = performance.now();
    this.sent.set(now, this.chosenPose);
    if (this.sent.size > SENT_KEPT)
      this.sent.delete(this.sent.keys().next().value!);
    return this.host.input(
      {
        now,
        globe: this.globe,
        eye: this.chosenEye,
        view: this.chosenView,
        perUnit: this.perUnit,
        seen: this.chosenSeen,
      },
      generation,
    );
  }

  /** The ground's height under a point, from the deepest tile in there; null where none is. */
  heightAt(longitude: number, latitude: number): number | null {
    for (let depth = 20; depth >= 0; depth--) {
      const tile = this.host.streamer.get(
        geoTileKeyAt(depth, longitude, latitude),
      );
      if (tile)
        return geoReliefTileHeightAt(tile.relief, longitude, latitude, true);
    }
    return null;
  }

  /**
   * One frame: the frame's answer taken, chosen again where the camera left the view chosen for,
   * the frame run where due, and the tiles drawn; from below the ground (`under`) their
   * undersides.
   */
  update(
    camera: PerspectiveCamera,
    heightPixels: number,
    reach: number,
    under: boolean,
    visible: boolean,
    instance: CompanionInstance<
      DataTileFrameInit,
      DataTileFrameInput,
      DataTileFrameOutput
    > | null,
  ) {
    const { host, globe } = this;
    const began = performance.now();
    const now = began;
    const result = instance?.take();
    if (result) {
      this.companionMs = result.ms;
      // Where it was chosen, and the inputs before it, answered or never to be.
      const pose = this.sent.get(result.output.now) ?? null;
      for (const sentAt of this.sent.keys())
        if (sentAt <= result.output.now) this.sent.delete(sentAt);
      const left =
        !!pose &&
        !!this.shownPose &&
        !reliefChoiceCovers(pose, camera) &&
        reliefChoiceCovers(this.shownPose, camera);
      if (left) {
        this.skipped++;
        this.due = true;
      } else if (host.take(result.output)) this.shownPose = pose;
      else this.due = true;
    }

    const altitude = globe.altitude(camera.position);
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(altitude, 0) + altitude * altitude) +
      Math.sqrt(2 * R * Math.max(this.highest, 0));
    const at = globe.geographic(camera.position, { latitude: 0, longitude: 0 });
    const ground = Math.max(this.heightAt(at.longitude, at.latitude) ?? 0, 0);
    if (this.gate.due('data', [], camera, this.changes, now)) {
      this.gate.choose(
        'data',
        [],
        camera,
        Math.max(Math.abs(altitude - ground), 1),
        this.changes,
        now,
        this.chosenView,
      );
      this.chosenEye.copy(camera.position);
      this.chosenPose = this.gate.pose();
      this.chosenSeen = Math.min(reach, horizon);
      this.perUnit = pixelsPerUnit(camera, heightPixels)(1);
      this.due = true;
    }
    if (instance && (this.due || host.pending || host.active)) {
      this.due = false;
      instance.due();
    }

    this.under = under;
    const materials = this.materials;
    if (this.faces && materials) {
      this.faces.mesh.material =
        under && materials.below ? materials.below : materials.above;
      this.faces.mesh.visible = visible && (!under || !!materials.below);
    }
    if (this.wire) this.wire.mesh.visible = visible && !under;
    this.frustum.setFromProjectionMatrix(
      this.frustumMatrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    this.eyeAt = at;
    this.eyeHeight = altitude;
    this.draw(camera);
    if (this.stats) this.stats.updateMs = performance.now() - began;
  }

  // The tile's slot, put in if it has none: the least recently used let go when all are taken.
  private slotOf(tile: DataTile): number {
    const held = this.slots.get(tile.key);
    if (held) {
      held.used = this.frames;
      return held.slot;
    }
    let slot = this.textures.put(tile.relief);
    if (slot < 0) {
      let oldest: [number, { slot: number; used: number }] | null = null;
      for (const entry of this.slots)
        if (
          entry[1].used < this.frames &&
          (!oldest || entry[1].used < oldest[1].used)
        )
          oldest = entry;
      if (!oldest) return -1;
      this.textures.release(oldest[1].slot);
      this.slots.delete(oldest[0]);
      slot = this.textures.put(tile.relief);
    }
    if (slot >= 0) this.slots.set(tile.key, { slot, used: this.frames });
    return slot;
  }

  // Where a tile lies on the sphere, for the globe as it is.
  private place(key: number) {
    let placed = this.placed.get(key);
    if (!placed || placed.version !== this.globe.version) {
      geoTileOffsets(this.globe, key, scratchLon, 0, scratchChi, 0);
      placed = {
        lon: [scratchLon[0], scratchLon[1]],
        chi: [scratchChi[0], scratchChi[1], scratchChi[2]],
        version: this.globe.version,
      };
      this.placed.set(key, placed);
    }
    return placed;
  }

  private draw(camera: PerspectiveCamera) {
    this.frames++;
    const { host } = this;
    const batchDraws: DataTileBatchDraw[] = [];
    let triangles = 0;
    let fills = 0;
    let deepest = 0;
    let blending = 0;
    let slotless = 0;
    const push = (draw: DataTileDraw): boolean => {
      const tile = host.streamer.get(draw.data);
      if (!tile) return false;
      const slot = this.slotOf(tile);
      if (slot < 0) {
        slotless++;
        return false;
      }
      const row = new Float32Array(DATA_DRAW_TEXELS * 4);
      const { lon, chi } = this.place(draw.data);
      row.set([
        lon[0],
        lon[1],
        chi[0],
        chi[1],
        chi[2],
        slot,
        tile.depth + (tile.final ? 0.5 : 0),
        tile.cell,
      ]);
      row[8] = Math.min(draw.morph[0], 1e30);
      row[9] = Math.min(draw.morph[1], 1e30);
      const start = this.swap(draw, row);
      if (start) blending++;
      this.clip(draw, row);
      // The most its triangles may lie off the data (texel 5): its mesh's error, the coarser
      // one's it morphs toward, and while it swaps, the surface it starts from (its data blends
      // from that tile's as its vertices do).
      const { meshes } = tile;
      let error = meshes[draw.mesh].error;
      if (draw.mesh > 0 && Number.isFinite(draw.morph[0]))
        error = Math.max(error, meshes[draw.mesh - 1].error);
      const source =
        start && draw.from !== null ? host.streamer.get(draw.from) : null;
      if (source) {
        const from = Math.min(
          host.drawnMesh(draw.from!),
          source.meshes.length - 1,
        );
        error = Math.max(error, source.meshes[from].error);
      }
      row[20] = error;
      if (draw.data !== draw.key) fills++;
      batchDraws.push({ key: draw.key, tile, level: draw.mesh, row, start });
      triangles += tile.meshes[draw.mesh].triangles.length / 3;
      deepest = Math.max(deepest, tileDepth(draw.key));
      return true;
    };
    for (const draw of host.shown?.draws ?? []) push(draw);
    const chosen = batchDraws.length;
    const chosenFills = fills;
    this.cover(camera, batchDraws, push);
    this.faces?.sync(batchDraws);
    this.wire?.sync(batchDraws);
    const { resident, bytes, loading, queued } = host.streamer.stats;
    this.stats = {
      drawn: chosen,
      fills: chosenFills,
      cover: batchDraws.length - chosen,
      skipped: this.skipped,
      triangles,
      deepest,
      resident,
      bytes,
      loading: loading + queued,
      companionMs: this.companionMs,
      step: host.shown?.step ?? 0,
      blending,
      slotless,
      updateMs: 0,
    };
  }

  // The base level where nothing chosen is drawn in view: for each of its squares, its deepest
  // tile in (itself, or an ancestor while it loads), drawn over the squares under it left bare,
  // clipped to each, with the coarsest of its meshes within `pixelError` there.
  private cover(
    camera: PerspectiveCamera,
    drawn: readonly DataTileBatchDraw[],
    push: (draw: DataTileDraw) => boolean,
  ) {
    const { globe, frustum, eyeAt, eyeHeight } = this;
    const eye = camera.position;
    const coverage = new TileCoverage(drawn.map(draw => draw.key));
    for (const base of this.baseKeys) {
      let data = base;
      let tile = this.host.streamer.get(data);
      while (!tile && tileDepth(data) > 0) {
        data = tileParent(data);
        tile = this.host.streamer.get(data);
      }
      if (!tile) continue;
      const { min, max } = tile;
      if (!geoTileInView(globe, base, frustum, eye, eyeAt, min, max)) continue;
      for (const key of coverage.uncovered(base)) {
        if (
          key !== base &&
          !geoTileInView(globe, key, frustum, eye, eyeAt, min, max)
        )
          continue;
        const distance = geoTileDistance(
          globe,
          key,
          eye,
          eyeAt,
          eyeHeight,
          min,
          max,
        );
        const allowed =
          (this.pixelError * Math.max(distance, 1)) / this.perUnit;
        let mesh = tile.meshes.findIndex(m => m.error <= allowed);
        if (mesh < 0) mesh = tile.meshes.length - 1;
        push({
          key,
          data,
          mesh,
          morph: [Infinity, Infinity],
          from: null,
          blend: 1,
        });
      }
    }
  }

  // A swap under way: its blend, where it lies in the tile it blends from and that one's slot
  // (texel 3), and where its vertices start (null: none).
  private swap(draw: DataTileDraw, row: Float32Array): Float32Array | null {
    row[11] = 1;
    row.set([0, 0, 1, -1], 12);
    if (draw.from === null || draw.blend >= 1) return null;
    const source = this.host.streamer.get(draw.from);
    const heights = source ? this.host.startHeights(draw) : null;
    if (!source || !heights) return null;
    const slot = this.slotOf(source);
    if (slot < 0) return null;
    const [depth, column, rowAt] = tileAddress(draw.key);
    const [fromDepth, fromColumn, fromRow] = tileAddress(draw.from);
    const scale = 2 ** (depth - fromDepth);
    row[11] = draw.blend;
    row.set(
      [
        (column - fromColumn * scale) / scale,
        (rowAt - fromRow * scale) / scale,
        1 / scale,
        slot,
      ],
      12,
    );
    return heights;
  }

  // A fill: the square of `key` in the grid of the tile drawn there (texel 4); its own, all of it.
  private clip(draw: DataTileDraw, row: Float32Array) {
    if (draw.data === draw.key) {
      row.set([-1, -1, DATA_TILE_CELLS + 1, DATA_TILE_CELLS + 1], 16);
      return;
    }
    const [depth, column, rowAt] = tileAddress(draw.key);
    const [dataDepth, dataColumn, dataRow] = tileAddress(draw.data);
    const scale = 2 ** (depth - dataDepth);
    const size = DATA_TILE_CELLS / scale;
    const x = (column - dataColumn * scale) * size;
    const y = (rowAt - dataRow * scale) * size;
    row.set([x, y, x + size, y + size], 16);
  }

  dispose() {
    for (const batch of [this.faces, this.wire, this.belowStandIn])
      batch?.dispose();
    this.group.clear();
    this.textures.dispose();
    this.host.streamer.dispose();
  }
}

type BatchHook = (
  ...args: Parameters<NonNullable<Group['onBeforeRender']>>
) => void;

// A batch's own hook (its draws listed for the frame) and the sky's after it.
function hook(batch: DataTileBatch, onBeforeDraw?: BatchHook) {
  const mesh = batch.mesh as typeof batch.mesh & { __own?: BatchHook };
  mesh.__own ??= mesh.onBeforeRender.bind(mesh) as BatchHook;
  const own = mesh.__own;
  mesh.onBeforeRender = onBeforeDraw
    ? (...args) => {
        own(...args);
        onBeforeDraw(...args);
      }
    : own;
}
