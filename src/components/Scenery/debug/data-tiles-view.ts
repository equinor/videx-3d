// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug view, not exported.

import {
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
import {
  DataTileDrawing,
  type DataTileDraw,
  type DataTileDrawOptions,
} from '../../../sdk/tiles/data-tile-draws';
import type {
  DataTileFrameInit,
  DataTileFrameInput,
  DataTileFrameOutput,
} from '../../../sdk/tiles/data-tile-frame';
import { DataTileHost } from '../../../sdk/tiles/data-tile-host';
import { geoTileOffsets } from '../../../sdk/tiles/geo-tile-globe';
import { geoTileKeyAt } from '../../../sdk/tiles/geo-tile-keys';
import { tileAddress, tileDepth } from '../../../sdk/tiles/tile-keys';
import { isReversedDepth } from '../../../sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../../../sdk/utils/lod';
import { ReliefChoiceGate } from '../scenery-relief-gate';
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
  /** of the base level's tiles, how many came back, of how many: nothing is drawn before all have */
  base: number;
  baseOf: number;
  /** the companion's last run, ms, and the budget's step it took */
  companionMs: number;
  step: number;
  /** swaps under way */
  blending: number;
  /** draws left out for want of a texture slot */
  slotless: number;
  /** ms the last choice of what to draw took on the main thread (`DataTileDrawing.choose`) */
  chooseMs: number;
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

/** How the data tiles are loaded (`DataTileFrameInit`) and drawn (`DataTileDrawOptions`). */
export type DataTilesViewOptions = DataTileFrameInit & DataTileDrawOptions;

// Chosen again halfway through the margin: the companion's answer comes a frame later.
const CHOOSE_AHEAD = 0.5;
// Texture slots: a tile's heights, normals and layers each, today's relief's format. As many
// as a view draws, with room: the least recently drawn let go first.
const SLOTS = 512;
// No tile a draw's shading blends from (texel 3): the data tiles' is their own at once.
const NO_SOURCE = [0, 0, 1, -1];
// What a choice of what to draw was made for (see `update`): the camera's view (16), the
// screen's height, how far it reaches, the tiles in, the rules and the globe.
const DRAWN_FOR = 21;
const scratchLon = new Float32Array(2);
const scratchChi = new Float32Array(3);

/**
 * The data tiles prototype drawn (DataTilesRelief). What to load is chosen on the companion
 * (`dataTileFrameTask`), for a view wider than the camera's and again once the camera leaves it
 * (`ReliefChoiceGate`); the tiles are loaded and kept by a `DataTileHost`, the base level first.
 * What to draw is chosen here, from the tiles in (`DataTileDrawing`), whenever the camera, the
 * tiles in or the rules change: each square from the finest tile in over it, nothing drawn until
 * the base level is in. Drawn as one batched draw (`DataTileBatch`) with today's relief materials,
 * their vertex shader the data meshes' (data-tile-mesh-vertex.glsl), each tile's heights,
 * normals and layers in today's texture slots (`SceneryReliefTileTextures`), so it is shaded
 * exactly as today's tiles are.
 */
export class DataTilesView {
  readonly group = new Group();
  readonly host: DataTileHost;
  readonly drawing: DataTileDrawing;
  readonly textures = new SceneryReliefTileTextures(
    DATA_TILE_CELLS,
    SLOTS,
    DATA_TILE_DETAIL,
  );
  // What is loaded is chosen for: a view wider than the camera's, and the eye then.
  private readonly gate = new ReliefChoiceGate(CHOOSE_AHEAD);
  private readonly chosenView = new Matrix4();
  private readonly chosenEye = new Vector3();
  private chosenSeen = 0;
  private chosenPerUnit = 1;
  private chosenReversed = false;
  // What is drawn was last chosen for (DRAWN_FOR): chosen again once any of it changes.
  private readonly drawnFor = new Float64Array(DRAWN_FOR).fill(NaN);
  private readonly cameraView = new Matrix4();
  private changes = 0;
  private rules = 0;
  private due = true;
  private highest = 0;
  private companionMs = 0;
  private chooseMs = 0;
  private frames = 0;
  // What the last draws drew, for the stats.
  private drew = {
    drawn: 0,
    fills: 0,
    triangles: 0,
    deepest: 0,
    blending: 0,
    slotless: 0,
  };
  /** per tile, its texture slot and when it was last drawn */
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
    options: DataTilesViewOptions,
  ) {
    this.group.name = 'data-tiles';
    this.drawing = new DataTileDrawing(options);
    this.host = new DataTileHost({
      load,
      budget: options.budget,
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
  }

  /** How it draws from now on: chosen again with them at the next frame. */
  configure(options: DataTileDrawOptions) {
    this.drawing.configure(options);
    this.rules++;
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
    // A new batch draws nothing until drawn again.
    this.drawnFor.fill(NaN);
  }

  /** The frame's next input: the view chosen for, and the tiles come and gone. */
  input(generation: number): DataTileFrameInput {
    return this.host.input(
      {
        now: performance.now(),
        globe: this.globe,
        eye: this.chosenEye,
        view: this.chosenView,
        reversedDepth: this.chosenReversed,
        perUnit: this.chosenPerUnit,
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
   * One frame: the frame's answer taken (what to load), it run again where the camera left the
   * view it chose for, and what is drawn chosen again where anything it is chosen by changed,
   * else its swaps moved on; from below the ground (`under`) the undersides.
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
      host.take(result.output);
    }

    const altitude = globe.altitude(camera.position);
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(altitude, 0) + altitude * altitude) +
      Math.sqrt(2 * R * Math.max(this.highest, 0));
    const seen = Math.min(reach, horizon);
    const perUnit = pixelsPerUnit(camera, heightPixels)(1);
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
      this.chosenSeen = seen;
      this.chosenPerUnit = perUnit;
      this.chosenReversed = isReversedDepth(camera);
      this.due = true;
    }
    if (instance && (this.due || host.pending)) {
      this.due = false;
      instance.due();
    }

    this.under = under;
    const ready = host.baseReady;
    const materials = this.materials;
    if (this.faces && materials) {
      this.faces.mesh.material =
        under && materials.below ? materials.below : materials.above;
      this.faces.mesh.visible =
        visible && ready && (!under || !!materials.below);
    }
    if (this.wire) this.wire.mesh.visible = visible && ready && !under;

    // What is drawn: chosen again where the camera, the screen, the tiles in, the rules or the
    // globe changed; else only its swaps move on. Nothing before the base level is in.
    if (ready && this.faces) {
      this.cameraView.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      if (this.changed(heightPixels, seen)) {
        const start = performance.now();
        const draws = this.drawing.choose(
          {
            now,
            globe,
            eye: camera.position,
            view: this.cameraView,
            reversedDepth: isReversedDepth(camera),
            perUnit,
            seen,
          },
          key => host.info(key),
        );
        this.chooseMs = performance.now() - start;
        this.draw(draws);
      } else if (this.drawing.active) {
        this.drawing.advance(now);
        this.draw(this.drawing.draws);
      }
    }

    const { resident, bytes, loading, queued } = host.streamer.stats;
    this.stats = {
      ...this.drew,
      resident,
      bytes,
      loading: loading + queued,
      base: host.baseSettledCount,
      baseOf: host.baseKeys.length,
      companionMs: this.companionMs,
      step: host.loading?.step ?? 0,
      chooseMs: this.chooseMs,
      updateMs: performance.now() - began,
    };
  }

  // Whether what is drawn was chosen for anything else than now (DRAWN_FOR); noted if so.
  private changed(heightPixels: number, seen: number): boolean {
    const was = this.drawnFor;
    const view = this.cameraView.elements;
    let changed = false;
    const note = (i: number, value: number) => {
      if (was[i] === value) return;
      was[i] = value;
      changed = true;
    };
    for (let i = 0; i < 16; i++) note(i, view[i]);
    note(16, heightPixels);
    note(17, seen);
    note(18, this.changes);
    note(19, this.rules);
    note(20, this.globe.version);
    return changed;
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

  // The draws into the batches' rows, and what is drawn told the host (kept in).
  private draw(draws: readonly DataTileDraw[]) {
    this.frames++;
    const { host } = this;
    const batchDraws: DataTileBatchDraw[] = [];
    let triangles = 0;
    let fills = 0;
    let deepest = 0;
    let blending = 0;
    let slotless = 0;
    for (const draw of draws) {
      const tile = host.streamer.get(draw.data);
      if (!tile) continue;
      const slot = this.slotOf(tile);
      if (slot < 0) {
        slotless++;
        continue;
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
      // A swap's vertices from where they start (texel 2's w); its shading its own at once.
      const start =
        draw.from !== null && draw.blend < 1 ? host.startHeights(draw) : null;
      row[11] = start ? draw.blend : 1;
      row.set(NO_SOURCE, 12);
      if (start) blending++;
      this.clip(draw, row);
      // The most its triangles may lie off the data (texel 5): its mesh's error, the coarser
      // one's it morphs toward, and while it swaps, the surface it starts from.
      const { meshes } = tile;
      let error = meshes[draw.mesh].error;
      if (draw.mesh > 0 && Number.isFinite(draw.morph[0]))
        error = Math.max(error, meshes[draw.mesh - 1].error);
      const source = start ? host.streamer.get(draw.from!) : null;
      if (source)
        error = Math.max(
          error,
          source.meshes[Math.min(draw.fromMesh, source.meshes.length - 1)]
            .error,
        );
      row[20] = error;
      if (draw.data !== draw.key) fills++;
      batchDraws.push({ key: draw.key, tile, level: draw.mesh, row, start });
      triangles += tile.meshes[draw.mesh].triangles.length / 3;
      deepest = Math.max(deepest, tileDepth(draw.key));
    }
    host.drawn(draws);
    this.faces?.sync(batchDraws);
    this.wire?.sync(batchDraws);
    this.drew = {
      drawn: batchDraws.length,
      fills,
      triangles,
      deepest,
      blending,
      slotless,
    };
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
