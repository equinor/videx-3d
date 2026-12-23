import { tileChild, tileDepth, tileParent } from './tile-keys';

/**
 * What a {@link SquareContents} holds per square, and how it is made.
 *
 * @group Tiles
 */
export type SquareContentsSource<C> = {
  /** what the contents are made from: a new key, new contents */
  key: string;
  /** whether anything lies over the square: a square with nothing is never built, nor drawn */
  covers(key: number): boolean;
  /** the square's content (on a worker, say), or null for none */
  build(key: number): Promise<C | null>;
  /** what a content holds, for the budget */
  bytes(content: C): number;
  /**
   * whether a built content holds too much for one square (some of what lies over it left out):
   * the square is drawn as its children instead ({@link SquareContents.refineInto}). None: never
   */
  split?(content: C): boolean;
};

type Built<C> = { content: C | null; used: number; bytes: number };

/**
 * Contents made per geographic square — of the relief's squares, say: built as they are wanted,
 * the most wanted first and a few at a time, kept within a budget of bytes, the least recently
 * used let go. While a square builds it is drawn from its nearest ancestor built
 * ({@link find}), at its place in it, so nothing is missing as the view moves on. A square whose
 * content holds too much for one (`split`) is drawn as its children ({@link refineInto}). The
 * cache of a draped vector layer's cells (documents/working/tiles-redesign.md, "Draped vector layers, per
 * pixel"), and of any content made per square.
 *
 * Once a frame: {@link want} the squares to build (after {@link clearWants}, when chosen), then
 * {@link update}; {@link touch} what is drawn. Nothing allocated a frame.
 *
 * @group Tiles
 */
export class SquareContents<C> {
  readonly source: SquareContentsSource<C>;
  /** counts the contents come in and let go */
  version = 0;
  private readonly built = new Map<number, Built<C>>();
  private readonly building = new Set<number>();
  private readonly wantKeys: number[] = [];
  private readonly wantPriorities: number[] = [];
  private readonly order: number[] = [];
  // refineInto's squares still to look at: key, then levels left, in pairs.
  private readonly refining: number[] = [];
  private readonly byPriority = (a: number, b: number) =>
    this.wantPriorities[b] - this.wantPriorities[a];
  private readonly budget: number;
  private readonly concurrency: number;
  private held = 0;
  private clock = 0;
  private disposed = false;

  constructor(
    source: SquareContentsSource<C>,
    options: {
      /** bytes its contents may hold. Default 64 MB */
      budget?: number;
      /** builds at a time. Default 4 */
      concurrency?: number;
    } = {},
  ) {
    this.source = source;
    this.budget = options.budget ?? 64 * 1024 * 1024;
    this.concurrency = options.concurrency ?? 4;
  }

  /** bytes its contents hold */
  get heldBytes(): number {
    return this.held;
  }

  /** builds out */
  get pending(): number {
    return this.building.size;
  }

  /** The square's content: null when it has none, undefined while not built. */
  get(key: number): C | null | undefined {
    return this.built.get(key)?.content;
  }

  /** Whether the square is built (with a content or none) or building. */
  known(key: number): boolean {
    return this.built.has(key) || this.building.has(key);
  }

  /**
   * The square the content of square `key` is drawn from: its own once built, else its nearest
   * ancestor built, which holds the square's part too; -1 when there is nothing to draw there
   * (nothing over it, an ancestor with nothing, or none built). Marks it used.
   */
  find(key: number): number {
    if (!this.source.covers(key)) return -1;
    for (let at = key; ; at = tileParent(at)) {
      const built = this.built.get(at);
      if (built) {
        if (!built.content) return -1;
        built.used = this.clock;
        return at;
      }
      if (tileDepth(at) === 0) return -1;
    }
  }

  /** Forget the squares wanted, before they are chosen again. */
  clearWants() {
    this.wantKeys.length = 0;
    this.wantPriorities.length = 0;
  }

  /**
   * The squares to draw for `keys`, into `out` (cleared first, and returned): each as itself, or,
   * where its content is built and holds too much for one square (the source's `split`), as its
   * children — theirs in turn — down to `levels` deeper and never past `maxDepth`; a child nothing
   * lies over is left out. A child not built yet is drawn from its parent meanwhile
   * ({@link find}): want them. Nothing allocated.
   */
  refineInto(
    keys: readonly number[],
    levels: number,
    maxDepth: number,
    out: number[],
  ): number[] {
    out.length = 0;
    const split = this.source.split;
    const stack = this.refining;
    for (let i = 0; i < keys.length; i++) {
      stack.length = 0;
      stack.push(keys[i], levels);
      while (stack.length) {
        const left = stack.pop()!;
        const key = stack.pop()!;
        const content = split && left > 0 ? this.built.get(key)?.content : null;
        if (!content || tileDepth(key) >= maxDepth || !split!(content)) {
          out.push(key);
          continue;
        }
        for (let c = 3; c >= 0; c--) {
          const child = tileChild(key, c);
          if (this.source.covers(child)) stack.push(child, left - 1);
        }
      }
    }
    return out;
  }

  /** Build the square, if it is not known (and covered), with this priority (higher first). */
  want(key: number, priority: number) {
    if (this.known(key) || !this.source.covers(key)) return;
    this.wantKeys.push(key);
    this.wantPriorities.push(priority);
  }

  /** The squares' contents are drawn this frame: kept over those drawn longer ago. */
  touch(keys: readonly number[]) {
    for (let i = 0; i < keys.length; i++) {
      const built = this.built.get(keys[i]);
      if (built) built.used = this.clock;
    }
  }

  /**
   * Once a frame: builds started for the most wanted squares while fewer than `concurrency`
   * are out (those started leave the wants), and the least recently used let go over the
   * budget — never one used this frame or the last.
   */
  update() {
    if (this.disposed) return;
    this.clock++;
    const keys = this.wantKeys;
    if (keys.length && this.building.size < this.concurrency) {
      const order = this.order;
      order.length = 0;
      for (let i = 0; i < keys.length; i++) order.push(i);
      order.sort(this.byPriority);
      let started = 0;
      for (let k = 0; k < order.length; k++) {
        if (this.building.size >= this.concurrency) break;
        const key = keys[order[k]];
        if (this.known(key)) continue;
        this.start(key);
        started++;
      }
      // What was started is no longer wanted: the rest stay, in order.
      if (started) {
        let kept = 0;
        for (let i = 0; i < keys.length; i++) {
          if (this.known(keys[i])) continue;
          keys[kept] = keys[i];
          this.wantPriorities[kept] = this.wantPriorities[i];
          kept++;
        }
        keys.length = kept;
        this.wantPriorities.length = kept;
      }
    }
    while (this.held > this.budget) {
      let oldest = -1;
      let oldestUsed = Infinity;
      for (const [key, built] of this.built)
        if (built.used < this.clock - 1 && built.used < oldestUsed) {
          oldest = key;
          oldestUsed = built.used;
        }
      if (oldest < 0) break;
      this.drop(oldest);
    }
  }

  /** Let go of everything; builds still out are dropped when they come back. */
  dispose() {
    this.disposed = true;
    this.built.clear();
    this.building.clear();
    this.clearWants();
    this.held = 0;
  }

  private start(key: number) {
    this.building.add(key);
    const done = (content: C | null) => {
      if (this.disposed || !this.building.delete(key)) return;
      const bytes = content ? this.source.bytes(content) : 0;
      this.built.set(key, { content, used: this.clock, bytes });
      this.held += bytes;
      this.version++;
    };
    this.source.build(key).then(done, error => {
      console.warn(`SquareContents '${this.source.key}': square ${key}`, error);
      done(null);
    });
  }

  private drop(key: number) {
    const built = this.built.get(key);
    if (!built) return;
    this.held -= built.bytes;
    this.built.delete(key);
    this.version++;
  }
}
