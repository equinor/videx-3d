// One mesh of a data tile (the tiles redesign's prototype, documents/tiles-redesign.md;
// DataTilesRelief): its vertices on the tile's grid placed on the globe as the relief's tiles
// are (geo-tile.glsl, globeGeodetic). Each vertex's height, in turn:
// - the vertices this mesh adds to the coarser one (from `uAdded` on) blend toward that mesh's
//   surface under them (`coarser`) over `uMorph`'s distances, so the mesh turns into the coarser
//   one before it is swapped for it;
// - a swap blends from where they started (`start`, the replaced tile's surface) over `uBlend`;
// - a border point between a coarser neighbour's (`border`'s second bit) on a side it is drawn
//   across (`uSnap`'s bits: west, east, north, south) lies on that tile's edge (`snapHeight`).
// ⚠️ Assumes the default `up` (+Y), as the stage does.

#include <common>
#include <logdepthbuf_pars_vertex>
#include ../../../../sdk/materials/shaderLib/globe.glsl
#include ../../../../sdk/materials/shaderLib/geo-tile.glsl
#include ../../../../sdk/materials/shaderLib/depth.glsl

attribute float height;
attribute float coarser;
attribute float snapHeight;
attribute float border;
attribute float start;

// The tile on the conformal sphere (geoTileOffsets): its west and east edges' longitude, its
// north edge's, middle's and south edge's latitude.
uniform vec2 uTileLongitude;
uniform vec3 uTileChi;
uniform float uCells;
uniform vec2 uMorph;
uniform float uAdded;
uniform float uBlend;
uniform float uSnap;

varying vec3 vWorld;
varying vec3 vUp;
varying vec3 vEast;
varying vec2 vCoord;
varying float vMorph;

void main() {
  // Its node on the tile's grid: three's position (wireframe needs one), x and y only.
  vec2 coord = position.xy;
  vec2 offset = geoTileOffset(uTileLongitude, uTileChi, coord / uCells);
  float h = height;
  float morph = 0.0;
  if(float(gl_VertexID) >= uAdded) {
    morph = smoothstep(uMorph.x, uMorph.y, distance(globeGeodetic(offset, h), cameraPosition));
    h = mix(h, coarser, morph);
  }
  h = mix(start, h, uBlend);
  int code = int(border + 0.5);
  if(code > 0 && (code - 1) % 2 == 1 && ((int(uSnap + 0.5) >> ((code - 1) / 2)) & 1) == 1)
    h = snapHeight;

  vec3 world = globeGeodetic(offset, h);
  vWorld = world;
  vec3 up = globeUpAt(world);
  vUp = up;
  vec3 east = globeGeodeticEast(offset);
  vEast = normalize(east - up * dot(east, up));
  vCoord = coord;
  vMorph = max(morph, 1.0 - uBlend);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  gl_Position = depthInsideFarClip(gl_Position, 1e-7);
  #include <logdepthbuf_vertex>
}