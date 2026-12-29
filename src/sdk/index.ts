/**
 * @module sdk
 */
export * from './companion/companion';
export {
  exposeCompanion,
  type AnyCompanionTask,
  type CompanionReply,
  type CompanionRequest,
  type CompanionScope,
  type CompanionTask,
} from './companion/companion-task';
export * from './data/DataLoader';
export * from './data/GeneratorRegistry';
export * from './data/helpers/formations-helpers';
export * from './data/helpers/well-helpers';
export * from './data/Store';
export * from './data/types';
export * from './data/relief/clip-relief';
export * from './data/relief/function-relief';
export * from './data/relief/grid-to-relief';
export * from './data/relief/irapbin-to-relief';
export { reliefWindow } from './data/relief/relief-window';
export * from './data/relief/reproject-relief';
export * from './data/relief/stack-layer-to-relief';
export * from './data/relief/surface-to-relief';

export * from './geometries/boundary';
export * from './geometries/boundary-loops';
export * from './geometries/curve/curve-3d';
export * from './geometries/curve/tube-geometry';
export * from './geometries/delatin';
export * from './geometries/fence';
export * from './geometries/geometry';
export * from './geometries/geometry-footprint';
export * from './geometries/geometry-attributes';
export * from './geometries/grid-sampling';
export * from './geometries/water-geometry';
export * from './geometries/water-geometry-deprecated';
export {
  getTypedArrayFromBuffer,
  getTypedArrayType,
  packAttribute,
  packBufferGeometries,
  packBufferGeometry,
  packBufferGeometryLike,
  unpackBufferGeometries,
  unpackBufferGeometry,
  type BufferAttributeDrawRange,
  type BufferAttributeGroups,
  type BufferAttributeLike,
  type BufferGeometryLike,
  type PackedAttributes,
  type PackedBufferAttribute,
  type PackedBufferGeometry,
  type PackedBufferGeometryCollection,
} from './geometries/packing';
export * from './geometries/planar-geometry';
export * from './geometries/polygon-outline';
export {
  domeRelief,
  duneRelief,
  evaluateRelief,
  rampRelief,
  RELIEF_FEATURE_SIZE,
  reliefDepth,
  ridgeRelief,
  type DomeRelief,
  type NoiseRelief,
  type RampRelief,
  type ReliefBase,
  type ReliefKind,
  type ReliefSpec,
  type StackRelief,
} from './geometries/procedural-relief';
export * from './geometries/surface-clip';
export * from './geometries/surface-outline';
export * from './geometries/surface-sampler';
export * from './geometries/tessellation';
export * from './geometries/triangulate-grid';
export { triangulateGridDelaunay } from './geometries/triangulate-grid-delaunay';
export * from './geometries/tube-segment-geometry';
export {
  createWellboreOutline,
  createWellboreOutlineCoordinates,
  DEFAULT_OUTLINE_CELL_SIZE,
  type WellboreOutlineCoordinates,
  type WellboreOutlineMetrics,
  type WellboreOutlineOptions,
  type WellborePath,
} from './geometries/wellbore-outline';

export type { GeoFlowGrid } from './layers/flow-field';
export * from './layers/geo-features';
export * from './layers/geo-lines';
export * from './layers/geo-value-tiles';
export * from './layers/tracks';
export {
  buildVectorCells,
  GEO_SHAPE_FILL,
  GEO_SHAPE_LINE,
  GEO_SHAPE_POINT,
  geoPointLevels,
  geoShapesKey,
  packGeoShapes,
  VECTOR_CELLS_MARGIN,
  VECTOR_CELLS_MAX_EDGES,
  VECTOR_CELLS_MAX_ENTRIES,
  VECTOR_CELLS_REFERENCE,
  VECTOR_CELLS_SIZE,
  type GeoShapeInput,
  type GeoShapes,
  type VectorCells,
  type VectorCellsOptions,
} from './layers/vector-cells';

export {
  CameraManager,
  DEFAULT_FLY_DURATION,
  DEFAULT_FLY_INTERRUPT,
  type CameraDestination,
  type CameraFlyPlan,
} from './managers/CameraManager';
export {
  CameraNavigator,
  navigableControls,
  type CameraNavigatorOptions,
  type CameraNavigatorState,
  type NavigableControls,
} from './managers/CameraNavigator';
export {
  DEFAULT_CAMERA_BINDINGS,
  describeCameraKey,
  resolveCameraBindings,
  type CameraKey,
  type CameraModifier,
  type CameraNavigationBindings,
  type CameraNavigationBindingsInput,
  type CameraNavigationKeyAction,
} from './managers/camera-bindings';
export * from './managers/WellboreManager';

export * from './particles/particle-field';

export * from './projection/crs';
export * from './projection/geo-frame';
export * from './projection/globe';
export {
  earthAxis,
  earthView,
  groundUnder,
  northAt,
  overlookView,
  traceGlobeSurface,
  type GroundHeightAt,
} from './projection/globe-views';
export {
  mapViewFromPixel,
  mapViewLonLatAt,
  mapViewLonLatRuns,
  mapViewLonLatToPixel,
  mapViewMetresPerPixel,
  mapViewNear,
  mapViewToPixel,
  type MapOrientation,
  type MapSurface,
  type MapView,
  type MapViewProjection,
} from './projection/map-view';
export * from './projection/place-frame';

export * from './tiles/geo-tile-keys';

export * from './types/common';

export * from './utils/camera';
export { idToHexColor, randomColor } from './utils/colors';
export * from './utils/conversions';
export * from './utils/depth-buffer';
export * from './utils/depth-reader';
export * from './utils/elevation-map';
export * from './utils/glyphs';
export * from './utils/irapbin-parser';
export * from './utils/num-array';
export * from './utils/numbers';
export * from './utils/ray-ground';
export * from './utils/scene';
export * from './utils/segments';
export * from './utils/solar-position';
export * from './utils/strings';
export * from './utils/trajectory';
export * from './utils/trigonometry';
export * from './utils/typed-2d-array';
export * from './utils/typed-array';
export * from './utils/vector-operations';

export {
  CLOUD_COVER_OKTAS,
  CLOUD_LEVELS,
  CLOUD_TYPE_HEIGHTS,
  CLOUD_TYPE_LEVELS,
  cloudLayerPreset,
  cloudLayersByLevel,
  isSkyPreset,
  oktasToCover,
  SKY_PRESETS,
  WEATHER_LOCAL_RADIUS,
  WEATHER_SYSTEMS_DEFAULTS,
  WEATHER_SYSTEMS_PRESETS,
  weatherPreset,
  weatherPresetOf,
} from './weather/weather';
export type {
  CloudCover,
  CloudLayer,
  CloudLayersPreset,
  CloudLevel,
  CloudType,
  SkyPreset,
  SkyPresetWeather,
  WeatherAir,
  WeatherLocal,
  WeatherState,
  WeatherSwell,
  WeatherSystems,
  WeatherSystemsPreset,
  WeatherWind,
  WeatherWindAt,
  WeatherWindSource,
} from './weather/weather';
export {
  WeatherClock,
  WeatherClockSteps,
  type WeatherClockOptions,
} from './weather/weather-clock';
export {
  DEFAULT_WATER_OPTICS,
  type WaterOptics,
  type WaterTintBy,
} from './weather/water-optics';

export * from './materials/apply-globe';
export * from './materials/apply-particles';
export {
  applyWaterTint,
  sceneWaterBody,
  type WaterBody,
} from './materials/water-body';
export * from './materials/depth-material';
export * from './materials/tube-material';
export * from './materials/uv-material';
export * from './materials/background-gradient';
// Types the public API exposes in props, hooks and callbacks, from modules that are
// otherwise internal.
export type {
  DataTile,
  DataTileMesh,
  DataTileMeshPart,
} from './geometries/data-tile';
export type {
  LevelledBaseLevel,
  LevelledBaseMetrics,
} from './geometries/levelled-base';
export type { PackedBounds } from './geometries/packing';
export type {
  ReliefLayer,
  ReliefLayersSource,
  ReliefSource,
  ReliefTile,
  ReliefTileRead,
  ReliefTileSource,
} from './geometries/relief-tiles';
export type { SealMode } from './geometries/surface-seal';
export type { StackSyntheticLayer } from './geometries/surface-stack';
export type { SurfaceZoneMetrics } from './geometries/surface-zone';
export type { SurfaceZonePhase } from './geometries/surface-zone-streaming';
export type { TinSample } from './geometries/tin-sampler';
export type {
  LayerExtentVisibility,
  LayerReveal,
  LayerVisibility,
} from './layers/layer-visibility';
export type {
  HeightFieldClip,
  HeightFieldClipUniforms,
} from './materials/height-field-clip';
export type {
  SurfaceDetail,
  SurfaceDetailPreset,
} from './materials/surface-detail';
export type { MapPlane, MapProjection } from './projection/map-projections';
export type {
  TargetAnchorField,
  TargetAnchorOptions,
} from './projection/target-anchor';
export { CAMERA_PROBE_ORDER } from './utils/camera-site';
export type {
  CameraMedium,
  CameraProbe,
  CameraSite,
  CameraSiteStore,
  CameraWater,
} from './utils/camera-site';
export { SCENE_FOG_PRIORITY, SceneFog } from './utils/scene-fog';
export type { SceneFogClaim } from './utils/scene-fog';
export type { FenceSideName } from './utils/one-sided-offset';
export type { SeaSwell } from './weather/sea-spectrum';
export type { WaterQuality } from './weather/sea-state';
export type { WeatherGusts } from './weather/wind-field';
