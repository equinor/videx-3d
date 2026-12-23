// A map's value layer (GeoMap's GeoMapGridLayer, GeoMapPointHeatMap), drawn over its relief on the
// same grids (geo-map-place.glsl): the tile under each pixel found through an index of the tiles
// drawn (geo-map-renderer.ts, as the relief's: relief-atlas.glsl), and coloured as the scene's
// value layers colour it (../../../Layers/shaders/geo-value-sample.glsl): the data interpolated,
// through a colour ramp, faded where there is little of it, with its contours. Premultiplied, over
// the relief.

#include <common>
#include ../../../../sdk/materials/shaderLib/precise-angles.glsl
#include ./geo-map-place.glsl

// The layer's tiles, one a layer of the array, `uGeoTileSize` texels a side and a border of one.
uniform highp sampler2DArray uGeoTiles;
uniform float uGeoTileSize;
// Per entry: its tile's min X, min Z (degrees east and south of the view's middle), width and
// slot (below 0: none, or nothing on it).
uniform highp sampler2D uGeoValueIndex;
// x, y: the index's min corner; z: an entry's width.
uniform vec4 uGeoValueRegion;
// The layer's own opacity, its band's fade with it.
uniform float uGeoValueOpacity;

// What geo-value-sample.glsl reads its tiles with (as geo-tile-fragment.glsl's).
vec2 geoTileTexel(vec2 uv) {
  return uv * uGeoTileSize + 1.0;
}
vec4 geoTileRead(float slot, vec2 uv) {
  return texture(uGeoTiles, vec3(geoTileTexel(uv) / (uGeoTileSize + 2.0), slot));
}

#include ../../../Layers/shaders/geo-value-sample.glsl

// The tile drawn at `p` (degrees east and south of the view's middle): min X, min Z, width and
// slot; slot -1 where none is.
vec4 geoMapValueTile(vec2 p) {
  ivec2 size = textureSize(uGeoValueIndex, 0);
  ivec2 entry = ivec2(floor((p - uGeoValueRegion.xy) / uGeoValueRegion.z));
  if(any(lessThan(entry, ivec2(0))) || any(greaterThanEqual(entry, size)))
    return vec4(0.0, 0.0, 1.0, -1.0);
  return texelFetch(uGeoValueIndex, entry, 0);
}

void main() {
  // Before anything branches: the outline's derivatives, and the samples' (their contours').
  float onMap = geoMapOnMap(vPlane);
  vec2 p = geoMapAtlasAt(geoMapGeo());
  vec4 tile = geoMapValueTile(p);
  // Across the tile: east and south from its north-west corner, as its texels lie.
  vec2 uv = clamp((p - tile.xy) / tile.z, 0.0, 1.0);
  float texelMetres = tile.z / uGeoTileSize * 111195.0;
  vec4 color = geoTileSample(max(tile.w, 0.0), uv, texelMetres);
  if(tile.w < 0.0)
    color = vec4(0.0);
  float alpha = color.a;
  gl_FragColor = vec4(color.rgb / max(alpha, 1e-4), alpha);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= gl_FragColor.a;
  // Premultiplied, over the relief: as much of it as this view and the layer show.
  gl_FragColor *= uGeoValueOpacity * uGeoMapOpacity * onMap;
}
