// A geographic tile layer (GeoTileLayer), flat: one patch per square drawn — a tile, or, draped,
// the part of it where no relief's draw lies under it — each node placed on the globe where its
// latitude and longitude lie (globeGeodetic), at `uGeoTileHeight` over the sea's level, never
// below `uGeoTileFloor` (draped on the relief's draws: geo-tile-data-vertex.glsl). Then drawn
// toward the camera by a lift, so the surface it lies on does not cut through it: a move of
// the vertex, not a depth bias, so it holds with any depth buffer — linear, logarithmic or
// reversed. Under a Scenery what lies past the globe's horizon is left out (vGeoTileSeen).
// ⚠️ Assumes the default `up` (+Y).

#include <common>
#include <logdepthbuf_pars_vertex>
#include ../../../sdk/materials/shaderLib/globe.glsl
#include ../../../sdk/materials/shaderLib/depth.glsl
#include ../../../sdk/materials/shaderLib/geo-tile.glsl
#include ./geo-reveal.glsl

uniform float uGeoTileCells;
uniform float uGeoTileHeight;
uniform float uGeoTileFloor;
uniform float uGeoTileSize;
// How far toward the camera it is drawn: in world units, and per world unit of distance.
uniform vec2 uGeoTileLift;
// 1 while the globe hides what lies past its horizon (under a Scenery): see vGeoTileSeen.
uniform float uGeoTileOcclude;

// The square (geoTileOffsets): its west and east edges' longitude, its tile's blend from
// the tile it replaces (TileTransitions: 0 that tile's look, 1 its own) and its tile's slot;
// and its north edge's, middle's and south edge's latitude.
attribute vec4 layerTile;
attribute vec3 layerTileChi;
// Where it lies in its tile's data, and in the data of the tile that blends from (with that
// tile's slot, -1 for none): tileOffsetIn.
attribute vec3 layerTileUv;
attribute vec4 layerTileFrom;
// Its tile's place for patterns, modulo 1024 m and 2^24 m (geoTilePlaceInto), and its span along a
// meridian in metres.
attribute vec4 layerTilePlace;
attribute float layerTilePlaceSpan;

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
// How far it lies on the camera's side of the globe's horizon, metres (globeHorizonSide, before
// the lift): below 0, hidden by the Earth. Exact per pixel, interpolated. Past the far plane no
// depth hides the far side of the Earth, nor in the relief's overlay at all. Large while
// `uGeoTileOcclude` is off.
varying float vGeoTileSeen;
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

void main() {
  vec2 t = position.xz / uGeoTileCells;
  float height = max(uGeoTileHeight, uGeoTileFloor);
  // Revealed as a map, on the sea where it lies under it.
  height = geoRevealHeight(height);
  vec3 world = globeGeodetic(geoTileOffset(layerTile.xy, layerTileChi, t), height);
  vGeoTileWorld = world;
  vGeoTileSeen = uGeoTileOcclude > 0.5 ? globeHorizonSide(cameraPosition, world, height) : 1e30;
  #ifdef GEO_TILE_WATER
  vGeoTileGround = height;
  #endif
  #ifndef GEO_TILE_OVERLAY
  // Drawn into the relief's overlay (past its draws, composited by its overview), none: nothing
  // there to cut through it.
  vec3 toCamera = cameraPosition - world;
  float away = max(length(toCamera), 1e-6);
  // Never as far as the camera: half the way at the most.
  float lift = min(uGeoTileLift.x + uGeoTileLift.y * away, 0.5 * away);
  world += toCamera / away * lift;
  #endif

  vGeoTileUv = layerTileUv.xy + t * layerTileUv.z;
  vGeoTileFromUv = layerTileFrom.xy + t * layerTileFrom.z;
  vGeoTileSlot = layerTile.w;
  vGeoTileBlend = layerTile.z;
  vGeoTileFromSlot = layerTileFrom.w;
  vGeoTilePlace = layerTilePlace;
  vGeoTilePlaceSpan = layerTilePlaceSpan;
  // The square's span along a meridian, over the part of each tile's data it holds.
  float span = abs(layerTileChi.z - layerTileChi.x) * uGlobe.x;
  vGeoTileTexelMetres = span / uGeoTileSize / vec2(layerTileUv.z, max(layerTileFrom.z, 1e-9));

  vec4 view = viewMatrix * vec4(world, 1.0);
  #ifdef USE_OIT
  vViewPosition = -view.xyz;
  #endif
  gl_Position = projectionMatrix * view;
  // ⚠️ Far off, clip z rounds past w in fp32 and clips vertices at random (as the relief's).
  gl_Position = depthInsideFarClip(gl_Position, 1e-7);
  #include <logdepthbuf_vertex>
}
