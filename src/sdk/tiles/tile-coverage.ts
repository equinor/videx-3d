import { tileChildren, tileDepth, tileParent } from './tile-keys';

/**
 * What a set of quadtree tiles covers: whether a square lies under one of them, and which
 * squares under a tile none of them covers. For drawing a coarser tile only where nothing finer
 * is drawn (the data tiles' cover).
 */
export class TileCoverage {
  private readonly keys: ReadonlySet<number>;
  // Every tile with a key under it, but not one itself.
  private readonly over = new Set<number>();

  constructor(keys: Iterable<number>) {
    this.keys = new Set(keys);
    for (const key of this.keys)
      for (let at = key; tileDepth(at) > 0; ) {
        at = tileParent(at);
        if (this.over.has(at)) break;
        this.over.add(at);
      }
  }

  /** Whether `key`'s square lies wholly under the tiles: one of them, or an ancestor of it. */
  covers(key: number): boolean {
    for (let at = key; ; at = tileParent(at)) {
      if (this.keys.has(at)) return true;
      if (tileDepth(at) === 0) return false;
    }
  }

  /**
   * The squares under `root` none of the tiles covers, as few as there can be: `root` itself
   * where none lies in it, else, split down to the tiles in it, those of its descendants left
   * bare. Empty where it is covered whole.
   */
  uncovered(root: number): number[] {
    if (this.covers(root)) return [];
    const bare: number[] = [];
    const visit = (key: number) => {
      if (this.keys.has(key)) return;
      if (!this.over.has(key)) {
        bare.push(key);
        return;
      }
      for (const child of tileChildren(key)) visit(child);
    };
    visit(root);
    return bare;
  }
}
