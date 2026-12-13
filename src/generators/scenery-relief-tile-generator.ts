import { transfer } from 'comlink';
import type { SceneryReliefTileResponse } from '../components/Scenery/scenery-defs';
import type { ReadonlyStore } from '../sdk';
import {
  buildGeoReliefTile,
  ReliefLayersSource,
  ReliefReader,
} from '../sdk/geometries/relief-tiles';

// One reader per store: it keeps the relief records and blocks between tiles.
const readers = new WeakMap<ReadonlyStore, ReliefReader>();
// What each worker's reader keeps of the blocks: a pool of workers keeps one each (the store
// may keep them once for all).
const READER_BUDGET = 64 * 1024 * 1024;

/**
 * One geographic tile of a relief (see `buildGeoReliefTile`): its layers — `relief-meta`
 * records and windows of their `relief-values` — merged onto the tile. The blocks read are kept
 * where the generator runs, so neighbouring tiles read them once.
 *
 * @param source the layers and the base
 * @param key the tile (see `geoTileKeyAt`)
 * @param cells cells along its side
 * @param heightsOnly a geographic tile's heights alone (`buildGeoReliefTile`'s), for what
 * samples the ground without drawing it
 * @param detail a tile's nodes per cell of the patch it is drawn with (`ReliefTile.detail`):
 * `cells` is a multiple of it. Default 1
 */
export async function generateSceneryReliefTile(
  this: ReadonlyStore,
  source: ReliefLayersSource,
  key: number,
  cells?: number,
  heightsOnly?: boolean,
  detail?: number,
): Promise<SceneryReliefTileResponse> {
  let reader = readers.get(this);
  if (!reader) {
    reader = new ReliefReader(
      (dataType, id, args) => this.get(dataType, id, args),
      READER_BUDGET,
    );
    readers.set(this, reader);
  }
  const tile = await buildGeoReliefTile(
    reader,
    source,
    key,
    cells,
    heightsOnly,
    detail,
  );
  return transfer(tile, [
    tile.heights.buffer as ArrayBuffer,
    tile.normals.buffer as ArrayBuffer,
    tile.layers.buffer as ArrayBuffer,
  ]);
}
