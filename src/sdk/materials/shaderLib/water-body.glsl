// A body of water (WaterBody), as its surface, its walls and what lies in it read it. One model
// with every sea's (water-fog.glsl), drawn one of two ways (its sea's tintBy). By its surface: seen
// from the air, the water a sight line crosses is drawn by what it enters the water by, the
// surface (waterBodySurfaceWater: the water down to the seabed under it) or a wall
// (water-volume-material.ts), and from in it by the scene's fog; what lies in it is drawn as it
// is. By depth: what lies in it is tinted by itself, wherever it is seen from (waterBodyTint).
// Needs depth-map.glsl included before it, once: an include repeated is inlined again
// (vite-plugin-glsl), and warned of.
#ifndef WATER_BODY_GLSL
#define WATER_BODY_GLSL
#include ./water-fog.glsl
#include ./ground-map.glsl

// xyz the world's up, w the surface's height along it.
uniform vec4 uWaterBody;
// x how far down the seabed lies under the surface where no bed map says (1e30 none),
// y the daylight (0 night, 1 day), z whether the camera is over the water's footprint and above
// its seabed (as its sea works it out: WaterBody.cameraOver), w whether it is known to be above
// the seabed as drawn, whatever its data says (WaterBody.cameraAboveBed).
uniform vec4 uWaterBodyFloor;
// Per channel per world unit; nil, no water.
uniform vec3 uWaterBodyExtinction;
// How fast the daylight falls with depth, likewise (waterLightFallOf).
uniform vec3 uWaterBodyLightFall;
uniform vec3 uWaterBodyColor;
// Where the water lies, world X and Z: min x, min z, max x, max z (x below -1e29: everywhere):
// what lies in this box under the surface is in the water.
uniform vec4 uWaterBodyExtent;
// Where in that box it lies, where it does not fill it (uWaterBodyOutlined 1): how far from its edge
// a point is, in texels, positive in the water, through uWaterBodyOutlineToUv from world X/Z.
uniform sampler2D uWaterBodyOutline;
uniform mat3 uWaterBodyOutlineToUv;
uniform float uWaterBodyOutlined;
// The seabed's heights (depth-map.glsl's packing): from world X/Z through uWaterBodyBedToUv;
// uWaterBodyBedInfo xy its texels (0, none), z and w its height into the world's: z·h + w.
uniform sampler2D uWaterBodyBed;
uniform mat3 uWaterBodyBedToUv;
uniform vec4 uWaterBodyBedInfo;
// The scene's ground (ground-map.glsl) as the seabed where the bed's map does not cover: x 1
// while it does, y and z its height into the world's: y·h + z.
uniform vec4 uWaterBodyGround;
// The globe a Scenery's sea lies on (globe.glsl's uGlobeDisc and uGlobe): its level disc's centre and
// the disc's radius squared; the sphere's radius, its centre's depth below the disc's, 1 while on.
uniform vec4 uWaterBodyDisc;
uniform vec3 uWaterBodyGlobe;
// A plane that takes the water (world): none where dot(xyz, p) + w > 0. Nil xyz, none.
uniform vec4 uWaterBodySection;
// The cutaway through a Scenery's sea (WaterFogCutaway), and how much of the water it takes.
uniform vec3 uWaterBodyCutAnchor;
uniform vec3 uWaterBodyCutHeading;
uniform vec3 uWaterBodyCutShape;
uniform vec3 uWaterBodyCutWaveA;
uniform vec3 uWaterBodyCutWaveB;
uniform float uWaterBodyCut;

// A point's height over the surface, along up there: on a Scenery's globe past its level disc.
float waterBodyHeight(vec3 p) {
  float height = dot(p, uWaterBody.xyz) - uWaterBody.w;
  if(uWaterBodyGlobe.z > 0.5) {
    vec3 v = p - uWaterBodyDisc.xyz;
    float h = dot(v, uWaterBody.xyz);
    vec3 across = v - uWaterBody.xyz * h;
    float d2 = dot(across, across);
    float down = uWaterBodyGlobe.y;
    // As globeAltitude: about the disc's centre, no near-equal numbers subtracted.
    if(d2 > uWaterBodyDisc.w || h <= -down) {
      float hs = h + down;
      height = (d2 - uWaterBodyDisc.w + h * (h + 2.0 * down)) / (sqrt(d2 + hs * hs) + uWaterBodyGlobe.x);
    }
  }
  return height;
}

WaterFogCutaway waterBodyCutaway() {
  return WaterFogCutaway(uWaterBodyCutAnchor, uWaterBodyCutHeading, uWaterBodyCutShape, uWaterBodyCutWaveA, uWaterBodyCutWaveB);
}

// How far down the seabed lies under the surface at `world`: the bed's map where it covers
// it, else the scene's ground where it does, else the flat floor. One return: from within a
// branch, Direct3D took the function's value for one that may be left unset (warning X4000).
float waterBodyFloorAt(vec3 world) {
  float depth = uWaterBodyFloor.x;
  bool found = false;
  if(uWaterBodyBedInfo.x > 0.0) {
    float bedY;
    float covered = sampleDepthMap(uWaterBodyBed, uWaterBodyBedToUv, uWaterBodyBedInfo.xy, world.xz, bedY);
    if(covered > 0.5) {
      depth = uWaterBody.w - (uWaterBodyBedInfo.z * bedY + uWaterBodyBedInfo.w);
      found = true;
    }
  }
  if(!found && uWaterBodyGround.x > 0.5) {
    float covered;
    float height = groundMapHeight(world, covered);
    if(covered > 0.5)
      depth = max(uWaterBody.w - (uWaterBodyGround.y * height + uWaterBodyGround.z), 0.0);
  }
  return depth;
}

// The part of the segment from `a` to `b` (as shares of it) that lies over the water's extent,
// on the side of the plane that takes it where it stays: both axes at once, as vectors. Written per
// axis by a loop's index, ANGLE emulated the indexing and Direct3D warned of a division by zero in
// its copy of the loop.
vec2 waterBodyInExtent(vec3 a, vec3 b) {
  vec2 range = vec2(0.0, 1.0);
  if(uWaterBodyExtent.x >= -1e29) {
    vec2 o = a.xz;
    vec2 d = b.xz - o;
    vec2 lo = uWaterBodyExtent.xy;
    vec2 hi = uWaterBodyExtent.zw;
    // An axis the segment barely moves along: inside the extent's span there, or nowhere.
    bvec2 still = lessThan(abs(d), vec2(1e-6));
    vec2 beyond = vec2(still) * (vec2(lessThan(o, lo)) + vec2(greaterThan(o, hi)));
    vec2 run = mix(d, vec2(1.0), still);
    vec2 ta = (lo - o) / run;
    vec2 tb = (hi - o) / run;
    vec2 enter = mix(min(ta, tb), vec2(0.0), still);
    vec2 leave = mix(max(ta, tb), vec2(1.0), still);
    range = vec2(max(range.x, max(enter.x, enter.y)), min(range.y, min(leave.x, leave.y)));
    if(beyond.x + beyond.y > 0.0)
      range = vec2(1.0, 0.0);
  }
  float da = dot(uWaterBodySection.xyz, a) + uWaterBodySection.w;
  float db = dot(uWaterBodySection.xyz, b) + uWaterBodySection.w;
  if(dot(uWaterBodySection.xyz, uWaterBodySection.xyz) > 0.0) {
    float at = da / (abs(da - db) > 1e-6 ? da - db : 1e-6);
    if(da > 0.0 && db > 0.0)
      range = vec2(1.0, 0.0);
    else if(da > 0.0)
      range.x = max(range.x, at);
    else if(db > 0.0)
      range.y = min(range.y, at);
  }
  return range;
}

// How far `p` is from the water's edge in plan, in texels of its outline's map: positive over the
// water, 1 all over one that fills its box.
float waterBodyOutlineAt(vec3 p) {
  return uWaterBodyOutlined > 0.5 ? textureLod(uWaterBodyOutline, (uWaterBodyOutlineToUv * vec3(p.xz, 1.0)).xy, 0.0).r : 1.0;
}

// How much of a line from `a` to `b`, `ha` and `hb` over the surface, lies over the water where
// between the surface and `bottom`: by the outline's distance at even steps, taken as changing
// evenly from one to the next, so the share is a smooth one.
float waterBodyOutlineShare(vec3 a, vec3 b, float ha, float hb, float bottom) {
  float share = 1.0;
  if(uWaterBodyOutlined > 0.5) {
    float climb = hb - ha;
    float run = abs(climb) > 1e-6 ? climb : 1e-6;
    float t0 = clamp(-ha / run, 0.0, 1.0);
    float t1 = clamp((max(bottom, -1e6) - ha) / run, 0.0, 1.0);
    vec3 from = mix(a, b, min(t0, t1));
    vec3 to = mix(a, b, max(t0, t1));
    // A line along an edge is beside the water: the map is a little off there.
    const float EDGE = 0.25;
    float before = waterBodyOutlineAt(from) - EDGE;
    share = 0.0;
    for(int i = 1; i <= 8; i++) {
      float at = waterBodyOutlineAt(mix(from, to, float(i) / 8.0)) - EDGE;
      float hi = max(before, at);
      share += clamp(hi / max(hi - min(before, at), 1e-6), 0.0, 1.0) / 8.0;
      before = at;
    }
  }
  return share;
}

// How much of the sight line from the camera to `world` runs through the water: over its
// extent, between the surface and `bottom` (its height, below 0), less what the cutaway takes.
float waterBodyPath(vec3 world, float bottom) {
  vec2 range = waterBodyInExtent(cameraPosition, world);
  float path = 0.0;
  if(range.y > range.x) {
    vec3 a = mix(cameraPosition, world, range.x);
    vec3 b = mix(cameraPosition, world, range.y);
    float len = distance(a, b);
    float ha = waterBodyHeight(a);
    float hb = waterBodyHeight(b);
    path = waterFogWay(a, (b - a) / max(len, 1e-6), ha, hb, len, bottom, waterBodyCutaway(), uWaterBodyCut, uWaterBody.xyz);
    if(path > 0.0)
      path *= waterBodyOutlineShare(a, b, ha, hb, bottom);
  }
  return path;
}

// Whether the camera is in the water: under the surface, over its footprint (as its sea works
// it out on the CPU, exactly: uWaterBodyFloor.z), above the seabed. Beside a water box, below
// its surface's height, it is in air.
bool waterBodyCameraIn() {
  float depth = -waterBodyHeight(cameraPosition);
  return depth > 0.0 && uWaterBodyFloor.z > 0.5 && (uWaterBodyFloor.w > 0.5 || depth < waterBodyFloorAt(cameraPosition));
}

// How much of the water stands where `world` lies, over it or in it: none beside its extent, or
// where a cut or the cutaway takes it.
float waterBodyStands(vec3 world) {
  vec2 inside = waterBodyInExtent(world, world);
  return inside.y >= inside.x && waterBodyOutlineAt(world) > -0.5 ? 1.0 - waterFogCutaway(waterBodyCutaway(), world, uWaterBody.xyz) * uWaterBodyCut : 0.0;
}

// The water's own light `depth` down.
vec3 waterBodyLightAt(float depth) {
  return waterFogLight(waterLitDepth(depth, uWaterBodyLightFall), uWaterBodyLightFall, uWaterBodyFloor.y);
}

// How much of its light what lies `depth` down keeps, by the water over it.
vec3 waterBodyDimAt(float depth) {
  return waterFogDim(waterLitDepth(depth, uWaterBodyLightFall), uWaterBodyLightFall);
}

// The light the water carries along a sight line `path` long to `world`, a point `depth` down:
// taken where the line gathers it (waterLitAlong), from where it enters the water.
vec3 waterBodyLight(vec3 world, float depth, float floorDepth, float path) {
  vec2 range = waterBodyInExtent(cameraPosition, world);
  vec3 entry = mix(cameraPosition, world, clamp(range.x, 0.0, 1.0));
  float from = clamp(-waterBodyHeight(entry), 0.0, floorDepth);
  return waterBodyLightAt(waterLitAlong(from, depth, path, uWaterBodyExtinction));
}

// How far up a sight line to `world` runs on in the water (waterFacing): bent down where it
// enters from the air.
float waterBodyFacing(vec3 world) {
  return waterFacing(dot(normalize(world - cameraPosition), uWaterBody.xyz), !waterBodyCameraIn());
}

// The water under the surface at `world`, seen from the air along `dir` (unit), as a layer
// (premultiplied) between what the surface reflects and what lies under it: down to the seabed
// under it, lit where the line gathers its light (water-fog.glsl's waterUnderSurface).
vec4 waterBodySurfaceWater(vec3 world, vec3 dir) {
  vec3 extinction = uWaterBodyExtinction;
  if(dot(extinction, extinction) <= 0.0)
    return vec4(0.0);
  float depth = min(waterBodyFloorAt(world), 1e6);
  float facing = dot(dir, uWaterBody.xyz);
  float path = waterPathDown(depth, facing);
  return waterUnderSurface(path, facing, extinction, uWaterBodyColor, waterBodyLightAt(waterLitAlong(0.0, depth, path, extinction)));
}

// The water's own colour, as deep water seen along a sight line `facing` up (its cosine) from
// a camera `fromAir` or in the water: lit where the line gathers its light, near the camera.
vec3 waterBodyDeep(float facing, bool fromAir) {
  float camera = max(-waterBodyHeight(cameraPosition), 0.0);
  return uWaterBodyColor * waterBodyLightAt(camera) * waterGlow(waterFacing(facing, fromAir));
}

// Water too deep to see through under the surface at `world`, seen from the air along `dir` (unit):
// waterBodySurfaceWater with nothing under it.
vec3 waterBodyDeepUnder(vec3 world, vec3 dir) {
  float depth = min(waterBodyFloorAt(world), 1e6);
  float facing = waterFacing(dot(dir, uWaterBody.xyz), true);
  return uWaterBodyColor * waterBodyLightAt(waterLitAlong(0.0, depth, 1e6, uWaterBodyExtinction)) * waterGlow(facing);
}

// The world position of a fragment from its view-space position as the OIT chunk has it
// (vViewPosition, the negated view position), so a material needs no varying of its own.
vec3 waterBodyWorldOf(vec3 viewPosition) {
  return cameraPosition - transpose(mat3(viewMatrix)) * viewPosition;
}

// A `layer` (premultiplied) of what lies at `world`, as the camera sees it through the water between,
// where what lies in the water is tinted by itself (tintBy 'depth'): dimmed by the daylight its
// depth leaves it, and fading along the part of the sight line that runs in the water (its extent,
// under the surface, over the seabed) toward the water's colour, from in the water or through its
// surface or a wall alike. Below the seabed, seen through one that lets it show, by the water down
// to the seabed; with none between, as it is. Its alpha how much of what lies behind it hides.
vec4 waterBodyTintOver(vec4 layer, vec3 world) {
  vec4 seen = layer;
  vec3 extinction = uWaterBodyExtinction;
  if(dot(extinction, extinction) > 0.0) {
    float floorDepth = waterBodyFloorAt(world);
    float depth = -waterBodyHeight(world);
    // Half a metre to spare: a seabed's mesh and its map differ a little.
    bool below = depth > floorDepth + 0.5;
    bool cameraIn = waterBodyCameraIn();
    // The seabed ends the water: from in the water, seen through its own, however deep it is there.
    float bottom = cameraIn ? (below ? min(-floorDepth, waterBodyHeight(cameraPosition)) : -1e30) : -floorDepth;
    float path = waterBodyPath(world, bottom);
    float at = clamp(depth, 0.0, floorDepth);
    float stands = below && path <= 0.0 ? 0.0 : waterBodyStands(world);
    vec4 dimmed = vec4(layer.rgb * mix(vec3(1.0), waterBodyDimAt(at), stands), layer.a);
    float facing = waterFacing(dot(normalize(world - cameraPosition), uWaterBody.xyz), !cameraIn);
    seen = path > 0.0 ? waterFogOver(dimmed, path, extinction, uWaterBodyColor, waterBodyLight(world, at, floorDepth, path), facing) : dimmed;
  }
  return seen;
}

// `color` of what lies at `world` as the camera sees it through the water (waterBodyTintOver).
vec3 waterBodyTint(vec3 color, vec3 world) {
  return waterBodyTintOver(vec4(color, 1.0), world).rgb;
}
#endif
