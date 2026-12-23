/**
 * A unit of a stratigraphic column.
 *
 * @group Data
 */
export type StratColumnUnit = {
  /** Its id. */
  id: string;
  /** Its name. */
  name: string;
  /** What kind of unit it is: a group, a formation, a member. */
  unitType: string;
  /** How deep in the hierarchy it is: the higher, the more detailed. */
  level: number;
  /** The name of the boundary at its top, as a pick's `pickIdentifier`. */
  top: string;
  /** The name of the boundary at its base, as a pick's `pickIdentifier`. */
  base: string;
  /** The age of its top, in millions of years. */
  topAge: number;
  /** The age of its base, in millions of years. */
  baseAge: number;
  /** Its colour. */
  color: string;
  /** The name of the unit it is part of; null for none. */
  parent: string | null;
};

/**
 * A stratigraphic column, from the `strat-columns` data set.
 *
 * @group Data
 */
export type StratColumn = {
  /** Its id. */
  id: string;
  /** Its name. */
  name: string;
  /** What kind of column it is. */
  type: string;
  /** Its units. */
  units: StratColumnUnit[];
};
