// A geographic tile layer (GeoTileLayer): each pixel's colour from the layer's own sampling
// (GEO_TILE_SAMPLE_CHUNK, put in by createGeoTileMaterial: `vec4 geoTileSample(float slot,
// vec2 uv, float texelMetres)`, premultiplied). While a tile replaces another
// (TileTransitions), the other's look at the same place is mixed in: a soft swap between
// levels of detail, nothing drawn twice. With GEO_TILE_WATER it is seen through the sea as
// the seabed under it is (the relief's own water: relief-fragment.glsl), and wired for the
// OITRenderPass. Draped on the relief and drawn into its overlay (GEO_TILE_OVERLAY, DrapeOverlay),
// which the relief composites, its depth alone first, then its colour. Flat, under a Scenery, what
// lies past the globe's horizon is left out (vGeoTileSeen): no depth hides it past the far plane.
// Picked (GEO_TILE_PICK, GeoTilePickingMaterial), the id the layer's `geoTilePick` gives each
// pixel instead of a colour.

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

#ifdef GEO_TILE_OVERLAY
// Drawn into the relief's overlay (DrapeOverlay): 1 while its depth alone is drawn, the nearest
// surface of the relief any of the layers draws there, whatever the layer's colour.
uniform float uGeoTileDepthPass;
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
#ifndef GEO_TILE_DATA
// Flat: how far the pixel lies on the camera's side of the globe's horizon, metres
// (geo-tile-vertex.glsl): further past it than the slack, the Earth hides it. Draped, the relief
// it lies on decides.
varying float vGeoTileSeen;
#define GEO_TILE_SEEN_SLACK 2.0
#endif
// Its tile's place for patterns (geoTilePlaceInto): its north-west corner, metres east (by
// uGeoTilePlaceEast, the cosine of the anchor's latitude) and north of the layer's anchor, modulo
// 1024 m (xy) and 2^24 m (zw); and its span along a meridian, metres.
flat varying vec4 vGeoTilePlace;
flat varying float vGeoTilePlaceSpan;
uniform float uGeoTilePlaceEast;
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

// Metres across the tile, east and north, per unit of `uv` (east and south).
vec2 geoTileSpanMetres() {
  return vec2(vGeoTilePlaceSpan * uGeoTilePlaceEast, -vGeoTilePlaceSpan);
}

// Where `uv` across the tile lies for a pattern, metres east and north of the layer's anchor,
// modulo 1024 m: exact for periods of a power of two metres up to 1024 (a pattern repeating
// every such period, along whole multiples of east and north, runs on across tiles).
vec2 geoTilePlaceFine(vec2 uv) {
  return vGeoTilePlace.xy + uv * geoTileSpanMetres();
}

// The same modulo 2^24 m, for periods past 1024 m (to a metre).
vec2 geoTilePlaceCoarse(vec2 uv) {
  return vGeoTilePlace.zw + uv * geoTileSpanMetres();
}

GEO_TILE_SAMPLE_CHUNK

#ifdef GEO_TILE_PICK
// Picked (GeoTilePickingMaterial, for the EventEmitter): `emitterId` plus the id the layer's
// `geoTilePick` gives the pixel, and where it lies; nothing where it gives none, nor where the
// layer draws nothing (the same clips as its colour's).
uniform float emitterId;

void main() {
  #include <logdepthbuf_fragment>
  #ifdef GEO_TILE_DATA
  float reliefGround = geoTileReliefGround();
  #endif
  float picked = geoTilePick(vGeoTileSlot, vGeoTileUv, vGeoTileTexelMetres.x);
  #ifdef GEO_TILE_DATA
  if(any(lessThan(vGeoTileLocal, vGeoTileClip.xy)) || any(greaterThanEqual(vGeoTileLocal, vGeoTileClip.zw)))
    discard;
  if(reliefGround > uGeoTileMaxGround)
    discard;
  #else
  if(vGeoTileSeen < -GEO_TILE_SEEN_SLACK)
    discard;
  #endif
  if(picked < 0.0 || uGeoTileOpacity <= 0.0)
    discard;
  gl_FragColor = vec4(emitterId + picked, vGeoTileWorld);
}
#else
void main() {
  #include <logdepthbuf_fragment>
  #ifdef GEO_TILE_OVERLAY
  if(uGeoTileDepthPass > 0.5) {
    #ifndef GEO_TILE_DATA
    // Not the nearest surface where the Earth hides it.
    if(vGeoTileSeen < -GEO_TILE_SEEN_SLACK)
      discard;
    #endif
    gl_FragColor = vec4(0.0);
    return;
  }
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
  #else
  // Past the globe's horizon: hidden by the Earth. Left after the samples, as the clip above.
  if(vGeoTileSeen < -GEO_TILE_SEEN_SLACK)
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
  gl_FragColor = vec4(rgb, alpha);

  #include <tonemapping_fragment>
  #ifdef GEO_TILE_WATER
  gl_FragColor.rgb = sceneryWallFogged(gl_FragColor.rgb, sceneFogDepth(vGeoTileWorld));
  #endif
  #include <colorspace_fragment>
  #ifdef GEO_TILE_WATER
  gl_FragColor.rgb = sceneFogged(gl_FragColor.rgb, sceneFogDepth(vGeoTileWorld));
  #endif
  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
#endif
