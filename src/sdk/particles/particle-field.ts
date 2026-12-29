import {
  type BufferGeometry,
  type Camera,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  type IUniform,
  Matrix3,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  Uniform,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { Globe } from '../projection/globe';
import { cameraPixelSize } from '../utils/camera';

/**
 * How many of a {@link ParticleField}'s particles show by how deep they are, in metres. There are
 * none above the `top`.
 *
 * @group Particles
 */
export type ParticleDensity = {
  /** The height of the top over the sea, negative under it. Default 0. */
  top?: number;
  /** How far under the top they fade in. Default 100. */
  fade?: number;
  /** The share of them shown from the top down to `from`, 0 to 1. Default 0.15. */
  sparse?: number;
  /** From this depth under the top on they grow denser. Default 5000. */
  from?: number;
  /** From this depth under the top on, all of them show. Default 25000. */
  to?: number;
};

/** What {@link ParticleDensity} leaves out. */
export const PARTICLE_DENSITY_DEFAULTS: Readonly<Required<ParticleDensity>> = {
  top: 0,
  fade: 100,
  sparse: 0.15,
  from: 5000,
  to: 25000,
};

/**
 * The view a {@link ParticleField} is set for ({@link ParticleField.update}).
 *
 * @group Particles
 */
export type ParticleView = {
  /** The camera they are drawn about. */
  camera: Camera;
  /** Seconds since the last update. */
  delta: number;
  /** The view's height, in pixels. */
  height: number;
  /** How far off the camera looks, in metres: what they are sized by. */
  distance: number;
  /** The Earth: they rise away from its centre. Null for a flat scene, where up is +Y. */
  globe: Globe | null;
};

/** The uniforms of `particles.glsl`. */
export type ParticleUniforms = {
  uParticleOrigin: IUniform<Vector3>;
  uParticleBasis: IUniform<Matrix3>;
  uParticleBoxes: IUniform<Vector4[]>;
  uParticleShares: IUniform<Vector4>;
  uParticleFlow: IUniform<Vector4>;
  uParticleState: IUniform<Vector4>;
  uParticleSize: IUniform<Vector4>;
  uParticleDepth: IUniform<Vector4>;
  uParticleDenser: IUniform<Vector2>;
};

// The boxes about the camera, one inside the other, each twice the size of the next.
const BOXES = 3;
// The rise starts over here (in boxes): each particle's own speed is so many eighths of it.
const RISE_PERIOD = 8;
// A particle is as large as asked for at this share of its box: about where the camera looks.
const SIZED_AT = 1 / 3;
// The nearest the camera is taken to look, in metres.
const LEAST_DISTANCE = 10;
// The farthest, as a share of the way to the Earth's centre: the boxes stay clear of it.
const MOST_OF_RADIUS = 0.1;
// Seconds the boxes take to follow a jump in how far the camera looks (to 1 / e).
const FOLLOW = 0.2;
// Seconds a flicker lasts, the slowest.
const FLICKER_PERIOD = 10;

const UP = new Vector3(0, 1, 0);
const at = new Vector3();
const up = new Vector3();
const was = new Vector3();
const before = new Vector3();
const after = new Vector3();
const cameraTurn = new Quaternion();
const turn = new Quaternion();
const matrix = new Matrix4();

const wrap = (value: number, period: number) =>
  value - period * Math.floor(value / period);
const ease = (t: number) => t * t * (3 - 2 * t);

// A deterministic stream of numbers in [0, 1) (mulberry32).
function randomFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The share of the particles shown `depth` metres under the top, but for their fading in there:
 * `particleDensity` of `particles.glsl`.
 */
export function particleDensityAt(
  depth: number,
  {
    sparse,
    from,
    to,
  }: Pick<Required<ParticleDensity>, 'sparse' | 'from' | 'to'>,
): number {
  const t = Math.min(
    Math.max((depth - from) / Math.max(to - from, 1e-3), 0),
    1,
  );
  return sparse + (1 - sparse) * ease(t);
}

/**
 * A field of particles about the camera, wherever it goes: they rise slowly away from the Earth's
 * centre (or fall), stray a little from side to side as if the medium they are in moved, and fade
 * out with distance. Dust in the subsurface, by default; `extent` makes it rain or snow.
 *
 * Nothing is simulated: the vertex shader (`particles.glsl`) works out where each particle is
 * from a number of its own and the time. What the CPU does in a frame is {@link update}: a few
 * uniforms, no matter how many particles there are.
 *
 * They fill boxes about the camera. A box stands still in the world as the camera moves through
 * it, and wraps around. By default there are three, one inside the other, sized by how far off
 * the camera looks: zooming, the smallest fades out as a larger one fades in, so there is dust to
 * see at any scale, always about as large on screen. Positions are worked out about the camera, so
 * they are exact anywhere on the Earth.
 *
 * The `Particles` component draws one. To draw it with a material of your own, see
 * {@link applyParticles}.
 *
 * ⚠️ One camera at a time: it follows the camera it was last updated for. Another one sees the
 * same particles, about the first.
 *
 * @group Particles
 */
export class ParticleField {
  /** What a material reads the field by; bound by reference, kept up to date by {@link update}. */
  readonly uniforms: ParticleUniforms = {
    uParticleOrigin: new Uniform(new Vector3()),
    uParticleBasis: new Uniform(new Matrix3()),
    uParticleBoxes: new Uniform(
      Array.from({ length: BOXES }, () => new Vector4(0, 0, 0, 1)),
    ),
    uParticleShares: new Uniform(new Vector4(0, 0, 0, BOXES)),
    uParticleFlow: new Uniform(new Vector4()),
    uParticleState: new Uniform(new Vector4(0, 1, 0, 0)),
    uParticleSize: new Uniform(new Vector4(0, 1, 0, 1)),
    uParticleDepth: new Uniform(new Vector4(0, 1, 1, 0)),
    uParticleDenser: new Uniform(new Vector2(0, 1)),
  };

  /** How many particles there are, in all boxes together: a whole number of boxes' worth. */
  readonly count: number;

  /**
   * How large they are: pixels across, at the distance the camera looks at; with an
   * {@link extent}, metres. Each is 0.6 to 1.5 times that. Default 2.5.
   */
  size = 2.5;
  /** The least they are drawn across, in pixels: smaller ones grow fainter instead. Default 1.5. */
  minPixels = 1.5;
  /** The most they are drawn across, in pixels. Default 16. */
  maxPixels = 16;
  /**
   * How fast they rise: the share of the distance the camera looks at each second; with an
   * {@link extent}, metres a second. Negative, they fall. Each has 0.6 to 1.4 times that.
   * Default 0.01.
   */
  speed = 0.01;
  /** How far they stray sideways for each metre they rise: 0, straight up. Default 0.3. */
  disturbance = 0.3;
  /** How much their opacity comes and goes, as if they tumbled: 0 (steady) to 1. Default 0.3. */
  flicker = 0.3;
  /**
   * The edge, in metres, of one box about the camera, in place of the three sized by how far the
   * camera looks: for particles of a real size, such as rain. They are seen as far as half of it.
   * Default null: three.
   */
  extent: number | null = null;
  /** How many show by depth. Null: all of them, everywhere. Default null. */
  density: Required<ParticleDensity> | null = null;
  /** How much the whole field shows, 0 to 1. Default 1. */
  presence = 1;

  private readonly seeds: InstancedBufferAttribute;
  // The field's axes in the world, and where the camera is along them (metres; 64-bit).
  private readonly basis = new Quaternion();
  private x = 0;
  private y = 0;
  private z = 0;
  // The last update's camera, in the world, and the globe it was on.
  private readonly eye = new Vector3();
  private readonly eyeTurn = new Quaternion();
  private radius = 0;
  private globe: Globe | null = null;
  private globeVersion = -1;
  private placed = false;
  // log2 of how large the boxes are, following how far the camera looks.
  private scale = 0;
  // How far they have risen, in boxes; the disturbance's turn, and the flicker's.
  private rise = 0;
  private turn = 0;
  private flickerTurn = 0;

  /**
   * @param count how many particles, in all. Default 24000.
   * @param seed the same seed gives the same particles. Default 1.
   */
  constructor(count = 24000, seed = 1) {
    const each = Math.max(Math.ceil(count / BOXES), 1);
    this.count = each * BOXES;
    const random = randomFrom(seed);
    const seeds = new Float32Array(this.count * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = random();
    this.seeds = new InstancedBufferAttribute(seeds, 4);
  }

  /**
   * The geometry that draws the field: `shape`, a unit across about its origin, once for each
   * particle. Set its `instanceCount` to what {@link update} returns. Dispose of it when done.
   *
   * @param shape default a square, for a material that turns it to the camera.
   */
  createGeometry(shape?: BufferGeometry): InstancedBufferGeometry {
    const source = shape ?? new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(source.index);
    for (const [name, attribute] of Object.entries(source.attributes))
      geometry.setAttribute(name, attribute);
    geometry.setAttribute('particleSeed', this.seeds);
    geometry.instanceCount = 0;
    return geometry;
  }

  /**
   * Set the field for a frame, after the camera has moved. Allocates nothing.
   *
   * @returns how many instances to draw (`instanceCount`): 0 where none would show
   */
  update({ camera, delta, height, distance, globe }: ParticleView): number {
    this.follow(camera, globe);
    const boxes = this.extent === null ? BOXES : 1;
    const each = this.count / boxes;
    const largest = this.setBoxes(camera, delta, height, distance);
    this.flow(delta);
    const u = this.uniforms;
    u.uParticleShares.value.w = boxes;
    u.uParticleState.value.y = each;
    if (this.presence <= 0) return 0;

    const density = this.density;
    const depthOf = u.uParticleDepth.value;
    const altitude = globe ? globe.altitude(at) : at.y;
    if (!density) {
      depthOf.set(-altitude, 1, 1, 0);
      return this.count;
    }
    const depth = density.top - altitude;
    depthOf.set(depth, Math.max(density.fade, 1e-3), density.sparse, 1);
    u.uParticleDenser.value.set(
      density.from,
      Math.max(density.to, density.from + 1e-3),
    );
    // The deepest of them, where they are densest: those later in the order show nowhere.
    const deepest = depth + largest / 2;
    if (deepest <= 0) return 0;
    const shown = Math.min(Math.max(particleDensityAt(deepest, density), 0), 1);
    return Math.ceil(each * shown) * boxes;
  }

  // Turn the field's axes to the up at the camera, and move the camera through its boxes.
  private follow(camera: Camera, globe: Globe | null) {
    camera.updateWorldMatrix(true, false);
    at.setFromMatrixPosition(camera.matrixWorld);
    cameraTurn.setFromRotationMatrix(camera.matrixWorld);
    // Away from the centre, the flat disc's few hundredths of a degree left out: it would jump
    // at the disc's edge.
    const round = globe !== null && globe.enabled;
    let radius = 0;
    if (round) {
      radius = at.distanceTo(globe.centre);
      if (radius > 1) up.subVectors(at, globe.centre).divideScalar(radius);
      else up.copy(UP).applyQuaternion(this.basis);
    } else up.copy(globe ? globe.up : UP);

    const version = globe ? globe.version : -1;
    const moved = this.globe !== globe || this.globeVersion !== version;
    if (!this.placed) this.basis.setFromUnitVectors(UP, up);
    else if (moved) {
      // The scene's coordinates may be others now (a World's new frame, the camera carried into
      // it): the field stays as the camera sees it.
      this.basis.premultiply(this.eyeTurn.invert()).premultiply(cameraTurn);
    }
    was.copy(UP).applyQuaternion(this.basis);
    turn.copy(this.basis).invert();
    before.subVectors(at, this.eye).applyQuaternion(turn);
    this.basis.premultiply(turn.setFromUnitVectors(was, up)).normalize();
    if (this.placed && !moved) {
      turn.copy(this.basis).invert();
      after.subVectors(at, this.eye).applyQuaternion(turn);
      // Along the ground, halfway between the two ups; its height as it is, not a chord's.
      this.x += (before.x + after.x) / 2;
      this.z += (before.z + after.z) / 2;
      this.y += round ? radius - this.radius : before.y;
    }
    this.eye.copy(at);
    this.eyeTurn.copy(cameraTurn);
    this.radius = radius;
    this.globe = globe;
    this.globeVersion = version;

    const u = this.uniforms;
    u.uParticleOrigin.value.copy(at);
    u.uParticleBasis.value.setFromMatrix4(
      matrix.makeRotationFromQuaternion(this.basis),
    );
    u.uParticleState.value.z = round ? 1 / Math.max(radius, 1) : 0;
  }

  // The boxes' sizes and how much of each shows, and the camera's place in each. Returns the
  // largest one's edge.
  private setBoxes(
    camera: Camera,
    delta: number,
    height: number,
    distance: number,
  ): number {
    const u = this.uniforms;
    const size = u.uParticleSize.value;
    size.set(0, height, this.minPixels, this.maxPixels);
    const extent = this.extent;
    if (extent !== null) {
      this.setBox(0, extent, this.presence);
      size.x = this.size / extent;
      this.placed = true;
      return extent;
    }

    let looks = Math.max(distance, LEAST_DISTANCE);
    if (this.radius > 0)
      looks = Math.min(looks, Math.max(this.radius * MOST_OF_RADIUS, 1));
    // Four times as large as the camera looks far: they are seen to twice that distance.
    const scale = Math.log2(4 * looks);
    if (this.placed)
      this.scale += (scale - this.scale) * (1 - Math.exp(-delta / FOLLOW));
    else this.scale = scale;
    this.placed = true;
    const middle = Math.floor(this.scale);
    const past = ease(this.scale - middle);
    for (let i = -1; i <= 1; i++) {
      const share = i < 0 ? 1 - past : i > 0 ? past : 1;
      // A box keeps its particles for as long as it shows.
      this.setBox(
        wrap(middle + i, BOXES),
        2 ** (middle + i),
        share * this.presence,
      );
    }
    const edge = 2 ** middle;
    size.x =
      (this.size * cameraPixelSize(camera, height, edge * SIZED_AT)) / edge;
    return 2 * edge;
  }

  private setBox(box: number, edge: number, share: number) {
    const u = this.uniforms;
    u.uParticleBoxes.value[box].set(
      wrap(this.x / edge, 1),
      wrap(this.y / edge, 1),
      wrap(this.z / edge, 1),
      edge,
    );
    u.uParticleShares.value.setComponent(box, share);
  }

  // Time: kept within a turn, so it stays exact however long it runs.
  private flow(delta: number) {
    // Boxes a second.
    const speed =
      this.extent === null ? this.speed * SIZED_AT : this.speed / this.extent;
    this.rise = wrap(this.rise + speed * delta, RISE_PERIOD);
    this.turn = wrap(this.turn + 0.5 * Math.abs(speed) * delta, 1);
    this.flickerTurn = wrap(this.flickerTurn + delta / FLICKER_PERIOD, 1);
    const u = this.uniforms;
    u.uParticleFlow.value.set(
      this.rise,
      this.turn,
      this.disturbance,
      this.flicker,
    );
    u.uParticleState.value.x = this.flickerTurn;
  }
}
