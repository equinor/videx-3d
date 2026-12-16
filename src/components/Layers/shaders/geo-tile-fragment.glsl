// A geographic tile layer (GeoTileLayer): each pixel's colour from the layer's own sampling
// (GEO_TILE_SAMPLE_CHUNK, put in by createGeoTileMaterial: `vec4 geoTileSample(float slot,
// vec2 uv, float texelMetres)`, premultiplied). While a tile replaces another
// (TileTransitions), the other's look at the same place is mixed in: a soft swap between
// levels of detail, nothing drawn twice. With GEO_TILE_WATER it is seen through the sea as
// the seabed under it is (the relief's own water: relief-fragment.glsl), and wired for the
// OITRenderPass.

#include <common>
#include <logdepthbuf_pars_fragment>
#ifdef GEO_TILE_WATER
#include ../../Scenery/shaders/scenery.glsl
#include ./geo-water.glsl
#endif
#ifdef USE_OIT
// View-space position, which the OIT pipeline sorts by.
varying vec3 vViewPosition;
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif

#ifdef GEO_TILE_DATA
// Draped in a Scenery with a sea (uGeoTileSea 1): land the relief draws in front of the sea (low
// land met just past where the view meets the sea's level, its triangles sagging under it) is
// drawn at the sea's depth there (relief-fragment.glsl, `clears`), so a draped layer lying on
// those triangles would lose to it: it is drawn there nearer still, by ten times RELIEF_DEPTH_TIE —
// its sea's distance is found from the globe's shape, the relief's from the stage's, and less tied
// with it (speckled islands, 2026-12-16). Drawn over the see-through objects, it meets only what is
// opaque there: 1.5 m nearer from 15 km.
#define GEO_TILE_LAND_TIE 1e-4
#include ../../../sdk/materials/shaderLib/depth.glsl
// three declares it for the vertex shader only, and sets it here by its name.
uniform mat4 projectionMatrix;
// The Scenery's sea's water (its uScenerySeaWater, the same object): 0 with none.
uniform float uGeoTileSea;
// The relief tile's cell along a meridian, and the most its triangles may lie off its data,
// metres (its row's texels 1 and 4).
flat varying float vGeoTileReliefCell;
flat varying float vGeoTileReliefError;
// The globe's uniforms under the layer's names (the same objects: geo-tile-layer.ts), so the
// sample chunk may include globe.glsl itself (the graticule's does).
uniform vec4 uGeoTileGlobe;
uniform vec4 uGeoTileGlobeDisc;
uniform vec3 uGeoTileGlobeUp;

// globe.glsl's globeAltitude, from those.
float geoTileAltitude(vec3 p) {
  vec3 v = p - uGeoTileGlobeDisc.xyz;
  float h = dot(v, uGeoTileGlobeUp);
  if(uGeoTileGlobe.w < 0.5)
    return h;
  vec3 across = v - uGeoTileGlobeUp * h;
  float d2 = dot(across, across);
  if(d2 <= uGeoTileGlobe.z && h > -uGeoTileGlobe.y)
    return h;
  float hs = h + uGeoTileGlobe.y;
  return (d2 - uGeoTileGlobe.z + h * (h + 2.0 * uGeoTileGlobe.y)) / (sqrt(d2 + hs * hs) + uGeoTileGlobe.x);
}

// How far along `dir` from the camera the view meets the sea's level: the level plane over the
// disc, the sphere beyond it (as globeAltitude takes them); 1e30 where it never does.
float geoTileSeaAlong(vec3 dir) {
  vec3 up = uGeoTileGlobeUp;
  float down = -dot(dir, up);
  float plane = down > 0.0 ? dot(cameraPosition - uGeoTileGlobeDisc.xyz, up) / down : 1e30;
  if(uGeoTileGlobe.w < 0.5)
    return plane;
  vec3 hit = cameraPosition + dir * plane - uGeoTileGlobeDisc.xyz;
  vec3 across = hit - up * dot(hit, up);
  if(plane < 1e30 && dot(across, across) <= uGeoTileGlobe.z)
    return plane;
  vec3 centre = uGeoTileGlobeDisc.xyz - up * uGeoTileGlobe.y;
  vec3 oc = cameraPosition - centre;
  float b = dot(oc, dir);
  float c = dot(oc, oc) - uGeoTileGlobe.x * uGeoTileGlobe.x;
  float disc = b * b - c;
  if(disc < 0.0)
    return 1e30;
  float t = -b - sqrt(disc);
  return t > 0.0 ? t : 1e30;
}
#endif
uniform highp sampler2DArray uGeoTiles;
// Texels along a tile's side, its border aside.
uniform float uGeoTileSize;
// The whole layer's opacity.
uniform float uGeoTileOpacity;

varying vec2 vGeoTileUv;
varying vec2 vGeoTileFromUv;
flat varying float vGeoTileSlot;
flat varying float vGeoTileBlend;
flat varying float vGeoTileFromSlot;
flat varying vec2 vGeoTileTexelMetres;
// Where the pixel lies on the Earth, before the lift: for a sample of where it is.
varying vec3 vGeoTileWorld;
#ifdef GEO_TILE_WATER
varying float vGeoTileGround;
#endif
#ifdef GEO_TILE_DATA
// Draped on the data tiles (geo-tile-data-vertex.glsl): across the relief tile's grid, and the
// part of it this draw keeps (west, north, east, south). Neighbouring draws keep parts that meet
// on the same values, so every pixel is drawn once. Open (-1, 2) along the relief square's own
// edges: a cut there would leave MSAA's edge pixels, shaded at their centre off the triangle, to
// neither square.
varying vec2 vGeoTileLocal;
flat varying vec4 vGeoTileClip;
// The most the relief's ground may be for the layer to be drawn there (GeoTileLayer's
// `maxGround`), judged as the relief tells land from sea: its tile's height texels under the
// pixel, bilinear (relief-tiles.glsl's reliefTileHeightIn), not its triangles.
uniform float uGeoTileMaxGround;
uniform highp sampler2DArray uReliefTileHeights;
uniform float uReliefTileNodes;
varying vec2 vGeoTileReliefNode;
flat varying float vGeoTileReliefSlot;

float geoTileReliefGround() {
  vec2 texel = clamp(vGeoTileReliefNode - 0.5, vec2(0.0), vec2(uReliefTileNodes - 1.001));
  ivec2 base = ivec2(floor(texel));
  vec2 f = texel - vec2(base);
  int slot = int(vGeoTileReliefSlot + 0.5);
  float h00 = texelFetch(uReliefTileHeights, ivec3(base, slot), 0).r;
  float h10 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(1, 0), slot), 0).r;
  float h01 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(0, 1), slot), 0).r;
  float h11 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(1, 1), slot), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
#endif

// Where `uv` across a tile lies in its texels, its border counted: a texel's middle at
// (i + 0.5, j + 0.5).
vec2 geoTileTexel(vec2 uv) {
  return uv * uGeoTileSize + 1.0;
}

// The tile in `slot`'s texels at `uv`, filtered as the layer's format is.
vec4 geoTileRead(float slot, vec2 uv) {
  return texture(uGeoTiles, vec3(geoTileTexel(uv) / (uGeoTileSize + 2.0), slot));
}

// The texel of the tile in `slot` under `uv`, unfiltered.
vec4 geoTileFetch(float slot, vec2 uv) {
  ivec2 node = clamp(ivec2(geoTileTexel(uv)), ivec2(0), ivec2(int(uGeoTileSize) + 1));
  return texelFetch(uGeoTiles, ivec3(node, int(slot + 0.5)), 0);
}

GEO_TILE_SAMPLE_CHUNK

void main() {
  #include <logdepthbuf_fragment>
  #if defined(GEO_TILE_LAND_TIE) && !defined(USE_LOGARITHMIC_DEPTH_BUFFER)
  gl_FragDepth = gl_FragCoord.z;
  #endif
  #ifdef GEO_TILE_DATA
  // Where the ground is above `maxGround`: none of it, smoothed over a pixel. Taken before any
  // branch, as its derivative needs.
  float reliefGround = geoTileReliefGround();
  float underMax = clamp((uGeoTileMaxGround - reliefGround) / max(fwidth(reliefGround), 1e-3) + 0.5, 0.0, 1.0);
  #endif
  vec4 color = geoTileSample(vGeoTileSlot, vGeoTileUv, vGeoTileTexelMetres.x);
  if(vGeoTileBlend < 1.0) {
    // The look it replaces: its source's at this place, or nothing (a fade-in).
    vec4 from = vGeoTileFromSlot >= 0.0 ? geoTileSample(vGeoTileFromSlot, vGeoTileFromUv, vGeoTileTexelMetres.y) : vec4(0.0);
    color = mix(from, color, vGeoTileBlend);
  }
  #ifdef GEO_TILE_DATA
  // Outside the part this draw keeps: another draw's. Left after the samples, whose derivatives
  // must be taken before any pixel of a quad leaves.
  if(any(lessThan(vGeoTileLocal, vGeoTileClip.xy)) || any(greaterThanEqual(vGeoTileLocal, vGeoTileClip.zw)))
    discard;
  #endif
  float alpha = color.a * uGeoTileOpacity;
  #ifdef GEO_TILE_DATA
  alpha *= underMax;
  #endif
  if(alpha <= 0.0)
    discard;
  vec3 rgb = color.rgb / max(color.a, 1e-4);
  #ifdef GEO_TILE_WATER
  rgb = geoThroughWater(rgb, alpha, vGeoTileWorld, vGeoTileGround);
  if(alpha <= 0.0)
    discard;
  #endif
  #ifdef GEO_TILE_LAND_TIE
  // As the relief tells it (relief-fragment.glsl, `clears`): land by its data, met past the sea's
  // level from above it — within two of its tile's cells of it, or with the view between the two
  // never deeper under the level than its triangles may lie off the data (a coast whose triangles
  // sag under it; low land on the tile where the view meets it). Land past the horizon, reached
  // only far under the sea's bulge, keeps its depth, as the relief's does.
  if(uGeoTileSea > 0.5 && reliefGround >= 0.0 && geoTileAltitude(cameraPosition) > 0.0) {
    vec3 toLand = vGeoTileWorld - cameraPosition;
    float landDist = length(toLand);
    vec3 viewDir = toLand / max(landDist, 1e-6);
    float seaDist = geoTileSeaAlong(viewDir);
    if(seaDist < landDist * 1.0001) {
      bool clears = landDist - seaDist < 2.0 * vGeoTileReliefCell;
      if(!clears) {
        vec3 centre = uGeoTileGlobeDisc.xyz - uGeoTileGlobeUp * uGeoTileGlobe.y;
        float nearest = dot(cameraPosition - centre, viewDir);
        float deepest = min(geoTileAltitude(vGeoTileWorld), geoTileAltitude(cameraPosition + viewDir * clamp(-nearest, seaDist, landDist)));
        clears = deepest >= -(1.0 + 1.5 * vGeoTileReliefError);
      }
      if(clears)
        gl_FragDepth = depthOfView(projectionMatrix, mat3(viewMatrix) * viewDir * (min(seaDist, landDist) * (1.0 - GEO_TILE_LAND_TIE)));
    }
  }
  #endif
  gl_FragColor = vec4(rgb, alpha);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
