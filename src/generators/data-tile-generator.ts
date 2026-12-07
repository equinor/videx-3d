import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import { buildDataTile, type DataTile } from '../sdk/geometries/data-tile';
import {
  ReliefReader,
  type ReliefLayersSource,
} from '../sdk/geometries/relief-tiles';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported from the
// generators' index; the stories' worker registers it (`dataTile`).

/** The data tiles prototype's generator key. */
export const dataTile = 'dataTile';

// One reader per store, as `generateSceneryReliefTile`'s: it keeps the blocks between tiles.
const readers = new WeakMap<ReadonlyStore, ReliefReader>();
const READER_BUDGET = 64 * 1024 * 1024;

/** A data tile of a relief's layers (`buildDataTile`), its buffers moved to the caller. */
export async function generateDataTile(
  this: ReadonlyStore,
  source: ReliefLayersSource,
  key: number,
): Promise<DataTile> {
  let reader = readers.get(this);
  if (!reader) {
    reader = new ReliefReader(
      (dataType, id, args) => this.get(dataType, id, args),
      READER_BUDGET,
    );
    readers.set(this, reader);
  }
  const tile = await buildDataTile(reader, source, key);
  return transfer(tile, [
    tile.coords.buffer,
    tile.heights.buffer,
    tile.coarser.buffer,
    tile.border.buffer,
    tile.skirt.buffer,
    tile.relief.heights.buffer,
    tile.relief.normals.buffer,
    tile.relief.layers.buffer,
    ...tile.meshes.map(mesh => mesh.triangles.buffer),
  ] as ArrayBuffer[]);
}
