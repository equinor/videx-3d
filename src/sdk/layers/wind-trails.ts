import {
  type Camera,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix3,
  Raycaster,
  Uniform,
  Vector2,
  Vector3,
} from 'three';
import type { Globe } from '../projection/globe';
import { randomFrom } from '../utils/random-from';

/** What {@link WindTrails.update} needs of a frame. */
export type WindTrailsView = {
  camera: Camera;
  /** seconds since the last */
  delta: number;
  /** the view's height, in pixels */
  height: number;
  globe: Globe;
  /** the world's directions into the frame fixed on the Earth (`earthFrame`) */
  toEarth: Matrix3;
};

// The clock the trails are born by starts over at this many seconds, so it stays exact in 32 bits.
const PERIOD = 4096;
// How far past the view's edges they start, as a share of it: what comes into view has some.
const MARGIN = 1.15;
// How many pixels each is tried at before it is left out: the view past the Earth has none, so there are
// more to a pixel where the Earth is small in it, and fewer where it fills it.
const TRIES = 2;
// They lie no higher over the sea than this share of the camera's height.
const NEAR_SHARE = 0.25;
// The most of them placed anew in one frame, as a share: the others fade out meanwhile.
const BORN_MOST = 0.125;
// The most a trail travels for each metre a second, radians a second: from far out, where the whole
// Earth is a few pixels, they would run round it.
const REACH_MOST = 0.0125;

const ray = new Raycaster();
const spot = new Vector2();
const ahead = new Vector3();
const point = new Vector3();
const across = new Vector3();
const direction = new Vector3();

/**
 * Where trails along the wind start: a ring of them, each at a random pixel of the view, on the
 * Earth there, living {@link life} seconds; a few of the oldest start anew each frame, more as the
 * view moves. So they are about as dense on screen from space as close by, and stay on the Earth where
 * they are as the camera moves. Their way along the wind is worked out on the GPU
 * (`wind-trail.glsl`, `geo-wind-vertex.glsl`).
 *
 * ⚠️ One camera at a time: they lie where the camera it was last updated for looks.
 */
export class WindTrails {
  readonly uniforms = {
    /** x the clock, y the seconds a step of a trail takes, z how many seconds of its way show */
    uTrailTime: new Uniform(new Vector3(0, 1, 1)),
    /** x the ring's oldest, y how many there are */
    uTrailRing: new Uniform(new Vector2(0, 1)),
    /** directions fixed on the Earth into the world */
    uTrailToWorld: new Uniform(new Matrix3()),
  };
  /** Where each starts (xyz, unit, fixed on the Earth), and when (w). */
  readonly starts: InstancedBufferAttribute;
  /**
   * How far each travels (x, radians a second for each m/s; 0: not drawn), how high it lies (y,
   * metres over the sea) and a number of its own (z, 0 to 1).
   */
  readonly looks: InstancedBufferAttribute;

  /** How long each lives, seconds. */
  life = 4;
  /** How far they travel on screen: pixels a second for each m/s of wind. */
  pace = 3;
  /** How many seconds of its way each trail shows. */
  trail = 2;
  /** How high over the sea they lie, metres; lower with the camera less than four times as high. */
  height = 12000;

  private readonly random: () => number;
  private head = 0;
  private now = 0;
  private due = 0;
  private placed = false;
  // What the camera looked at (fixed on the Earth; none: length 0), and a pixel's metres there.
  private readonly aim = new Vector3();
  private aimScale = 0;
  // Kept, so that uploading a part of the ring makes nothing.
  private readonly ranges = [0, 1, 2, 3].map(() => ({ start: 0, count: 0 }));

  constructor(
    readonly count = 6000,
    seed = 1,
  ) {
    this.random = randomFrom(seed);
    this.starts = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.looks = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.starts.setUsage(DynamicDrawUsage);
    this.looks.setUsage(DynamicDrawUsage);
    this.uniforms.uTrailRing.value.y = count;
  }

  /** All of them placed anew at the next {@link update}. */
  restart(): void {
    this.placed = false;
  }

  /** Set them for a frame, after the camera has moved. Whether there are any to draw. */
  update(view: WindTrailsView): boolean {
    const { camera, globe, toEarth } = view;
    camera.updateWorldMatrix(true, false);
    const altitude = globe.altitude(
      point.setFromMatrixPosition(camera.matrixWorld),
    );
    if (!(altitude > 1)) {
      this.placed = false;
      return false;
    }
    const height = Math.min(this.height, altitude * NEAR_SHARE);
    const delta = Math.min(view.delta, 0.1);
    this.now = (this.now + delta) % PERIOD;
    const { uTrailTime, uTrailRing, uTrailToWorld } = this.uniforms;
    uTrailToWorld.value.copy(toEarth).transpose();

    const moved = this.placed ? this.movedBy(view, height) : 1;
    this.due += this.count * (delta / this.life + moved);
    const all = moved >= 1;
    const born = all
      ? this.count
      : Math.min(Math.floor(this.due), Math.ceil(this.count * BORN_MOST));
    this.due = all ? 0 : Math.min(this.due - born, this.count);
    for (let i = 0; i < born; i++)
      this.start(
        (this.head + i) % this.count,
        view,
        height,
        // All at once, as if they had come one after the other; into a moving view, with some of
        // their way behind them.
        all
          ? this.life * (1 - (i + 1) / born)
          : moved > 0
            ? this.trail * this.random()
            : 0,
      );
    this.upload(this.starts, 0, born);
    this.upload(this.looks, 2, born);
    this.head = (this.head + born) % this.count;
    this.placed = true;

    // What it looks at now, for how far the view moves by the next frame.
    spot.set(0, 0);
    this.aimScale = this.hit(view, height);
    if (this.aimScale > 0) this.aim.copy(direction);

    uTrailTime.value.set(
      this.now,
      this.life / WIND_TRAIL_STEPS,
      Math.max(this.trail, 1e-3),
    );
    uTrailRing.value.x = this.head;
    return true;
  }

  // How much of the view is new since the last frame (0 to 1): how far what it looked at has moved
  // on screen, and how much nearer or farther it is.
  private movedBy(view: WindTrailsView, height: number): number {
    const { camera } = view;
    spot.set(0, 0);
    const scale = this.hit(view, height);
    // Looking past the Earth, before or now.
    if (scale <= 0 || this.aimScale <= 0) return scale > 0 ? 0.5 : 0;
    placeOn(view.globe, this.uniforms.uTrailToWorld.value, this.aim, height);
    ahead.copy(point).applyMatrix4(camera.matrixWorldInverse);
    if (ahead.z >= 0) return 1;
    ahead.applyMatrix4(camera.projectionMatrix);
    const moved =
      Math.hypot(ahead.x, ahead.y) / 2 +
      Math.abs(Math.log2(scale / this.aimScale));
    // Under a pixel's share, the rounding of a camera at rest.
    return moved < 1e-4 ? 0 : Math.min(moved, 1);
  }

  // The `index`-th placed anew at a random pixel of the view, `age` seconds ago.
  private start(
    index: number,
    view: WindTrailsView,
    height: number,
    age: number,
  ) {
    const { random } = this;
    const own = random();
    let scale = 0;
    for (let i = 0; i < TRIES && scale <= 0; i++) {
      spot.set((random() * 2 - 1) * MARGIN, (random() * 2 - 1) * MARGIN);
      scale = this.hit(view, height);
    }
    if (scale <= 0) {
      this.looks.setXYZ(index, 0, 0, 0);
      return;
    }
    this.starts.setXYZW(
      index,
      direction.x,
      direction.y,
      direction.z,
      (this.now - age + PERIOD) % PERIOD,
    );
    this.looks.setXYZ(
      index,
      Math.min((this.pace * scale) / view.globe.radius, REACH_MOST),
      height,
      own,
    );
  }

  // The place on the Earth, `height` over the sea, seen at `spot` of the view, into `direction` (unit,
  // fixed on the Earth). How many metres a pixel spans there, across the view; 0 past the Earth.
  private hit(
    { camera, height: pixels, globe, toEarth }: WindTrailsView,
    height: number,
  ): number {
    ray.setFromCamera(spot, camera);
    const { origin, direction: way } = ray.ray;
    const radius = globe.radius + height;
    let far: number;
    if (globe.enabled) {
      point.subVectors(origin, globe.centre);
      const toward = point.dot(way);
      const inside = toward * toward - point.lengthSq() + radius * radius;
      if (toward >= 0 || inside < 0) return 0;
      far = -toward - Math.sqrt(inside);
      if (far <= 0) return 0;
      direction.copy(point).addScaledVector(way, far).divideScalar(radius);
    } else {
      // Laid flat about the disc's centre, stereographically (Globe.geodetic).
      const down = -way.dot(globe.up);
      if (down < 1e-4) return 0;
      point.subVectors(origin, globe.discCentre);
      far = (point.dot(globe.up) - height) / down;
      if (far <= 0) return 0;
      across.copy(point).addScaledVector(way, far);
      across.addScaledVector(globe.up, -across.dot(globe.up));
      const bent = across.lengthSq() / (4 * globe.radius * globe.radius);
      direction
        .copy(across)
        .divideScalar(globe.radius)
        .addScaledVector(globe.up, 1 - bent)
        .normalize();
    }
    direction.applyMatrix3(toEarth);
    const projection = camera.projectionMatrix.elements;
    const span = 2 / (projection[5] * pixels);
    if (projection[15] !== 0) return span;
    ahead.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
    return -far * way.dot(ahead) * span;
  }

  // Send the `born` last placed, from the ring's oldest on: a part of it, or two over its end.
  private upload(
    attribute: InstancedBufferAttribute,
    at: number,
    born: number,
  ) {
    if (born === 0) return;
    const { itemSize } = attribute;
    const first = this.ranges[at];
    first.start = this.head * itemSize;
    first.count = Math.min(born, this.count - this.head) * itemSize;
    attribute.updateRanges.length = 0;
    attribute.updateRanges.push(first);
    if (this.head + born > this.count) {
      const rest = this.ranges[at + 1];
      rest.start = 0;
      rest.count = (this.head + born - this.count) * itemSize;
      attribute.updateRanges.push(rest);
    }
    attribute.needsUpdate = true;
  }
}

/** The steps a trail's life is followed in: `WIND_TRAIL_STEPS` of wind-trail.glsl. */
export const WIND_TRAIL_STEPS = 10;

// The point `height` over the sea in the direction `d` (fixed on the Earth), into `point`: the twin of
// geo-wind-vertex.glsl's `trailPlace`.
function placeOn(globe: Globe, toWorld: Matrix3, d: Vector3, height: number) {
  across.copy(d).applyMatrix3(toWorld);
  if (globe.enabled)
    return point
      .copy(globe.centre)
      .addScaledVector(across, globe.radius + height);
  const up = across.dot(globe.up);
  return point
    .copy(globe.discCentre)
    .addScaledVector(
      across.addScaledVector(globe.up, -up),
      (2 * globe.radius) / Math.max(1 + up, 1e-3),
    )
    .addScaledVector(globe.up, height);
}
