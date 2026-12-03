// The relief a stage draws, read where something lies on it (GeoTileLayer's drape,
// GeoTubes): its heights' texture array and its tiles' cells (SceneryReliefDrawn), and a
// height on a tile's triangles as the relief draws them (relief-tile-vertex.glsl).

#include ../../../sdk/materials/shaderLib/tile-edges.glsl
#include ../../../sdk/materials/shaderLib/relief-tile-triangles.glsl
#include ../../../sdk/materials/shaderLib/relief-tile-vertex.glsl

uniform highp sampler2DArray uReliefTileHeights;
// The heights' cells along a side, and how many of them to a cell of the patch drawn.
uniform float uReliefTileCells;
uniform float uReliefTileDetail;

// The ground as the relief draws it at `uv` (0…1 east and south) across a square lying in its
// tile `own` (its corner and scale there, its slot in w; -1: none, `fallback`): on that tile's
// triangles, its own patch's, each vertex as the relief draws it — blended from the tile it
// replaces (`from`: where the relief's tile lies in that one, its slot in w) by `blend`, and on
// an edge where a coarser tile meets it, on that tile's edge (`edges`: its edge mask and its
// parent's slot, SceneryReliefDrawn.edges; `stitch`: what its edges meet, .stitch).
float geoTileReliefGround(vec4 own, vec4 from, float blend, vec2 edges, vec4 stitch, vec2 uv, float fallback) {
  if(own.w < 0.0)
    return fallback;
  vec2 t = own.xy + uv * own.z;
  return reliefTileDrawnAt(uReliefTileHeights, int(own.w + 0.5), t * (uReliefTileCells / uReliefTileDetail), edges, stitch, from, blend, uReliefTileCells, uReliefTileDetail);
}