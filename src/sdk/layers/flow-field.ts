import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  HalfFloatType,
  type IUniform,
  LinearFilter,
  RepeatWrapping,
  RGBAFormat,
  Uniform,
  Vector4,
} from 'three';
import type { GeoGrid } from './geo-value-tiles';

/**
 * @internal
 * A flow over the Earth as `flow-trail.glsl`'s `flowAt` reads it: a wind, a current.
 */
export type FlowField = {
  /** what it is read by, bound by reference */
  readonly uniforms: Readonly<Record<string, IUniform>>;
  /** which of the ways to read one it is */
  readonly defines: Readonly<Record<string, string>>;
  /** Whether there is any at a place (WGS84, degrees). Left out: everywhere. */
  covers?(latitude: number, longitude: number): boolean;
};

/**
 * A flow on a regular grid of longitude and latitude — an ocean current, a drift of ice, a
 * forecast's wind — laid out as a {@link GeoGrid}, with two values at each node: how fast it runs
 * toward the east and toward the north, NaN (either) where there is none. Between the nodes it is
 * bilinear; at its edges and next to a node with none, it fades.
 *
 * @group Layers
 */
export type GeoFlowGrid = Omit<GeoGrid, 'values'> & {
  /** `nx` × `ny` speeds toward the east, row-major from the north; negative, toward the west */
  eastward: ArrayLike<number>;
  /** as many toward the north; negative, toward the south */
  northward: ArrayLike<number>;
};

/** @internal A {@link GeoFlowGrid} as a texture, for `flow-trail.glsl` with FLOW_GRID. */
export class FlowGrid implements FlowField {
  readonly uniforms: {
    /** the flow, toward the east and north, times its weight (xy), and the weight (z) */
    uFlowGrid: Uniform<DataTexture>;
    /** the first node's longitude and latitude, and the degrees between nodes both ways */
    uFlowGridPlace: Uniform<Vector4>;
    /** 1 where it goes all round the Earth */
    uFlowGridRound: Uniform<number>;
  };
  readonly defines = { FLOW_GRID: '' };
  /** The greatest speed in it. */
  readonly greatest: number;
  private readonly weights: Uint8Array;
  private readonly nx: number;
  private readonly round: boolean;

  constructor(private readonly grid: GeoFlowGrid) {
    const { west, north, nx, ny, cell } = grid;
    const [across, down] = typeof cell === 'number' ? [cell, cell] : cell;
    // Round the Earth, each longitude once: a last column on the first left out.
    this.round = nx * across >= 360 - 1e-3 * across;
    this.nx = this.round ? Math.min(Math.round(360 / across), nx) : nx;
    const texels = new Uint16Array(this.nx * ny * 4);
    this.weights = new Uint8Array(this.nx * ny);
    const one = DataUtils.toHalfFloat(1);
    let greatest = 0;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < this.nx; i++) {
        const u = grid.eastward[j * nx + i];
        const v = grid.northward[j * nx + i];
        if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
        const at = j * this.nx + i;
        this.weights[at] = 1;
        texels[4 * at] = DataUtils.toHalfFloat(u);
        texels[4 * at + 1] = DataUtils.toHalfFloat(v);
        texels[4 * at + 2] = one;
        greatest = Math.max(greatest, Math.hypot(u, v));
      }
    this.greatest = greatest;
    const texture = new DataTexture(
      texels,
      this.nx,
      ny,
      RGBAFormat,
      HalfFloatType,
    );
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.wrapS = this.round ? RepeatWrapping : ClampToEdgeWrapping;
    texture.needsUpdate = true;
    this.uniforms = {
      uFlowGrid: new Uniform(texture),
      uFlowGridPlace: new Uniform(new Vector4(west, north, across, down)),
      uFlowGridRound: new Uniform(this.round ? 1 : 0),
    };
  }

  /** Whether at least half of what a place's flow is made of is there. */
  covers(latitude: number, longitude: number): boolean {
    const { x: west, y: north, z, w } = this.uniforms.uFlowGridPlace.value;
    const { ny } = this.grid;
    const { nx, round } = this;
    // From the grid's middle, so its seam lies across the Earth from it.
    const middle = (nx - 1) / 2;
    const away = longitude - (west + middle * z);
    const x = (away - 360 * Math.floor(away / 360 + 0.5)) / z + middle;
    const y = (north - latitude) / w;
    if (y < 0 || y > ny - 1 || (!round && (x < 0 || x > nx - 1))) return false;
    const i = Math.floor(x);
    const j = Math.min(Math.floor(y), ny - 1);
    const fx = x - i;
    const fy = y - j;
    const west_ = ((i % nx) + nx) % nx;
    const east_ = round ? (west_ + 1) % nx : Math.min(west_ + 1, nx - 1);
    const below = Math.min(j + 1, ny - 1);
    const { weights } = this;
    return (
      (1 - fy) *
        ((1 - fx) * weights[j * nx + west_] + fx * weights[j * nx + east_]) +
        fy *
          ((1 - fx) * weights[below * nx + west_] +
            fx * weights[below * nx + east_]) >=
      0.5
    );
  }

  dispose(): void {
    this.uniforms.uFlowGrid.value.dispose();
  }
}
