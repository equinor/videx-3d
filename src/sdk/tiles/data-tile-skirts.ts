// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

import { DATA_TILE_EDGE_LEVELS, type DataTile } from '../geometries/data-tile';
import { tileAncestors } from './tile-cover';
import { geoTileNeighbour } from './geo-tile-keys';
import {
  tileChild,
  tileColumn,
  tileDepth,
  tileParent,
  tileRow,
} from './tile-keys';

/** Metres a skirt hangs below the widest crack it closes. */
export const DATA_TILE_SKIRT_MARGIN = 1;

/** A square drawn, for {@link dataTileSkirts}. */
export type DataTileSkirtDraw = {
  /** the square drawn */
  key: number;
  /** the tile whose mesh is drawn over it: its own, or (a fill) the deepest ancestor in */
  tile: Pick<DataTile, 'key' | 'edgeDetail' | 'smoothing'>;
  /**
   * metres its triangles may lie off the data: its mesh's error, the coarser one's it morphs
   * toward, and while it swaps the surface it starts from
   */
  error: number;
  /** while it swaps, the tile it starts from (its surface read inside it), else null */
  from: Pick<DataTile, 'smoothing'> | null;
};

// Across each side (west, east, north, south): the step to the square there, and the children
// of a square along that side.
const STEPS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];
const ALONG: readonly [number, number][] = [
  [0, 2],
  [1, 3],
  [0, 1],
  [2, 3],
];

// Whether a square's side lies on the side of the tile drawn over it (an ancestor, or itself).
function onTileSide(key: number, tile: number, side: number): boolean {
  const k = tileDepth(key) - tileDepth(tile);
  if (k === 0) return true;
  const parts = 2 ** k;
  const at = side < 2 ? tileColumn(key) : tileRow(key);
  return (((at + (side & 1)) % parts) + parts) % parts === 0;
}

// How far a draw's edge on a side may lie off the data read by position there: its error, and
// its tile's grid's off them where the side lies inside its tile (a fill) or it swaps from one.
function edgeReach(draw: DataTileSkirtDraw, side: number): number {
  let reach = draw.error;
  if (!onTileSide(draw.key, draw.tile.key, side)) reach += draw.tile.smoothing;
  if (draw.from) reach += draw.from.smoothing;
  return reach;
}

// How far the finer of two tiles' data may lie off the coarser's reading of it along their
// seam: the finer's side's detail at their levels apart (its last level past it).
function seamDetail(
  a: DataTileSkirtDraw,
  sideA: number,
  b: DataTileSkirtDraw,
  sideB: number,
): number {
  const apart = tileDepth(a.tile.key) - tileDepth(b.tile.key);
  if (apart === 0) return 0;
  const [finer, side] = apart > 0 ? [a, sideA] : [b, sideB];
  const level = Math.min(Math.abs(apart), DATA_TILE_EDGE_LEVELS) - 1;
  const { edgeDetail } = finer.tile;
  // The finer one's seam lies on its tile's side: else its tile would hold the coarser square
  // too, and that one be drawn from it or finer. Should it not, the most along any side.
  if (onTileSide(finer.key, finer.tile.key, side))
    return edgeDetail[side * DATA_TILE_EDGE_LEVELS + level];
  let most = 0;
  for (let s = 0; s < 4; s++)
    most = Math.max(most, edgeDetail[s * DATA_TILE_EDGE_LEVELS + level]);
  return most;
}

/**
 * How deep each draw's skirts hang, metres, per side (west, east, north, south; 4 a draw, in
 * `draws`' order), from what is drawn across each side: the square there at the same depth, else
 * the drawn square holding it (coarser), else the drawn squares inside it along the side (finer).
 * Two edges each lie within their reach of the data read by position (their errors, and a grid's
 * smoothing along a line inside a tile), and the coarser one's points are every 2^k-th of the
 * finer one's: they meet within both reaches and the finer one's `edgeDetail` at k. A skirt hangs
 * that far below its edge, for the widest crack to anything across it, and
 * `DATA_TILE_SKIRT_MARGIN` more; with nothing drawn across (out of view, past a pole), its own
 * reach. Each tile's skirt closes the cracks under its own edge; its neighbour's, the rest.
 * Beyond `DATA_TILE_EDGE_LEVELS` levels apart, a coarser neighbour's points lie past the finer
 * one's side, and its detail is taken at the last level (its corners): a fill from far up, while
 * the tiles between load.
 */
export function dataTileSkirts(
  draws: readonly DataTileSkirtDraw[],
): Float32Array {
  const index = new Map<number, number>();
  draws.forEach((draw, i) => index.set(draw.key, i));
  const above = tileAncestors(index.keys());
  const out = new Float32Array(4 * draws.length);
  const found: number[] = [];
  // The drawn squares inside `key` along its side `facing` (or itself, drawn).
  const inside = (key: number, facing: number) => {
    const at = index.get(key);
    if (at !== undefined) found.push(at);
    else if (above.has(key))
      for (const child of ALONG[facing]) inside(tileChild(key, child), facing);
  };
  draws.forEach((draw, i) => {
    for (let side = 0; side < 4; side++) {
      const reach = edgeReach(draw, side);
      found.length = 0;
      const [columns, rows] = STEPS[side];
      const across = geoTileNeighbour(draw.key, columns, rows);
      const facing = side ^ 1;
      if (across !== null) {
        inside(across, facing);
        // Nothing drawn in it: the drawn square holding it, if any.
        if (!found.length && !above.has(across))
          for (let at = across; tileDepth(at) > 0; ) {
            at = tileParent(at);
            const held = index.get(at);
            if (held !== undefined) {
              found.push(held);
              break;
            }
          }
      }
      let widest = 0;
      for (const j of found) {
        const other = draws[j];
        // Drawn from the same tile: one surface, no crack.
        if (other.tile.key === draw.tile.key) continue;
        widest = Math.max(
          widest,
          edgeReach(other, facing) + seamDetail(draw, side, other, facing),
        );
      }
      out[4 * i + side] = reach + widest + DATA_TILE_SKIRT_MARGIN;
    }
  });
  return out;
}
