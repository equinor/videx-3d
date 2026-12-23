// The relief drawn from data tiles (`GeoRelief`, documents/working/tiles.md, "Drawing the relief"). Internal.

import {
  Group,
  Matrix4,
  Vector3,
  type Mesh,
  type PerspectiveCamera,
  type ShaderMaterial,
} from 'three';
import type { CompanionInstance } from '../../sdk/companion/companion';
import { DATA_TILE_CELLS, type DataTile } from '../../sdk/geometries/data-tile';
import type { HeightFieldTile } from '../../sdk/geometries/height-field-clip';
import type { Globe } from '../../sdk/projection/globe';
import type {
  DataTileDraw,
  DataTileDrawOptions,
  DataTileDrawView,
  DataTileOverviewSquare,
} from '../../sdk/tiles/data-tile-draws';
import type {
  DataTileFrameInit,
  DataTileFrameInput,
  DataTileFrameOutput,
} from '../../sdk/tiles/data-tile-frame';
import type {
  DataTileDrawnHeights,
  DataTileSelection,
} from '../../sdk/tiles/data-tile-selection';
import {
  dataTileSkirtScratch,
  dataTileSkirtsInto,
  type DataTileSkirtDraw,
} from '../../sdk/tiles/data-tile-skirts';
import {
  geoSquareOver,
  geoTileOffsets,
  geoTileSquare,
  geoTileSquareInto,
} from '../../sdk/tiles/geo-tile-globe';
import { tileColumn, tileDepth, tileRow } from '../../sdk/tiles/tile-keys';
import type { TileStore } from '../../sdk/tiles/tile-store';
import { isReversedDepth } from '../../sdk/utils/depth-buffer';
import { pixelsPerUnit } from '../../sdk/utils/lod';
import type { DataTilePick } from './data-tile-account';
import { DrapeOverlay } from './drape-overlay';
import { SceneryReliefAtlas } from './scenery-relief-atlas';
import { ReliefChoiceGate } from './scenery-relief-gate';
import {
  dataTileOverviewTiles,
  reliefOverviewFrom,
  reliefOverviewRegion,
  RELIEF_OVERVIEW_HANDOVER_MIN,
  RELIEF_OVERVIEW_HANDOVER_MIN_DRY,
  RELIEF_OVERVIEW_MAX_ENTRIES,
  RELIEF_OVERVIEW_SLACK,
} from './scenery-relief-overview';
import type { ReliefStoreSlots } from './scenery-relief-store';
import type { SceneryReliefOverviewState } from './SceneryStageReliefOverview';
import {
  setReliefRegions,
  type SceneryReliefRegions,
  type SceneryReliefTileTextures,
} from './scenery-relief-tiles';
import {
  DATA_DRAW_TEXELS,
  DataTileBatch,
  DataTileDrawList,
  type DataTileBatchDraw,
  type DataTileSquare,
} from './data-tile-batch';

/** What the data tiles drew and hold, for a debug display. */
export type DataTilesStats = {
  drawn: number;
  fills: number;
  triangles: number;
  deepest: number;
  resident: number;
  bytes: number;
  /** bytes its tiles hold, its base level not counted, and the most they may: its share of the `World`'s `tileBudget` */
  budgetBytes: number;
  budgetOf: number;
  loading: number;
  /** of the base level's tiles, how many came back, of how many: nothing is drawn before all have */
  base: number;
  baseOf: number;
  /** the companion's last run, ms, and the step it took (for the slots or the budget) */
  companionMs: number;
  step: number;
  /** the step what is drawn was chosen at, to fit the slots: 0 as asked (`DataTileDrawing.step`) */
  drawStep: number;
  /** swaps under way */
  blending: number;
  /** draws left out for want of a texture slot */
  slotless: number;
  /** tiles the draws drew from, and the most they may (`DataTileChoiceRules.slots`: `GeoRelief`'s `draws`) */
  drawnFrom: number;
  drawsOf: number;
  /** tiles the overview past the far plane is drawn from (its index's): 0 while none is drawn */
  overview: number;
  /** ms the last choice of what to draw took on the main thread (`DataTileSelection.choose`) */
  chooseMs: number;
  /** ms the last frame's choice and layout (`select`, `read`) took on the main thread (its draws not counted) */
  updateMs: number;
  /** the tile last clicked (Alt+click with `GeoRelief`'s `debug`), in short */
  picked?: DataTilePick;
};

/** The materials the data tiles are drawn with (`createSceneryReliefTileMaterial`'s, their vertex shader swapped). */
export type DataTilesMaterials = {
  above: ShaderMaterial;
  /** the undersides, the subsurface's lid, from under the ground; none without a sky */
  below: ShaderMaterial | null;
  /** the triangles as lines over the faces; none unless asked for */
  wire: ShaderMaterial | null;
  /**
   * The see-through regions' (`createSceneryReliefTileSeeThroughMaterial` of `above` and of
   * `below`, those two made to leave the regions out): the tiles over the regions
   * ({@link DataTilesView.setRegions}) drawn again with them. None: no see-through regions.
   */
  seeThrough?: { above: ShaderMaterial; below: ShaderMaterial | null } | null;
};

/** The data tiles' heights, normals and layers in a renderer: the relief store's slots there. */
export type DataTilesSlots = ReliefStoreSlots;

// Chosen again halfway through the margin: the companion's answer comes a frame later.
const CHOOSE_AHEAD = 0.5;
// No tile a draw's shading blends from (texel 3): the data tiles' is their own at once.
const NO_SOURCE = [0, 0, 1, -1];
// How far can be seen (the horizon's distance), in steps of 5 %: a step further chooses what
// is drawn again.
const SEEN_STEP = Math.log(1.05);
const scratchLon = new Float32Array(2);
const scratchChi = new Float32Array(3);
const underEye = {} as DataTileDrawnHeights;
const scratchSquare: [number, number, number] = [0, 0, 0];
// What a pooled draw record holds past the end of the draws: no tile.
const NO_TILE = {} as DataTile;
const NO_OVERVIEW: readonly DataTileOverviewSquare[] = [];

// The view drawing each selection, for a layer draped on what it draws (`dataTilesViewOf`).
const VIEWS = new WeakMap<DataTileSelection, DataTilesView>();

/** The view drawing `selection` (a `GeoRelief`'s), or null: what a draped layer draws again. */
export function dataTilesViewOf(
  selection: DataTileSelection,
): DataTilesView | null {
  return VIEWS.get(selection) ?? null;
}

/**
 * The relief's data tiles drawn (`GeoRelief`), through the `World`'s tiles
 * (documents/working/tiles-redesign.md, "Tiles as a service"): the relief's store and its main
 * selection, driven here, and the drawing of what it selects. Two steps a frame, in the
 * relief's unit of the World's tiles (`relief/main`, which what reads its drawing runs after):
 * {@link select} takes the companion's answer (what to load, chosen there for a view wider than
 * the camera's and again once the camera leaves it, `ReliefChoiceGate`) and chooses what to
 * draw from the tiles in the same way — for a view wider than the camera's, again once the
 * camera has turned and moved through its margin, or the tiles in (at most every 100 ms) or the
 * rules change (each square from the finest tile in over it, nothing before the base level is
 * in) — else moves its swaps on;
 * {@link read} draws it, as one batched draw (`DataTileBatch`) with the relief's materials,
 * their vertex shader the data meshes' (data-tile-mesh-vertex.glsl), each tile's heights,
 * normals and layers in the store's texture slots for this renderer (`DataTilesSlots`), so it is
 * shaded per pixel from the tile's data; with see-through regions, the tiles over them drawn again
 * see-through (`DataTileDrawList`s over the batch), the batch's own draw leaving the regions out.
 * Under a sky, while ground in view lies past the camera's far plane, the same choice reaches the
 * horizon: the squares past the far plane are not drawn but indexed (`atlas`) for the overview
 * the host draws there (`SceneryStageReliefOverview`, told by `told`).
 */
export class DataTilesView {
  readonly group = new Group();
  readonly textures: SceneryReliefTileTextures;
  /**
   * The overview's index past the far plane (`SceneryStageReliefOverview`'s `atlas`): the tiles
   * the choice drew there from, in their slots, over the region they cover
   */
  readonly atlas: SceneryReliefAtlas;
  /**
   * the layers draped on what it draws, drawn into a screen-space overlay its faces composite
   * (`GeoTileLayer` holds its mirror in it): drawn as the faces are, from above the ground
   */
  readonly overlay = new DrapeOverlay();
  /** what the overview is told each frame (`SceneryStageReliefOverview`'s `told`) */
  readonly told: SceneryReliefOverviewState = {
    beyond: false,
    lowest: 0,
    handover: RELIEF_OVERVIEW_HANDOVER_MIN,
  };
  // What is loaded is chosen for: a view wider than the camera's, and the eye then.
  private readonly gate = new ReliefChoiceGate(CHOOSE_AHEAD);
  // What is drawn is chosen for the same: a view wider than the camera's, chosen again once the
  // camera has turned and moved through its margin (until 2026-12-14, every frame it moved:
  // some 3.5 ms a frame orbiting, and the draws built again after each, 3 ms more); at once as
  // tiles come or go, never a frame drawn coarser than the tiles in.
  private readonly drawGate = new ReliefChoiceGate(1, 0);
  private readonly drawView = new Matrix4();
  private readonly chosenView = new Matrix4();
  private readonly chosenEye = new Vector3();
  // Where the camera was when what is drawn was last chosen.
  private readonly drawnEye = new Vector3();
  private chosenSeen = 0;
  private chosenPerUnit = 1;
  private chosenReversed = false;
  private chosenOverview: DataTileDrawView['overview'] = undefined;
  // An overview past the far plane wanted by the last `select`; the deepest ground drawn and
  // indexed (metres over the sea, 0 or below), which where it starts is found from.
  private overviewWanted = false;
  private lowest = 0;
  private drewLowest = 0;
  // The overview's squares last indexed, their tiles (each no deeper than the region allows) and
  // the slots they were indexed in, and how many were.
  private overviewOf: readonly DataTileOverviewSquare[] = [];
  private overviewTiles: number[] = [];
  private overviewRegion: [number, number, number, number] = [0, 0, 1, 1];
  private overviewLowest = 0;
  private readonly overviewSlots: number[] = [];
  private indexed = 0;
  private rules = 0;
  private due = true;
  private highest = 0;
  private companionMs = 0;
  private chooseMs = 0;
  private selectMs = 0;
  // The selection's version last drawn: drawn again once it changes; and its swaps' blends
  // last written, written in place once only they moved on.
  private readVersion = -1;
  private readBlends = -1;
  private readStore = -1;
  // The squares last drawn swapping from where their swap started: their blends written as
  // they move on, each to 1 as it ends.
  private readonly drewSwapping = new Set<number>();
  // What the last draws drew, for the stats; and the tiles they drew from.
  private drew = {
    drawn: 0,
    fills: 0,
    triangles: 0,
    deepest: 0,
    blending: 0,
    slotless: 0,
  };
  private readonly drewFrom: number[] = [];
  // The draws' records, kept from one choice to the next: pooled, and listed for the batches and
  // the skirts; and what the skirts work in.
  private readonly batchPool: (DataTileBatchDraw & {
    fill: [number, number, number, number];
  })[] = [];
  private readonly batchDraws: DataTileBatchDraw[] = [];
  private readonly skirtPool: DataTileSkirtDraw[] = [];
  private readonly skirtDraws: DataTileSkirtDraw[] = [];
  private readonly skirtScratch = dataTileSkirtScratch();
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
  // The tiles over the see-through regions drawn again, from above and from below the ground; the
  // regions, each one's box in world X/Z where it lies now (`setReliefRegions`), what they were
  // last placed for (the boxes and the globe's version) and the geographic squares over them.
  private seeAbove: DataTileDrawList | null = null;
  private seeBelow: DataTileDrawList | null = null;
  private regions: SceneryReliefRegions | null = null;
  private readonly regionBoxes: [number, number, number, number][] = [];
  private readonly eyeXZ: [number, number] = [0, 0];
  private regionsFor: number[] = [];
  private regionSquares: [number, number, number, number][] = [];
  // The see-through draws are listed again: what is drawn, or the regions, changed.
  private seeDue = true;
  private readonly drewKeys: number[] = [];
  private readonly unsubscribe: () => void;
  // Read at least once, and how long the last read took (ms): for the stats.
  private hasRead = false;
  private readMs = 0;
  /** the tile last clicked, told in the stats (`DataTilesStats.picked`) */
  picked: DataTilePick | null = null;
  // The overlay drawn before the faces' draws from above, which composite it.
  private readonly drawOverlay: BatchHook = (renderer, scene, camera) => {
    if (!this.under) this.overlay.render(renderer, scene, camera);
  };

  constructor(
    private readonly globe: Globe,
    readonly store: TileStore<DataTile>,
    readonly selection: DataTileSelection,
    private readonly slots: DataTilesSlots,
  ) {
    this.group.name = 'data-tiles';
    this.textures = slots.textures;
    this.atlas = new SceneryReliefAtlas(slots.textures);
    VIEWS.set(selection, this);
    this.unsubscribe = store.onChange((key, tile) => {
      if (tile) {
        this.highest = Math.max(this.highest, tile.max);
        return;
      }
      this.placed.delete(key);
      this.faces?.forget(key);
      this.wire?.forget(key);
      // Its triangles in the batch went: listed again before the next draw.
      this.seeDue = true;
    });
  }

  /** How it draws from now on: chosen again with them at the next frame. */
  configure(options: DataTileDrawOptions) {
    this.selection.configure(options);
    this.rules++;
  }

  /**
   * The materials to draw with: the faces' (from above, or from below under the ground) on one
   * batch, the wireframe's on another while there is one, the see-through regions' on lists of
   * the faces' draws over them while there are any. Each reads the faces' draws.
   */
  setMaterials(materials: DataTilesMaterials, onBeforeDraw?: BatchHook) {
    this.materials = materials;
    if (!this.faces) {
      this.faces = new DataTileBatch(materials.above);
      this.group.add(this.faces.mesh);
    }
    materials.above.uniforms.uDataDraws = { value: this.faces.draws };
    // Its overlay's, for the faces and the see-through draws (the same uniform objects).
    Object.assign(materials.above.uniforms, this.overlay.uniforms);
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
    // Sharing the faces' uniform objects, they read the faces' draws.
    const see = materials.seeThrough ?? null;
    this.seeAbove = this.seeList(this.seeAbove, see?.above ?? null);
    this.seeBelow = this.seeList(this.seeBelow, see?.below ?? null);
    for (const mesh of [
      this.wire?.mesh,
      this.belowStandIn?.mesh,
      this.seeBelow?.mesh,
    ])
      if (mesh) hook(mesh, onBeforeDraw);
    for (const mesh of [this.faces.mesh, this.seeAbove?.mesh])
      if (mesh) hook(mesh, onBeforeDraw, this.drawOverlay);
    this.faces.mesh.material =
      this.under && materials.below ? materials.below : materials.above;
    // A new batch draws nothing until drawn again.
    this.drawGate.reset();
    this.readVersion = -1;
    this.seeDue = true;
  }

  /**
   * The see-through regions (`SceneryReliefRegions`: the stage's area, the fields), or none:
   * placed where they lie each frame, into the materials' uniforms, and the tiles over them
   * drawn again with the see-through materials (`DataTilesMaterials.seeThrough`).
   */
  setRegions(regions: SceneryReliefRegions | null) {
    this.regions = regions;
    this.regionsFor = [];
  }

  // A see-through list drawn with `material`: made, or let go with none.
  private seeList(
    list: DataTileDrawList | null,
    material: ShaderMaterial | null,
  ): DataTileDrawList | null {
    if (!material) {
      if (list) {
        this.group.remove(list.mesh);
        list.dispose();
      }
      return null;
    }
    if (!list) {
      list = new DataTileDrawList(material, this.faces!.mesh.maxInstanceCount);
      this.group.add(list.mesh);
    }
    list.mesh.material = material;
    return list;
  }

  /** The frame's next input: the view chosen for, and the tiles come and gone. */
  input(generation: number): DataTileFrameInput {
    return this.selection.input(
      {
        now: performance.now(),
        globe: this.globe,
        eye: this.chosenEye,
        view: this.chosenView,
        reversedDepth: this.chosenReversed,
        perUnit: this.chosenPerUnit,
        seen: this.chosenSeen,
        overview: this.chosenOverview,
      },
      generation,
    );
  }

  /** The ground's height under a point, from the finest tile in there; null where none is. */
  heightAt(longitude: number, latitude: number): number | null {
    return this.store.heightAt(longitude, latitude);
  }

  /**
   * The ground's height under a camera at `eye`, as drawn, or the data's where nothing is drawn. A
   * wide triangle's far corners blend toward the coarser mesh however near the camera is to its
   * middle, so the ground there is drawn up to metres off its data: a camera between the two is
   * on the side it is drawn on.
   */
  heightUnder(
    longitude: number,
    latitude: number,
    eye: Vector3,
  ): number | null {
    return (
      this.selection.drawnAt(longitude, latitude, eye, this.globe, underEye)
        ?.current ?? this.heightAt(longitude, latitude)
    );
  }

  /**
   * The choice, first in the relief's unit: the frame's answer taken (what to load), it run again where the camera
   * left the view it chose for, and what is drawn chosen again where anything it is chosen by
   * changed, else its swaps moved on. Under a sky (`sea`), while ground in view lies past
   * `reach` (the camera's far plane), chosen out to the horizon, the squares past it for the
   * overview (`atlas`, `told`).
   */
  select(
    camera: PerspectiveCamera,
    heightPixels: number,
    reach: number,
    instance: CompanionInstance<
      DataTileFrameInit,
      DataTileFrameInput,
      DataTileFrameOutput
    > | null,
    sea: { water: boolean } | null = null,
  ) {
    const { selection, store, globe } = this;
    const began = performance.now();
    const now = began;
    const result = instance?.take();
    if (result) {
      this.companionMs = result.ms;
      selection.take(result.output);
    }

    // No farther than can be seen: past the horizon of what hides the ground beyond it — the
    // sea where it is water, else the deepest ground drawn (a dry sea's seabed is seen far past
    // the sea's own horizon) — the highest ground's own, and the disc's flat sea.
    const water = sea?.water ?? false;
    const floor = water ? 0 : this.lowest;
    const altitude = globe.altitude(camera.position);
    const over = altitude - floor;
    const R = globe.radius;
    const horizon =
      globe.discRadius +
      Math.sqrt(2 * R * Math.max(over, 0) + over * over) +
      Math.sqrt(2 * R * Math.max(this.highest - floor, 0));
    // Under a sky, ground in view past the far plane: chosen out to the horizon, the overview
    // drawn from it past where it starts.
    const pastFar = sea !== null && horizon > reach;
    const seen = pastFar ? horizon : Math.min(reach, horizon);
    const handover = water
      ? RELIEF_OVERVIEW_HANDOVER_MIN
      : RELIEF_OVERVIEW_HANDOVER_MIN_DRY;
    const overview = pastFar
      ? {
          far: reach,
          from: reliefOverviewFrom(reach, altitude, this.lowest, handover),
          slack: reach * RELIEF_OVERVIEW_SLACK,
        }
      : undefined;
    this.overviewWanted = pastFar;
    this.told.handover = handover;
    const perUnit = pixelsPerUnit(camera, heightPixels)(1);
    const at = globe.geographic(camera.position, { latitude: 0, longitude: 0 });
    const ground = Math.max(this.heightAt(at.longitude, at.latitude) ?? 0, 0);
    if (this.gate.due('data', [], camera, store.version, now)) {
      this.gate.choose(
        'data',
        [],
        camera,
        Math.max(Math.abs(altitude - ground), 1),
        store.version,
        now,
        this.chosenView,
      );
      this.chosenEye.copy(camera.position);
      this.chosenSeen = seen;
      this.chosenPerUnit = perUnit;
      this.chosenReversed = isReversedDepth(camera);
      this.chosenOverview = overview;
      this.due = true;
    }
    if (instance && (this.due || selection.pending)) {
      this.due = false;
      instance.due();
    }

    // What is drawn: chosen again where the camera left the view it was chosen for, or the
    // screen, the tiles in, the rules, the globe, the ground handed out, the overview or how far
    // can be seen changed; else only its swaps move on. Nothing before the base level is in.
    if (store.baseReady) {
      const reversed = isReversedDepth(camera);
      const settings = `${heightPixels}|${this.rules}|${globe.version}|${selection.groundsVersion}|${reversed}|${overview ? 1 : 0}|${Math.round(Math.log(Math.max(seen, 1)) / SEEN_STEP)}`;
      // With an overview, also once the camera has moved half its slack from where the draws were
      // chosen: the hand-over lies at a fixed distance, the gate's margin is a share of the height.
      const crossed =
        !!overview &&
        camera.position.distanceToSquared(this.drawnEye) >
          (0.5 * overview.slack) ** 2;
      if (
        this.drawGate.due(settings, [], camera, store.version, now) ||
        crossed
      ) {
        const start = performance.now();
        this.drawGate.choose(
          settings,
          [],
          camera,
          Math.max(Math.abs(altitude - ground), 1),
          store.version,
          now,
          this.drawView,
        );
        selection.choose({
          now,
          globe,
          eye: camera.position,
          view: this.drawView,
          reversedDepth: reversed,
          perUnit,
          seen,
          overview,
        });
        this.drawnEye.copy(camera.position);
        this.chooseMs = performance.now() - start;
      } else if (selection.active) selection.advance(now);
    }
    this.selectMs = performance.now() - began;
  }

  /**
   * The layout, after the choice in the relief's unit (also while it chooses nothing): what the
   * selection draws, drawn again where it changed, its tiles' slots
   * kept; from below the ground (`under`) the undersides; the see-through regions placed where
   * they lie, nearest the camera at `eye` first, and the tiles over them drawn again.
   */
  read(under: boolean, visible: boolean, eye: Vector3) {
    const { selection, store } = this;
    const began = performance.now();
    this.under = under;
    this.overlay.advance();
    const ready = store.baseReady;
    const materials = this.materials;
    if (this.faces && materials) {
      this.faces.mesh.material =
        under && materials.below ? materials.below : materials.above;
      this.faces.mesh.visible =
        visible && ready && (!under || !!materials.below);
    }
    if (this.wire) this.wire.mesh.visible = visible && ready && !under;
    // Drawn again as the choice changes; and, while a tile found no slot, as tiles come and go
    // (a choice again the same keeps what is drawn, and would never try it again).
    const retry = this.drew.slotless > 0 && store.version !== this.readStore;
    if (
      ready &&
      this.faces &&
      (selection.version !== this.readVersion || retry)
    ) {
      this.readVersion = selection.version;
      this.readBlends = selection.blendVersion;
      this.readStore = store.version;
      this.draw(selection.draws);
    } else {
      this.slots.touch(this.drewFrom);
      if (ready && this.faces && selection.blendVersion !== this.readBlends) {
        this.readBlends = selection.blendVersion;
        this.blend(selection.draws);
      }
    }
    this.indexOverview(ready && visible && this.overviewWanted);
    this.lowest = Math.min(this.drewLowest, this.overviewLowest, 0);
    this.told.lowest = this.lowest;
    this.seeThrough(eye, under, visible && ready);

    this.hasRead = true;
    this.readMs = this.selectMs + performance.now() - began;
  }

  /**
   * What it drew and holds now, for a debug display: made when asked for (`GeoRelief`'s `onStats`),
   * nothing a frame otherwise; null before the first read.
   */
  get stats(): DataTilesStats | null {
    if (!this.hasRead) return null;
    const { store, selection } = this;
    const { resident, bytes, loading, queued } = store.streamer.stats;
    return {
      ...this.drew,
      drawnFrom: new Set(this.drewFrom).size,
      resident,
      bytes,
      budgetBytes: store.heldBytes,
      budgetOf: store.roomBytes,
      loading: loading + queued,
      base: store.baseSettledCount,
      baseOf: store.baseKeys.length,
      companionMs: this.companionMs,
      step: selection.loading?.step ?? 0,
      drawStep: selection.drawing.step,
      drawsOf: selection.drawing.slots,
      overview: this.told.beyond ? this.indexed : 0,
      chooseMs: this.chooseMs,
      updateMs: this.readMs,
      ...(this.picked ? { picked: this.picked } : {}),
    };
  }

  // The overview's index (`atlas`) while it is wanted and shown: the tiles its squares are drawn
  // from, each no deeper than the region they cover allows (`dataTileOverviewTiles`), in their
  // slots, kept there each frame as the draws' are; indexed again only once the squares or a
  // slot changed. The deepest ground among them noted for where the overview starts.
  private indexOverview(wanted: boolean) {
    const { selection, store, told } = this;
    const squares = wanted ? selection.overview : NO_OVERVIEW;
    if (squares !== this.overviewOf) {
      this.overviewOf = squares;
      const region = reliefOverviewRegion(squares.map(square => square.key));
      const tiles = dataTileOverviewTiles(squares, region.depth);
      // The same tiles over the same region (a choice again, nothing changed out there): the
      // index stands.
      const was = this.overviewTiles;
      const same =
        tiles.length === was.length &&
        tiles.every((key, i) => key === was[i]) &&
        region.bounds.every((value, i) => value === this.overviewRegion[i]);
      if (!same) {
        this.overviewRegion = region.bounds;
        this.overviewTiles = tiles;
        this.overviewSlots.length = 0;
        let lowest = 0;
        for (const key of tiles)
          lowest = Math.min(lowest, store.get(key)?.min ?? 0);
        this.overviewLowest = lowest;
      }
    }
    const tiles = this.overviewTiles;
    const slots = this.overviewSlots;
    let moved = slots.length !== tiles.length;
    for (let i = 0; i < tiles.length; i++) {
      const tile = store.get(tiles[i]);
      const slot = tile ? this.slots.slotOf(tiles[i], tile) : -1;
      if (slots[i] !== slot) {
        slots[i] = slot;
        moved = true;
      }
    }
    if (moved && tiles.length > 0) {
      const indexed: HeightFieldTile[] = [];
      tiles.forEach((key, i) => {
        if (slots[i] < 0) return;
        const [minX, minZ, width] = geoTileSquare(key);
        indexed.push({ minX, minZ, width, slot: slots[i] });
      });
      // Two more entries for the region's ends, aligned to the entries.
      this.atlas.set(
        indexed,
        this.overviewRegion,
        RELIEF_OVERVIEW_MAX_ENTRIES + 2,
      );
      this.indexed = indexed.length;
    } else if (tiles.length === 0) this.indexed = 0;
    told.beyond = wanted && this.indexed > 0;
  }

  // The see-through regions where they lie now (a switch of the anchor moves them; a handful of
  // matrices a frame) into the materials' shared uniforms; where they moved, the geographic
  // squares over them found again; and the faces' draws over them listed again for the
  // see-through draws whenever those squares or what is drawn changed.
  private seeThrough(eye: Vector3, under: boolean, shown: boolean) {
    const { regions, materials, globe } = this;
    if (!materials) return;
    const boxes = this.regionBoxes;
    if (regions) {
      const at = this.eyeXZ;
      at[0] = eye.x;
      at[1] = eye.z;
      setReliefRegions(materials.above.uniforms, regions, at, boxes);
    } else {
      boxes.length = 0;
      materials.above.uniforms.uReliefRegionCount.value = 0;
    }
    const was = this.regionsFor;
    let moved = was.length !== 1 + 4 * boxes.length || was[0] !== globe.version;
    for (let i = 0; i < boxes.length && !moved; i++)
      for (let k = 0; k < 4; k++)
        if (was[1 + 4 * i + k] !== boxes[i][k]) moved = true;
    if (moved) {
      this.regionsFor = [globe.version, ...boxes.flat()];
      this.regionSquares = boxes.map(box => geoSquareOver(globe, box));
      this.seeDue = true;
    }
    const { seeAbove, seeBelow } = this;
    if (this.seeDue) {
      this.seeDue = false;
      const squares = this.regionSquares;
      const faces = this.faces;
      seeAbove?.begin(faces);
      seeBelow?.begin(faces);
      if (faces && (seeAbove || seeBelow) && squares.length > 0)
        for (const key of this.drewKeys) {
          const [a, b, width] = geoTileSquareInto(key, scratchSquare);
          let over = false;
          for (let s = 0; s < squares.length && !over; s++) {
            const [s0, t0, s1, t1] = squares[s];
            over = a < s1 && b < t1 && a + width > s0 && b + width > t0;
          }
          if (!over) continue;
          const drawn = faces.square(key);
          if (!drawn) continue;
          seeAbove?.add(drawn, drawn.row);
          seeBelow?.add(drawn, drawn.row);
        }
      seeAbove?.end();
      seeBelow?.end();
    }
    if (seeAbove) seeAbove.mesh.visible = shown && !under && seeAbove.count > 0;
    if (seeBelow) seeBelow.mesh.visible = shown && under && seeBelow.count > 0;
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

  // The draws into the batches' rows: their records, rows and lists kept from one choice to the
  // next (the batches copy the rows; nothing keeps a record).
  private draw(draws: readonly DataTileDraw[]) {
    const { store, selection, batchPool, skirtPool } = this;
    const batchDraws = this.batchDraws;
    const skirtDraws = this.skirtDraws;
    const drewFrom = this.drewFrom;
    const swapping = this.drewSwapping;
    batchDraws.length = 0;
    skirtDraws.length = 0;
    drewFrom.length = 0;
    swapping.clear();
    let triangles = 0;
    let fills = 0;
    let deepest = 0;
    let blending = 0;
    let slotless = 0;
    let lowest = 0;
    for (let d = 0; d < draws.length; d++) {
      const draw = draws[d];
      const tile = store.get(draw.data);
      if (!tile) continue;
      lowest = Math.min(lowest, tile.min);
      const slot = this.slots.slotOf(tile.key, tile);
      if (slot < 0) {
        slotless++;
        continue;
      }
      drewFrom.push(tile.key);
      const record = (batchPool[batchDraws.length] ??= {
        key: 0,
        tile,
        level: 0,
        square: null,
        row: new Float32Array(DATA_DRAW_TEXELS * 4),
        start: null,
        fill: [0, 0, 0, 0],
      });
      const row = record.row;
      const { lon, chi } = this.place(draw.data);
      row[0] = lon[0];
      row[1] = lon[1];
      row[2] = chi[0];
      row[3] = chi[1];
      row[4] = chi[2];
      row[5] = slot;
      row[6] = tile.depth + (tile.final ? 0.5 : 0);
      row[7] = tile.cell;
      row[8] = Math.min(draw.morph[0], 1e30);
      row[9] = Math.min(draw.morph[1], 1e30);
      // A swap's vertices from where they start (texel 2's w); its shading its own at once.
      const start =
        draw.from !== null && draw.blend < 1
          ? selection.startHeights(draw)
          : null;
      row[11] = start ? draw.blend : 1;
      row.set(NO_SOURCE, 12);
      if (start) {
        blending++;
        swapping.add(draw.key);
      }
      // The most its triangles may lie off the data (texel 4): its mesh's error, the coarser
      // one's it morphs toward, and while it swaps, the surface it starts from.
      const { meshes } = tile;
      let error = meshes[draw.mesh].error;
      if (draw.mesh > 0 && Number.isFinite(draw.morph[0]))
        error = Math.max(error, meshes[draw.mesh - 1].error);
      const source = start ? store.get(draw.from!) : null;
      if (source)
        error = Math.max(
          error,
          source.meshes[Math.min(draw.fromMesh, source.meshes.length - 1)]
            .error,
        );
      row[16] = error;
      const square = this.square(draw, record.fill);
      if (square) fills++;
      record.key = draw.key;
      record.tile = tile;
      record.level = draw.mesh;
      record.square = square;
      record.start = start;
      batchDraws.push(record);
      const skirt = (skirtPool[skirtDraws.length] ??= {
        key: 0,
        tile,
        error: 0,
      });
      skirt.key = draw.key;
      skirt.tile = tile;
      skirt.error = meshes[draw.mesh].error;
      skirtDraws.push(skirt);
      triangles += tile.meshes[draw.mesh].triangles.length / 3;
      deepest = Math.max(deepest, tileDepth(draw.key));
    }
    // How deep each side's skirt hangs (texel 5): for what is drawn across it.
    const skirts = dataTileSkirtsInto(
      skirtDraws,
      skirtDraws.length,
      this.skirtScratch,
    );
    const drewKeys = this.drewKeys;
    drewKeys.length = 0;
    for (let i = 0; i < batchDraws.length; i++) {
      const { row } = batchDraws[i];
      for (let k = 0; k < 4; k++) row[20 + k] = skirts[4 * i + k];
      drewKeys.push(batchDraws[i].key);
    }
    this.drewLowest = lowest;
    this.seeDue = true;
    this.faces?.sync(batchDraws);
    this.wire?.sync(batchDraws);
    // Its pools' records past the end let go of what they drew: no tile gone stays held by one.
    for (let i = batchDraws.length; i < batchPool.length; i++) {
      batchPool[i].tile = NO_TILE;
      batchPool[i].start = null;
    }
    for (let i = skirtDraws.length; i < skirtPool.length; i++)
      skirtPool[i].tile = NO_TILE;
    const drew = this.drew;
    drew.drawn = batchDraws.length;
    drew.fills = fills;
    drew.triangles = triangles;
    drew.deepest = deepest;
    drew.blending = blending;
    drew.slotless = slotless;
  }
  // The swaps moved on, nothing else: each swapping square's blend written into its row in place
  // (1 once its swap is done), as `draw` would write it — not every row, skirt and instance again
  // for each frame of a swap (until 2026-12-14, some 3 ms a frame for ~150 ms after each tile in).
  private blend(draws: readonly DataTileDraw[]) {
    const swapping = this.drewSwapping;
    if (swapping.size === 0) return;
    let blending = 0;
    for (const draw of draws) {
      if (!swapping.has(draw.key)) continue;
      const blend = draw.from !== null && draw.blend < 1 ? draw.blend : 1;
      this.faces?.setBlend(draw.key, blend);
      this.wire?.setBlend(draw.key, blend);
      if (blend < 1) blending++;
      else swapping.delete(draw.key);
    }
    this.drew.blending = blending;
  }

  // A fill's square in the grid of the tile drawn there: its mesh drawn cut to it. Null for a
  // square drawn from its own tile.
  private square(
    draw: DataTileDraw,
    out: [number, number, number, number],
  ): DataTileSquare | null {
    if (draw.data === draw.key) return null;
    const scale = 2 ** (tileDepth(draw.key) - tileDepth(draw.data));
    const size = DATA_TILE_CELLS / scale;
    const x = (tileColumn(draw.key) - tileColumn(draw.data) * scale) * size;
    const y = (tileRow(draw.key) - tileRow(draw.data) * scale) * size;
    out[0] = x;
    out[1] = y;
    out[2] = x + size;
    out[3] = y + size;
    return out;
  }

  /** Its batches let go; the store, the selection and the slots are their owner's. */
  /** the batch the faces are drawn in, once its materials are set: what a draped layer draws again */
  get batch(): DataTileBatch | null {
    return this.faces;
  }

  dispose() {
    this.unsubscribe();
    if (VIEWS.get(this.selection) === this) VIEWS.delete(this.selection);
    for (const batch of [this.faces, this.wire, this.belowStandIn])
      batch?.dispose();
    this.seeAbove?.dispose();
    this.seeBelow?.dispose();
    this.atlas.dispose();
    this.overlay.dispose();
    this.group.clear();
  }
}

type BatchHook = (
  ...args: Parameters<NonNullable<Group['onBeforeRender']>>
) => void;

// A mesh's own hook (a batch's: its draws listed for the frame; a list's: none), then `first`
// (the draped layers' overlay), then the sky's.
function hook(mesh: Mesh, onBeforeDraw?: BatchHook, first?: BatchHook) {
  const hooked = mesh as Mesh & { __own?: BatchHook };
  hooked.__own ??= mesh.onBeforeRender.bind(mesh) as BatchHook;
  const own = hooked.__own;
  mesh.onBeforeRender =
    onBeforeDraw || first
      ? (...args) => {
          own(...args);
          first?.(...args);
          onBeforeDraw?.(...args);
        }
      : own;
}
