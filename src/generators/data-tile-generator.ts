import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import {
  buildDataTile,
  buildDataTileMeshes,
  buildDataTileRelief,
  DATA_TILE_MESHES,
  DATA_TILE_PARTS,
  type DataTile,
  type DataTileMeshPart,
} from '../sdk/geometries/data-tile';
import {
  ReliefReader,
  type ReliefLayersSource,
} from '../sdk/geometries/relief-tiles';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported from the
// generators' index; the stories' worker registers it (`dataTile`, `dataTileMeshes`).

/** The data tiles prototype's generator key: a tile, with the parts asked for. */
export const dataTile = 'dataTile';
/** The data tiles prototype's generator key: a tile's meshes, onto its relief already in. */
export const dataTileMeshes = 'dataTileMeshes';

// One reader per store, as `generateSceneryReliefTile`'s: it keeps the blocks between tiles.
const readers = new WeakMap<ReadonlyStore, ReliefReader>();
const READER_BUDGET = 64 * 1024 * 1024;

function readerOf(store: ReadonlyStore): ReliefReader {
  let reader = readers.get(store);
  if (!reader) {
    reader = new ReliefReader(
      (dataType, id, args) => store.get(dataType, id, args),
      READER_BUDGET,
    );
    readers.set(store, reader);
  }
  return reader;
}

/**
 * A data tile of a relief's layers with `parts` (default both): its relief alone
 * (`buildDataTileRelief`), or with its meshes too (`buildDataTile`); its buffers moved to the
 * caller.
 */
export async function generateDataTile(
  this: ReadonlyStore,
  source: ReliefLayersSource,
  key: number,
  parts = DATA_TILE_PARTS,
): Promise<DataTile> {
  const reader = readerOf(this);
  const tile =
    parts & DATA_TILE_MESHES
      ? await buildDataTile(reader, source, key)
      : await buildDataTileRelief(reader, source, key);
  return transfer(tile, [
    tile.coords.buffer,
    tile.heights.buffer,
    tile.coarser.buffer,
    tile.border.buffer,
    tile.edgeDetail.buffer,
    tile.relief.heights.buffer,
    tile.relief.normals.buffer,
    tile.relief.layers.buffer,
    ...tile.meshes.map(mesh => mesh.triangles.buffer),
  ] as ArrayBuffer[]);
}

/**
 * A data tile's meshes (`buildDataTileMeshes`) from its relief's heights (a copy of the tile
 * in's): `dataTileWithMeshes` puts them on it. Its buffers moved to the caller.
 */
export async function generateDataTileMeshes(
  this: ReadonlyStore,
  source: ReliefLayersSource,
  key: number,
  final: boolean,
  heights: Float32Array,
): Promise<DataTileMeshPart> {
  const part = await buildDataTileMeshes(readerOf(this), source, key, final, {
    heights,
  });
  return transfer(part, [
    part.coords.buffer,
    part.heights.buffer,
    part.coarser.buffer,
    part.border.buffer,
    part.edgeDetail.buffer,
    ...part.meshes.map(mesh => mesh.triangles.buffer),
  ] as ArrayBuffer[]);
}
