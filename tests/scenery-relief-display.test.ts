// How the stage draws the tiles shown (`reliefTileDisplay`), from explicit inputs: tiles on a
// flat quadtree, made up, every tile in its own slot. No data, no three.js.

import { describe, expect, it } from 'vitest';
import {
  createReliefDisplay,
  reliefTileDisplay,
  type ReliefDisplayInput,
} from '../src/components/Scenery/scenery-relief-display';
import type { ReliefTile } from '../src/sdk/geometries/relief-tiles';
import { TILE_EDGE, TILE_EDGE_SIDES } from '../src/sdk/tiles/tile-edges';
import { tileAddress, tileChildren, tileKey } from '../src/sdk/tiles/tile-keys';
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
  skirts: new Float32Array(MAX),
  froms: new Float32Array(4 * MAX),
  blends: new Float32Array(MAX),
  edges: new Float32Array(2 * MAX),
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
      cellWidth: () => 10,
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

  it('blends a tile toward its parent where a coarser one touches it, not over fixed ground', () => {
    // nwB, the north-west quarter's north-east tile, touches the north-east quarter.
    const tiles = [shown(nwA), shown(nwB), shown(nwC), shown(nwD), shown(ne)];
    const resident = [nw, nwA, nwB, nwC, nwD, ne, sw, se];
    const { out, into, slots } = draw(tiles, resident);
    const at = out.keys.indexOf(nwB);
    expect(into.edges[2 * at] & TILE_EDGE.east).toBe(TILE_EDGE.east);
    expect(into.edges[2 * at + 1]).toBe(slots.get(nw));
    const west = out.keys.indexOf(nwA);
    expect(into.edges[2 * west] & TILE_EDGE_SIDES).toBe(0);

    const fixed = draw(tiles, resident, { fixed: () => true });
    expect(fixed.into.edges[2 * fixed.out.keys.indexOf(nwB)]).toBe(0);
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
