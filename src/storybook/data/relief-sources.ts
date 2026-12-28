import proj4 from 'proj4';
import {
  clipReliefToOutline,
  type ComputedRelief,
  evaluateRelief,
  functionRelief,
  gridToRelief,
  IRAPBIN_UNDEFINED,
  irapbinToRelief,
  pointInPolygon,
  type ReliefData,
  type ReliefKind,
  type ReliefSpec,
  reliefWindow,
  type Store,
  type SurfaceMeta,
  surfaceToRelief,
  type Vec2,
} from '../../sdk';
import { demoFrame } from './demo-crs';

/**
 * The `SDK/Relief sources` story's reliefs, served by the demo store: the same few square
 * kilometres about the demo field, made from each kind of source the sdk has a mapper for, as a
 * host's own store would make them.
 */
export const RELIEF_SOURCE_PREFIX = 'sdk-relief:';

/** Where a relief comes from. */
export type ReliefSourceKind = 'function' | 'grid' | 'irapbin' | 'surface';

export type ReliefSourceOptions = {
  source: ReliefSourceKind;
  /** the procedural field of a `'function'` source */
  field: ReliefKind;
  /** only what lies inside {@link CLIP_OUTLINE} */
  clip: boolean;
};

/** The id of the relief the demo store makes from a source. */
export const reliefSourceId = ({ source, field, clip }: ReliefSourceOptions) =>
  [
    `${RELIEF_SOURCE_PREFIX}${source}`,
    source === 'function' ? field : '',
    clip ? 'clipped' : '',
  ].join(':');

/** The flat seabed about the made-up reliefs, metres below the sea. */
export const RELIEF_SOURCE_DEPTH = 100;

/** The store surface of the `'surface'` source: the top of the Hugin formation. */
export const RELIEF_SOURCE_SURFACE = '1f7c7090ce5eaa5b2aa31e8093c7c3f7';

const [EAST, NORTH] = demoFrame.origin;
const UTM = demoFrame.projection;

// Half the reliefs' width, and the distance between their nodes, metres.
const HALF = 8000;
const CELL = 25;
const NODES = (2 * HALF) / CELL + 1;

/** What the clipped reliefs keep: a ring in the scene's X/Z. */
const CLIP_OUTLINE: Vec2[] = [
  [-5500, -1500],
  [-2500, -5000],
  [2500, -4500],
  [5500, -1000],
  [3500, 1500],
  [4500, 4500],
  [-500, 5500],
  [-4500, 3500],
];

/** {@link CLIP_OUTLINE} in the map `crs`. */
const clipOutlineIn = (crs: string) =>
  CLIP_OUTLINE.map(([x, z]): Vec2 => {
    const point: Vec2 = [EAST + x, NORTH - z];
    return crs === UTM ? point : (proj4(UTM, crs, point) as Vec2);
  });

const FIELDS: Record<ReliefKind, ReliefSpec> = {
  ridges: {
    kind: 'ridges',
    amplitude: 1100,
    mode: 'above',
    featureSize: 12000,
  },
  dunes: { kind: 'dunes', amplitude: 500, mode: 'above', featureSize: 12000 },
  ramp: { kind: 'ramp', amplitude: 450, mode: 'above', azimuth: 90, run: 9000 },
  dome: {
    kind: 'dome',
    amplitude: 700,
    mode: 'above',
    center: [0, 0],
    radius: 6000,
  },
};

const ISLAND: ReliefSpec = {
  kind: 'dome',
  amplitude: 350,
  mode: 'above',
  center: [500, -500],
  radius: 7000,
};
const ROUGHNESS: ReliefSpec = {
  kind: 'ridges',
  amplitude: 450,
  mode: 'center',
  featureSize: 9000,
  seed: 3,
};

/** The height the grid and the IRAP file hold at the scene's X/Z, metres over the sea. */
const islandHeight = (x: number, z: number) =>
  -RELIEF_SOURCE_DEPTH +
  evaluateRelief(ISLAND, x, z) *
    (1 + evaluateRelief(ROUGHNESS, x, z) / ISLAND.amplitude);

/** The relief of the "Objects in water" story: a coast, its seabed falling away to the east. */
export const SHORE_RELIEF_ID = `${RELIEF_SOURCE_PREFIX}shore`;

/** Its deepest seabed, metres below the sea, and the metres it falls per metre east of the shore. */
export const SHORE_DEPTH = 120;
const SHORE_SLOPE = 0.12;

/** The shore's height at the scene's X/Z, metres over the sea: the waterline runs along x = 0. */
export const shoreHeight = (x: number, z: number) => {
  const slope = Math.min(-SHORE_SLOPE * x, 25);
  // Gentle swells of sand, gone at the waterline.
  const swells =
    1.5 * Math.sin(x / 61 + z / 143) * Math.sin(z / 97 - x / 180) +
    0.6 * Math.sin(x / 23 - z / 37);
  return Math.max(
    slope + swells * Math.min(Math.abs(slope) / 8, 1),
    -SHORE_DEPTH,
  );
};

/** A height function: nothing is held, and each window is computed as it is asked for. */
function fromFunction(
  id: string,
  field: ReliefKind,
  clip: boolean,
): ComputedRelief {
  const spec = FIELDS[field];
  // A function clips itself: a height that is not a number is no data.
  const outline = clip ? [[clipOutlineIn(UTM)]] : null;
  return functionRelief(
    {
      id,
      name: `functionRelief, ${field}`,
      crs: UTM,
      grid: {
        origin: [EAST - HALF, NORTH - HALF],
        cell: [CELL, CELL],
        size: [NODES, NODES],
      },
    },
    (east, north) =>
      outline && !pointInPolygon(east, north, outline)
        ? NaN
        : -RELIEF_SOURCE_DEPTH +
          evaluateRelief(spec, east - EAST, NORTH - north),
  );
}

/** The shore, on a grid fine enough for objects standing on it. */
const fromShore = (id: string): ComputedRelief => {
  const cell = 5;
  const nodes = (2 * HALF) / cell + 1;
  return functionRelief(
    {
      id,
      name: 'Shore',
      crs: UTM,
      grid: {
        origin: [EAST - HALF, NORTH - HALF],
        cell: [cell, cell],
        size: [nodes, nodes],
      },
    },
    (east, north) => shoreHeight(east - EAST, NORTH - north),
  );
};

/**
 * A plain grid, as an elevation service or a raster file gives one: longitude and latitude, rows
 * from the south, heights in feet, and -9999 where there is none (a lake cut out of it here).
 */
function fromGrid(id: string): ReliefData {
  const [west, south] = proj4(UTM, 'WGS84', [EAST - HALF, NORTH - HALF]);
  const [east, north] = proj4(UTM, 'WGS84', [EAST + HALF, NORTH + HALF]);
  const toMap = proj4('WGS84', UTM);
  const nx = 401;
  const ny = 401;
  const cell: Vec2 = [(east - west) / (nx - 1), (north - south) / (ny - 1)];
  const FEET = 3.28084;
  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const [e, n] = toMap.forward([
        west + col * cell[0],
        south + row * cell[1],
      ]);
      const x = e - EAST;
      const z = NORTH - n;
      const lake = Math.hypot(x + 1500, z - 1800) < 1100;
      values[row * nx + col] = lake ? -9999 : islandHeight(x, z) * FEET;
    }
  }
  return gridToRelief(
    {
      values,
      size: [nx, ny],
      origin: [west, south],
      cell,
      crs: 'WGS84',
      rows: 'south',
    },
    { id, name: 'gridToRelief', noData: -9999, scale: 1 / FEET },
  );
}

/** An IRAP binary file, as a mapping tool exports a horizon: depths on a turned UTM grid. */
function fromIrapbin(id: string): ReliefData {
  return irapbinToRelief(irapbinFile(), {
    id,
    name: 'irapbinToRelief',
    crs: UTM,
    depth: true,
  });
}

// Writes the file `fromIrapbin` reads: Fortran records, big-endian, a word count around each;
// the grid's header in the first three, then its values, rows from the south.
function irapbinFile(): ArrayBuffer {
  const rotation = 30;
  const cos = Math.cos((rotation * Math.PI) / 180);
  const sin = Math.sin((rotation * Math.PI) / 180);
  const nx = 441;
  const ny = 441;
  const width = (nx - 1) * CELL;
  const height = (ny - 1) * CELL;
  // The south-west node, for the turned grid's middle to lie at the field's origin.
  const x0 = EAST - (cos * width - sin * height) / 2;
  const y0 = NORTH - (sin * width + cos * height) / 2;

  const values = new Float32Array(nx * ny);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const u = col * CELL;
      const v = row * CELL;
      const x = x0 + cos * u - sin * v - EAST;
      const z = NORTH - (y0 + sin * u + cos * v);
      // A corner the survey did not reach.
      values[row * nx + col] =
        u + v < width * 0.35 ? IRAPBIN_UNDEFINED : -islandHeight(x, z);
    }
  }

  const perRecord = 4096;
  const records = Math.ceil(values.length / perRecord);
  const words = 8 + 4 + 7 + values.length + 2 * (3 + records);
  const view = new DataView(new ArrayBuffer(words * 4));
  let at = 0;
  const int = (value: number) => {
    view.setInt32(at, value);
    at += 4;
  };
  const float = (value: number) => {
    view.setFloat32(at, value);
    at += 4;
  };
  const record = (count: number, write: () => void) => {
    int(count * 4);
    write();
    int(count * 4);
  };
  record(8, () => {
    int(-996);
    int(ny);
    [x0, x0 + width, y0, y0 + height, CELL, CELL].forEach(float);
  });
  record(4, () => {
    int(nx);
    [rotation, x0, y0].forEach(float);
  });
  record(7, () => {
    for (let i = 0; i < 7; i++) int(0);
  });
  for (let from = 0; from < values.length; from += perRecord) {
    const part = values.subarray(from, from + perRecord);
    record(part.length, () => part.forEach(float));
  }
  return view.buffer;
}

/** A depth surface the store holds already, drawn as ground. */
async function fromSurface(
  id: string,
  store: Store,
): Promise<ReliefData | null> {
  const [meta, values] = await Promise.all([
    store.get<SurfaceMeta>('surface-meta', RELIEF_SOURCE_SURFACE),
    store.get<Float32Array>('surface-values', RELIEF_SOURCE_SURFACE),
  ]);
  return meta && values?.length
    ? surfaceToRelief(meta, values, {
        id,
        name: `surfaceToRelief, ${meta.name}`,
        // The map the demo field is placed by, which the surfaces are drawn in.
        crs: UTM,
      })
    : null;
}

/**
 * The relief an id names ({@link reliefSourceId}): its record, and what answers for a window of
 * it. Null for any other id.
 */
export async function reliefFromSource(
  id: string,
  store: Store,
): Promise<ComputedRelief | null> {
  if (!id.startsWith(RELIEF_SOURCE_PREFIX)) return null;
  if (id === SHORE_RELIEF_ID) return fromShore(id);
  const [source, field, clipped] = id
    .slice(RELIEF_SOURCE_PREFIX.length)
    .split(':');
  if (source === 'function')
    return fromFunction(id, field as ReliefKind, !!clipped);

  const whole =
    source === 'grid'
      ? fromGrid(id)
      : source === 'irapbin'
        ? fromIrapbin(id)
        : await fromSurface(id, store);
  if (!whole) return null;
  // The outline in the relief's own map.
  const relief = clipped
    ? clipReliefToOutline(whole, clipOutlineIn(whole.meta.crs))
    : whole;
  return {
    meta: relief.meta,
    window: window => reliefWindow(relief, window),
  };
}
