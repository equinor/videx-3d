// Draped layers drawn into a screen-space overlay that the relief composites
// (documents/working/layers.md, "Draped on the relief"). Internal.

import {
  Color,
  DataTexture,
  DepthTexture,
  FloatType,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  Scene,
  SRGBColorSpace,
  Uniform,
  UnsignedByteType,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
  type ShaderMaterial,
  type Texture,
  type WebGLRenderer,
} from 'three';

/** How the relief composites its draped layers (`GeoRelief`'s `drape`). */
export type DrapeOverlayOptions = {
  /**
   * `'fog'`: composited into the ground's own colour, so the water and the air the ground is
   * seen through dim them as they dim the seabed; `'clear'`: over everything the ground's
   * colour takes on, as a map is. Default 'clear'
   */
  water?: 'fog' | 'clear';
  /** the overlay's size as a share of the view's, 0.25 to 1. Lower costs less and is coarser. Default 1 */
  scale?: number;
  /**
   * a debugging aid: `'overlay'` composites the overlay at every pixel, whatever surface it
   * was drawn on; `'mismatch'` paints magenta where it holds a layer the relief leaves out
   * (another part of the relief is nearest there)
   */
  debug?: 'overlay' | 'mismatch';
  /**
   * shade the layers as the ground under them, all of them alike (lines too): `true` for the
   * defaults. Off by default
   */
  shade?: boolean | DrapeShade;
  /** draw the relief's contour lines and waterline again over the layers. Default false */
  contours?: boolean;
};

/** How the layers draped on a relief are shaded as the ground under them (`DrapeOverlayOptions.shade`). */
export type DrapeShade = {
  /**
   * `'hillshade'`: by a light of its own on the relief's normals, level ground keeping the
   * layers' own colours (the legend holds there), slopes lighter or darker; `'scene'`: lit by
   * the scene's lights as the ground is, dark where the sun is down. Default 'hillshade'
   */
  light?: 'hillshade' | 'scene';
  /** how much, 0 (none) to 1. Default 0.5 */
  strength?: number;
  /** the hillshade's light, degrees clockwise from north. Default 315 (north-west) */
  azimuth?: number;
  /** and degrees over the horizon. Default 45 */
  elevation?: number;
};

/** What the relief's tile materials read of the overlay (relief-drape.glsl): its uniform objects. */
export type DrapeOverlayUniforms = {
  uReliefDrapeColor: Uniform<Texture>;
  uReliefDrapeDepth: Uniform<Texture>;
  uReliefDrapeViewport: Uniform<Vector4>;
  uReliefDrape: Uniform<Vector4>;
  uReliefDrapeCamera: Uniform<Vector4>;
  uReliefDrapeShade: Uniform<Vector4>;
  uReliefDrapeLook: Uniform<Vector4>;
};

const DEBUG = { overlay: 1, mismatch: 2 } as const;

// What a relief tile material reads with no overlay: nothing drawn (relief-drape.glsl).
function blank(format: typeof RGBAFormat | typeof RedFormat): DataTexture {
  const texture =
    format === RGBAFormat
      ? new DataTexture(new Uint8Array(4), 1, 1, RGBAFormat, UnsignedByteType)
      : new DataTexture(new Float32Array(1), 1, 1, RedFormat, FloatType);
  texture.needsUpdate = true;
  return texture;
}
const BLANK_COLOR = blank(RGBAFormat);
const BLANK_DEPTH = blank(RedFormat);

/** The uniforms a relief tile material compiles with before its view gives it an overlay's: nothing drawn. */
export function drapeOverlayBlankUniforms(): DrapeOverlayUniforms {
  return {
    uReliefDrapeColor: new Uniform<Texture>(BLANK_COLOR),
    uReliefDrapeDepth: new Uniform<Texture>(BLANK_DEPTH),
    uReliefDrapeViewport: new Uniform(new Vector4(0, 0, 1, 1)),
    uReliefDrape: new Uniform(new Vector4(0, 0, 1, 0)),
    uReliefDrapeCamera: new Uniform(new Vector4(-1, -1, 0, 1)),
    uReliefDrapeShade: new Uniform(new Vector4(0, 1, 0, 0)),
    uReliefDrapeLook: new Uniform(new Vector4()),
  };
}

/**
 * The layers draped on a relief (`GeoTileLayer` with `drape`), drawn on its own geometry (each
 * layer's `GeoTileDataMirror`) into a target the size of the view, which the relief's tile
 * materials composite (relief-drape.glsl): a pixel of the relief takes the layers' colour there
 * where the overlay's depth is its own. Nothing of a layer meets the relief's depth, so nothing
 * of it is lost to the relief's own depth rules (land pulled in front of the sea), and the layers
 * stack in their `renderOrder`, later mounted over earlier at a tie.
 *
 * The sky's sea composites it too where the relief leaves its seabed to it (`SceneryMaterial`'s
 * `seaDrape`), and its surfaces are drawn under `'clear'` layers. Optionally the layers are
 * shaded as the ground under them, and the relief's lines drawn over them (`setShade`).
 *
 * Drawn from the relief's draws' `onBeforeRender` ({@link render}), once a frame
 * ({@link advance}) for each camera and viewport: first the layers' depth alone, then their
 * colour where they lie nearest (premultiplied, linear). The layers' meshes are held in its own
 * scene ({@link hold}), never the host's.
 */
export class DrapeOverlay {
  /** what the relief's tile materials read: the same objects for the overlay's life */
  readonly uniforms: DrapeOverlayUniforms = drapeOverlayBlankUniforms();
  /**
   * 1 while the layers' depth alone is drawn, 0 for their colour (geo-tile-fragment.glsl's
   * `uGeoTileDepthPass`): the object each layer held reads
   */
  readonly depthPass = new Uniform(0);
  /** how the relief composites it (`DrapeOverlayOptions.water`) */
  water: 'fog' | 'clear' = 'clear';
  /** the overlay's size as a share of the view's */
  scale = 1;
  /** a debug view (`DrapeOverlayOptions.debug`) */
  debug: DrapeOverlayOptions['debug'] = undefined;

  /**
   * How the layers are shaded (`DrapeOverlayOptions.shade`): none (`false`, undefined), the
   * defaults (`true`), or as given. Into its uniforms at once.
   */
  setShade(shade: boolean | DrapeShade | undefined, contours = false) {
    const given = shade === true ? {} : shade || null;
    const {
      light = 'hillshade',
      strength = 0.5,
      azimuth = 315,
      elevation = 45,
    } = given ?? {};
    const az = (azimuth * Math.PI) / 180;
    const el = (Math.min(Math.max(elevation, 1), 90) * Math.PI) / 180;
    // Along true east, up and true south, as the relief's normals are.
    this.uniforms.uReliefDrapeShade.value.set(
      Math.sin(az) * Math.cos(el),
      Math.sin(el),
      -Math.cos(az) * Math.cos(el),
      given ? Math.min(Math.max(strength, 0), 1) : 0,
    );
    this.uniforms.uReliefDrapeLook.value.set(
      light === 'scene' ? 1 : 0,
      contours ? 1 : 0,
      0,
      0,
    );
  }
  private readonly scene = new Scene();
  private target: WebGLRenderTarget | null = null;
  private frame = 0;
  private drawnFrame = -1;
  private drawnCamera: Camera | null = null;
  private drawnScale = 0;
  private readonly drawnViewport = new Vector4();
  private readonly viewport = new Vector4();
  private readonly savedViewport = new Vector4();
  private readonly restoredViewport = new Vector4();
  private readonly savedClear = new Color();

  constructor() {
    this.scene.name = 'drape-overlay';
    this.scene.matrixWorldAutoUpdate = false;
  }

  /**
   * A frame begins: the overlay is drawn again at the relief's first draw, and until then (or
   * with no draw of the relief this frame) there is none to composite.
   */
  advance() {
    this.frame++;
    this.uniforms.uReliefDrape.value.x = 0;
  }

  /**
   * `mesh` (a layer's mirror) drawn into the overlay from now on, in its `renderOrder`, until
   * removed from it (`removeFromParent`). Its material reads {@link depthPass}. Cheap to call
   * each frame.
   */
  hold(mesh: Mesh) {
    if (mesh.parent === this.scene) return;
    this.scene.add(mesh);
    mesh.layers.enableAll();
    mesh.updateMatrixWorld();
    (mesh.material as ShaderMaterial).uniforms.uGeoTileDepthPass =
      this.depthPass;
  }

  /**
   * Draws the overlay for `camera`, at the viewport `renderer` draws to, unless drawn for both
   * this frame; nothing while no layer draws, or in a draw of the scene with an override
   * material (picking) or of anything but a scene (a shadow map's). From the relief's draws'
   * `onBeforeRender`: `scene` and `camera` are theirs.
   */
  render(renderer: WebGLRenderer, scene: Object3D, camera: Camera) {
    const host = scene as Scene;
    if (!host.isScene || host.overrideMaterial) return;
    const state = this.uniforms.uReliefDrape.value;
    if (!this.drawing()) {
      state.x = 0;
      return;
    }
    const viewport = renderer.getCurrentViewport(this.viewport);
    const scale = Math.min(Math.max(this.scale, 0.25), 1);
    if (
      this.drawnFrame === this.frame &&
      this.drawnCamera === camera &&
      this.drawnScale === scale &&
      this.drawnViewport.equals(viewport)
    )
      return;
    this.drawnFrame = this.frame;
    this.drawnCamera = camera;
    this.drawnScale = scale;
    this.drawnViewport.copy(viewport);
    const width = Math.max(1, Math.round(viewport.z * scale));
    const height = Math.max(1, Math.round(viewport.w * scale));
    const target = this.targetOf(width, height);

    // As a Reflector draws its own: the renderer's state put back as found.
    const previous = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const level = renderer.getActiveMipmapLevel();
    const xr = renderer.xr.enabled;
    const shadows = renderer.shadowMap.autoUpdate;
    const autoClear = renderer.autoClear;
    const autoReset = renderer.info.autoReset;
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.savedClear);
    this.savedViewport.copy(viewport);
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.info.autoReset = false;

    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    // Midway through the host's draws the masks are the last material's: `clear` sets neither.
    renderer.state.buffers.color.setMask(true);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear(true, true, false);
    // The layers' depth alone, then their colour where they lie nearest: what lies behind the
    // nearest surface any of them draws never blends in.
    this.passes(true);
    renderer.render(this.scene, camera);
    this.passes(false);
    renderer.render(this.scene, camera);

    renderer.setRenderTarget(previous, face, level);
    renderer.setClearColor(this.savedClear, clearAlpha);
    renderer.xr.enabled = xr;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.autoClear = autoClear;
    renderer.info.autoReset = autoReset;
    // A viewport set on the renderer over a target of the host's own is not the target's.
    if (!renderer.getCurrentViewport(this.restoredViewport).equals(viewport))
      renderer.state.viewport(this.savedViewport);

    const u = this.uniforms;
    u.uReliefDrapeColor.value = target.texture;
    u.uReliefDrapeDepth.value = target.depthTexture!;
    u.uReliefDrapeViewport.value.copy(this.savedViewport);
    // To place what its depth holds (relief-drape.glsl's reliefDrapeViewDepth).
    const e = camera.projectionMatrix.elements;
    const perspective = e[11] === -1;
    u.uReliefDrapeCamera.value.set(
      e[10],
      e[14],
      renderer.capabilities.logarithmicDepthBuffer && perspective
        ? Math.log2((camera as PerspectiveCamera).far + 1)
        : 0,
      perspective ? 1 : 0,
    );
    state.set(
      1,
      this.water === 'fog' ? 1 : 0,
      scale,
      this.debug ? DEBUG[this.debug] : 0,
    );
  }

  dispose() {
    this.scene.clear();
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.target = null;
    const u = this.uniforms;
    u.uReliefDrapeColor.value = BLANK_COLOR;
    u.uReliefDrapeDepth.value = BLANK_DEPTH;
    u.uReliefDrape.value.x = 0;
  }

  // Whether any layer held draws this frame.
  private drawing(): boolean {
    const children = this.scene.children;
    for (let i = 0; i < children.length; i++)
      if (children[i].visible) return true;
    return false;
  }

  // Each layer's material set for the depth pass, or the colour pass: no program changes.
  private passes(depth: boolean) {
    this.depthPass.value = depth ? 1 : 0;
    const children = this.scene.children;
    for (let i = 0; i < children.length; i++) {
      const material = (children[i] as Mesh).material as ShaderMaterial;
      material.colorWrite = !depth;
      material.depthWrite = depth;
      material.depthTest = true;
    }
  }

  private targetOf(width: number, height: number): WebGLRenderTarget {
    let target = this.target;
    if (!target) {
      target = this.target = new WebGLRenderTarget(width, height, {
        type: UnsignedByteType,
        format: RGBAFormat,
        colorSpace: SRGBColorSpace,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        generateMipmaps: false,
        depthBuffer: true,
        depthTexture: new DepthTexture(width, height, FloatType),
      });
      target.texture.name = 'drape-overlay';
    } else if (target.width !== width || target.height !== height) {
      target.setSize(width, height);
    }
    return target;
  }
}
