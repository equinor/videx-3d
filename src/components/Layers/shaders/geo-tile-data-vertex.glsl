// A geographic tile layer (GeoTileLayer) draped on the relief's data tiles (GEO_TILE_DATA): the
// relief's own draws drawn again (GeoTileDataMirror), the same geometry and the same row of the
// relief's draws (`uDataDraws`, data-tile-mesh-vertex.glsl) for each, so every vertex lies where
// the relief draws it, through its morphs and swaps (dataTileVertexHeight). A draw is the part of
// a relief draw under one of the layer's tiles: its row in `uGeoTileDraws` says which relief row,
// the layer's tile (its slot, where the relief tile's grid lies across it, its blend from the tile
// it replaces) and the part of the relief tile's grid it keeps (its clip, kept by the fragment
// shader). Skirts hang below their edges as the relief's do, shaded as their edges: the layer
// closes the cracks the relief closes. Never below
// `uGeoTileFloor`, revealed as a map and lifted toward the camera as the layer's patches are
// (geo-tile-vertex.glsl); drawn into the relief's overlay (GEO_TILE_OVERLAY), none of that: it lies
// where the relief draws, and the relief composites it where their depths are the same.
// ⚠️ Assumes the default `up` (+Y).

#include <common>
#include <batching_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include ../../../sdk/materials/shaderLib/globe.glsl
#include ../../../sdk/materials/shaderLib/depth.glsl
#include ../../../sdk/materials/shaderLib/geo-tile.glsl
#include ../../Scenery/shaders/data-tile-height.glsl
#include ./geo-reveal.glsl

attribute float height;
attribute float coarser;
attribute float start;
attribute float skirt;

// The relief's draws, a row of 6 texels each (DataTileBatch), and the layer's, 4 each
// (GeoTileDataMirror): 0 the relief's row, the layer tile's slot, its blend and the slot of the
// tile it blends from; 1 where the relief tile's grid lies across the layer tile (an offset, then
// a scale) and the scale across the tile it blends from; 2 that one's offset; 3 the part of the
// relief tile's grid kept (west, north, east, south, 0 to 1 across it; -1 and 2 where it runs
// to the square's own edge, which is never cut); 4 the layer tile's place for patterns, modulo 1024 m
// and 2^24 m (geoTilePlaceInto), 5 its span along a meridian, metres.
uniform highp sampler2D uDataDraws;
uniform highp sampler2D uGeoTileDraws;
uniform float uReliefTileCells;
uniform float uGeoTileFloor;
uniform float uGeoTileSize;
// How far toward the camera it is drawn: in world units, and per world unit of distance.
uniform vec2 uGeoTileLift;

// Across its tile's data, and across the data of the tile it blends from.
varying vec2 vGeoTileUv;
varying vec2 vGeoTileFromUv;
flat varying float vGeoTileSlot;
flat varying float vGeoTileBlend;
flat varying float vGeoTileFromSlot;
// A texel's width along a meridian, in metres: of its tile, and of the tile it blends from.
flat varying vec2 vGeoTileTexelMetres;
// Where it lies on the Earth, before the lift: for a sample of where a pixel is.
varying vec3 vGeoTileWorld;
// Across the relief tile's grid, and the part of it this draw keeps.
varying vec2 vGeoTileLocal;
// Where the relief tile's height texels are read, and its slot: the ground under the pixel as the
// relief tells land from sea (`maxGround`).
varying vec2 vGeoTileReliefNode;
flat varying float vGeoTileReliefSlot;
flat varying vec4 vGeoTileClip;
// The layer tile's place for patterns, and its span (geo-tile-fragment.glsl's geoTilePlaceFine).
flat varying vec4 vGeoTilePlace;
flat varying float vGeoTilePlaceSpan;
#ifdef GEO_TILE_WATER
// Its height over the sea.
varying float vGeoTileGround;
#endif
#ifdef USE_OIT
// View-space position, which the OIT pipeline sorts by.
varying vec3 vViewPosition;
#endif
#ifdef GEO_TILE_OVERLAY
// Every layer in the overlay at the same depth where it draws the same surface: its depth pass
// is the nearest any of them draws, which its colour pass is tested against.
invariant gl_Position;
#endif

void main() {
  int draw = int(getIndirectIndex(gl_DrawID) + 0.5);
  vec4 layer = texelFetch(uGeoTileDraws, ivec2(0, draw), 0);
  vec4 across = texelFetch(uGeoTileDraws, ivec2(1, draw), 0);
  vec4 fromAcross = texelFetch(uGeoTileDraws, ivec2(2, draw), 0);
  vGeoTileClip = texelFetch(uGeoTileDraws, ivec2(3, draw), 0);
  vGeoTilePlace = texelFetch(uGeoTileDraws, ivec2(4, draw), 0);
  vGeoTilePlaceSpan = texelFetch(uGeoTileDraws, ivec2(5, draw), 0).x;
  int row = int(layer.x + 0.5);
  vec4 place = texelFetch(uDataDraws, ivec2(0, row), 0);
  vec4 tile = texelFetch(uDataDraws, ivec2(1, row), 0);
  vec4 blend = texelFetch(uDataDraws, ivec2(2, row), 0);
  vec3 chi = vec3(place.zw, tile.x);

  vec2 local = position.xy / uReliefTileCells;
  vec2 offset = geoTileOffset(place.xy, chi, local);
  // A skirt's vertex is its twin on the edge (its uv, its place on the Earth: shaded as its
  // edge), hung below it as the relief hangs it (data-tile-mesh-vertex.glsl): a crack between
  // two squares the relief closes with its skirts is closed here too.
  float ground = dataTileVertexHeight(offset, height, coarser, start, skirt, blend);
  #ifndef GEO_TILE_OVERLAY
  ground = max(ground, uGeoTileFloor);
  // Revealed as a map, on the sea where it lies under it.
  ground = geoRevealHeight(ground);
  #endif
  vec3 world = globeGeodetic(offset, ground);
  vGeoTileWorld = world;
  #ifdef GEO_TILE_WATER
  vGeoTileGround = ground;
  #endif
  vec4 skirts = texelFetch(uDataDraws, ivec2(5, row), 0);
  float hang = skirt > 0.5 && skirt < 4.5 ? dot(skirts, vec4(equal(vec4(skirt), vec4(1.0, 2.0, 3.0, 4.0)))) : 0.0;
  vec3 drawn = hang > 0.0 ? globeGeodetic(offset, ground - hang) : world;
  #ifndef GEO_TILE_OVERLAY
  vec3 toCamera = cameraPosition - drawn;
  float away = max(length(toCamera), 1e-6);
  // Never as far as the camera: half the way at the most.
  float lift = min(uGeoTileLift.x + uGeoTileLift.y * away, 0.5 * away);
  drawn += toCamera / away * lift;
  #endif

  vGeoTileLocal = local;
  vGeoTileReliefNode = position.xy + 1.5;
  vGeoTileReliefSlot = tile.y;
  vGeoTileUv = across.xy + local * across.z;
  vGeoTileFromUv = fromAcross.xy + local * across.w;
  vGeoTileSlot = layer.y;
  vGeoTileBlend = layer.z;
  vGeoTileFromSlot = layer.w;
  // The relief tile's span along a meridian, over the part of each layer tile's data it holds.
  float span = abs(chi.z - chi.x) * uGlobe.x;
  vGeoTileTexelMetres = span / uGeoTileSize / vec2(across.z, max(across.w, 1e-9));

  vec4 view = viewMatrix * vec4(drawn, 1.0);
  #ifdef USE_OIT
  vViewPosition = -view.xyz;
  #endif
  gl_Position = projectionMatrix * view;
  // ⚠️ Far off, clip z rounds past w in fp32 and clips vertices at random (as the relief's).
  gl_Position = depthInsideFarClip(gl_Position, 1e-7);
  #include <logdepthbuf_vertex>
}
