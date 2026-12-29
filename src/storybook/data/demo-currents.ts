import type { GeoFlowGrid } from '../../sdk/layers/flow-field';

// Where the made-up current lies: an oval of the northern North Sea, off its coasts, about an island
// that is not there either.
const CENTRE = { longitude: 2.2, latitude: 58.8 };
const HALF = { longitude: 3, latitude: 3.2 };
const ISLAND = { longitude: 3.4, latitude: 57.6, radius: 0.28 };
const CELL = 0.1;

/**
 * A made-up ocean current, for the stories: ⚠️ no measurement and no model. The water goes round an
 * oval of the northern North Sea, faster toward its rim, with eddies on the way, up to some 0.8 m/s;
 * none outside it, nor in a small hole.
 */
export function demoCurrents(): GeoFlowGrid {
  const west = CENTRE.longitude - 3.5;
  const north = CENTRE.latitude + 3.6;
  const nx = 71;
  const ny = 73;
  const eastward = new Float32Array(nx * ny).fill(Number.NaN);
  const northward = new Float32Array(nx * ny).fill(Number.NaN);
  // What the water goes along, lower on its left: no water comes from nowhere.
  const stream = (x: number, y: number) =>
    0.42 * (x * x + y * y) ** 1.4 +
    0.05 * Math.sin(5.2 * x + 1) * Math.cos(4.4 * y) +
    0.03 * Math.sin(9 * y - 4 * x);
  const h = 1e-3;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const longitude = west + i * CELL;
      const latitude = north - j * CELL;
      const x = (longitude - CENTRE.longitude) / HALF.longitude;
      const y = (latitude - CENTRE.latitude) / HALF.latitude;
      const toIsland = Math.hypot(
        (longitude - ISLAND.longitude) * Math.cos((latitude * Math.PI) / 180),
        latitude - ISLAND.latitude,
      );
      if (x * x + y * y > 1 || toIsland < ISLAND.radius) continue;
      const at = j * nx + i;
      eastward[at] = (-0.5 * (stream(x, y + h) - stream(x, y - h))) / (2 * h);
      northward[at] = (0.5 * (stream(x + h, y) - stream(x - h, y))) / (2 * h);
    }
  return { west, north, cell: CELL, nx, ny, eastward, northward };
}
