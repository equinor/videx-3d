/**
 * What belongs to a symbol: anything, handed on when it is picked.
 *
 * @group Data
 */
export type SymbolData = Record<string, any>;

/**
 * A set of symbols: where each is, and its colour and data.
 *
 * @group Data
 */
export type SymbolsType = {
  /** What belongs to each symbol. */
  data?: SymbolData[];
  /** A 4 × 4 matrix for each symbol, one after the other. */
  transformations: Float32Array;
  /** Red, green and blue for each symbol, 0 to 1. */
  colors?: Float32Array;
};
