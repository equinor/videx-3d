// A map's relief (GeoMap): the ground at each pixel from the relief's tiles — the stage's own,
// its layers merged over its base in longitude and latitude — read through an index of the
// tiles drawn (../../../Scenery/shaders/relief-atlas.glsl), looked as the stage looks them
// (SceneryReliefLooks: a colour ramp by height, contours), then either:
// - shaded: the colour, lit from the upper left of the screen by the ground's slope, from the
//   tiles' normals: the ground is read once;
// - outline: the coast and the contours as lines over a faint land fill: the coast from the
//   four neighbouring pixels, so the ground is read five times.
// Drawn on its own canvas, on demand, so it costs nothing while the view holds still.

#include <common>
#include ../../../Scenery/shaders/relief-atlas.glsl
#include ../../../../sdk/materials/shaderLib/color-ramp.glsl
#include ../../../../sdk/materials/shaderLib/contours.glsl
// Longitudes and latitudes by atanPrecise: the GPU's own atan and asin are off by tens of
// metres to hundreds on the Earth, a pixel or two of a wide view (precise-angles.glsl).
#include ../../../../sdk/materials/shaderLib/precise-angles.glsl
#include ./geo-map-place.glsl

// The looks (SceneryReliefLooks), as relief-fragment.glsl reads them: a column per look, 0
// the relief's own and 1 + i its layer i's.
uniform highp sampler2D uReliefLook;
uniform sampler2D uColorRamps;

// x: 0 shaded, 1 outline; y: the slope's vertical exaggeration; z: how strongly the slope
// shades, 0 to 1; w: ground metres a device pixel spans.
uniform vec4 uGeoMap;
// The sea's colour where the look's seabed takes it, darkened with depth.
uniform vec3 uSeaColor;
// Outline mode: the line's colour, and the land's fill (rgb, alpha).
uniform vec3 uOutlineColor;
uniform vec4 uOutlineFill;

// How far below the sea the seabed's colour darkens to half.
#define GEO_MAP_BED_DARKEN 600.0
// The light's direction on the screen: from the upper left, a little above it.
#define GEO_MAP_LIGHT normalize(vec3(-0.55, 0.65, 0.6))

vec4 geoMapLookRow(int look, int row) {
  return texelFetch(uReliefLook, ivec2(look, row), 0);
}

// The colour of ground `height` metres from the sea's level by look `look`.
vec3 geoMapAlbedo(float height, int look) {
  vec4 landRamp = geoMapLookRow(look, 0);
  vec4 bedRamp = geoMapLookRow(look, 2);
  vec3 land = landRamp.x >= 0.0 ? colorRampAt(uColorRamps, landRamp, height) : geoMapLookRow(look, 1).rgb;
  vec3 bed = uSeaColor;
  if(bedRamp.x >= 0.0)
    bed = colorRampAt(uColorRamps, bedRamp, height);
  else if(bedRamp.x > -1.5)
    bed *= mix(1.0, 0.5, smoothstep(0.0, GEO_MAP_BED_DARKEN, -height));
  return mix(bed, land, smoothstep(-1.0, 1.0, height));
}

// How much of the pixel look `look`'s contour lines cover, for ground `height` whose gradient
// on the screen is `gHeight` (metres a pixel); none on the seabed if the look says so.
float geoMapContourCover(float height, float gHeight, int look) {
  vec4 lines = geoMapLookRow(look, 3);
  if(lines.x <= 0.0 || (height < 0.0 && lines.w < 0.5))
    return 0.0;
  return contourCover(height, gHeight, lines.x, lines.y, lines.z);
}

// The ground at `geo` (degrees east and north of the view's middle).
vec4 geoMapGround(vec2 geo) {
  return reliefAtlasGround(geoMapAtlasAt(geo));
}

void main() {
  // Before anything branches: the outline's derivatives.
  float onMap = geoMapOnMap(vPlane);
  // Where the pixel lies, degrees east and north of the middle.
  vec2 geo = geoMapGeo();
  // A pixel's step across and up the screen, in degrees; the short way round where the
  // longitude wraps between neighbouring pixels.
  vec2 stepX = dFdx(geo);
  vec2 stepY = dFdy(geo);
  stepX.x -= 360.0 * floor(stepX.x / 360.0 + 0.5);
  stepY.x -= 360.0 * floor(stepY.x / 360.0 + 0.5);

  vec4 ground = geoMapGround(geo);
  float height = ground.x;
  int look = int(ground.z + 0.5);
  // Metres up per pixel across and up the screen: from the tiles' normals, filtered between
  // their nodes as the stage shades them, so the slope runs on smoothly across cells and
  // tiles; the heights' own differences are faceted, a cell to a facet.
  vec3 n = reliefAtlasNormal(geoMapAtlasAt(geo));
  vec2 rise = vec2(-n.x, n.z) / max(n.y, 1e-3);
  float metresPerDegree = 6371008.8 * PI / 180.0;
  vec2 toMetres = vec2(cos(radians(uGeoMapLatitude + geo.y)), 1.0) * metresPerDegree;
  vec2 slope = vec2(dot(rise, stepX * toMetres), dot(rise, stepY * toMetres));
  float cover = smoothstep(0.0, 0.5, ground.y);
  float lines = geoMapContourCover(height, length(slope), look);

  vec4 color;
  // The mode is the same over the whole draw: a branch every pixel takes alike.
  if(uGeoMap.x < 0.5) {
    vec3 albedo = geoMapAlbedo(height, look);
    vec4 shade = geoMapLookRow(look, 4);
    albedo = contourShade(albedo, lines, int(geoMapLookRow(look, 1).w + 0.5), shade.w, shade.rgb);
    vec2 gradient = slope / uGeoMap.w * uGeoMap.y;
    vec3 normal = normalize(vec3(-gradient, 1.0));
    float lit = dot(normal, GEO_MAP_LIGHT) / GEO_MAP_LIGHT.z;
    color = vec4(albedo * mix(1.0, clamp(lit, 0.25, 1.6), uGeoMap.z), cover);
  } else {
    // The coast: where the land's edge passes between this pixel and a neighbour.
    float east = geoMapGround(geo + stepX).x;
    float west = geoMapGround(geo - stepX).x;
    float north = geoMapGround(geo + stepY).x;
    float south = geoMapGround(geo - stepY).x;
    bool land = height >= 0.0;
    bool coast = land != (east >= 0.0) || land != (west >= 0.0) || land != (north >= 0.0) || land != (south >= 0.0);
    float line = coast ? 1.0 : lines * 0.6;
    float fill = land ? uOutlineFill.a : 0.0;
    vec3 rgb = mix(uOutlineFill.rgb, uOutlineColor, line);
    color = vec4(rgb, mix(fill, 1.0, line) * cover);
  }

  gl_FragColor = color;
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
  // Premultiplied, and added to the other view's while they cross-fade.
  gl_FragColor *= uGeoMapOpacity * onMap;
}
