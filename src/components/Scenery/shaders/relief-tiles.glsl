// The relief drawn from tiles (RELIEF_TILES): the height and the normal under a
// pixel, from the tile it lies on. Stands in for relief-atlas.glsl's lookup in
// relief-fragment.glsl, which the overview past the tiles reads the same tiles through.

#include ../../../sdk/materials/shaderLib/tile-edges.glsl

uniform highp sampler2DArray uReliefTileHeights;
uniform highp sampler2DArray uReliefTileNormals;
uniform float uReliefTileNodes;
// The heights' cells along a side, and how many of them to a cell of the patch drawn: the
// pixel reads them all, its edges blend over cells of the patch (tile-edges.glsl).
uniform float uReliefTileCells;
uniform float uReliefTileDetail;

// The patch's cells along a side.
float reliefTilePatchCells() {
  return uReliefTileCells / uReliefTileDetail;
}

varying vec2 vReliefTileNode;
flat varying float vReliefTileSlot;
flat varying vec2 vReliefTileLongitude;
flat varying vec3 vReliefTileLatitude;
flat varying vec2 vReliefTileDepthCell;
// The tile it blends from (TileTransitions): where it lies there and that tile's slot (-1
// for none), and how far it is from that tile's look (0) to its own (1).
flat varying vec4 vReliefTileFrom;
flat varying float vReliefTileBlend;
// Its edge mask, toward the edges a coarser tile touches, and its parent's slot (-1: none):
// tile-edges.glsl.
flat varying vec2 vReliefTileEdges;
varying vec3 vReliefEast;
// The height the pixel lies at on its triangle, metres over the sea (the vertex shader's).
varying float vReliefHeight;

// The height at `node` of the texel grid of the tile in `slot`: bilinear between the four
// nodes around it (32-bit floats, which are not filtered).
float reliefTileHeightIn(int slot, vec2 node) {
  vec2 texel = clamp(node - 0.5, vec2(0.0), vec2(uReliefTileNodes - 1.001));
  ivec2 base = ivec2(floor(texel));
  vec2 f = texel - vec2(base);
  float h00 = texelFetch(uReliefTileHeights, ivec3(base, slot), 0).r;
  float h10 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(1, 0), slot), 0).r;
  float h01 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(0, 1), slot), 0).r;
  float h11 = texelFetch(uReliefTileHeights, ivec3(base + ivec2(1, 1), slot), 0).r;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

// Whether the tile is blending from another (see vReliefTileFrom). Never the data tiles: their
// shading — the coast with it — is their own at once, only their vertices moving from the
// ground they replace (DataTileDrawing): blended, the coast swept between the two tiles' over
// kilometres, a far ancestor's to the new tile's (2026-12-08).
bool reliefTileBlending() {
  #ifdef RELIEF_DATA_TILES
  return false;
  #else
  return vReliefTileBlend < 1.0 && vReliefTileFrom.w >= 0.0;
  #endif
}

// The node of the tile it blends from at `node` of its own grid.
vec2 reliefTileFromNode(vec2 node) {
  vec2 t = (node - 1.5) / uReliefTileCells;
  return (vReliefTileFrom.xy + t * vReliefTileFrom.z) * uReliefTileCells + 1.5;
}

// Whether the tile blends toward its parent's surface where a coarser tile touches it.
bool reliefTileEdged() {
  return vReliefTileEdges.y >= 0.0;
}

// `node` of the tile's texel grid, in its parent's (see reliefTileEdged).
vec2 reliefTileParentNode(vec2 node) {
  return tileEdgeParentAt(vReliefTileEdges.x, (node - 1.5) / uReliefTileCells) * uReliefTileCells + 1.5;
}

// The height at `node` of the tile's texel grid: toward an edge a coarser tile touches, its
// parent's, which meets that tile; blended from the tile it replaces while it does.
float reliefTileHeightAt(vec2 node) {
  float height = reliefTileHeightIn(int(vReliefTileSlot + 0.5), node);
  if(reliefTileEdged()) {
    float edge = tileEdgeWeight(vReliefTileEdges.x, (node - 1.5) / uReliefTileCells, reliefTilePatchCells());
    if(edge > 0.0)
      height = mix(height, reliefTileHeightIn(int(vReliefTileEdges.y + 0.5), reliefTileParentNode(node)), edge);
  }
  if(reliefTileBlending())
    height = mix(reliefTileHeightIn(int(vReliefTileFrom.w + 0.5), reliefTileFromNode(node)), height, vReliefTileBlend);
  return height;
}

// The height at this pixel, as the tile holds it.
float reliefTileHeight() {
  return reliefTileHeightAt(vReliefTileNode);
}

// The width of the tile's cells along a meridian.
float reliefTileCell() {
  return vReliefTileDepthCell.y;
}

#ifdef RELIEF_DATA_TILES
// The square a data tile's mesh is drawn over, in its grid's cells (a fill: an ancestor's mesh
// drawn over a descendant's square until that one's tile is in; DataTilesRelief).
flat varying vec4 vReliefDataClip;
// The most its triangles may lie off the data (metres): how far the drawn surface's height may
// differ from the data's under it without saying more of land or sea than the data does.
flat varying float vReliefDataError;

// How far the drawn point's height may lie off the data's without telling land from sea
// otherwise than the data does: the geometry's error (measured at the data's nodes, with half
// again for between them), and the metre over the waves (RELIEF_ALOFT's). Not a skirt's hang:
// the part of a skirt seen through a crack lies between the two tiles' surfaces, within that.
float reliefDataTolerance() {
  return 1.0 + 1.5 * vReliefDataError;
}
#endif

// Whether this pixel lies outside the square its data tile's mesh is drawn over.
bool reliefDataClipped() {
  #ifdef RELIEF_DATA_TILES
  vec2 cell = vReliefTileNode - 1.5;
  return any(lessThan(cell, vReliefDataClip.xy)) || any(greaterThan(cell, vReliefDataClip.zw));
  #else
  return false;
  #endif
}

// Whether this pixel lies outside that square by more than two pixels: discarded before any
// shading, so a fill drawn from a far larger tile costs its own square, not the whole tile's
// (whose mesh covers the screen). Its quad's neighbours are outside by more than one pixel too,
// so none left takes a derivative across the edge; the edge itself is cut by
// reliefDataClipped, at the end. Taken in uniform control flow, at the top of main.
bool reliefDataClippedWell() {
  #ifdef RELIEF_DATA_TILES
  vec2 cell = vReliefTileNode - 1.5;
  vec2 margin = 2.0 * fwidth(vReliefTileNode);
  return any(lessThan(cell, vReliefDataClip.xy - margin)) || any(greaterThan(cell, vReliefDataClip.zw + margin));
  #else
  return false;
  #endif
}

#ifdef RELIEF_WATERLINE
// The waterline's colour (rgb) and width in pixels (w).
uniform vec4 uReliefWaterline;
#endif

// How much of this pixel the waterline covers, where `height` crosses the sea's level: its
// distance from there in pixels, by the height's own change across the pixel, antialiased over
// one. 0 without RELIEF_WATERLINE.
float reliefWaterline(float height) {
  #ifdef RELIEF_WATERLINE
  float slope = length(vec2(dFdx(height), dFdy(height)));
  float pixels = abs(height) / max(slope, 1e-6);
  float halfWidth = 0.5 * uReliefWaterline.w;
  return 1.0 - smoothstep(halfWidth - 0.5, halfWidth + 0.5, pixels);
  #else
  return 0.0;
  #endif
}

// Per node, 1 + the layer that gave most of it, or 0 for the base (sky-relief-tiles.ts).
uniform highp sampler2DArray uReliefTileLayers;

// The layer that gave the nearest node: 1 + its place among the relief's, or 0 for the base.
// While a tile looks mostly like the one it blends from — a fill, all of it — that one's.
int reliefTileLayer() {
  vec2 node = vReliefTileNode;
  float slot = vReliefTileSlot;
  if(reliefTileBlending() && vReliefTileBlend < 0.5) {
    node = reliefTileFromNode(node);
    slot = vReliefTileFrom.w;
  }
  return int(texelFetch(uReliefTileLayers, ivec3(ivec2(node), int(slot + 0.5)), 0).r * 255.0 + 0.5);
}

// The ground under `p` as the tile holds it: 1 at or above the sea, 0 below it, -1 off the
// tile. Its latitude found along the tile's quadratic rows (geoTileLatitudeAt) by a
// Newton step from the linear guess, so the coast falls where the tile draws it.
float reliefTileGroundAt(vec3 p) {
  vec2 offset = globeSphereOffset(p);
  vec3 chi = vReliefTileLatitude;
  float span = chi.z - chi.x;
  float t = (offset.x - chi.x) / span;
  // d/dt of the quadratic through the three, at t.
  float slope = chi.x * (4.0 * t - 3.0) + chi.y * (4.0 - 8.0 * t) + chi.z * (4.0 * t - 1.0);
  float at = chi.x * (1.0 - t) * (1.0 - 2.0 * t) + chi.y * 4.0 * t * (1.0 - t) + chi.z * t * (2.0 * t - 1.0);
  t -= (at - offset.x) / (abs(slope) > 1e-12 ? slope : span);
  vec2 along = vec2((offset.y - vReliefTileLongitude.x) / (vReliefTileLongitude.y - vReliefTileLongitude.x), t);
  vec2 node = along * uReliefTileCells + 1.5;
  if(any(lessThan(node, vec2(1.5))) || any(greaterThan(node, vec2(uReliefTileCells + 1.5))))
    return -1.0;
  return reliefTileHeightAt(node) >= 0.0 ? 1.0 : 0.0;
}

// The see-through regions (setReliefRegions): the anchored stage's area and each loaded
// field's, each tested in its own frame — world to the field's group, as it is placed on the
// globe, and a turned box's turn undone — against its shape there. Not by latitude and
// longitude: a field's area is turned from the graticule by its grid's convergence.
#define RELIEF_MAX_REGIONS 8
#define RELIEF_REGION_CIRCLE 1
#define RELIEF_REGION_POLYGON 2
// How far below a region's plane its area still reaches (metres): far more than its ground, far
// less than the Earth across (reliefTileInRegion).
#define RELIEF_REGION_BELOW 1e6
uniform int uReliefRegionCount;
uniform mat4 uReliefRegions[RELIEF_MAX_REGIONS];
// Per region (SceneryReliefRegions) its kind, 0 a box, 1 a circle, 2 a polygon; and its shape:
// a box's min X/Z and max X/Z; a circle's centre X/Z and radius; a polygon's outline's field
// (uReliefRegionFields): its min corner X/Z, a texel's width and its layer.
uniform int uReliefRegionKinds[RELIEF_MAX_REGIONS];
uniform vec4 uReliefRegionShapes[RELIEF_MAX_REGIONS];
// The polygons' outlines (polygonDistanceField), a layer each: positive inside.
uniform highp sampler2DArray uReliefRegionFields;

// A polygon's outline at X/Z of its own: positive inside. Bilinear between the texels about
// it, each clamped to its square, as polygonDistanceAt reads it.
float reliefRegionOutline(vec4 field, vec2 xz) {
  int size = textureSize(uReliefRegionFields, 0).x;
  int layer = int(field.w + 0.5);
  vec2 texel = (xz - field.xy) / field.z - 0.5;
  vec2 base = floor(texel);
  vec2 f = texel - base;
  ivec2 b = ivec2(base);
  ivec2 hi = ivec2(size - 1);
  float s00 = texelFetch(uReliefRegionFields, ivec3(clamp(b, ivec2(0), hi), layer), 0).r;
  float s10 = texelFetch(uReliefRegionFields, ivec3(clamp(b + ivec2(1, 0), ivec2(0), hi), layer), 0).r;
  float s01 = texelFetch(uReliefRegionFields, ivec3(clamp(b + ivec2(0, 1), ivec2(0), hi), layer), 0).r;
  float s11 = texelFetch(uReliefRegionFields, ivec3(clamp(b + ivec2(1, 1), ivec2(0), hi), layer), 0).r;
  return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
}

// Whether `world` lies in any region: counted once where they overlap.
bool reliefTileInRegion(vec3 world) {
  for(int i = 0; i < RELIEF_MAX_REGIONS; i++) {
    if(i >= uReliefRegionCount)
      break;
    vec4 local = uReliefRegions[i] * vec4(world, 1.0);
    // Not across the Earth from it, where the same offset in its plane is its antipode's, some
    // 12 700 km below: its ground lies within a few km of its plane.
    if(local.y < -RELIEF_REGION_BELOW)
      continue;
    vec2 p = local.xz;
    vec4 shape = uReliefRegionShapes[i];
    int kind = uReliefRegionKinds[i];
    bool inside;
    if(kind == RELIEF_REGION_CIRCLE)
      inside = distance(p, shape.xy) < shape.z;
    else if(kind == RELIEF_REGION_POLYGON)
      inside = reliefRegionOutline(shape, p) > 0.0;
    else
      inside = p.x >= shape.x && p.y >= shape.y && p.x < shape.z && p.y < shape.w;
    if(inside)
      return true;
  }
  return false;
}

// Whether this pixel is the other draw's: with a see-through seabed, the opaque tiles leave
// the regions to the see-through draw, which keeps them alone. RELIEF_SEE_THROUGH_ALL draws
// every tile see-through, none left to another draw.
bool reliefTileLeftToOther(vec3 world) {
  #if defined(RELIEF_STAGE_AROUND)
  return reliefTileInRegion(world);
  #elif defined(RELIEF_SEE_THROUGH_ALL)
  return false;
  #elif defined(RELIEF_SEE_THROUGH)
  return !reliefTileInRegion(world);
  #else
  return false;
  #endif
}

// The normal at this pixel, along true east (x), up (y) and true south (z) where its node
// lies on the globe: toward an edge a coarser tile touches, its parent's; blended from the
// tile it replaces while it does.
vec3 reliefTileNormal() {
  vec2 n = texture(uReliefTileNormals, vec3(vReliefTileNode / uReliefTileNodes, vReliefTileSlot)).rg;
  // Sampled whatever the weight: the condition is the triangle's, so derivatives hold.
  if(reliefTileEdged()) {
    vec2 parent = texture(uReliefTileNormals, vec3(reliefTileParentNode(vReliefTileNode) / uReliefTileNodes, vReliefTileEdges.y)).rg;
    n = mix(n, parent, tileEdgeWeight(vReliefTileEdges.x, (vReliefTileNode - 1.5) / uReliefTileCells, reliefTilePatchCells()));
  }
  if(reliefTileBlending()) {
    vec2 from = texture(uReliefTileNormals, vec3(reliefTileFromNode(vReliefTileNode) / uReliefTileNodes, vReliefTileFrom.w)).rg;
    n = mix(from, n, vReliefTileBlend);
  }
  return normalize(vec3(n.x, sqrt(max(1.0 - dot(n, n), 0.0)), n.y));
}

#ifdef RELIEF_OCCUPANTS
// The stage's occupants' outlines (SceneryReliefOccupantFields): per occupant a square of
// texels, side by side, its signed distance, positive inside.
uniform highp sampler2D uReliefOccupantFields;
// Per occupant: X/Z of its square's min corner, and a texel's width.
uniform vec3 uReliefOccupantFrames[RELIEF_OCCUPANTS];

// Occupant `i`'s outline at X/Z: positive inside. Bilinear between the texels about it,
// each clamped to its square, as `sampleFieldMap` reads a field, so a straight edge is
// found exactly. Its square's border lies outside it.
float reliefOccupantOutline(int i, vec2 xz) {
  vec3 frame = uReliefOccupantFrames[i];
  int size = textureSize(uReliefOccupantFields, 0).y;
  vec2 texel = (xz - frame.xy) / frame.z - 0.5;
  vec2 base = floor(texel);
  vec2 f = texel - base;
  ivec2 b = ivec2(base);
  ivec2 hi = ivec2(size - 1);
  ivec2 slot = ivec2(i * size, 0);
  float s00 = texelFetch(uReliefOccupantFields, clamp(b, ivec2(0), hi) + slot, 0).r;
  float s10 = texelFetch(uReliefOccupantFields, clamp(b + ivec2(1, 0), ivec2(0), hi) + slot, 0).r;
  float s01 = texelFetch(uReliefOccupantFields, clamp(b + ivec2(0, 1), ivec2(0), hi) + slot, 0).r;
  float s11 = texelFetch(uReliefOccupantFields, clamp(b + ivec2(1, 1), ivec2(0), hi) + slot, 0).r;
  return mix(mix(s00, s10, f.x), mix(s01, s11, f.x), f.y);
}

// Whether X/Z lies on an occupant: there the cutaway takes the water, not the ground, as
// it does over an occupant's own seabed.
bool reliefOnOccupant(vec2 xz) {
  #if RELIEF_OCCUPANTS == 1
  return reliefOccupantOutline(0, xz) > 0.0;
  #else
  for(int i = 0; i < RELIEF_OCCUPANTS; i++) {
    if(reliefOccupantOutline(i, xz) > 0.0)
      return true;
  }
  return false;
  #endif
}
#endif

#ifdef RELIEF_CUT_OCCUPANT
// Where the ground lies, the curve's drop left out: the frame the occupant's cut is in.
varying vec3 vReliefFlat;
#ifdef RELIEF_OCCUPANT_SECTION
uniform vec4 sectionPlane; // the half-space it points at is cut away
#endif
#ifdef RELIEF_OCCUPANT_FENCE
uniform vec2 fenceParams; // x: 1 while the cut is live, y: +1 keeps the block
uniform sampler2D fenceMap;
uniform mat3 fenceToUv;
uniform vec2 fenceSize;
#include ../../../sdk/materials/shaderLib/fence-field.glsl
#endif
#endif

// Cut away with the occupant RELIEF_CUT_OCCUPANT, by its section and its fence, as it cuts
// itself, but only inside its outline.
bool reliefCutAway() {
  #ifdef RELIEF_CUT_OCCUPANT
  if(reliefOccupantOutline(RELIEF_CUT_OCCUPANT, vReliefFlat.xz) <= 0.0)
    return false;
  #ifdef RELIEF_OCCUPANT_SECTION
  if(dot(sectionPlane.xyz, vReliefFlat) + sectionPlane.w > 0.0)
    return true;
  #endif
  #ifdef RELIEF_OCCUPANT_FENCE
  if(fenceParams.x > 0.5 && fenceParams.y * fenceSide(fenceMap, fenceToUv, fenceSize, vReliefFlat.xz) < 0.0)
    return true;
  #endif
  #endif
  return false;
}

#if defined(RELIEF_DEBUG_TILES) || defined(RELIEF_DEBUG_LAYERS)
vec3 reliefDebugHue(float t) {
  return clamp(abs(fract(t + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}

// The debug view (GeoRelief's `debug`) over the shaded `color`.
vec3 reliefTileDebug(vec3 color) {
  #ifdef RELIEF_DEBUG_TILES
  // By the tile's depth, its border a line a pixel or two wide: red where its data says it is
  // a leaf (nothing finer under it), white where it may be split.
  float depth = floor(vReliefTileDepthCell.x);
  bool leaf = fract(vReliefTileDepthCell.x) > 0.25;
  vec3 tint = reliefDebugHue(depth * 0.13);
  vec2 cell = vReliefTileNode - 1.5;
  vec2 edge = min(cell, uReliefTileCells - cell) / max(fwidth(cell), vec2(1e-6));
  float line = 1.0 - smoothstep(0.5, 1.5, min(edge.x, edge.y));
  return mix(mix(color, tint * 0.5, 0.6), leaf ? vec3(1.0, 0.1, 0.05) : vec3(1.0), line);
  #else
  // By the layer that gave the nearest node: grey for the base, where none did.
  float id = texelFetch(uReliefTileLayers, ivec3(ivec2(vReliefTileNode), int(vReliefTileSlot + 0.5)), 0).r * 255.0;
  vec3 tint = id < 0.5 ? vec3(0.25) : reliefDebugHue(id * 0.27);
  return mix(color, tint * 0.5, 0.6);
  #endif
}
#endif
