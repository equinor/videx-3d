// A data tile's account (documents/working/tiles.md, "Debug"). Internal; its summary's type is exported
// (`DataTilePick`, in `GeoReliefStats`).
// ⚠️ Free of React: a debugging aid, what `GeoRelief` logs for an Alt+click with `debug`.

import { Vector3 } from 'three';
import {
  DATA_TILE_MESHES,
  dataTileBytes,
  type DataTile,
} from '../../sdk/geometries/data-tile';
import type { Globe } from '../../sdk/projection/globe';
import { DATA_TILE_ERROR_STEPS } from '../../sdk/tiles/data-tile-frame';
import type { DataTileSelection } from '../../sdk/tiles/data-tile-selection';
import { geoTileRegion } from '../../sdk/tiles/geo-tile-keys';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileParent,
} from '../../sdk/tiles/tile-keys';
import type { TileStore } from '../../sdk/tiles/tile-store';
import { rayGroundDistance } from '../../sdk/utils/ray-ground';

/**
 * A data tile's account in short (`dataTileAccount`): what a debug display shows of the
 * tile last clicked (`GeoReliefStats.picked`).
 */
export type DataTilePick = {
  key: number;
  depth: number;
  /** its cells' width north–south, metres */
  cell: number;
  /** the tile drawn over its square (its own, or while it is not in an ancestor's), its mesh (from 0, coarsest first) and how many it has */
  data: number;
  mesh: number;
  meshes: number;
  /** what the data drawn there says: it holds all there is, never split */
  final: boolean;
  /** the layers that gave the nodes drawn there, by id, most nodes first; `base` where none did */
  layers: string[];
  /** whether the view's choice splits it, and why (or why not), as last chosen */
  splits: boolean;
  why: string;
};

/** A data tile's account: in short, in full (for the console), and its layers as read, a row each. */
export type DataTileAccount = {
  summary: DataTilePick;
  details: Record<string, unknown>;
  reads: Record<string, unknown>[];
};

const hit = new Vector3();

/** Where a ray meets the ground as drawn ({@link dataTileUnder}). */
export type DataTileHit = {
  /** the square drawn there */
  key: number;
  /** along the ray, from its origin */
  distance: number;
  /** degrees, and the drawn ground's height there, metres over the sea */
  longitude: number;
  latitude: number;
  height: number;
};

/**
 * Where the ray from `origin` (the camera's position) along `direction` (a unit vector) first
 * meets the ground as drawn (`DataTileSelection.drawnAt`, the morph and the swaps with it), within
 * `reach`, and the square drawn there; null where it meets none. The globe needs its frame.
 */
export function dataTileUnder(
  selection: DataTileSelection,
  globe: Globe,
  origin: Vector3,
  direction: Vector3,
  reach: number,
): DataTileHit | null {
  const there = { latitude: 0, longitude: 0 };
  const distance = rayGroundDistance(origin, direction, reach, at => {
    const { longitude, latitude } = globe.geographic(at, there);
    const heights = selection.drawnAt(longitude, latitude, origin, globe);
    return heights ? globe.altitude(at) - heights.current : null;
  });
  if (distance === null) return null;
  const { longitude, latitude } = globe.geographic(
    hit.copy(origin).addScaledVector(direction, distance),
    there,
  );
  const draw = selection.drawOver(longitude, latitude);
  const heights = selection.drawnAt(longitude, latitude, origin, globe);
  return draw && heights
    ? { key: draw.key, distance, longitude, latitude, height: heights.current }
    : null;
}

const metres = (value: number) => Number(value.toFixed(2));

/**
 * The square `key` drawn by `selection`: what is drawn over it (its own tile, or a fill from an
 * ancestor; the mesh, its morph, a swap under way), the data drawn there (`final`, its spacing,
 * cells, heights, meshes and bytes), its nodes by the layer that gave each (`layerIds`, the
 * relief's layers in order), each layer as read (`reads`), its parent's and children's state,
 * and why the view's choice splits it or not (`DataTileDrawing.judge`); and where it was clicked
 * (`clicked`), when given.
 */
export function dataTileAccount(
  key: number,
  selection: DataTileSelection,
  store: TileStore<DataTile>,
  layerIds: readonly string[],
  clicked?: DataTileHit,
): DataTileAccount {
  const draw = selection.square(key);
  const data = draw?.data ?? key;
  const tile = store.get(data);
  const depth = tileDepth(key);
  const nameOf = (index: number) => layerIds[index] ?? `layer ${index}`;

  // The nodes drawn there by the layer that gave each.
  const given = new Map<string, number>();
  if (tile) {
    const { cells, layers } = tile.relief;
    const n = cells + 3;
    for (let v = 1; v <= cells + 1; v++)
      for (let u = 1; u <= cells + 1; u++) {
        const id = layers[v * n + u];
        const name = id === 0 ? 'base' : nameOf(id - 1);
        given.set(name, (given.get(name) ?? 0) + 1);
      }
  }
  const layers = [...given].sort((a, b) => b[1] - a[1]);
  const stateOf = (at: number) => {
    const held = store.get(at);
    const pending = store.streamer.pending(at);
    if (!held) return pending ?? 'not in';
    if (!(held.parts & DATA_TILE_MESHES))
      return `in, its relief alone (a map's)${pending ? `, meshes ${pending}` : ''}`;
    return held.final ? 'in, final' : 'in';
  };

  let splits = false;
  let why: string;
  let verdict: Record<string, unknown> | null = null;
  const info = selection.info(data);
  if (!draw) why = 'not drawn';
  else if (data !== key)
    why = `not in (${stateOf(key)}): drawn from ${data}, depth ${tileDepth(data)}, meanwhile`;
  else if (!info) why = 'not in';
  else {
    const judged = selection.drawing.judge(key, info);
    splits = judged.splits;
    const at =
      judged.step > 0
        ? ` (step ${judged.step}: ${DATA_TILE_ERROR_STEPS[judged.step]} times coarser, for the slots)`
        : '';
    const ground = judged.onGround ? ' on the ground handed out' : '';
    const error = `its finest mesh's error ${judged.errorPixels.toFixed(2)} px of ${judged.errorLimit.toFixed(2)}${ground}`;
    const cells = judged.final
      ? 'final: it holds all the data there is, its cells never split it'
      : `cells ${judged.cellPixels.toFixed(1)} px of ${judged.cellLimit.toFixed(1)}`;
    why = judged.deepest
      ? 'the deepest tile chosen (`maxDepth`)'
      : judged.errorPixels > judged.errorLimit
        ? `${error}, over${at}`
        : !judged.final && judged.cellPixels > judged.cellLimit
          ? `its cells span ${judged.cellPixels.toFixed(1)} px, over ${judged.cellLimit.toFixed(1)}${at}`
          : `under both limits${at}: ${error}, ${cells}`;
    // Drawn whole though split: none of its children in view is in yet.
    if (splits) why += '; drawn whole until a child in view is in';
    verdict = { ...judged };
  }

  const [, column, row] = tileAddress(key);
  const [west, north, span] = geoTileRegion(key);
  const cell = tile ? tile.cell / 2 ** (depth - tileDepth(data)) : NaN;
  const summary: DataTilePick = {
    key,
    depth,
    cell,
    data,
    mesh: draw?.mesh ?? -1,
    meshes: tile?.meshes.length ?? 0,
    final: tile?.final ?? false,
    layers: layers.map(([name]) => name),
    splits,
    why,
  };
  const details = {
    key,
    depth,
    column,
    row,
    degrees: { west, north, south: north - span, east: west + span },
    cellMetres: metres(cell),
    clicked: clicked && {
      longitude: Number(clicked.longitude.toFixed(6)),
      latitude: Number(clicked.latitude.toFixed(6)),
      height: metres(clicked.height),
      distance: Math.round(clicked.distance),
    },
    drawn: draw && {
      from: data === key ? 'its own tile' : `${data}, depth ${tileDepth(data)}`,
      mesh: `${draw.mesh + 1} of ${tile?.meshes.length ?? 0}`,
      meshError: tile ? metres(tile.meshes[draw.mesh].error) : null,
      morph: Number.isFinite(draw.morph[0]) ? draw.morph : 'none',
      swap:
        draw.from === null
          ? null
          : {
              from: draw.from,
              fromMesh: draw.fromMesh,
              blend: Number(draw.blend.toFixed(2)),
            },
    },
    data: tile && {
      key: data,
      final: tile.final,
      spacing: metres(tile.spacing),
      cell: metres(tile.cell),
      min: metres(tile.min),
      max: metres(tile.max),
      smoothing: metres(tile.smoothing),
      bytes: dataTileBytes(tile),
      meshes: tile.meshes.map(mesh => ({
        error: metres(mesh.error),
        triangles: mesh.triangles.length / 3,
      })),
    },
    nodesByLayer: Object.fromEntries(layers),
    verdict,
    parent:
      depth > 0 ? `${tileParent(key)}: ${stateOf(tileParent(key))}` : null,
    children: tileChildren(key).map(child => `${child}: ${stateOf(child)}`),
  };
  const reads = (tile?.relief.reads ?? []).map(read => ({
    layer: nameOf(read.layer),
    level: read.level,
    spacing: Math.round(read.spacing),
    across: Number(read.across.toFixed(3)),
    finer: read.finer,
    coast: read.coast,
    low: Math.round(read.low),
    high: Math.round(read.high),
    gave: read.gave,
    whole: read.whole,
  }));
  return { summary, details, reads };
}
