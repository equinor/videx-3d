import { addAfterEffect } from '@react-three/fiber';
import type { Material, Object3D, Scene, WebGLRenderer } from 'three';

/**
 * What draws a part of a frame, for the seam audit: the sky's layers, a stage, the relief's
 * tiles and overview, the zone stack, the water, and the rest.
 */
export type SeamGroup =
  | 'sky'
  | 'void'
  | 'sea'
  | 'water'
  | 'surface'
  | 'standIn'
  | 'hollow'
  | 'stageBed'
  | 'stageSurface'
  | 'tiles'
  | 'tilesBelow'
  | 'tilesSeeThrough'
  | 'overview'
  | 'column'
  | 'stackWater'
  | 'bed'
  | 'wellbores'
  | 'other';

/** The groups drawn on the far plane, behind everything: what shows where nothing else is drawn. */
export const SEAM_BACKGROUND: readonly SeamGroup[] = [
  'sky',
  'void',
  'sea',
  'water',
  'surface',
  'standIn',
];

/** Solid ground and what stands in it: the background showing where one of these draws is bleed-through. */
export const SEAM_SOLID: readonly SeamGroup[] = [
  'stageBed',
  'tiles',
  'tilesBelow',
  'overview',
  'column',
  'bed',
];

type Defined = Material & { defines?: Record<string, unknown> };

const renders = (o: Object3D) =>
  (o as { isMesh?: boolean }).isMesh ||
  (o as { isLine?: boolean }).isLine ||
  (o as { isPoints?: boolean }).isPoints ||
  (o as { isSprite?: boolean }).isSprite;

/** The group an object draws in, or null for one that draws nothing. */
export function seamGroupOf(object: Object3D): SeamGroup | null {
  if (!renders(object)) return null;
  const drawn = (object as { material?: Material | Material[] }).material;
  const material = (Array.isArray(drawn) ? drawn[0] : drawn) as
    | Defined
    | undefined;
  if (!material) return null;
  const name = material.name ?? '';
  const defines = material.defines ?? {};
  if (name === 'scenery-stand-in') return 'standIn';
  if (name === 'scenery-sky' || object.name === 'scenery-sky') return 'sky';
  if (name === 'scenery-void') return 'void';
  if (name === 'scenery-sea') return 'sea';
  if (name === 'scenery-water') return 'water';
  if (name === 'scenery-surface') return 'surface';
  if (
    name.startsWith('scenery-hollow') ||
    object.name.startsWith('scenery-hollow')
  )
    return 'hollow';
  if ('STAGE_BED' in defines) return 'stageBed';
  if ('STAGE_SURFACE' in defines) return 'stageSurface';
  if ('RELIEF_FAR' in defines) return 'overview';
  if ('RELIEF_FROM_BELOW' in defines) return 'tilesBelow';
  if ('RELIEF_SEE_THROUGH' in defines) return 'tilesSeeThrough';
  if ('RELIEF_TILES' in defines) return 'tiles';
  const kind = material.constructor?.name ?? '';
  if (kind === 'ZoneMaterial') return 'column';
  if (kind === 'WaterMaterial' || kind === 'WaterVolumeMaterial')
    return 'stackWater';
  if (kind === 'BedMaterial') return 'bed';
  if (kind === 'TubeMaterial' || kind === 'TrajectoryMaterial')
    return 'wellbores';
  return 'other';
}

/** A frame as read back: RGBA, the bottom row first. */
type Frame = { width: number; height: number; pixels: Uint8Array };

/** What one frame shows of seams, without knowing who drew what. */
export type SeamFrameStats = {
  width: number;
  height: number;
  /** pixels nothing drew (alpha 0), and with some cover but not all (alpha under 250) */
  gaps: { none: number; partial: number; rows: [number, number][] };
  /** rows (horizontal) and columns (vertical) of 1–2 px lines unlike both neighbours, the worst first */
  lines: {
    horizontal: number;
    vertical: number;
    rows: [number, number][];
    columns: [number, number][];
  };
  /** the mean colour of each cell of an 8 × 8 grid, rows from the top, 0–255 */
  cells: [number, number, number][];
};

/** Who is seen where, the groups each drawn alone and matched against the whole frame. */
export type SeamOwners = SeamFrameStats & {
  /**
   * per group: pixels it covers drawn alone, where it alone is what the frame shows, where others
   * drawn alike show the same, and the share of each cell of an 8 × 8 grid it is seen in (rows
   * from the top, 0–1)
   */
  groups: Record<
    string,
    { covered: number; seen: number; alike: number; cells: number[] }
  >;
  /** per group, the groups seen where it also draws: `[group][seen] = pixels` */
  over: Record<string, Record<string, number>>;
  /** pixels the frame shows none of the groups alone at (blends, animation) */
  mixed: number;
  /** the background seen where solid ground draws (SEAM_SOLID): per pair, and the rows, the worst first */
  bleed: {
    total: number;
    pairs: Record<string, number>;
    rows: [number, number][];
  };
};

/** The seam audit's handle, on `window.videx3d.seamAudit` (Storybook only). */
export type SeamAudit = {
  /** objects per group, and a few of those in `other`, to refine the grouping */
  census: () => {
    groups: Record<string, number>;
    other: { object: string; material: string; kind: string }[];
  };
  /** the next frame's seams, the groups in `hide` left out; with `at`, the colour (RGBA) at those pixels, rows from the top */
  frame: (options?: {
    hide?: SeamGroup[];
    at?: [number, number][];
  }) => Promise<SeamFrameStats & { samples: number[][] }>;
  /** the next frames: the whole, then each group present drawn alone, matched */
  owners: (options?: { tolerance?: number }) => Promise<SeamOwners>;
};

const HIDDEN_LAYER = 30;
// A line pixel lies off its neighbours by at least this many levels, and this share of them.
const LINE_MIN = 8;
const LINE_SHARE = 0.35;

function nextFrame(gl: WebGLRenderer): Promise<Frame> {
  return new Promise(resolve => {
    const off = addAfterEffect(() => {
      off();
      const context = gl.getContext();
      const width = context.drawingBufferWidth;
      const height = context.drawingBufferHeight;
      const pixels = new Uint8Array(width * height * 4);
      const previous = gl.getRenderTarget();
      gl.setRenderTarget(null);
      context.readPixels(
        0,
        0,
        width,
        height,
        context.RGBA,
        context.UNSIGNED_BYTE,
        pixels,
      );
      gl.setRenderTarget(previous);
      resolve({ width, height, pixels });
    });
  });
}

// Draw only what `keep` keeps for the frames `work` waits for, the background colour left out.
async function withDrawn<T>(
  scene: Scene,
  keep: (group: SeamGroup | null) => boolean,
  work: () => Promise<T>,
): Promise<T> {
  const moved: [Object3D, number][] = [];
  scene.traverse(o => {
    if (keep(seamGroupOf(o))) return;
    moved.push([o, o.layers.mask]);
    o.layers.set(HIDDEN_LAYER);
  });
  const background = scene.background;
  scene.background = null;
  try {
    return await work();
  } finally {
    for (const [o, mask] of moved) o.layers.mask = mask;
    scene.background = background;
  }
}

const top = (counts: Map<number, number>, n = 8): [number, number][] =>
  [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

function frameStats({ width, height, pixels }: Frame): SeamFrameStats {
  let none = 0;
  let partial = 0;
  const gapRows = new Map<number, number>();
  const luma = new Float32Array(width * height);
  const cellSums = Array.from({ length: 64 }, () => [0, 0, 0, 0]);
  for (let y = 0; y < height; y++) {
    // Rows from the top, as the screen has them.
    const row = height - 1 - y;
    const cy = Math.min(7, Math.floor((row * 8) / height));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = pixels[i + 3];
      if (a === 0) {
        none++;
        gapRows.set(row, (gapRows.get(row) ?? 0) + 1);
      } else if (a < 250) partial++;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      luma[row * width + x] = 0.299 * r + 0.587 * g + 0.114 * b;
      const cell = cellSums[cy * 8 + Math.min(7, Math.floor((x * 8) / width))];
      cell[0] += r;
      cell[1] += g;
      cell[2] += b;
      cell[3]++;
    }
  }
  // A pixel on a 1–2 px line: unlike the pixels two away on both sides, which are alike. By as
  // much as a share of their brightness, at least a few levels: a dark line on the void's dark
  // lid is a few levels deep.
  let horizontal = 0;
  let vertical = 0;
  const lineRows = new Map<number, number>();
  const lineColumns = new Map<number, number>();
  const isLine = (l: number, a: number, b: number) => {
    const off = Math.abs(l - (a + b) / 2);
    return (
      off > Math.max(LINE_MIN, LINE_SHARE * (a + b) * 0.5) &&
      Math.abs(a - b) < 0.3 * off
    );
  };
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const at = y * width + x;
      const l = luma[at];
      if (isLine(l, luma[at - 2 * width], luma[at + 2 * width])) {
        horizontal++;
        lineRows.set(y, (lineRows.get(y) ?? 0) + 1);
      }
      if (isLine(l, luma[at - 2], luma[at + 2])) {
        vertical++;
        lineColumns.set(x, (lineColumns.get(x) ?? 0) + 1);
      }
    }
  }
  return {
    width,
    height,
    gaps: { none, partial, rows: top(gapRows) },
    lines: {
      horizontal,
      vertical,
      rows: top(lineRows),
      columns: top(lineColumns),
    },
    cells: cellSums.map(([r, g, b, n]) => [
      Math.round(r / Math.max(n, 1)),
      Math.round(g / Math.max(n, 1)),
      Math.round(b / Math.max(n, 1)),
    ]),
  };
}

/** The seam audit for a canvas's renderer and scene (see {@link SeamAudit}). */
export function createSeamAudit(gl: WebGLRenderer, scene: Scene): SeamAudit {
  const present = () => {
    const groups = new Set<SeamGroup>();
    scene.traverseVisible(o => {
      const group = seamGroupOf(o);
      if (group) groups.add(group);
    });
    return [...groups];
  };

  return {
    census() {
      const groups: Record<string, number> = {};
      const other: { object: string; material: string; kind: string }[] = [];
      scene.traverse(o => {
        const group = seamGroupOf(o);
        if (!group) return;
        groups[group] = (groups[group] ?? 0) + 1;
        if (group === 'other' && other.length < 12) {
          const material = (o as { material?: Material }).material;
          other.push({
            object: o.name || o.type,
            material: material?.name || material?.type || '',
            kind: material?.constructor?.name ?? '',
          });
        }
      });
      return { groups, other };
    },

    async frame({ hide = [], at = [] } = {}) {
      const frame = await withDrawn(
        scene,
        group => group === null || !hide.includes(group),
        () => nextFrame(gl),
      );
      const samples = at.map(([x, y]) => {
        const i = ((frame.height - 1 - y) * frame.width + x) * 4;
        return [...frame.pixels.subarray(i, i + 4)];
      });
      return { ...frameStats(frame), samples };
    },

    async owners({ tolerance = 6 } = {}) {
      const whole = await withDrawn(
        scene,
        () => true,
        () => nextFrame(gl),
      );
      const stats = frameStats(whole);
      const { width, height, pixels } = whole;
      const count = width * height;
      const groups = present();
      // Per pixel: the groups covering it, and those whose own drawing it shows (bits).
      const covers = new Uint32Array(count);
      const matches = new Uint32Array(count);
      const result: SeamOwners['groups'] = {};
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g];
        // oxlint-disable-next-line eslint/no-await-in-loop -- each group drawn alone takes a frame of its own
        const alone = await withDrawn(
          scene,
          other => other === null || other === group,
          () => nextFrame(gl),
        );
        let covered = 0;
        const p = alone.pixels;
        for (let i = 0; i < count; i++) {
          const j = i * 4;
          if (p[j + 3] === 0) continue;
          covered++;
          covers[i] |= 1 << g;
          if (
            pixels[j + 3] !== 0 &&
            Math.abs(p[j] - pixels[j]) <= tolerance &&
            Math.abs(p[j + 1] - pixels[j + 1]) <= tolerance &&
            Math.abs(p[j + 2] - pixels[j + 2]) <= tolerance
          )
            matches[i] |= 1 << g;
        }
        result[group] = {
          covered,
          seen: 0,
          alike: 0,
          cells: new Array(64).fill(0),
        };
      }
      const cellSize = new Array(64).fill(0);
      const cellOf = (i: number) => {
        const y = height - 1 - Math.floor(i / width);
        const x = i % width;
        return (
          Math.min(7, Math.floor((y * 8) / height)) * 8 +
          Math.min(7, Math.floor((x * 8) / width))
        );
      };
      for (let i = 0; i < count; i++) cellSize[cellOf(i)]++;
      const over: SeamOwners['over'] = {};
      const bleedPairs: Record<string, number> = {};
      const bleedRows = new Map<number, number>();
      let mixed = 0;
      let bleed = 0;
      const bitsOf = (list: readonly SeamGroup[]) =>
        groups.reduce(
          (bits, g, i) => (list.includes(g) ? bits | (1 << i) : bits),
          0,
        );
      const solid = bitsOf(SEAM_SOLID);
      const background = bitsOf(SEAM_BACKGROUND);
      for (let i = 0; i < count; i++) {
        const bits = covers[i];
        if (!bits) continue;
        const match = matches[i];
        if (!match) {
          mixed++;
          continue;
        }
        // One group shown: what it is drawn over. Several drawing alike: none told apart.
        if (match & (match - 1)) {
          for (let g = 0; g < groups.length; g++)
            if (match & (1 << g)) result[groups[g]].alike++;
          continue;
        }
        const owner = 31 - Math.clz32(match);
        const shown = result[groups[owner]];
        shown.seen++;
        shown.cells[cellOf(i)]++;
        for (let g = 0; g < groups.length; g++) {
          if (g === owner || !(bits & (1 << g))) continue;
          const row = (over[groups[g]] ??= {});
          row[groups[owner]] = (row[groups[owner]] ?? 0) + 1;
          if (solid & (1 << g) && background & match) {
            const key = `${groups[owner]} over ${groups[g]}`;
            bleedPairs[key] = (bleedPairs[key] ?? 0) + 1;
            bleed++;
            const y = height - 1 - Math.floor(i / width);
            bleedRows.set(y, (bleedRows.get(y) ?? 0) + 1);
          }
        }
      }
      for (const group of Object.values(result))
        group.cells = group.cells.map(
          (n, c) => Math.round((n / cellSize[c]) * 100) / 100,
        );
      return {
        ...stats,
        groups: result,
        over,
        mixed,
        bleed: { total: bleed, pairs: bleedPairs, rows: top(bleedRows) },
      };
    },
  };
}
