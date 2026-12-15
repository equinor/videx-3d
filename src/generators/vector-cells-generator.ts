import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import {
  buildVectorCells,
  type GeoShapes,
  type VectorCells,
} from '../sdk/layers/vector-cells';

/**
 * One geographic square's polygons for drawing per pixel (see `buildVectorCells`): the
 * polygons sent over the square `key`, their edges in a grid of cells and which ones hold each
 * cell. Reads nothing from the store: the shapes come with the call, only those over the square.
 *
 * @param shapes the polygons over the square (`packGeoShapes`)
 * @param key the square (see `geoTileKeyAt`)
 */
export async function generateVectorCells(
  this: ReadonlyStore,
  shapes: GeoShapes,
  key: number,
): Promise<VectorCells> {
  const cells = buildVectorCells(shapes, key);
  return transfer(cells, [cells.data.buffer as ArrayBuffer]);
}
