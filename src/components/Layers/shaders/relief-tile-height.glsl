// The relief a stage draws, read where something lies on it (GeoTileLayer's drape,
// GeoTubes): its heights' texture array and its tiles' cells (SceneryReliefDrawn), and a
// height on a tile's triangles as the relief's patch draws them.

#include ../../../sdk/materials/shaderLib/tile-edges.glsl
#include ../../../sdk/materials/shaderLib/relief-tile-triangles.glsl

uniform highp sampler2DArray uReliefTileHeights;
// The heights' cells along a side, and how many of them to a cell of the patch drawn.
uniform float uReliefTileCells;
uniform float uReliefTileDetail;

// The height at `t` (0…1 east and south) across the relief's tile in `slot`, on its
// triangles as its patch draws them: the relief's own reliefTileTriangleHeight.
float geoTileReliefHeight(int slot, vec2 t) {
  return reliefTileTriangleAt(uReliefTileHeights, slot, t * (uReliefTileCells / uReliefTileDetail), uReliefTileCells, uReliefTileDetail);
}

// The ground as the relief draws it at `uv` (0…1 east and south) across its tile `own`
// (its slot in w; -1: none, `fallback`): toward the edges a coarser tile touches, its
// parent's surface (`edges`: its edge mask and its parent's slot, SceneryReliefDrawn.edges;
// tile-edges.glsl); blending from where that lies in the tile it replaces (`from`: its
// corner and scale there, its slot in w) by `blend`, as the relief's soft swaps do.
float geoTileReliefGround(vec4 own, vec4 from, float blend, vec2 edges, vec2 uv, float fallback) {
  if(own.w < 0.0)
    return fallback;
  vec2 at = own.xy + uv * own.z;
  float height = geoTileReliefHeight(int(own.w + 0.5), at);
  if(edges.y >= 0.0) {
    float edge = tileEdgeWeight(edges.x, at, uReliefTileCells / uReliefTileDetail);
    if(edge > 0.0)
      height = mix(height, geoTileReliefHeight(int(edges.y + 0.5), tileEdgeParentAt(edges.x, at)), edge);
  }
  if(blend < 1.0 && from.w >= 0.0) {
    float source = geoTileReliefHeight(int(from.w + 0.5), from.xy + uv * from.z);
    height = mix(source, height, blend);
  }
  return height;
}
