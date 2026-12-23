import {
  Color,
  DoubleSide,
  Matrix3,
  MeshLambertMaterialParameters,
  MultiplyOperation,
  ShaderLib,
  ShaderMaterial,
  ShaderMaterialParameters,
  TangentSpaceNormalMap,
  Texture,
  UniformsUtils,
  Vector2,
  WebGLRenderer,
} from 'three';
import { colorRampTexture } from '../../common/color-ramps';
import { watchSharedTextures } from '../../common/shared-textures';
import { ContourColorMode } from '../../common/types';
import { attachOitVariants } from '../../rendering/oit-material';
import {
  applySurfaceDetail,
  createSurfaceDetailUniforms,
  SURFACE_DETAIL_DEFINES,
  SurfaceDetail,
  SurfaceDetailUniforms,
} from '../../sdk/materials/surface-detail';
import fragmentShader from './shaders/surface-frag.glsl';
import vertexShader from './shaders/surface-vert.glsl';

/**
 * The parameters of a `SurfaceMaterial`.
 */
export type SurfaceMaterialParameters = ShaderMaterialParameters &
  MeshLambertMaterialParameters & {
    /** Colour by depth, along a colour ramp. */
    useColorRamp?: boolean;
    /** How strong the ramp's colours are: 1 as they are, 0 grey. */
    saturation?: number;
    /** How bright the ramp's colours are: 1 as they are. */
    brightness?: number;
    /** The ramp: its row in `colorRampTexture`. */
    colorRampIndex?: number;
    /** Run the ramp the other way. */
    colorRampReverse?: boolean;
    /** The depth at the ramp's start. */
    colorRampMin?: number;
    /** The depth at the ramp's end. */
    colorRampMax?: number;
    /** The depth the grid's values are measured up from: the surface's `max`. */
    referenceDepth?: number;
    /** Draw contour lines. */
    showContours?: boolean;
    /** Metres between the lines. */
    contoursInterval?: number;
    /** Every how many a heavier line; 0 for none. */
    contoursMajor?: number;
    /** The lines' width, in pixels each side. */
    contoursThickness?: number;
    /** How a line changes the colour under it. */
    contoursColorMode?: ContourColorMode;
    /** How strongly, 0 to 1. */
    contoursColorModeFactor?: number;
    /** The lines' colour, for `ContourColorMode.mixed`. */
    contoursColor?: string | number | Color;
    /** The grid's depths. */
    elevationTexture?: Texture;
    /** The grid's normals, where they are prepared. */
    normalTexture?: Texture;
    /** Read the normals from `normalTexture`, instead of working them out from the depths. */
    usePrecomputedNormals?: boolean;
    /**
     * Draw the mesh where the grid has no data too, for a mesh that knows better than the grid,
     * as a zone's.
     */
    geometryFallback?: boolean;
    /** procedural relief (see {@link SurfaceMaterial.detail}). Default none */
    detail?: SurfaceDetail | null;
  };

const shader = {
  name: 'MeshSurfaceShader',
  defines: {
    USE_COLOR_RAMP: false,
    USE_CONTOURS: false,
    USE_PRECOMPUTED_NORMALS: false,
    USE_GEOMETRY_FALLBACK: false,
  },
  uniforms: UniformsUtils.merge([
    UniformsUtils.clone(ShaderLib['lambert'].uniforms),
    {
      colorRampIndex: { value: 0 },
      colorRamps: { value: colorRampTexture.height },
      colorRampReverse: { value: true },
      colorRampMin: { value: 800 },
      colorRampMax: { value: 1000 },
      colorRampTexture: { value: null },
      referenceDepth: { value: 1000 },
      saturation: { value: 1 },
      brightness: { value: 0 },
      elevationTexture: { value: null },
      normalTexture: { value: null },
      contoursInterval: { value: 100 },
      // every how many lines a major one, twice as wide; below 2 none
      contoursMajor: { value: 0 },
      contoursColorMode: { value: 0 },
      contoursColorModeFactor: { value: 0.5 },
      contoursColor: { value: new Color('black') },
      contoursThickness: { value: 0.8 },
      gridUvMat: { value: new Matrix3() },
      size: { value: new Vector2() },
      scale: { value: new Vector2() },
      rotation: { value: 0 },
    },
    // Always present, so a program compiled with SURFACE_DETAIL finds them.
    createSurfaceDetailUniforms(),
  ]),
  vertexShader,
  fragmentShader,
};

/**
 * Shader material for `Surface` component.
 *
 * @see {@link Surface}
 */
export class SurfaceMaterial extends ShaderMaterial {
  isMeshSurfaceShader = true;
  normalScale: Vector2;
  map?: Texture;
  normalMap?: Texture;
  wireframeLinecap: string;
  wireframeLinejoin: string;
  flatShading: boolean;
  combine: number;
  normalMapType: number;
  // null rather than undefined: `setValues` skips (with a warning) a property it reads as undefined.
  private _detail: SurfaceDetail | null = null;

  constructor(parameters: SurfaceMaterialParameters) {
    super();

    this.defines = Object.assign({}, shader.defines);
    this.uniforms = UniformsUtils.clone(shader.uniforms);
    this.vertexShader = shader.vertexShader;
    this.fragmentShader = shader.fragmentShader;
    this.combine = MultiplyOperation;
    this.normalMapType = TangentSpaceNormalMap;
    this.wireframe = false;
    this.wireframeLinewidth = 1;
    this.wireframeLinecap = 'round';
    this.wireframeLinejoin = 'round';
    this.flatShading = false;
    this.lights = true;
    this.clipping = true;
    this.fog = true;

    const exposePropertyNames = [
      'map',
      'lightMap',
      'lightMapIntensity',
      'aoMap',
      'aoMapIntensity',
      'emissive',
      'emissiveIntensity',
      'emissiveMap',
      'specularMap',
      'alphaMap',
      'envMap',
      'reflectivity',
      'refractionRatio',
      'opacity',
      'diffuse',
      'normalMap',
      'normalScale',
      'referenceDepth',
      'colorRampIndex',
      'colorRampMin',
      'colorRampMax',
      'colorRampReverse',
      'saturation',
      'brightness',
      'contoursInterval',
      'contoursMajor',
      'contoursColorMode',
      'contoursColorModeFactor',
      'contoursThickness',
      'normalTexture',
      'elevationTexture',
    ];

    for (const propertyName of exposePropertyNames) {
      Object.defineProperty(this, propertyName, {
        get: function () {
          return this.uniforms[propertyName].value;
        },

        set: function (value) {
          this.uniforms[propertyName].value = value;
        },
      });
    }

    this.normalScale = new Vector2(0.25, 0.25);
    this.color = 'white';
    this.setValues(parameters);

    // Enable order-independent transparency. Surfaces use DoubleSide so back faces
    // contribute to the weighted-blended tail. No-op outside the OITRenderPass.
    attachOitVariants(this, { side: DoubleSide });
  }

  get color() {
    return '#' + this.uniforms.diffuse.value.getHexString();
  }

  set color(value) {
    this.uniforms.diffuse.value = new Color(value);
  }

  get contoursColor() {
    return '#' + this.uniforms.contoursColor.value.getHexString();
  }

  set contoursColor(value) {
    this.uniforms.contoursColor.value = new Color(value);
  }

  get useColorRamp() {
    return this.defines.USE_COLOR_RAMP || false;
  }

  set useColorRamp(value) {
    this.defines.USE_COLOR_RAMP = !!value;
    this.uniforms.colorRampTexture.value = this.defines.USE_COLOR_RAMP
      ? colorRampTexture
      : null;
    this.needsUpdate = true;
  }

  get showContours() {
    return this.defines.USE_CONTOURS || false;
  }

  set showContours(value) {
    this.defines.USE_CONTOURS = !!value;
    this.needsUpdate = true;
  }

  get usePrecomputedNormals() {
    return this.defines.USE_PRECOMPUTED_NORMALS || false;
  }

  set usePrecomputedNormals(value) {
    this.defines.USE_PRECOMPUTED_NORMALS = !!value;
    this.needsUpdate = true;
  }

  /**
   * Trust the GEOMETRY where the grid does not describe it. Default false.
   *
   * A `Surface`'s mesh is built from the grid, so a nodata sample means there is
   * nothing there and the fragment is discarded. A zone cap is the other way
   * round: its heights have been resampled onto a common grid, hole-filled, sealed
   * and resolved, so the mesh is authoritative and discarding would cut a hole
   * through a solid block. Set this when drawing on such a mesh; it needs the
   * per-vertex `nodata` attribute the zone builder writes, and falls back to the
   * mesh's own depth and normal wherever that attribute says the grid stops.
   */
  get geometryFallback() {
    return this.defines.USE_GEOMETRY_FALLBACK || false;
  }

  set geometryFallback(value) {
    this.defines.USE_GEOMETRY_FALLBACK = !!value;
    this.needsUpdate = true;
  }

  /**
   * Procedural relief up close, from the sdk's {@link SurfaceDetail} presets (`'sand'`,
   * `'shale'`, …, or one with its `strength` and `scale`), as a zone layer's `detail`:
   * texture-free and anchored in WORLD space, so a feature keeps its size on every surface
   * and no normal map has to be set up per surface. `null` for none (the default), which
   * compiles it out. A new preset recompiles; a new `strength` or `scale` does not.
   */
  get detail(): SurfaceDetail | null {
    return this._detail;
  }

  set detail(value: SurfaceDetail | null | undefined) {
    this._detail = value ?? null;
    const defines = this.defines as Record<string, unknown>;
    const compiled = () =>
      SURFACE_DETAIL_DEFINES.filter(key => key in defines).join();
    const before = compiled();
    applySurfaceDetail(
      this.uniforms as unknown as SurfaceDetailUniforms,
      defines,
      value ?? undefined,
    );
    if (compiled() !== before) this.needsUpdate = true;
  }

  // @ignore
  dispose(): void {
    super.dispose();
    this.uniforms.elevationTexture.value?.dispose();
  }

  // @ignore
  // The shared colour ramps: let go of by this renderer as it goes (shared-textures.ts).
  onBeforeRender(renderer: WebGLRenderer) {
    if (this.defines.USE_COLOR_RAMP) watchSharedTextures(renderer);
  }

  // @ignore
  onBeforeCompile() {
    if (this.map) {
      if (this.map.matrixAutoUpdate === true) {
        this.map.updateMatrix();
      }
      this.uniforms.mapTransform.value.copy(this.map.matrix);
    }
    if (this.normalMap) {
      if (this.normalMap.matrixAutoUpdate === true) {
        this.normalMap.updateMatrix();
      }
      this.uniforms.normalMapTransform.value.copy(this.normalMap.matrix);
    }
  }
}
