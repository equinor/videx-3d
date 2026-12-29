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
import type { FlowField } from './flow-field';

/** What {@link FlowTrails.update} needs of a frame. */
export type FlowTrailsView = {
  camera: Camera;
  /** seconds since the last */
  delta: number;
  /** the view's height, in pixels */
  height: number;
  globe: Globe;
  /** the world's directions into the frame fixed on the Earth (`earthFrame`) */
  toEarth: Matrix3;
  /** the flow they run along: they start only where there is any */
  flow?: FlowField;
};

// The clock the trails are born by starts over at this many seconds, so it stays exact in 32 bits.
const PERIOD = 4096;
// How far past the view's edges they start, as a share of it: what comes into view has some.
const MARGIN = 1.15;
// How many pixels each is tried at before it is left out: the view past the Earth has none, so there are
// more to a pixel where the Earth is small in it, and fewer where it fills it.
const TRIES = 2;
// And along a flow that is not everywhere.
const TRIES_COVERED = 6;
// Lowered by the camera, they lie no higher over the sea than this share of its height.
const NEAR_SHARE = 0.25;
// How near the camera they fade out as it comes to them, of how far off they started.
const NEAR_FADE = 0.15;
// The most of them placed anew in one frame, as a share: the others fade out meanwhile.
const BORN_MOST = 0.125;
// How far a trail travels on screen where the flow runs at the top speed (`top`), pixels a second.
const PACE = 75;
// And the most on the Earth, radians a second: from far out, where the whole Earth is a few pixels,
// they would run round it.
const REACH_MOST = 0.3125;

// How far the camera goes, metres and its height besides, before their places are from where it is then.
const ANCHOR_HELD = 1000;

// Where on the view it is judged how much of it is new: its middle, and half way to its corners, some of
// which see the trails from among them too, where the middle looks level past them all.
const LOOKS = [
  [0, 0],
  [-0.5, -0.5],
  [0.5, -0.5],
  [-0.5, 0.5],
  [0.5, 0.5],
] as const;
// How much of it new is a cut to another view: all of them placed anew.
const CUT = 0.8;

const ray = new Raycaster();
const spot = new Vector2();
const ahead = new Vector3();
const point = new Vector3();
const across = new Vector3();
const direction = new Vector3();
const landed = new Vector3();
const place = { latitude: 0, longitude: 0 };

/**
 * Where trails along a flow, a wind or a current, start: a ring of them, each at a random pixel of the view, on the
 * Earth there, living {@link life} seconds; a few of the oldest start anew each frame, more as the
 * view moves. So they are about as dense on screen from space as close by, and stay on the Earth where
 * they are as the camera moves. Their way along the flow is worked out on the GPU
 * (`flow-trail.glsl`, `geo-flow-vertex.glsl`).
 *
 * ⚠️ One camera at a time: they lie where the camera it was last updated for looks.
 */
export class FlowTrails {
  readonly uniforms = {
    /** x the clock, y the seconds a step of a trail takes, z how many seconds of its way show */
    uTrailTime: new Uniform(new Vector3(0, 1, 1)),
    /**
     * how near the camera they are gone, metres, for how far each travels (`looks`' x); 0: they are
     * drawn however near
     */
    uTrailNear: new Uniform(0),
    /** x the ring's oldest, y how many there are */
    uTrailRing: new Uniform(new Vector2(0, 1)),
    /** what {@link places} are from, the anchor, from the camera */
    uTrailAnchor: new Uniform(new Vector3()),
    /** directions fixed on the Earth into the world */
    uTrailToWorld: new Uniform(new Matrix3()),
  };
  /** Where each starts (xyz, unit, fixed on the Earth), and when (w). */
  readonly starts: InstancedBufferAttribute;
  /**
   * That place in the world, at the height they lie, from {@link anchor}: far from the world's origin a
   * 32-bit float steps by half a metre, and close by they stood in clusters.
   */
  readonly places: InstancedBufferAttribute;
  /** Where the camera was as they were last placed from it. */
  readonly anchor = new Vector3();
  /**
   * How far each travels (x, radians a second for each unit of speed; 0: not drawn), how high it lies (y,
   * metres over the sea) and a number of its own (z, 0 to 1).
   */
  readonly looks: InstancedBufferAttribute;

  /** How long each lives, seconds. */
  life = 4;
  /** The speed that runs at full pace, 75 pixels a second on screen, slower ones as much slower. */
  top = 25;
  /** How many times faster than that they run. */
  speed = 1;
  /** How many seconds of its way each trail shows. */
  trail = 2;
  /** Between which heights over the sea they lie, metres, each at one of its own; negative, under it. */
  low = 0;
  high = 0;
  /**
   * Whether they come down with the camera, to a quarter of its height where that is lower: seen from
   * above from anywhere over the sea, at no height of their own. Else they lie where they are, seen
   * from above, from below or from among them.
   */
  lowers = false;

  // The places in the world, in 64 bits.
  private readonly landed: Float64Array;
  private readonly random: () => number;
  private head = 0;
  private now = 0;
  private due = 0;
  private placed = false;
  // What the camera saw at each of LOOKS, in the world, and a pixel's metres there (0: nothing).
  private readonly aims = LOOKS.map(() => new Vector3());
  private readonly aimScales = new Float64Array(LOOKS.length);
  // Kept, so that uploading a part of the ring makes nothing.
  private readonly ranges = [0, 1, 2, 3, 4, 5].map(() => ({
    start: 0,
    count: 0,
  }));

  constructor(
    readonly count = 6000,
    seed = 1,
  ) {
    this.random = randomFrom(seed);
    this.landed = new Float64Array(count * 3);
    this.starts = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.places = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.looks = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.starts.setUsage(DynamicDrawUsage);
    this.places.setUsage(DynamicDrawUsage);
    this.looks.setUsage(DynamicDrawUsage);
    this.uniforms.uTrailRing.value.y = count;
  }

  /** All of them placed anew at the next {@link update}: for another flow, or another globe. */
  restart(): void {
    this.placed = false;
  }

  /** Set them for a frame, after the camera has moved. Whether there are any to draw. */
  update(view: FlowTrailsView): boolean {
    const { camera, globe, toEarth } = view;
    camera.updateWorldMatrix(true, false);
    const altitude = globe.altitude(
      point.setFromMatrixPosition(camera.matrixWorld),
    );
    if (this.lowers && !(altitude > 1)) {
      this.placed = false;
      return false;
    }
    const most = this.lowers ? altitude * NEAR_SHARE : Infinity;
    const low = Math.min(this.low, most);
    const high = Math.max(Math.min(this.high, most), low);
    const delta = Math.min(view.delta, 0.1);
    this.now = (this.now + delta) % PERIOD;
    const { uTrailTime, uTrailRing, uTrailToWorld, uTrailAnchor, uTrailNear } =
      this.uniforms;
    uTrailToWorld.value.copy(toEarth).transpose();

    ahead.setFromMatrixPosition(camera.matrixWorld);
    const away = ahead.distanceTo(this.anchor);
    const seen = this.look(view, low, high);
    const moved = this.placed ? seen : 1;
    this.due += this.count * (delta / this.life + moved);
    const all = moved > CUT;
    const born = all
      ? this.count
      : Math.min(Math.floor(this.due), Math.ceil(this.count * BORN_MOST));
    this.due = all ? 0 : Math.min(this.due - born, this.count);
    for (let i = 0; i < born; i++)
      this.start(
        (this.head + i) % this.count,
        view,
        low,
        high,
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
    if (away > ANCHOR_HELD + Math.abs(altitude)) {
      this.anchor.setFromMatrixPosition(camera.matrixWorld);
      for (let i = 0; i < this.count; i++) this.place(i);
      this.places.updateRanges.length = 0;
      this.places.needsUpdate = true;
    } else this.upload(this.places, 4, born);
    uTrailAnchor.value
      .copy(this.anchor)
      .sub(ahead.setFromMatrixPosition(camera.matrixWorld));
    this.head = (this.head + born) % this.count;
    this.placed = true;

    uTrailTime.value.set(
      this.now,
      this.life / FLOW_TRAIL_STEPS,
      Math.max(this.trail, 1e-3),
    );
    uTrailRing.value.x = this.head;
    // Back from how far each travels to how far off it started (`start`, `hit`).
    const projection = camera.projectionMatrix.elements;
    uTrailNear.value =
      this.lowers || projection[15] !== 0
        ? 0
        : (NEAR_FADE * globe.radius * this.top * projection[5] * view.height) /
          (2 * PACE * Math.max(this.speed, 1e-9));
    return true;
  }

  // How much of the view is new since the last frame (0 to 1), over what it shows of them at LOOKS: how
  // far what it saw there has moved on screen, and how much nearer or farther it is. What it sees now
  // is kept for the next.
  private look(view: FlowTrailsView, low: number, high: number): number {
    const { camera } = view;
    let sum = 0;
    let seen = 0;
    for (let i = 0; i < LOOKS.length; i++) {
      const [x, y] = LOOKS[i];
      spot.set(x, y);
      const scale = this.hit(view, low) || this.hit(view, high);
      const was = this.aimScales[i];
      const aim = this.aims[i];
      this.aimScales[i] = scale;
      if (scale > 0) {
        seen++;
        let moved = 1;
        if (was > 0) {
          ahead.copy(aim).applyMatrix4(camera.matrixWorldInverse);
          if (ahead.z < 0) {
            ahead.applyMatrix4(camera.projectionMatrix);
            moved = Math.min(
              Math.hypot(ahead.x - x, ahead.y - y) / 2 +
                Math.abs(Math.log2(scale / was)),
              1,
            );
          }
        }
        // Under a pixel's share, the rounding of a camera at rest.
        if (moved >= 1e-4) sum += moved;
        aim.copy(landed);
      }
    }
    return seen > 0 ? sum / seen : 0;
  }

  // The `index`-th placed anew at a random pixel of the view, `age` seconds ago.
  private start(
    index: number,
    view: FlowTrailsView,
    low: number,
    high: number,
    age: number,
  ) {
    const { random } = this;
    const own = random();
    const height = low + (high - low) * random();
    let scale = 0;
    const { flow, globe } = view;
    const tries = flow?.covers ? TRIES_COVERED : TRIES;
    for (let i = 0; i < tries && scale <= 0; i++) {
      spot.set((random() * 2 - 1) * MARGIN, (random() * 2 - 1) * MARGIN);
      scale = this.hit(view, height);
      if (scale <= 0 || !flow?.covers) continue;
      globe.geographic(landed, place);
      if (!flow.covers(place.latitude, place.longitude)) scale = 0;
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
    landed.toArray(this.landed, 3 * index);
    this.place(index);
    this.looks.setXYZ(
      index,
      Math.min((PACE * this.speed * scale) / globe.radius, REACH_MOST) /
        Math.max(this.top, 1e-9),
      height,
      own,
    );
  }

  // The `index`-th's place from the anchor.
  private place(index: number) {
    const { landed: all, anchor } = this;
    const at = 3 * index;
    this.places.setXYZ(
      index,
      all[at] - anchor.x,
      all[at + 1] - anchor.y,
      all[at + 2] - anchor.z,
    );
  }

  // The place `height` over the sea seen at `spot` of the view, from above or below: in the world into
  // `landed`, and its direction (unit, fixed on the Earth) into `direction`. How many metres a pixel
  // spans there, across the view; 0 past the Earth.
  private hit(
    { camera, height: pixels, globe, toEarth }: FlowTrailsView,
    height: number,
  ): number {
    ray.setFromCamera(spot, camera);
    const { origin, direction: way } = ray.ray;
    const { up, discRadius } = globe;
    let far = 0;
    // The level plane, from above or below: over the disc, and everywhere with the globe off.
    const down = -way.dot(up);
    if ((discRadius > 0 || !globe.enabled) && Math.abs(down) > 1e-4) {
      point.subVectors(origin, globe.discCentre);
      far = Math.max((point.dot(up) - height) / down, 0);
      across.copy(point).addScaledVector(way, far);
      across.addScaledVector(up, -across.dot(up));
      if (globe.enabled && across.lengthSq() > discRadius * discRadius) far = 0;
    }
    if (far > 0 && !globe.enabled) {
      // Laid flat about the disc's centre, stereographically (Globe.geodetic).
      const bent = across.lengthSq() / (4 * globe.radius * globe.radius);
      direction
        .copy(across)
        .divideScalar(globe.radius)
        .addScaledVector(up, 1 - bent)
        .normalize();
    } else if (globe.enabled) {
      if (far <= 0) {
        const radius = globe.radius + height;
        point.subVectors(origin, globe.centre);
        const toward = point.dot(way);
        const square = point.lengthSq();
        const inside = toward * toward - square + radius * radius;
        if (square > radius * radius) {
          if (toward >= 0 || inside < 0) return 0;
          far = -toward - Math.sqrt(inside);
        } else {
          // From below: up to it, unless the Earth is in the way.
          const ground =
            globe.radius +
            Math.min(0, height, Math.sqrt(square) - globe.radius);
          if (toward < 0 && square - toward * toward < ground * ground - 1)
            return 0;
          far = -toward + Math.sqrt(inside);
        }
      }
      direction
        .copy(origin)
        .addScaledVector(way, far)
        .sub(globe.centre)
        .normalize();
    }
    if (far <= 0) return 0;
    landed.copy(origin).addScaledVector(way, far);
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

/** The steps a trail's life is followed in: `FLOW_TRAIL_STEPS` of flow-trail.glsl. */
export const FLOW_TRAIL_STEPS = 10;
