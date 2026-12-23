// Where a map's pixel lies on the Earth (GeoMap): its grid's varyings (geo-map-vertex.glsl), the
// view's projection, the pixel's longitude and latitude from them, and whether it lies on the
// projection's map. Shared by the relief (geo-map-fragment.glsl) and the value layers drawn over
// it (geo-map-value-fragment.glsl), drawn over the same grids. Needs <common> and
// precise-angles.glsl before it.

// The latitude of the view's middle, degrees: vGeo's is relative to it.
uniform float uGeoMapLatitude;
// How much of this view is drawn (two cross-fade as one projection gives way to another),
// and its projection: 0 the scene's map, 1 Web Mercator, 2 Equal Earth, 3 Lambert conformal
// conic (map-projections.ts).
uniform float uGeoMapOpacity;
uniform int uGeoMapProjection;
// 3, Lambert conformal conic: its cone (map-projections.ts `cone`): n, R·F, the radius of
// its origin's parallel and of the parallel it ends at.
uniform vec4 uGeoMapCone;

varying vec2 vGeo;
varying vec2 vPlane;
varying vec3 vDir;

// 1 where the longitude and latitude are worked out per pixel from the plane (a wide view in
// a projection, whose grid cells may straddle the map's edge at the antimeridian), 0 where
// they are interpolated across the grid (precise in 32 bits, and a close view never
// reaches the edge).
uniform float uGeoMapExact;
// 1 where the scene's map is seen wide: the longitude and latitude from the direction the
// grid interpolates (vDir), longitude from the middle's.
uniform float uGeoMapSphere;

// Equal Earth's polynomial (map-projections.ts).
#define EE_A1 1.340264
#define EE_A2 -0.081106
#define EE_A3 0.000893
#define EE_A4 0.003796
#define EE_RADIUS 6371008.8
#define MERCATOR_RADIUS 6378137.0

// Equal Earth's y / R at parametric latitude t, and its derivative.
float eeY(float t) {
  float t2 = t * t;
  float t6 = t2 * t2 * t2;
  return t * (EE_A1 + EE_A2 * t2 + t6 * (EE_A3 + EE_A4 * t2));
}
float eeDY(float t) {
  float t2 = t * t;
  float t6 = t2 * t2 * t2;
  return EE_A1 + 3.0 * EE_A2 * t2 + t6 * (7.0 * EE_A3 + 9.0 * EE_A4 * t2);
}
// The parametric latitude at y / R, by Newton's method; it ends at π/3 (asin(√3 / 2)).
float eeTheta(float yr) {
  float maxT = PI / 3.0;
  float t = clamp(yr / EE_A1, -maxT, maxT);
  for(int i = 0; i < 6; i++)
    t = clamp(t - (eeY(t) - yr) / eeDY(t), -maxT, maxT);
  return t;
}

// The longitude (from the map's central meridian: the middle's) and latitude, degrees, at a
// point of the projection's plane (east and south).
vec2 geoMapLonLat(vec2 plane) {
  vec2 p = vec2(plane.x, -plane.y);
  // Mercator's latitude atan(sinh(y / R)), the same as 2 atan(exp(y / R)) − π/2.
  if(uGeoMapProjection == 1)
    return degrees(vec2(p.x / MERCATOR_RADIUS, atanPrecise(sinh(p.y / MERCATOR_RADIUS), 1.0)));
  if(uGeoMapProjection == 3) {
    float n = uGeoMapCone.x;
    float s = n < 0.0 ? -1.0 : 1.0;
    vec2 fromApex = vec2(s * p.x, s * (uGeoMapCone.z - p.y));
    float r = max(length(fromApex), 1e-3);
    float theta = atanPrecise(fromApex.x, fromApex.y);
    // 2 atan(t) − π/2, as atan((t² − 1) / 2t).
    float t = pow(abs(uGeoMapCone.y) / r, 1.0 / abs(n));
    float latitude = s * atanPrecise(t * t - 1.0, 2.0 * t);
    return degrees(vec2(theta / n, latitude));
  }
  float t = eeTheta(p.y / EE_RADIUS);
  float lambda = 3.0 * (p.x / EE_RADIUS) * eeDY(t) / (2.0 * sqrt(3.0) * max(cos(t), 1e-6));
  float sine = clamp(sin(t) * 2.0 / sqrt(3.0), -1.0, 1.0);
  return degrees(vec2(lambda, atanPrecise(sine, sqrt(max(1.0 - sine * sine, 0.0)))));
}

// How much of the pixel lies on the projection's map (its plane's point east and south):
// all of it in the scene's own; Web Mercator's square; Equal Earth's rounded outline; a
// Lambert cone's wedge.
float geoMapOnMap(vec2 plane) {
  if(uGeoMapProjection == 0)
    return 1.0;
  vec2 p = vec2(plane.x, -plane.y);
  vec2 pixel = max(fwidth(p), vec2(1e-3));
  if(uGeoMapProjection == 1) {
    vec2 edge = vec2(MERCATOR_RADIUS * PI) - abs(p);
    return clamp(min(edge.x / pixel.x, edge.y / pixel.y) + 0.5, 0.0, 1.0);
  }
  if(uGeoMapProjection == 3) {
    // About the cone's apex: within its wedge of 180° either side of the meridian (an arc
    // of the radius there), and short of where it ends.
    float n = uGeoMapCone.x;
    float s = n < 0.0 ? -1.0 : 1.0;
    vec2 fromApex = vec2(s * p.x, s * (uGeoMapCone.z - p.y));
    float r = length(fromApex);
    float theta = atanPrecise(fromApex.x, fromApex.y);
    float size = length(pixel);
    float wedge = (abs(n) * PI - abs(theta)) * r / size;
    float end = (abs(uGeoMapCone.w) - r) / size;
    return clamp(min(wedge, end) + 0.5, 0.0, 1.0);
  }
  float maxT = PI / 3.0;
  float t = eeTheta(p.y / EE_RADIUS);
  float topY = eeY(maxT) * EE_RADIUS;
  float edgeX = EE_RADIUS * 2.0 * sqrt(3.0) * PI * cos(t) / (3.0 * eeDY(t));
  float inside = min((edgeX - abs(p.x)) / pixel.x, (topY - abs(p.y)) / pixel.y);
  return clamp(inside + 0.5, 0.0, 1.0);
}

// `geo` (degrees east and north of the view's middle) in the index's coordinates: east and
// south, the longitude the short way round.
vec2 geoMapAtlasAt(vec2 geo) {
  return vec2(geo.x - 360.0 * floor((geo.x + 180.0) / 360.0), -geo.y);
}

// Where the pixel lies, degrees east and north of the middle: per pixel from the plane in a
// wide projected view, else as the grid interpolates it.
vec2 geoMapGeo() {
  // One exit: ANGLE's HLSL warns of early returns as possibly uninitialised.
  vec2 geo = vGeo;
  if(uGeoMapExact > 0.5 && uGeoMapProjection != 0)
    geo = geoMapLonLat(vPlane) - vec2(0.0, uGeoMapLatitude);
  else if(uGeoMapSphere > 0.5) {
    vec3 d = normalize(vDir);
    geo = degrees(vec2(atanPrecise(d.y, d.x), atanPrecise(d.z, length(d.xy)))) - vec2(0.0, uGeoMapLatitude);
  }
  return geo;
}
