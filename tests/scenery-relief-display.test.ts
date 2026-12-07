// How the stage draws the tiles shown (`reliefTileDisplay`), from explicit inputs: tiles on a
// flat quadtree, made up, every tile in its own slot. No data, no three.js.

import { describe, expect, it } from 'vitest';
import {
  createReliefDisplay,
  reliefTileDisplay,
  type ReliefDisplayInput,
} from '../src/components/Scenery/scenery-relief-display';
import type { ReliefTile } from '../src/sdk/geometries/relief-tiles';
import {
  TILE_EDGE,
  TILE_EDGE_PATCH,
  TILE_EDGE_SIDES,
  tileStitchAt,
} from '../src/sdk/tiles/tile-edges';
import {
  tileAddress,
  tileChildren,
  tileDepth,
  tileKey,
  tileParent,
} from '../src/sdk/tiles/tile-keys';
import type { TileTransitionDraw } from '../src/sdk/tiles/tile-transitions';

const made = (key: number): ReliefTile => ({
  key,
  cells: 32,
  heights: new Float32Array(0),
  normals: new Uint16Array(0),
  layers: new Uint8Array(0),
  min: 0,
  max: 0,
  error: 1,
  leaf: false,
  edge: false,
});

// The tile `columns` east and `rows` south at its depth, within the root.
const neighbour = (key: number, columns: number, rows: number) => {
  const [depth, i, j] = tileAddress(key);
  const n = 2 ** depth;
  const a = i + columns;
  const b = j + rows;
  return a >= 0 && b >= 0 && a < n && b < n ? tileKey(depth, a, b) : null;
};

const MAX = 64;
const arrays = () => ({
  tiles: new Float32Array(4 * MAX),
  chis: new Float32Array(3 * MAX),
  froms: new Float32Array(4 * MAX),
  blends: new Float32Array(MAX),
  edges: new Float32Array(2 * MAX),
  stitch: new Float32Array(4 * MAX),
});

// Every tile in `resident` in, its slot its place in the list.
function draw(
  shown: TileTransitionDraw[],
  resident: number[],
  over: Partial<ReliefDisplayInput> = {},
) {
  const slots = new Map(resident.map((key, slot) => [key, slot]));
  const into = arrays();
  const out = reliefTileDisplay(
    {
      shown,
      tile: key => (slots.has(key) ? made(key) : undefined),
      slot: key => slots.get(key) ?? -1,
      neighbour,
      place: () => {},
      maxTiles: MAX,
      ...over,
    },
    into,
    createReliefDisplay(),
  );
  return { out, into, slots };
}

const shown = (key: number, proxy?: number): TileTransitionDraw =>
  proxy === undefined
    ? { key, from: null, blend: 1 }
    : { key, from: null, blend: 1, proxy };

// The root's four quarters, the first split in four.
const [nw, ne, sw, se] = tileChildren(tileKey(0, 0, 0));
const [nwA, nwB, nwC, nwD] = tileChildren(nw);

describe('reliefTileDisplay', () => {
  it('draws a fill from its source, unblended, its edges not', () => {
    const { out, into, slots } = draw(
      [shown(nwA), shown(nwB, nw), shown(nwC), shown(nwD), shown(ne)],
      [nw, nwA, nwC, nwD, ne],
    );
    const at = out.keys.indexOf(nwB);
    expect(out.data.get(nwB)).toBe(nw);
    expect(into.tiles[4 * at + 3]).toBe(slots.get(nw));
    expect(into.froms[4 * at + 3]).toBe(slots.get(nw));
    expect(into.blends[at]).toBe(0);
    expect(into.edges[2 * at] & TILE_EDGE_SIDES).toBe(0);
    expect(out.depth.get(nwB)).toBe(1);
  });

  it('stitches a tile to a coarser one touching it, over fixed ground only at its border', () => {
    // nwB, the north-west quarter's north-east tile, touches the north-east quarter.
    const tiles = [shown(nwA), shown(nwB), shown(nwC), shown(nwD), shown(ne)];
    const resident = [nw, nwA, nwB, nwC, nwD, ne, sw, se];
    const { out, into, slots } = draw(tiles, resident);
    const at = out.keys.indexOf(nwB);
    expect(into.edges[2 * at] & TILE_EDGE.east).toBe(TILE_EDGE.east);
    expect(into.edges[2 * at + 1]).toBe(slots.get(nw));
    const west = out.keys.indexOf(nwA);
    expect(into.edges[2 * west] & TILE_EDGE_SIDES).toBe(0);

    // Fixed ground meets a coarser tile that is not fixed (its border); not one that is.
    const border = draw(tiles, resident, { fixed: key => key === nwB });
    const atB = border.out.keys.indexOf(nwB);
    expect(border.into.edges[2 * atB] & TILE_EDGE.east).toBe(TILE_EDGE.east);
    const inside = draw(tiles, resident, { fixed: () => true });
    expect(
      inside.into.edges[2 * inside.out.keys.indexOf(nwB)] & TILE_EDGE_SIDES,
    ).toBe(0);
  });

  it('draws the hidden tiles last, past the instances drawn', () => {
    const { out } = draw(
      [shown(nw), shown(ne), shown(sw), shown(se)],
      [nw, ne, sw, se],
      { hidden: key => key === ne },
    );
    expect(out.keys).toEqual([nw, sw, se, ne]);
    expect(out.count).toBe(4);
    expect(out.drawn).toBe(3);
  });

  it('leaves out and counts a tile shown with no data in', () => {
    const { out } = draw(
      [shown(nw), shown(ne), shown(sw), shown(se)],
      [nw, ne, sw],
    );
    expect(out.keys).toEqual([nw, ne, sw]);
    expect(out.missing).toBe(1);
    expect(out.depth.has(se)).toBe(false);
  });
});

describe('reliefTileDisplay patches', () => {
  // Each tile's errors as drawn full, with a half and a quarter of the cells; a unit a pixel.
  const withErrors = (errors: Map<number, number[]>) => (key: number) => ({
    ...made(key),
    error: errors.get(key)?.[0] ?? 1,
    patchErrors: errors.get(key)?.slice(1) ?? [1, 1],
  });
  const quarters = [nw, ne, sw, se];
  const patchesOf = (
    errors: Map<number, number[]>,
    over: Partial<ReliefDisplayInput> = {},
  ) =>
    draw(
      quarters.map(key => shown(key)),
      quarters,
      {
        tile: withErrors(errors),
        perUnit: () => 1,
        pixelError: 2,
        ...over,
      },
    );

  it('draws each tile with the coarsest patch within the limit, by patch', () => {
    const { out } = patchesOf(
      new Map([
        [nw, [1, 1, 1]],
        [ne, [1, 1, 3]],
        [sw, [1, 3, 3]],
        [se, [1, 1, 1]],
      ]),
    );
    expect([nw, ne, sw, se].map(key => out.patch.get(key))).toEqual([
      2, 1, 0, 2,
    ]);
    expect(out.keys).toEqual([sw, ne, nw, se]);
    expect(out.patchStart).toEqual([0, 1, 2]);
    expect(out.patchCount).toEqual([1, 1, 2]);
  });

  it('meets the patch of the tile drawn across each edge', () => {
    const { out, into } = patchesOf(
      new Map([
        [nw, [1, 3, 3]],
        [ne, [1, 1, 1]],
        [sw, [1, 3, 3]],
        [se, [1, 3, 3]],
      ]),
    );
    const mask = (key: number) => into.edges[2 * out.keys.indexOf(key)];
    // West, east, north, south.
    const side = (key: number, k: number) =>
      tileStitchAt(into.stitch[4 * out.keys.indexOf(key)], k);
    expect(Math.floor(mask(ne) / 2 ** TILE_EDGE_PATCH.own) & 3).toBe(2);
    // Its own surface at the coarser of the two patches; the coarser one's own already.
    expect(side(nw, 1)).toEqual({ up: 0, step: 2, pin: false });
    expect(side(se, 2)).toEqual({ up: 0, step: 2, pin: false });
    expect(side(nw, 3)).toBeNull();
    expect(side(ne, 0)).toBeNull();
  });

  it('keeps a coarser patch within the margin, and takes it only past it', () => {
    const errors = new Map([[nw, [1, 1.8, 1.8]]]);
    const input: ReliefDisplayInput = {
      shown: [shown(nw)],
      tile: withErrors(errors),
      slot: key => (key === nw ? 0 : -1),
      neighbour,
      place: () => {},
      maxTiles: MAX,
      perUnit: () => 1,
      pixelError: 2,
    };
    const out = createReliefDisplay();
    reliefTileDisplay(input, arrays(), out);
    expect(out.patch.get(nw)).toBe(2);
    // Over the limit it goes finer at once; back under it, coarser only past the margin.
    errors.set(nw, [1, 2.2, 2.2]);
    reliefTileDisplay(input, arrays(), out);
    expect(out.patch.get(nw)).toBe(0);
    errors.set(nw, [1, 1.8, 1.8]);
    reliefTileDisplay(input, arrays(), out);
    expect(out.patch.get(nw)).toBe(0);
    errors.set(nw, [1, 1.5, 1.5]);
    reliefTileDisplay(input, arrays(), out);
    expect(out.patch.get(nw)).toBe(2);
  });

  it('draws fixed and full tiles with the full patch', () => {
    const coarse = new Map(quarters.map(key => [key, [1, 1, 1]]));
    const { out } = patchesOf(coarse, {
      fixed: key => key === nw,
      full: key => key === ne,
    });
    expect([nw, ne, sw, se].map(key => out.patch.get(key))).toEqual([
      0, 0, 2, 2,
    ]);
  });

  it('draws a tile across the sea level with the full patch, a fill from it too', () => {
    const coarse = new Map(quarters.map(key => [key, [1, 1, 1]]));
    let coast = false;
    const input: ReliefDisplayInput = {
      shown: [shown(nw), shown(sw)],
      tile: key => ({
        ...withErrors(coarse)(key),
        ...(coast && key === nw ? { min: -20, max: 30 } : { min: 5, max: 30 }),
      }),
      slot: key => quarters.indexOf(key),
      neighbour,
      place: () => {},
      maxTiles: MAX,
      perUnit: () => 1,
      pixelError: 2,
    };
    const out = createReliefDisplay();
    reliefTileDisplay(input, arrays(), out);
    expect([nw, sw].map(key => out.patch.get(key))).toEqual([2, 2]);
    coast = true;
    reliefTileDisplay(input, arrays(), out);
    expect([nw, sw].map(key => out.patch.get(key))).toEqual([0, 2]);
    // A fill from it, whatever its source was drawn with before.
    coast = false;
    reliefTileDisplay(input, arrays(), out);
    coast = true;
    input.shown = [shown(nwA, nw), shown(sw)];
    reliefTileDisplay(input, arrays(), out);
    expect(out.patch.get(nwA)).toBe(0);
  });
});

describe('reliefTileDisplay stitches', () => {
  // Random quadtrees under the root: leaves up to six levels apart, some drawn from an
  // ancestor (fills), some blending from their parent, their patches mixed.
  it('meets, along every edge, the tile drawn coarser across it, held while it blends', () => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const SIDES: [number, number][] = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    const wrong: string[] = [];
    let checked = 0;
    for (let round = 0; round < 40; round++) {
      const leaves: number[] = [];
      const grow = (key: number) => {
        const depth = tileDepth(key);
        if (depth < 6 && (depth < 1 || random() < 0.5))
          for (const child of tileChildren(key)) grow(child);
        else leaves.push(key);
      };
      grow(tileKey(0, 0, 0));
      const resident = new Set<number>();
      for (const leaf of leaves)
        for (let at = leaf; ; at = tileParent(at)) {
          resident.add(at);
          if (tileDepth(at) === 0) break;
        }
      const entries = leaves.map(key => {
        const r = random();
        const depth = tileDepth(key);
        if (r < 0.15 && depth >= 2)
          return shown_fill(key, depth - 1 - Math.floor(random() * 2));
        if (r < 0.3 && depth >= 1)
          return { key, from: tileParent(key), blend: 0.5 };
        return { key, from: null, blend: 1 };
      });
      const errors = new Map(
        [...resident].map(key => [key, [random(), 3 * random(), 4 * random()]]),
      );
      // Room for every tile: none left out past the instances' limit.
      const slots = new Map([...resident].map((key, slot) => [key, slot]));
      const room = entries.length;
      const into = {
        tiles: new Float32Array(4 * room),
        chis: new Float32Array(3 * room),
        froms: new Float32Array(4 * room),
        blends: new Float32Array(room),
        edges: new Float32Array(2 * room),
        stitch: new Float32Array(4 * room),
      };
      const out = reliefTileDisplay(
        {
          shown: entries,
          tile: key => ({
            ...made(key),
            patchErrors: errors.get(key)!.slice(1),
          }),
          slot: key => slots.get(key) ?? -1,
          neighbour,
          place: () => {},
          maxTiles: room,
          perUnit: () => 1,
          pixelError: 2,
        },
        into,
        createReliefDisplay(),
      );
      const index = new Map(out.keys.map((key, i) => [key, i]));
      const entryOf = new Map(entries.map(entry => [entry.key, entry]));
      const dataDepth = (key: number) => tileDepth(out.data.get(key)!);
      const stepOf = (key: number) => {
        const data = out.data.get(key)!;
        return data === key
          ? out.patch.get(key)!
          : (out.patch.get(data) ?? out.known.get(data) ?? 0);
      };
      const overOf = (square: number | null) => {
        for (
          let at = square;
          at !== null;
          at = tileDepth(at) > 0 ? tileParent(at) : null
        )
          if (index.has(at)) return at;
        return null;
      };
      for (const [key, i] of index) {
        const entry = entryOf.get(key)!;
        const blending = entry.proxy === undefined && entry.from !== null;
        SIDES.forEach(([columns, rows], side) => {
          const across = overOf(neighbour(key, columns, rows));
          const stitch = tileStitchAt(into.stitch[4 * i], side);
          if (across === null || dataDepth(across) > dataDepth(key)) {
            // Finer across (or none): nothing to meet; held while it blends.
            if (blending && !stitch?.pin)
              wrong.push(
                `${key} side ${side}: not held beside finer, ${JSON.stringify(stitch)}`,
              );
            return;
          }
          const up = tileDepth(key) - dataDepth(across);
          if (up > 4) return;
          checked++;
          const step =
            dataDepth(across) < dataDepth(key)
              ? stepOf(across)
              : Math.max(stepOf(across), stepOf(key));
          const nothing = up === 0 && step === stepOf(key);
          if (
            nothing
              ? stitch?.up != null
              : stitch?.up !== up || stitch.step !== step
          )
            wrong.push(
              `${key} side ${side}: ${JSON.stringify(stitch)}, wanted up ${nothing ? 'none' : up} step ${step}`,
            );
          const other = entryOf.get(across)!;
          const sameSwap =
            other.proxy === undefined &&
            other.from === entry.from &&
            other.blend === entry.blend;
          // Blended alike only beside a tile of the same swap drawn as it is; held elsewhere.
          const alike =
            sameSwap &&
            dataDepth(across) === dataDepth(key) &&
            stepOf(across) === stepOf(key);
          if (blending && alike === !!stitch?.pin)
            wrong.push(
              `${key} side ${side}: ${alike ? 'held beside its like' : 'not held'}`,
            );
        });
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});

// A square drawn from its ancestor at `depth` (a fill).
function shown_fill(key: number, depth: number): TileTransitionDraw {
  let proxy = key;
  while (tileDepth(proxy) > depth) proxy = tileParent(proxy);
  return { key, from: null, blend: 1, proxy };
}
