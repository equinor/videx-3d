// The relief drawn from data tiles (the tiles redesign's prototype, documents/tiles-redesign.md;
// DataTilesRelief), in place of relief-tiles-vertex.glsl under the same fragment shaders: every
// varying they read is written as that shader writes it, so the look, the sky's air and water,
// the hollow and the lid are the same; only the triangles differ. One batched draw (three's
// BatchedMesh): per draw, its parameters in `uDataDraws` (DataTileBatch), a row of 6 texels:
//   0: the tile's west and east longitude, north and middle latitude on the conformal sphere
//   1: its south latitude, its slot, its depth (+ 0.5 holding all the data), its cell in metres
//   2: the distances the vertices its mesh adds blend toward the coarser mesh over, the first
//      of them (its vertex index), and the swap's blend (0 from `start`, 1 its own)
//   3: none (-1 for its slot): today's tile a swap's shading blends from; the data tiles' is
//      their own at once (reliefTileBlending), only their vertices move
//   4: x, the most its triangles may lie off the data, metres: its mesh's error, the coarser
//      mesh's it morphs toward, and the surface a swap starts from (DataTilesView)
//   5: metres its skirts hang on its west, east, north and south sides (dataTileSkirts)
// A fill (an ancestor's mesh drawn over a descendant's square) is its own geometry, the mesh cut
// to the square (dataTileFillGeometry), its skirts on the square's sides.
// A vertex's height: the vertices the mesh adds blend toward the coarser mesh's surface by
// distance, then from where a swap started — but on the border (a tile's sides, a fill's square's)
// neither: its own height always, so neighbours drawn with the same mesh meet whatever their
// distances and swaps, and the cracks left (meshes or depths apart) stay still, within the meshes'
// errors. A skirt vertex is its twin on the border, hung its side's depth below it (from below the
// ground, RELIEF_FROM_BELOW, raised above it; `uDataSkirts` 0 collapses it onto its edge), its
// foot `reach` cells along y past the side where the side bows sideways (the side facing the
// equator: a parallel, whose straight edges bow toward the pole; DataTileBatch), so it slopes
// down under the crack that opens; every varying but how far below its edge it lies
// (`vReliefSkirt`, which the sea's tests read) is its twin's, so a skirt is shaded as its edge
// is: under a pixel tall, the pixel's centre off it (4× MSAA) reads the edge, not a point
// extrapolated past it.
// ⚠️ Assumes the default `up` (+Y), as the stage does.

#include <common>
#include <batching_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include ../../../../sdk/materials/shaderLib/globe.glsl
#include ../../../../sdk/materials/shaderLib/geo-tile.glsl
#include ../../../../sdk/materials/shaderLib/depth.glsl

attribute float height;
attribute float coarser;
attribute float start;
// What a vertex is: 0 inside the mesh, 5 the mesh's own on the border, 1 + a side (west, east,
// north, south) a skirt's, its twin's own attributes otherwise.
attribute float skirt;
// Cells a skirt's foot lies past its side along y (south positive); 0 for every other vertex.
attribute float reach;

uniform highp sampler2D uDataDraws;
uniform float uReliefTileCells;
// 1 draws the skirts, 0 collapses them onto their edges (a debug view of the cracks).
uniform float uDataSkirts;

varying vec3 vReliefWorld;
varying vec2 vReliefPlane;
varying vec3 vReliefUp;
varying vec3 vReliefEast;
varying vec2 vReliefTileNode;
flat varying float vReliefTileSlot;
flat varying vec2 vReliefTileLongitude;
flat varying vec3 vReliefTileLatitude;
flat varying vec2 vReliefTileDepthCell;
flat varying vec4 vReliefTileFrom;
flat varying float vReliefTileBlend;
flat varying vec2 vReliefTileEdges;
flat varying float vReliefDataError;
// Metres a skirt's point lies below its edge (0 at the edge and off the skirts; negative from
// below the ground, where skirts stand up).
varying float vReliefSkirt;
varying float vReliefHeight;
#ifdef RELIEF_CUT_OCCUPANT
varying vec3 vReliefFlat;
#endif
#ifdef USE_OIT
varying vec3 vViewPosition;
#endif

void main() {
  #ifdef USE_BATCHING
  int row = int(getIndirectIndex(gl_DrawID) + 0.5);
  #else
  int row = 0;
  #endif
  vec4 place = texelFetch(uDataDraws, ivec2(0, row), 0);
  vec4 tile = texelFetch(uDataDraws, ivec2(1, row), 0);
  vec4 blend = texelFetch(uDataDraws, ivec2(2, row), 0);
  vec4 from = texelFetch(uDataDraws, ivec2(3, row), 0);
  float error = texelFetch(uDataDraws, ivec2(4, row), 0).x;
  vec4 skirts = texelFetch(uDataDraws, ivec2(5, row), 0);
  vec3 chi = vec3(place.zw, tile.x);

  vec2 coord = position.xy;
  vec2 offset = geoTileOffset(place.xy, chi, coord / uReliefTileCells);
  float h = height;
  bool border = skirt > 0.5;
  if(!border) {
    if(float(gl_VertexID) >= blend.z)
      h = mix(h, coarser, smoothstep(blend.x, blend.y, distance(globeGeodetic(offset, h), cameraPosition)));
    h = mix(start, h, blend.w);
  }

  vec3 world = globeGeodetic(offset, h);
  vReliefWorld = world;
  vReliefPlane = world.xz;
  vec3 up = globeUpAt(world);
  vReliefUp = up;
  vec3 east = globeGeodeticEast(offset);
  vReliefEast = normalize(east - up * dot(east, up));
  vReliefTileNode = coord + 1.5;
  vReliefTileSlot = tile.y;
  vReliefTileLongitude = place.xy;
  vReliefTileLatitude = chi;
  vReliefTileDepthCell = tile.zw;
  vReliefTileFrom = from;
  vReliefTileBlend = blend.w;
  // No edge blended toward a parent: a crack to a coarser tile is closed by its skirts.
  vReliefTileEdges = vec2(0.0, -1.0);
  vReliefDataError = error;
  vReliefHeight = h;
  #ifdef RELIEF_CUT_OCCUPANT
  vReliefFlat = vec3(world.x, globeLevel() + h, world.z);
  #endif
  // A skirt's own place: its side's depth below its twin. From under the ground it stands up
  // behind the lid instead: no fin hangs under it, and through a crack, seen from below, it
  // closes it as it does from above.
  bool skirted = skirt > 0.5 && skirt < 4.5;
  float hang = uDataSkirts * dot(skirts, vec4(equal(vec4(skirt), vec4(1.0, 2.0, 3.0, 4.0))));
  #ifdef RELIEF_FROM_BELOW
  hang = -hang;
  #endif
  // How far below its edge a skirt's point lies (above it from below), metres: a skirt is no
  // ground, and what is judged by where it lies (the sea's level) reads it.
  vReliefSkirt = skirted ? hang : 0.0;
  vec3 drawn = skirted ? globeGeodetic(geoTileOffset(place.xy, chi, (coord + vec2(0.0, uDataSkirts * reach)) / uReliefTileCells), h - hang) : world;
  vec4 view = viewMatrix * vec4(drawn, 1.0);
  #ifdef USE_OIT
  vViewPosition = -view.xyz;
  #endif
  gl_Position = projectionMatrix * view;
  gl_Position = depthInsideFarClip(gl_Position, 1e-7);
  #include <logdepthbuf_vertex>
}