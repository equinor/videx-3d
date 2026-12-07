import { Delatin } from './delatin';
import {
  buildGeoReliefTile,
  sampleGeoReliefLine,
  type ReliefLayersSource,
  type ReliefReader,
} from './relief-tiles';
import { geoTileRegion } from '../tiles/geo-tile-keys';
import { tileDepth } from '../tiles/tile-keys';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): not exported yet.

/** Cells along a data tile's side its heights are read at, densely: its meshes' grid. */
export const DATA_TILE_CELLS = 128;
/** Points along each side its border is locked to, at every depth (a parent's every other one of its children's). */
export const DATA_TILE_BORDER_SEGMENTS = 16;
/** The least error a mesh is refined to, metres: past it, a tile only follows the data's interpolation. */
export const DATA_TILE_ERROR_FLOOR = 0.5;
/**
 * A tile holds all the data there is (`final`) once a mesh of this many cells along its side
 * would be twice as dense as its finest data: it is never split, and is drawn finer than its
 * own error only with its finer meshes.
 */
const FINAL_CELLS = 32;

/**
 * One of a {@link DataTile}'s meshes: its vertices on the tile's grid (`DATA_TILE_CELLS` cells a
 * side, x east, y south from its north-west corner) and their heights, its triangles, its
 * largest error, and per vertex where it lies on the border (`border`: 0 inside; else 1 + 2 ×
 * side (west, east, north, south) + 1 where it lies between the points a tile a level coarser
 * holds along that side, which a neighbour drawn so snaps it onto).
 */
export type DataTileMesh = {
  error: number;
  coords: Float64Array;
  heights: Float32Array;
  triangles: Uint32Array;
  border: Uint8Array;
};

/** A geographic tile of a relief's data, made into meshes ({@link buildDataTile}). */
export type DataTile = {
  key: number;
  depth: number;
  /** it holds all the data there is: never split */
  final: boolean;
  /** the finest data under it, metres between its points (the read layers' spacing) */
  spacing: number;
  min: number;
  max: number;
  /** its coarsest mesh's error, metres: what the choice judges it by */
  error: number;
  /** coarsest first; a final tile's down to `DATA_TILE_ERROR_FLOOR` */
  meshes: DataTileMesh[];
  /** per node of its grid, 255 under the sea's level (0 m), else 0 */
  water: Uint8Array;
};

const EARTH_RADIUS = 6_371_000;
const DEG = Math.PI / 180;

/**
 * A geographic tile of `source`, made into meshes: its heights read densely
 * (`DATA_TILE_CELLS` a side), its border locked (`DATA_TILE_BORDER_SEGMENTS` points a side, each
 * point's height read by its position alone, so tiles of any depth meet), meshes refined from
 * an error set by its size, halving down to `DATA_TILE_ERROR_FLOOR` where it is `final`, and
 * where it lies under the sea.
 */
export async function buildDataTile(
  reader: ReliefReader,
  source: ReliefLayersSource,
  key: number,
): Promise<DataTile> {
  const cells = DATA_TILE_CELLS;
  const n = cells + 1;
  const dense = await buildGeoReliefTile(reader, source, key, cells, true, 1);
  const nodes = cells + 3;
  const grid = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      grid[y * n + x] = dense.heights[(y + 1) * nodes + x + 1];

  // The finest data under it, and whether a mesh of FINAL_CELLS would be twice as dense.
  let across = 0;
  let spacing = Infinity;
  for (const read of dense.reads ?? []) {
    across = Math.max(across, read.across);
    spacing = Math.min(spacing, read.spacing);
  }
  const final = across * (cells / FINAL_CELLS) <= 0.5;

  // The border by position: each side's points read alone, at the data's finest levels.
  const segments = DATA_TILE_BORDER_SEGMENTS;
  const [west, north, span] = geoTileRegion(key);
  const step = span / segments;
  const [northSide, southSide, westSide, eastSide] = await Promise.all([
    sampleGeoReliefLine(reader, source, [west, north], [step, 0], segments + 1),
    sampleGeoReliefLine(
      reader,
      source,
      [west, north - span],
      [step, 0],
      segments + 1,
    ),
    sampleGeoReliefLine(
      reader,
      source,
      [west, north],
      [0, -step],
      segments + 1,
    ),
    sampleGeoReliefLine(
      reader,
      source,
      [west + span, north],
      [0, -step],
      segments + 1,
    ),
  ]);
  const every = cells / segments;
  const borderHeight = (x: number, y: number) =>
    y === 0
      ? northSide[x / every]
      : y === cells
        ? southSide[x / every]
        : x === 0
          ? westSide[y / every]
          : eastSide[y / every];

  const delatin = new Delatin(grid, n, NaN);
  delatin.lockBorder(segments, borderHeight);
  const coarsest = (span * DEG * EARTH_RADIUS) / 64;
  const errors = [coarsest];
  if (final)
    while (errors[errors.length - 1] / 2 >= DATA_TILE_ERROR_FLOOR)
      errors.push(errors[errors.length - 1] / 2);
  const meshes = delatin.meshes(errors).map(({ coords, triangles, error }) => {
    const count = coords.length / 2;
    const heights = new Float32Array(count);
    const border = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const x = coords[2 * i];
      const y = coords[2 * i + 1];
      heights[i] = delatin.heightAt(x, y);
      const side =
        x === 0 ? 0 : x === cells ? 1 : y === 0 ? 2 : y === cells ? 3 : -1;
      if (side < 0) continue;
      const along = side < 2 ? y : x;
      const between = (along / every) % 2 === 1 ? 1 : 0;
      border[i] = 1 + 2 * side + between;
    }
    return { error, coords, heights, triangles, border };
  });

  const water = new Uint8Array(n * n);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < grid.length; i++) {
    const h = grid[i];
    if (h < 0) water[i] = 255;
    if (h < min) min = h;
    if (h > max) max = h;
  }
  return {
    key,
    depth: tileDepth(key),
    final,
    spacing,
    min,
    max,
    error: meshes[0].error,
    meshes,
    water,
  };
}
