import {
  AdditiveBlending,
  Color,
  type IUniform,
  type Material,
  Matrix3,
  type Texture,
  Uniform,
  Vector3,
  Vector4,
} from 'three';
import type { Vec3 } from '../types/common';
import {
  type WaterOptics,
  type WaterTintBy,
  waterColorOf,
  waterExtinctionOf,
  waterLightFallOf,
} from '../weather/water-optics';
import { GroundMap } from './ground-map';
import depthMapShader from './shaderLib/depth-map.glsl';
import waterBodyShader from './shaderLib/water-body.glsl';

/**
 * A body of water, as its surface, its walls and what lies in it read it: its surface's height
 * along up, how far down its seabed lies (a bed's map, the scene's ground, a flat floor), its
 * look ({@link WaterOptics}) and the daylight. The sea that draws it (an
 * `Water`, a `Scenery`'s sea, a `ZoneStack`'s water) keeps it in step. Where the sea's `tintBy` is
 * `'depth'`, what lies in the water is tinted by it ({@link applyWaterTint}), as the sea's own
 * seabed is. Its uniforms are bound by reference: one change reaches every material reading it.
 *
 * @group Materials
 */
export class WaterBody {
  /** What a shader reads the water by. */
  readonly uniforms: {
    uWaterBody: IUniform<Vector4>;
    uWaterBodyFloor: IUniform<Vector4>;
    uWaterBodyExtinction: IUniform<Vector3>;
    uWaterBodyLightFall: IUniform<Vector3>;
    uWaterBodyColor: IUniform<Color>;
    uWaterBodyExtent: IUniform<Vector4>;
    uWaterBodyOutline: IUniform<Texture | null>;
    uWaterBodyOutlineToUv: IUniform<Matrix3>;
    uWaterBodyOutlined: IUniform<number>;
    uWaterBodyBed: IUniform<Texture | null>;
    uWaterBodyBedToUv: IUniform<Matrix3>;
    uWaterBodyBedInfo: IUniform<Vector4>;
    uWaterBodyGround: IUniform<Vector4>;
    uWaterBodyDisc: IUniform<Vector4>;
    uWaterBodyGlobe: IUniform<Vector3>;
    uWaterBodySection: IUniform<Vector4>;
    uWaterBodyCutAnchor: IUniform<Vector3>;
    uWaterBodyCutHeading: IUniform<Vector3>;
    uWaterBodyCutShape: IUniform<Vector3>;
    uWaterBodyCutWaveA: IUniform<Vector3>;
    uWaterBodyCutWaveB: IUniform<Vector3>;
    uWaterBodyCut: IUniform<number>;
  } = {
    uWaterBody: new Uniform(new Vector4(0, 1, 0, 0)),
    uWaterBodyFloor: new Uniform(new Vector4(1e30, 1, 1, 0)),
    uWaterBodyExtinction: new Uniform(new Vector3()),
    uWaterBodyLightFall: new Uniform(new Vector3()),
    uWaterBodyColor: new Uniform(new Color()),
    uWaterBodyExtent: new Uniform(new Vector4(-1e30, -1e30, 1e30, 1e30)),
    uWaterBodyOutline: new Uniform<Texture | null>(null),
    uWaterBodyOutlineToUv: new Uniform(new Matrix3()),
    uWaterBodyOutlined: new Uniform(0),
    uWaterBodyBed: new Uniform<Texture | null>(null),
    uWaterBodyBedToUv: new Uniform(new Matrix3()),
    uWaterBodyBedInfo: new Uniform(new Vector4()),
    uWaterBodyGround: new Uniform(new Vector4(0, 1, 0, 0)),
    uWaterBodyDisc: new Uniform(new Vector4()),
    uWaterBodyGlobe: new Uniform(new Vector3()),
    uWaterBodySection: new Uniform(new Vector4()),
    uWaterBodyCutAnchor: new Uniform(new Vector3()),
    uWaterBodyCutHeading: new Uniform(new Vector3(0, 0, -1)),
    uWaterBodyCutShape: new Uniform(new Vector3()),
    uWaterBodyCutWaveA: new Uniform(new Vector3()),
    uWaterBodyCutWaveB: new Uniform(new Vector3()),
    uWaterBodyCut: new Uniform(0),
  };
  /** the scene's ground, where the bed's map does not cover ({@link setGround}); bound with the rest */
  readonly ground = new GroundMap();

  // What tints what lies in it, and the materials that do (applyWaterTint). Held weakly: a
  // material let go of is not kept, and one drawn again after its dispose still follows.
  private _tintBy: WaterTintBy = 'surface';
  private tinted: WeakRef<Material>[] = [];

  /**
   * what tints the objects in it (its sea's `tintBy`): `'depth'`, they do it themselves, in each
   * material given it ({@link applyWaterTint}), which are compiled again as this changes
   */
  get tintBy(): WaterTintBy {
    return this._tintBy;
  }
  set tintBy(value: WaterTintBy) {
    if (value === this._tintBy) return;
    this._tintBy = value;
    this.tinted = this.tinted.filter(ref => {
      const material = ref.deref();
      if (material) switchWaterTint(material, value === 'depth');
      return material !== undefined;
    });
  }

  /** @internal Have `material` follow {@link tintBy} (`applyWaterTint`). */
  register(material: Material): void {
    if (this.tinted.length > 0 && this.tinted.length % 64 === 0)
      this.tinted = this.tinted.filter(ref => ref.deref() !== undefined);
    this.tinted.push(new WeakRef(material));
    if (this._tintBy === 'depth') switchWaterTint(material, true);
  }

  /** what last wrote this body ({@link copyFrom}), so it alone lets go of it */
  owner: unknown = null;
  /**
   * whether its {@link owner} keeps it from the others: a `Scenery`'s sea, the scene's water where
   * there are more. Default false
   */
  held = false;
  // The optics, and the seabed's depth, the colour, the extinction and the light's fall were
  // worked out for.
  private readonly opticsOf: {
    color: WaterOptics['color'] | undefined;
    clarity: number;
    depth: number;
    intensity: number;
  } = { color: undefined, clarity: NaN, depth: NaN, intensity: 1 };
  /** the scale its own light is drawn at (a `Scenery`'s `intensity`). Set before {@link optics}. Default 1 */
  intensity = 1;

  /** the surface's height along {@link up}, world units. Default 0 */
  get level(): number {
    return this.uniforms.uWaterBody.value.w;
  }
  set level(value: number) {
    this.uniforms.uWaterBody.value.w = value;
  }

  /** the world's up (unit). Default +Y */
  get up(): Vec3 {
    const { x, y, z } = this.uniforms.uWaterBody.value;
    return [x, y, z];
  }
  set up([x, y, z]: Vec3) {
    const length = Math.hypot(x, y, z) || 1;
    const v = this.uniforms.uWaterBody.value;
    v.set(x / length, y / length, z / length, v.w);
  }

  /** how far down the seabed lies under the surface: below it is ground, not water. Default none */
  get depth(): number {
    return this.uniforms.uWaterBodyFloor.value.x;
  }
  set depth(value: number) {
    this.uniforms.uWaterBodyFloor.value.x =
      Number.isFinite(value) && value >= 0 ? value : 1e30;
    this.syncLightFall();
  }

  /** the daylight, 0 (night) to 1 (day): night keeps a little in the water. Default 1 */
  get daylight(): number {
    return this.uniforms.uWaterBodyFloor.value.y;
  }
  set daylight(value: number) {
    this.uniforms.uWaterBodyFloor.value.y = Math.min(Math.max(value, 0), 1);
  }

  /** the water's look (`waterOpticsOf`); `null`, no water: nothing fades */
  set optics(value: Required<WaterOptics> | null) {
    const extinction = this.uniforms.uWaterBodyExtinction.value;
    if (!value) {
      extinction.set(0, 0, 0);
      this.uniforms.uWaterBodyLightFall.value.set(0, 0, 0);
      this.opticsOf.color = undefined;
      return;
    }
    // Set each frame by its sea: worked out again only as it changes.
    const was = this.opticsOf;
    if (
      was.color === value.color &&
      was.clarity === value.clarity &&
      was.intensity === this.intensity
    )
      return;
    was.color = value.color;
    was.clarity = value.clarity;
    was.intensity = this.intensity;
    extinction.fromArray(waterExtinctionOf(value));
    this.uniforms.uWaterBodyColor.value
      .fromArray(waterColorOf(value))
      .multiplyScalar(this.intensity);
    was.depth = NaN;
    this.syncLightFall();
  }

  // The light falls down to the seabed: worked out again as it, or the optics, change.
  private syncLightFall() {
    const of = this.opticsOf;
    if (of.color === undefined || of.depth === this.depth) return;
    of.depth = this.depth;
    this.uniforms.uWaterBodyLightFall.value.fromArray(
      waterLightFallOf({ color: of.color, clarity: of.clarity }, of.depth),
    );
  }

  /** Bind these uniforms, by reference, into a material's `uniforms`. */
  bind(uniforms: Record<string, IUniform>): void {
    Object.assign(uniforms, this.uniforms);
    this.ground.bind(uniforms);
  }

  /**
   * Where the water lies, world X and Z (`[minX, minZ, maxX, maxZ]`): what lies beside it
   * is seen through air. `null`, everywhere. Default everywhere
   */
  set extent(value: readonly [number, number, number, number] | null) {
    const v = this.uniforms.uWaterBodyExtent.value;
    if (value) v.set(value[0], value[1], value[2], value[3]);
    else v.set(-1e30, -1e30, 1e30, 1e30);
  }

  /**
   * Where the water lies within its {@link extent}, where it does not fill it: a map of how far
   * from the water's edge each point is (`footprintDistances`: in texels, positive in the water),
   * `toUv` world X/Z to its uv. For what is tinted by its depth. `null`, all of it. Default null
   */
  setOutline(outline: { texture: Texture; toUv: Matrix3 } | null): void {
    this.uniforms.uWaterBodyOutlined.value = outline ? 1 : 0;
    this.uniforms.uWaterBodyOutline.value = outline ? outline.texture : null;
    if (outline) this.uniforms.uWaterBodyOutlineToUv.value.copy(outline.toUv);
  }

  /**
   * Whether the camera is over the water's footprint and above its seabed, as its sea works it
   * out on the CPU (the camera site's `CameraWater.over`, and the seabed under the camera where
   * the sea knows it): with its depth, whether the camera is in the water. Default true, as over
   * an endless sea
   */
  get cameraOver(): boolean {
    return this.uniforms.uWaterBodyFloor.value.z > 0.5;
  }
  set cameraOver(value: boolean) {
    this.uniforms.uWaterBodyFloor.value.z = value ? 1 : 0;
  }

  /**
   * Whether the camera is known to be above the seabed as drawn, which may lie a little under its
   * data: then it is in the water even where the data has it below the seabed. Default false
   */
  get cameraAboveBed(): boolean {
    return this.uniforms.uWaterBodyFloor.value.w > 0.5;
  }
  set cameraAboveBed(value: boolean) {
    this.uniforms.uWaterBodyFloor.value.w = value ? 1 : 0;
  }

  /**
   * The seabed's heights (`buildSurfaceDepthMap`'s packing: R the height, G the validity):
   * `toUv` takes world X/Z to its uv, and a height `h` is `yScale·h + yOffset` in the world.
   * Where it covers, the water ends at it; elsewhere at {@link depth}. `null`, none.
   */
  setBed(
    bed: {
      texture: Texture;
      toUv: Matrix3;
      yScale?: number;
      yOffset?: number;
    } | null,
  ): void {
    const info = this.uniforms.uWaterBodyBedInfo.value;
    if (!bed) {
      this.uniforms.uWaterBodyBed.value = null;
      info.set(0, 0, 1, 0);
      return;
    }
    const image = bed.texture.image as { width: number; height: number };
    this.uniforms.uWaterBodyBed.value = bed.texture;
    this.uniforms.uWaterBodyBedToUv.value.copy(bed.toUv);
    info.set(image.width, image.height, bed.yScale ?? 1, bed.yOffset ?? 0);
  }

  /**
   * The ground as the seabed where the bed's map does not cover (`sceneGroundMap`), a height
   * `h` on it (metres over the sea) `yScale·h + yOffset` in the world; `null`, none. Its maps
   * are taken as they are now: again as they change (each frame).
   */
  setGround(ground: GroundMap | null, yScale = 1, yOffset = 0): void {
    this.ground.copyFrom(ground);
    this.uniforms.uWaterBodyGround.value.set(
      ground?.drawn ? 1 : 0,
      yScale,
      yOffset,
      0,
    );
  }

  /**
   * The globe the sea lies on, past its level disc (`Globe`'s uniforms, taken as they are now);
   * `null`, a level sea everywhere. Default null
   */
  setGlobe(
    globe: {
      uGlobeDisc: IUniform<Vector4>;
      uGlobe: IUniform<Vector4>;
    } | null,
  ): void {
    if (!globe) {
      this.uniforms.uWaterBodyGlobe.value.set(0, 0, 0);
      return;
    }
    const disc = globe.uGlobeDisc.value;
    const sphere = globe.uGlobe.value;
    this.uniforms.uWaterBodyDisc.value.set(disc.x, disc.y, disc.z, sphere.z);
    this.uniforms.uWaterBodyGlobe.value.set(sphere.x, sphere.y, sphere.w);
  }

  /**
   * A plane that takes the water (world; `Plane`'s normal and constant as a vector): none stands
   * where `dot(normal, p) + constant` is above 0. `null`, none. Default null
   */
  set section(plane: Vector4 | null) {
    if (plane) this.uniforms.uWaterBodySection.value.copy(plane);
    else this.uniforms.uWaterBodySection.value.set(0, 0, 0, 0);
  }

  /**
   * The cutaway through the sea (a `SceneryCutaway`'s, `WaterFogCutaway` in water-fog.glsl), and
   * how much of the water it takes, 0 to 1; `null`, none. Taken as it is now. Default null
   */
  setCutaway(
    cutaway: {
      anchor: Vector3;
      heading: Vector3;
      shape: Vector3;
      waveA: Vector3;
      waveB: Vector3;
      water: number;
    } | null,
  ): void {
    const u = this.uniforms;
    if (!cutaway) {
      u.uWaterBodyCutShape.value.set(0, 0, 0);
      u.uWaterBodyCut.value = 0;
      return;
    }
    u.uWaterBodyCutAnchor.value.copy(cutaway.anchor);
    u.uWaterBodyCutHeading.value.copy(cutaway.heading);
    u.uWaterBodyCutShape.value.copy(cutaway.shape);
    u.uWaterBodyCutWaveA.value.copy(cutaway.waveA);
    u.uWaterBodyCutWaveB.value.copy(cutaway.waveB);
    u.uWaterBodyCut.value = cutaway.water;
  }

  /** Take `from`'s water, every value, as `owner`'s. Nothing while another holds it ({@link held}). */
  copyFrom(from: WaterBody, owner: unknown = from): void {
    if (this.held && this.owner !== owner) return;
    const a = this.uniforms;
    const b = from.uniforms;
    a.uWaterBody.value.copy(b.uWaterBody.value);
    a.uWaterBodyFloor.value.copy(b.uWaterBodyFloor.value);
    a.uWaterBodyExtinction.value.copy(b.uWaterBodyExtinction.value);
    a.uWaterBodyLightFall.value.copy(b.uWaterBodyLightFall.value);
    a.uWaterBodyColor.value.copy(b.uWaterBodyColor.value);
    a.uWaterBodyExtent.value.copy(b.uWaterBodyExtent.value);
    a.uWaterBodyOutline.value = b.uWaterBodyOutline.value;
    a.uWaterBodyOutlineToUv.value.copy(b.uWaterBodyOutlineToUv.value);
    a.uWaterBodyOutlined.value = b.uWaterBodyOutlined.value;
    a.uWaterBodyBed.value = b.uWaterBodyBed.value;
    a.uWaterBodyBedToUv.value.copy(b.uWaterBodyBedToUv.value);
    a.uWaterBodyBedInfo.value.copy(b.uWaterBodyBedInfo.value);
    a.uWaterBodyGround.value.copy(b.uWaterBodyGround.value);
    a.uWaterBodyDisc.value.copy(b.uWaterBodyDisc.value);
    a.uWaterBodyGlobe.value.copy(b.uWaterBodyGlobe.value);
    a.uWaterBodySection.value.copy(b.uWaterBodySection.value);
    a.uWaterBodyCutAnchor.value.copy(b.uWaterBodyCutAnchor.value);
    a.uWaterBodyCutHeading.value.copy(b.uWaterBodyCutHeading.value);
    a.uWaterBodyCutShape.value.copy(b.uWaterBodyCutShape.value);
    a.uWaterBodyCutWaveA.value.copy(b.uWaterBodyCutWaveA.value);
    a.uWaterBodyCutWaveB.value.copy(b.uWaterBodyCutWaveB.value);
    a.uWaterBodyCut.value = b.uWaterBodyCut.value;
    this.ground.copyFrom(from.ground);
    this.intensity = from.intensity;
    this.tintBy = from.tintBy;
    this.opticsOf.color = from.opticsOf.color;
    this.opticsOf.clarity = from.opticsOf.clarity;
    this.opticsOf.depth = from.opticsOf.depth;
    this.opticsOf.intensity = from.opticsOf.intensity;
    this.owner = owner;
  }

  /** Let go of the water, if `owner` wrote it: nothing is tinted by it any more. */
  release(owner: unknown): void {
    if (this.owner !== owner) return;
    this.owner = null;
    this.held = false;
    this.tintBy = 'surface';
    this.optics = null;
    this.setGlobe(null);
    this.section = null;
    this.setCutaway(null);
    this.setBed(null);
    this.setGround(null);
    this.extent = null;
    this.setOutline(null);
    this.cameraOver = true;
    this.cameraAboveBed = false;
  }
}

const SCENE_WATER = new WeakMap<object, WaterBody>();

/**
 * The water of a scene (one per scene): what the sea drawn in it writes (a `Water`'s or a
 * `ZoneStack`'s surface as it renders, a `Scenery`'s sea each frame), and what the materials there
 * tinted by their depth read ({@link applyWaterTint}), wherever they lie in the tree. No water until
 * a sea writes it; with more than one, a `Scenery`'s, else the last drawn.
 *
 * @group Materials
 */
export function sceneWaterBody(scene: object): WaterBody {
  let water = SCENE_WATER.get(scene);
  if (!water) {
    water = new WaterBody();
    SCENE_WATER.set(scene, water);
  }
  return water;
}

// The point drawn, in the world: from three's own view position, so whatever moved the vertex
// (instancing, batching, a globe) is in it. Taken at the last chunk of three's own vertex
// shaders, after anything patched in behind the projection (`applyGlobe`), in either order.
const WORLD_VERTEX = /* glsl */ `
vWaterBodyWorld = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;`;

// The same for a vertex shader that places its vertex its own way: from the vertex projected.
const PROJECTED_VERTEX = /* glsl */ `
{
  vec4 waterBodyView = inverse(projectionMatrix) * gl_Position;
  vWaterBodyWorld = (inverse(viewMatrix) * vec4(waterBodyView.xyz / waterBodyView.w, 1.0)).xyz;
}`;

// Where a vertex shader has its vertex, in their order, and how the point is taken there.
const VERTEX_CHUNKS = [
  ['#include <fog_vertex>', WORLD_VERTEX],
  ['#include <project_vertex>', WORLD_VERTEX],
  ['#include <logdepthbuf_vertex>', PROJECTED_VERTEX],
] as const;

// What three's fragment shaders end with once the colour is written, in their order.
const OUTPUT_CHUNKS = [
  '#include <tonemapping_fragment>',
  '#include <colorspace_fragment>',
  '#include <fog_fragment>',
];

// Whether a program can be given the tint: it has the chunks it goes by, and does not take the water
// itself, as the seas' own materials do.
function takesWaterTint(shader: {
  vertexShader: string;
  fragmentShader: string;
}): boolean {
  const { vertexShader, fragmentShader } = shader;
  return (
    fragmentShader.includes('#include <common>') &&
    !fragmentShader.includes('waterBodyTint(') &&
    !fragmentShader.includes('scenerySeaTinted(') &&
    (OUTPUT_CHUNKS.some(chunk => fragmentShader.includes(chunk)) ||
      fragmentShader.includes('#include <opaque_fragment>')) &&
    ((vertexShader.includes('#include <common>') &&
      VERTEX_CHUNKS.some(([chunk]) => vertexShader.includes(chunk))) ||
      fragmentShader.includes('vViewPosition'))
  );
}

// The materials patched.
const TINTED = new WeakSet<Material>();

type Defined = { defines?: Record<string, unknown> };

// On a material that tints itself, so that its OIT variants, which follow its defines, are compiled
// again as that changes. What it compiles with, the water's own `tintBy` decides: a host may
// replace the defines.
const TINT_DEFINE = 'WATER_TINT_DEPTH';

function switchWaterTint(material: Material & Defined, on: boolean): void {
  if (on) (material.defines ??= {})[TINT_DEFINE] = '';
  else if (material.defines) delete material.defines[TINT_DEFINE];
  material.needsUpdate = true;
}

/**
 * Have `material` tint what it draws by `body`'s water, by its own depth in it, where the sea leaves
 * that to what lies in it (its `tintBy` `'depth'`): dimmed by the daylight its depth leaves it, and
 * fading toward the water's colour along the part of the view that runs in the water, seen from
 * above as from in it (`water-body.glsl`'s `waterBodyTint`). While the sea tints it with its surface
 * instead (`'surface'`, the default) the material is left as it is, its program the one it had: a
 * change of the sea's `tintBy` compiles it again.
 *
 * For a stock material, or a `ShaderMaterial` built the same way: it needs `#include <common>` in
 * both shaders, and in its fragment `main`, once `gl_FragColor` is written, the chunks that convert
 * it (`#include <tonemapping_fragment>`, `<colorspace_fragment>`), which the water comes before; the
 * point is taken where its vertex shader has `#include <fog_vertex>`, `<project_vertex>` or
 * `<logdepthbuf_vertex>`, else from the `vViewPosition` varying the OIT chunk reads. One drawn
 * additively only fades: the water adds no light of its own over it. One it does not fit, or that
 * takes the water itself (the seas' own), is left as it is. Patches its `onBeforeCompile`, after whatever it held, and binds the body's
 * uniforms by reference; a material is patched once. Before
 * `makeOitCompatible`/`attachOitVariants` build their variants (on the first render): they take the
 * patch along. Returns the material.
 *
 * ⚠️ A material shared by what lies in the water and what does not needs no care: the point drawn
 * decides. The seabed ends the water: what lies under it is tinted by the water over the seabed only.
 *
 * @group Materials
 */
export function applyWaterTint<T extends Material>(
  material: T,
  body: WaterBody,
): T {
  if (TINTED.has(material)) return material;
  TINTED.add(material);
  const before = material.onBeforeCompile;
  const beforeKey = material.customProgramCacheKey;
  // The key before patching: three's default is the hook's source, which is this one from now on.
  const key = material.customProgramCacheKey();
  const ownKey = Object.prototype.hasOwnProperty.call(
    material,
    'customProgramCacheKey',
  );
  // `this` is the material compiled: it, or a variant of it (OIT).
  material.onBeforeCompile = function (this: Material, shader, renderer) {
    before.call(this, shader, renderer);
    if (body.tintBy !== 'depth' || !takesWaterTint(shader)) return;
    body.bind(shader.uniforms);
    const at = shader.vertexShader.includes('#include <common>')
      ? VERTEX_CHUNKS.find(([chunk]) => shader.vertexShader.includes(chunk))
      : undefined;
    if (at)
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vWaterBodyWorld;',
        )
        .replace(at[0], `${at[0]}${at[1]}`);
    const world = at ? 'vWaterBodyWorld' : 'waterBodyWorldOf(vViewPosition)';
    const glows = this.blending === AdditiveBlending;
    // A shader that knows better where water stands over it says so (`WATER_BODY_STANDS`, a bool).
    const tint = `
#ifdef WATER_BODY_STANDS
if(WATER_BODY_STANDS)
#endif
gl_FragColor.rgb = waterBodyTint(gl_FragColor.rgb, ${world})${
      glows ? ` - waterBodyTint(vec3(0.0), ${world})` : ''
    };`;
    // In linear light, as the seabed is: before the colour is converted.
    const next = OUTPUT_CHUNKS.find(chunk =>
      shader.fragmentShader.includes(chunk),
    );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${at ? 'varying vec3 vWaterBodyWorld;\n' : ''}${depthMapShader}\n${waterBodyShader}`,
      )
      .replace(
        next ?? '#include <opaque_fragment>',
        next ? `${tint}\n${next}` : `#include <opaque_fragment>\n${tint}`,
      );
  };
  material.customProgramCacheKey = function (this: Material) {
    const own = ownKey ? beforeKey.call(this) : key;
    return body.tintBy === 'depth' ? `${own}|water` : own;
  };
  body.register(material);
  material.needsUpdate = true;
  return material;
}
