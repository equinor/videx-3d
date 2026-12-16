import { transfer } from 'comlink';
import type { ReadonlyStore } from '../sdk';
import {
  buildVectorCells,
  type GeoShapes,
  type VectorCells,
  type VectorCellsOptions,
} from '../sdk/layers/vector-cells';

/**
 * One geographic square's shapes for drawing per pixel (see `buildVectorCells`): the
 * polygons, lines and points sent over the square `key`, in a grid of cells. Reads nothing from
 * the store: the shapes come with the call, only those over the square.
 *
 * @param shapes the shapes over the square (`packGeoShapes`)
 * @param key the square (see `geoTileKeyAt`)
 * @param options the build's (its margin, say: `VectorCellsOptions`)
 */
export async function generateVectorCells(
  this: ReadonlyStore,
  shapes: GeoShapes,
  key: number,
  options?: VectorCellsOptions,
): Promise<VectorCells> {
  const cells = buildVectorCells(shapes, key, options);
  return transfer(cells, [cells.data.buffer as ArrayBuffer]);
}
