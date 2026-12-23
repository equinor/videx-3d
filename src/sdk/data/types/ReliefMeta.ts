import type { Vec2 } from '../../types/common';

/**
 * A relief in the store (`relief-meta`): a grid of heights in a map of its own, which a
 * `SceneryStage` draws as land and seabed. Its heights are read by window, at any of the
 * grid's levels (`relief-values` with a {@link ReliefWindow}).
 *
 * @group Data
 */
export type ReliefMeta = {
  /** Its id, which the `layers` of a relief name. */
  id: string;
  /** A name to show for it. */
  name: string;
  /** A description to show for it. */
  description?: string;
  /** the credit the source asks for; for documentation, not drawn */
  attribution?: string;
  /** the map the grid is laid out in: a proj4 definition, or a name proj4 knows (`EPSG:4326`) */
  crs: string;
  /** the grid, laid out as an irapbin header lays it out */
  grid: {
    /** map coordinates of the south-west node */
    origin: Vec2;
    /** map units between nodes along the grid's X and Y */
    cell: Vec2;
    /** nodes along X and Y */
    size: Vec2;
    /** degrees counter-clockwise about `origin`. Default 0 */
    rotation?: number;
  };
  /** the lowest and highest heights it holds, metres above mean sea level */
  min: number;
  /** The greatest height it holds, in metres above mean sea level. */
  max: number;
};

/**
 * The argument of `relief-values`: a window of one level of a relief's grid.
 *
 * Level 0 is the grid itself. Each level up holds a value per 2 x 2 of the level below,
 * lying at the centre of the block of grid nodes it stands for: the mean of the grid's
 * values in that block that are not `NaN`, and `NaN` where fewer than half of them hold
 * data — so a layer's edge and its holes stay where its data puts them, at every level.
 * A level is `ceil(size / 2^level)` values along each axis (a block at the grid's edge is
 * cut by it, and counts only the values it holds). The values come row-major from the
 * northern row, in metres above mean sea level, positive up, `NaN` where there is none,
 * and past the level's edge.
 *
 * A store whose levels hold a value wherever any value under it holds data (as averaging
 * overviews usually do) still works, but its layers' edges and holes then move with the
 * level a tile reads, and the coast with them.
 *
 * @group Data
 */
export type ReliefWindow = {
  /** 0 is the grid itself; each level up has half as many values along each axis */
  level: number;
  /** the first value: column from the west, row from the NORTH, in the level's own grid */
  first: Vec2;
  /** values along X and Y */
  count: Vec2;
};

/**
 * A relief held whole: its record, and the heights of every node of its grid, row-major
 * from the northern row, metres above mean sea level, `NaN` where there is none.
 *
 * @group Data
 */
export type ReliefData = {
  /** What describes it: a store answers `relief-meta` with this. */
  meta: ReliefMeta;
  /** The heights. */
  values: Float32Array;
};
