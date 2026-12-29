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

// The relief's data tiles (documents/working/tiles.md, "A data tile"): register `generateDataTile` under
// `dataTile` and `generateDataTileMeshes` under `dataTileMeshes` (scenery-defs) for a `GeoRelief`.

// One reader per store: it keeps the relief records and blocks between tiles.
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
  spacing: number,
  heights: Float32Array,
): Promise<DataTileMeshPart> {
  const part = await buildDataTileMeshes(
    readerOf(this),
    source,
    key,
    final,
    spacing,
    { heights },
  );
  return transfer(part, [
    part.coords.buffer,
    part.heights.buffer,
    part.coarser.buffer,
    part.border.buffer,
    part.edgeDetail.buffer,
    ...part.meshes.map(mesh => mesh.triangles.buffer),
  ] as ArrayBuffer[]);
}
