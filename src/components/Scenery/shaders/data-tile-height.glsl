// The height a data tile's vertex is drawn at, metres over the sea (data-tile-mesh-vertex.glsl,
// and a layer draped on the data tiles, geo-tile-data-vertex.glsl): its own height, but for a
// vertex inside the mesh (`skirt` 0): blended toward the coarser mesh's surface (`coarser`) by
// its distance from the camera, if its mesh adds it (its index from `blend.z` on), between
// `blend.x` and `blend.y`; then from where a swap starts it (`start`) at the swap's blend
// (`blend.w`, 1 its own). `offset` is where it lies on the globe (geoTileOffset). One function,
// so what lies on the ground meets it exactly.
// ⚠️ Needs globe.glsl.
float dataTileVertexHeight(vec2 offset, float height, float coarser, float start, float skirt, vec4 blend) {
  float h = height;
  if(skirt < 0.5) {
    if(float(gl_VertexID) >= blend.z)
      h = mix(h, coarser, smoothstep(blend.x, blend.y, distance(globeGeodetic(offset, h), cameraPosition)));
    h = mix(start, h, blend.w);
  }
  return h;
}
