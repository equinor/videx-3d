// The relief (GeoRelief): land where it rises above the sea, seabed below
// it, coloured as its look says (sky-relief-look.ts: flat, or by height through a colour
// ramp, with contour lines), the relief's own or, from tiles, its layers', lit by the
// scene's lights as the stage's seabed is. The seabed is seen through the water as the
// stage's is (by the sea's surface over it, and the scene's fog from in the water; or fading by
// itself, WATER_TINT_DEPTH); the land, and a dry seabed, through the air, turning blue with distance
// before it fades into the horizon. One of:
// RELIEF_TILES draws it from its data tiles (data-tile-mesh-vertex.glsl), which cover everything, the
// stage's own area included; with a see-through seabed, RELIEF_STAGE_AROUND leaves that
// area out and RELIEF_SEE_THROUGH draws it alone, at the sea's seabed opacity
// (relief-tiles.glsl). RELIEF_OCCUPANTS keeps the cutaway off the ground over the stage's
// occupants, and RELIEF_CUT_OCCUPANT cuts it with one of them, inside its outline.
// RELIEF_FAR draws the overview past the tiles' reach instead, on a fullscreen layer just
// inside the far plane, drawn before the sky's (scenery-relief.ts): the relief's own tiles
// read per pixel through an index of those chosen for it (relief-atlas.glsl), above the sea,
// flat on the globe's sea, wherever on the Earth.
// RELIEF_FROM_BELOW draws the tiles' undersides alone (their back faces), while the camera
// is under the ground: the subsurface's lid, shaded as the subsurface draws its own (its main, below).
// RELIEF_DRAPE (the tiles' from above, and the overview's) composites the layers draped on it
// (relief-drape.glsl).
// Without a sky, relief-plain-fragment.glsl draws the tiles instead; the looks are both's
// (relief-look.glsl).

#include <common>
#ifndef RELIEF_FAR
#include <logdepthbuf_pars_fragment>
#endif
#include <dithering_pars_fragment>
#include ./scenery.glsl
#ifdef RELIEF_FAR
#include ./relief-atlas.glsl
#else
#include ./relief-tiles.glsl
#endif
#ifdef USE_OIT
// View-space position, which the OIT pipeline sorts by.
varying vec3 vViewPosition;
#include ../../../sdk/materials/shaderLib/oit.glsl
#endif
#include ./relief-look.glsl
#include ../../../sdk/materials/shaderLib/depth.glsl
#ifndef RELIEF_FROM_BELOW
#include ../../../sdk/materials/shaderLib/scene-fog.glsl
#endif

// How much more of each channel than of green the air takes: it scatters blue most, so
// distant land turns blue before it fades into the horizon. Kept mild: more and the land's
// own colour is lost.
#define RELIEF_AIR_SPREAD vec3(0.75, 1.0, 1.5)

// How far from the camera the tiles draw it: past it, the stage's sea ends, and so do the tiles.
uniform float uReliefReach;
#ifdef RELIEF_FAR
// The deepest ground in view (the tiles drawn and the overview's), metres over the sea (0 or
// below): where the overview hands over.
uniform float uReliefLowest;
// The nearest it hands over, as a share of the tiles' reach along the sea: where its tiles
// start (SceneryReliefOverviewState.handover).
uniform float uReliefHandoverMin;
varying vec3 vSceneryDirection;
#else
varying vec3 vReliefWorld;
varying vec2 vReliefPlane;
varying vec3 vReliefUp;
#endif

// The colour of ground `height` metres from the sea's level by look `look`; `weight` how
// much of the relief, against the stage's own seabed, it gets. The seabed darkens from the
// stage's own seabed down, so the two meet in one colour. Land and seabed meet over `edge`
// metres of height either side of the sea's level (reliefLookAlbedo).
vec3 reliefAlbedo(float height, float weight, int look, float edge) {
  vec3 color = reliefLookAlbedo(height, look, uScenerySeabedColor, uScenerySeaDepth, edge);
  // Into the stage's own seabed where the relief eases into it; land keeps its colour.
  return mix(uScenerySeabedColor, color, max(weight, smoothstep(-edge, edge, height)));
}

// How much nearer land that only just clears the sea is drawn than the sea, as a share of the
// distance: some ten times what the depth buffer tells apart (a logarithmic one some 1e-6 of
// the distance, fp32's log2 a little more; a reversed one drawn into a float depth texture some
// 1e-7), so the land wins the tie. A linear or a reversed fixed-point one cannot tell it, and
// the coast's land sinks under the sea (documents/working/depth-buffers.md). ⚠️ Not
// more: the 3D clouds (SceneryClouds) lie a few hundred metres over the sea, and land drawn
// 1e-4 of 20 000 km nearer (2 km) cut through them from space.
#define RELIEF_DEPTH_TIE 1e-5

// The depth of the point `t` along this pixel's view ray `dir`, as the stage writes the curved sea's.
#ifndef RELIEF_FAR
// three declares it for the vertex shader only, and sets it here by its name.
uniform mat4 projectionMatrix;

float reliefDepthAt(vec3 dir, float t) {
  return depthOfView(projectionMatrix, mat3(viewMatrix) * dir * t);
}

// `depth`, the fragment's own, held no nearer than the edge a skirt hangs from, `dist` along `dir`:
// it hangs behind it, seen from above, and stands up behind it from below. ⚠️ With MSAA a skirt far
// thinner than a pixel is drawn at the pixel's centre, off it, its depth extrapolated along its
// steep side: it came out in front of the sea, the seabed's colours in dots along every tile's edge
// far off (2026-12-29). `dist` is its edge's, as all its varyings are but its own depth.
float reliefSkirtDepth(float depth, vec3 dir, float dist) {
  float held = depth;
  if(abs(vReliefSkirt) > 1e-4) {
    #ifdef USE_REVERSED_DEPTH_BUFFER
    held = min(depth, reliefDepthAt(dir, dist));
    #else
    held = max(depth, reliefDepthAt(dir, dist));
    #endif
  }
  return held;
}
#endif

// `color` seen through the air from the camera, `dist` along `dir`, channel by channel:
// into the sky's blue over short paths and the horizon's colour over long ones. Looking
// down, into the sky overhead as seen from the sea, as the sea's haze does
// (scenerySeaThroughAir), so the sun's side cannot show as a wedge below. The colours from the
// air's lookup (sky-air-colors.glsl).
vec3 reliefThroughAir(vec3 color, vec3 dir, float dist) {
  float haze = skyAirHaze(cameraPosition, dir, dist);
  if(haze <= 0.0)
    return color;
  vec3 look = globeCameraLook();
  vec3 level = dir - look * dot(dir, look);
  float n2 = dot(level, level);
  vec3 way = n2 > 1e-8 ? level * inversesqrt(n2) : uSceneryEast;
  // The sky some 25 degrees up along the view's bearing.
  vec3 blue = skyAirBlue(way);
  vec3 horizon = skyAirHorizon(way);
  float dusk = min(uSkyTwilight.x * uSkyTwilight.y, 1.0);
  float toward = pow(n2, 2.0 + 14.0 * dusk);
  if(toward < 0.999) {
    vec3 overhead = skyAirOverhead();
    blue = mix(overhead, blue, toward);
    horizon = mix(overhead, horizon, toward);
  }
  float depth = -log(max(1.0 - haze, 1e-4));
  vec3 kept = exp(-depth * RELIEF_AIR_SPREAD);
  vec3 scatter = mix(blue, horizon, 1.0 - exp(-depth));
  return color * kept + scatter * (1.0 - kept);
}

#ifdef RELIEF_FROM_BELOW
// The subsurface's lid (sceneryVoidCeilingOver) as the underside facing `surface` shows it, `dist`
// away at `world`: its shape in the raking light about the ground's own `up`, as much as the
// lid has not receded (sceneryVoidLidNear). No derivatives: the lid's `footprint` is given.
vec3 reliefVoidPlain(vec3 world, float dist, float footprint, vec3 surface, vec3 up) {
  return sceneryVoidCeilingOver(world, dist, footprint) * mix(1.0, sceneryVoidLidRake(surface, up), sceneryVoidLidNear(dist));
}

// From under the ground, the relief is the subsurface's lid: what the camera sees of it is its
// underside, and nothing above it — not the water, the land, nor a trench's floor deeper
// than the camera, which its walls' undersides stand in front of. Shaded as the lid the
// background and a stage's flat seabed draw from below, facing the way it faces, so its
// shape shows in the subsurface's raking light: where it lies level, the relief and the flat
// lid past it meet in one colour. On a flat world, below the horizon it recedes into the black
// the background draws there.
void main() {
  #include <logdepthbuf_fragment>
  #ifndef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth = gl_FragCoord.z;
  #endif
  vec3 world = vReliefWorld;
  vec3 toPoint = world - cameraPosition;
  float dist = length(toPoint);
  vec3 dir = toPoint / max(dist, 1e-6);
  gl_FragDepth = reliefSkirtDepth(gl_FragDepth, dir, dist);
  float height = reliefTileHeight();
  // The way its underside faces: down its tile's normal, along true east, up and true south.
  vec3 tileNormal = reliefTileNormal();
  vec3 up = normalize(vReliefUp);
  vec3 east = normalize(vReliefEast - up * dot(vReliefEast, up));
  vec3 surface = -normalize(east * tileNormal.x + up * tileNormal.y + cross(east, up) * tileNormal.z);
  // Before any pixel leaves: the lid's derivatives, and the angle a pixel spans.
  float lidFootprint = sceneryVoidLidFootprint(world);
  float pixelAngle = length(fwidth(dir));
  // The cutaway bites the seabed from below too, as it does a stage's; not over an occupant.
  float seabed = height < 0.0 ? scenerySeaCutawaySeabed(scenerySeaCutawayAlong(cameraPosition, world)) : 1.0;
  #ifdef RELIEF_OCCUPANTS
  if(reliefOnOccupant(vReliefPlane))
    seabed = 1.0;
  #endif
  // ⚠️ Never cut by where it lies against the camera's level: a slope down through that level is
  // one surface, and leaving out what the globe's curve puts under it while still higher than the
  // camera left a slit along it as tall as the globe's drop there, the background in it (until
  // 2026-11-27, and again from 2026-12-09, as the lid came to curve all round).
  if(seabed < 1e-3 || reliefTileLeftToOther(vReliefWorld) || reliefCutAway())
    discard;
  vec3 color = reliefVoidPlain(world, dist, lidFootprint, surface, up);
  // Below the horizon the background's lid goes on, on the globe, curving down all round in the
  // same shading (sceneryVoidCeilingOver). Flat, it is black there, and the lid recedes into it by
  // its distance, eased in over a few pixels under the horizon.
  if(!sceneryVoidLidCurves()) {
    float below = clamp(-dot(dir, globeCameraLook()) / max(3.0 * pixelAngle, 1e-9), 0.0, 1.0);
    color *= 1.0 - (1.0 - sceneryVoidLidNear(dist)) * below;
  }
  #if defined(RELIEF_DEBUG_TILES) || defined(RELIEF_DEBUG_LAYERS)
  color = reliefTileDebug(color);
  #endif

  gl_FragColor = vec4(color, 1.0);
  gl_FragColor.rgb = sceneryDebugTint(gl_FragColor.rgb, vec3(0.95, 0.6, 0.1));
  gl_FragColor.rgb *= uSceneryIntensity;
  gl_FragColor.rgb = reliefDataSkirt(gl_FragColor.rgb);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <dithering_fragment>

  #ifdef RELIEF_SEE_THROUGH
  gl_FragColor.a = seabed * uScenerySeabedOpacity;
  #endif
  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
#else
void main() {
  float altitude = scenerySeaCameraAltitude();
  #ifdef RELIEF_FAR
  vec3 dir = normalize(vSceneryDirection);
  vec3 hit = scenerySeaReach(cameraPosition, dir, max(altitude, 1e-3));
  float dist = hit.x;
  vec3 world = cameraPosition + dir * dist;
  // Where it lies on the Earth: its longitude and latitude, in degrees.
  vec2 offset = globeSphereOffset(world);
  vec2 lonLat = globeGeographicAt(offset).yx * (180.0 / PI);
  #else
  #include <logdepthbuf_fragment>
  #ifndef USE_LOGARITHMIC_DEPTH_BUFFER
  gl_FragDepth = gl_FragCoord.z;
  #endif
  #ifdef RELIEF_DRAPE
  // The depth it is drawn at and its change across the screen, for its draped layers (scenery.glsl
  // includes relief-drape.glsl): before any of the depth rules below moves it, and before any
  // pixel leaves.
  float drapeDepth = reliefDrapeOwnDepth();
  vec2 drapeGradient = vec2(dFdx(drapeDepth), dFdy(drapeDepth));
  #endif

  vec3 world = vReliefWorld;
  float dist = length(world - cameraPosition);
  // Along the ray the stage's sea is met on, which decides with it which shows (sceneryViewRay).
  vec3 dir = sceneryViewRay();
  gl_FragDepth = reliefSkirtDepth(gl_FragDepth, dir, dist);
  vec2 xz = vReliefPlane;
  #endif
  // How far a pixel spans here, for the clouds' shadow over its footprint: before any pixel
  // leaves.
  float pixel = length(fwidth(world));

  #ifdef RELIEF_FAR
  // The ground from the tiles (the index's coordinates: east and south), and the slope as
  // finely as the pixel sees it: degrees east and north a pixel spans, no finer than the
  // cell of the tile there.
  vec2 atlasAt = vec2(lonLat.x, -lonLat.y);
  vec4 merged = reliefAtlasGround(atlasAt);
  float metresPerDegree = uGlobe.x * PI / 180.0;
  float footprint = max(pixel, (merged.w > 0.0 ? merged.w : 180.0) * metresPerDegree);
  vec2 span = footprint / metresPerDegree * vec2(1.0 / max(cos(radians(lonLat.y)), 1e-3), 1.0);
  // Finer than a cell, the pixel takes what the tiles take: the height's gradient on screen
  // and their own normals, so the two meet without a seam; spanning cells, averages a
  // footprint wide. The gradient before anything branches.
  float gExact = contourGradient(merged.x);
  float cellMetres = merged.w * metresPerDegree;
  float fine = 1.0 - smoothstep(1.0, 2.0, pixel / max(cellMetres, 1e-3));
  // Handed over where the tiles' ground passes their reach. The ground lies past where the
  // view meets the sea's level, by up to its depth, so the view's meeting with the deepest
  // ground in view (`uReliefLowest`) decides: past the reach, drawn. Where the tiles draw as well
  // they lie nearer, and win by depth; the sea's level alone left a ring to the background.
  vec3 deepest = scenerySeaReach(cameraPosition, dir, max(altitude, 1e-3) - min(uReliefLowest, 0.0));
  // No nearer than uReliefHandoverMin of the reach along the sea, where its tiles start.
  float handover = min(deepest.z > 0.5 ? 1e30 : deepest.x, dist / uReliefHandoverMin);
  // Only where the sea is met past the tiles, and a tile is in. Every derivative is taken
  // above. From below the sea's level only over a dry sea,
  // whose air reaches down to its bed: seen as from the level (`hit`, `deepest` above), which
  // from a few hundred metres down puts the far ground a fraction of a degree off where it lies.
  if((altitude <= 0.0 && uScenerySeaWater > 0.5) || hit.z > 0.5 || handover < uReliefReach || merged.w <= 0.0)
    discard;
  float west = reliefAtlasGround(atlasAt - vec2(span.x, 0.0)).x;
  float east = reliefAtlasGround(atlasAt + vec2(span.x, 0.0)).x;
  float north = reliefAtlasGround(atlasAt - vec2(0.0, span.y)).x;
  float south = reliefAtlasGround(atlasAt + vec2(0.0, span.y)).x;
  // Along true east, up and true south where it lies on the globe, as the tiles' normals.
  vec3 up = globeUpAt(world);
  vec3 trueEast = globeGeodeticEast(offset);
  trueEast = normalize(trueEast - up * dot(trueEast, up));
  vec3 sampled = normalize(trueEast * (west - east) + up * (2.0 * footprint) + cross(trueEast, up) * (north - south));
  vec3 own = reliefAtlasNormal(atlasAt);
  vec3 normal = normalize(mix(sampled, trueEast * own.x + up * own.y + cross(trueEast, up) * own.z, fine));
  // Land or sea at this pixel, how much of it a layer gave, and the look of the layer that gave it.
  vec2 ground = merged.xy;
  // The height's change over a pixel for the contours (contourGradient), from the samples
  // a footprint apart: past a discard, derivatives are not to be had.
  float gHeight = mix(0.5 * length(vec2(east - west, north - south)) * min(pixel / footprint, 1.0), gExact, fine);
  #else
  // The sea along the view, from above the water: both for the stage's test below and for
  // which of the sea and the ground shows; z 1 where the view only grazes it (scenerySeaReach).
  vec3 seaHit = uScenerySeaWater > 0.5 && altitude > 0.0 ? scenerySeaReach(cameraPosition, dir, altitude) : vec3(0.0, 0.0, 1.0);
  // How far off the sea is met: never, where the view misses it. ⚠️ A miss reports where the view
  // only passes nearest the sphere's centre (globeReach), 0 for one looking up: taken for the sea,
  // it put all land over the camera's horizon at the camera in the tests below (its depth), a far
  // hill as near as the one before it, the two in patches (until 2026-12-29).
  float sea = seaHit.z > 0.5 ? 1e30 : seaHit.x;
  // Only taken from above the water, with water: where the stage's test reaches the sea.
  bool staged = scenerySeaStagedAlong(dir, cameraPosition, seaHit.x, 1.0, false);
  // The tile's normal, along true east, up and true south where it lies on the globe.
  vec3 tileNormal = reliefTileNormal();
  vec3 up = normalize(vReliefUp);
  vec3 east = normalize(vReliefEast - up * dot(vReliefEast, up));
  vec3 normal = normalize(east * tileNormal.x + up * tileNormal.y + cross(east, up) * tileNormal.z);
  vec2 ground = vec2(reliefTileHeight(), 1.0);
  #endif
  float height = ground.x;
  bool water = uScenerySeaWater > 0.5;
  #ifndef RELIEF_FAR
  // The height's footprint for the contours, from the data's height, before anything branches;
  // the waterline's cover likewise (RELIEF_WATERLINE).
  float gHeight = contourGradient(height);
  float waterline = reliefWaterline(height);
  // The data tiles' triangles lie off the data by up to their error, which far off is kilometres
  // (within `pixelError` on screen): over shallow sea by a high coast a whole triangle stands in
  // the air, and each refinement changes which. So the seabed stands over the sea only by more
  // than that (reliefDataTolerance), measured at the point drawn (its triangle's chord, not its
  // vertices' heights, which leave out the sphere's drop between them): the data alone tells
  // land from sea, as the waterline does. A skirt is no ground: its point lies `vReliefSkirt`
  // below the edge it is shaded as, and is judged where it lies; the least of it within the
  // pixel (half the pixel's change from its centre, to its corners: the samples it covers lie
  // within), so a skirt under a pixel tall is taken at its edge, as it is shaded.
  float skirtDrop = max(vReliefSkirt - 0.5 * fwidth(vReliefSkirt), 0.0);
  float drawnAltitude = globeAltitude(world) - skirtDrop;
  bool standsOver = drawnAltitude > reliefDataTolerance();
  // Under the sea's level a skirt lies under the water, whatever its edge is: the seabed there,
  // at its own depth, behind the sea as the seabed is. Taken as its edge's land, it stood in
  // front of the sea below every far coast, fins a few pixels tall (until 2026-12-09).
  if(skirtDrop > 0.0 && drawnAltitude < 0.0)
    height = min(height, drawnAltitude);
  // Seabed by the data, but its triangle stands in the air, clear of the waves, or the view
  // meets no sea before it: dry ground at the water's edge. On steep ground a tile's triangles
  // lie tens of metres off the data between their vertices: the sea covers only what both put
  // under it. Until 2026-12-01 such seabed, met in front of the sea, was put
  // behind it, the sea drawn up the wall; past the stage, seen looking up, it was left to a sea
  // that lay nowhere behind it, holes into the sky. (Land whose triangles sag under the sea is
  // the other half: `clears`, below.)
  if(water && altitude > 0.0 && height < 0.0 && (seaHit.z > 0.5 || standsOver))
    height = max(gHeight, 1e-3);
  #endif
  bool under = height < 0.0;
  #ifndef RELIEF_FAR
  // The camera in the water, where there is water.
  bool cameraWet = uScenerySeaWater > 0.5;
  // Seen through the water: the seabed, and from in the water everything, land included.
  bool seenInWater = water && (under || (altitude <= 0.0 && cameraWet));
  #endif
  #ifdef RELIEF_FAR
  // The look of the layer that gave it, as the tiles' (reliefTileLayer).
  int look = int(merged.z + 0.5);
  look = look < textureSize(uReliefLook, 0).x ? look : 0;
  // The background's own sea and seabed show where no layer gave it, or water covers it.
  if(ground.y <= 0.0 || (under && water))
    discard;
  #else
  // The look of the layer that gave the nearest node (the relief's own for the base, and
  // for layers past those the table holds).
  int look = reliefTileLayer();
  look = look < textureSize(uReliefLook, 0).x ? look : 0;
  #endif
  vec3 position = (viewMatrix * vec4(world, 1.0)).xyz;
  vec3 albedo = reliefAlbedo(height, ground.y, look, 0.5 * gHeight);
  vec3 specular = under ? uScenerySeabedSpecular : RELIEF_LAND_SPECULAR;
  float shininess = under ? uScenerySeabedShininess : RELIEF_LAND_SHININESS;
  // The sun's light as much as the clouds let through here (skyCloudShadow): on land, read over
  // the pixel's footprint.
  float shade = under ? 1.0 : skyCloudShadow(world, pixel);
  vec3 viewNormal = normalize(mat3(viewMatrix) * normal);
  // The scene's lights are the field's: far round the Earth, where the sun has set, the
  // ground is dark as by night (skyDayFrom; with the sky off, where its steady sun has). Taken
  // once, as the light on a white surface, for the ground and its draped layers alike.
  vec3 shine;
  float day = skyDayFrom(uSceneryUp, up);
  vec3 light = sceneBlinnPhongLight(specular, shininess, uScenerySeabedAmbient, position, viewNormal, shade, shine) * day;
  vec3 color = light * albedo + shine * day;
  // From high up, as the sun lights it where it lies (skyFromSpaceOver): the same for every
  // pixel, so the branch is uniform.
  bool fromSpace = skyFromSpace() > 0.0;
  vec3 lit = fromSpace ? skySpaceGround(albedo, normal, world) : color;
  // Lines over the lit ground, under the air and the water it is seen through: taken once, as
  // what they do to a colour (reliefContourLines), the waterline over them.
  vec4 lines = reliefContourLines(height, gHeight, look);
  #if defined(RELIEF_WATERLINE) && !defined(RELIEF_FAR)
  lines = vec4(mix(lines.rgb, uReliefWaterline.rgb, waterline), lines.w * (1.0 - waterline));
  #endif
  color = reliefLinesOver(color, lines);
  lit = fromSpace ? reliefLinesOver(lit, lines) : color;
  // The sky's own scale is applied to everything it draws, last; a lit surface keeps the scene's.
  color /= max(uSceneryIntensity, 1e-4);
  lit /= max(uSceneryIntensity, 1e-4);
  #ifdef RELIEF_DRAPE
  // Its draped layers (relief-drape.glsl), in the colour's scale: with 'fog' here, seen through the
  // water and the air as the ground is; with 'clear' over all of that, below. Shaded as the
  // ground (`drape.shade`): by the hillshade on its normal, or by the light on it above (from
  // space, as space lights it); and the lines over them (`drape.contours`), in the same scale.
  float drapeScale = 1.0 / max(uSceneryIntensity, 1e-4);
  vec4 drapeLines = vec4(lines.rgb * drapeScale, lines.w);
  #ifdef RELIEF_FAR
  // Past the tiles' reach: what the layers drew there, on the tiles across it (their mirror).
  vec4 drape = reliefDrapePast(dir, uReliefReach);
  vec3 drapeNormal = own;
  #else
  vec4 drape = reliefDrapeAt(drapeDepth, drapeGradient);
  vec3 drapeNormal = tileNormal;
  #endif
  vec4 drapeLit = reliefDrapeLit(drape, reliefDrapeShadeFactor(drapeNormal, light));
  if(uReliefDrape.y > 0.5) {
    vec3 spaceLight = reliefDrapeSceneLit() && fromSpace ? skySpaceGround(vec3(1.0), normal, world) : light;
    color = reliefDrapeOver(color, drapeLit, drapeScale);
    lit = reliefDrapeOver(lit, reliefDrapeLit(drape, reliefDrapeShadeFactor(drapeNormal, spaceLight)), drapeScale);
    if(reliefDrapeLinesOver()) {
      color = mix(color, reliefLinesOver(color, drapeLines), drape.a);
      lit = mix(lit, reliefLinesOver(lit, drapeLines), drape.a);
    }
    drape = vec4(0.0);
    drapeLit = vec4(0.0);
  }
  #endif

  #ifdef RELIEF_FAR
  // From high up, as lit where it lies (skyFromSpaceOver): dark over the Earth's night side.
  color = skyFromSpaceOver(reliefThroughAir(color, dir, dist), lit, world);
  #ifdef RELIEF_DRAPE
  color = reliefDrapeOver(color, drapeLit, drapeScale);
  if(reliefDrapeLinesOver())
    color = mix(color, reliefLinesOver(color, drapeLines), drape.a);
  #endif
  #else
  // The triangles' chords sag under the globe's sea, by up to tens of metres on the coarse
  // tiles far off. So the ground's height decides which of the two shows: the seabed stays
  // behind the sea, and where the sea would be met over land there is none, so the land
  // comes in front of it (`sea`, above).
  // The cutaway takes the seabed in front of the view, and the water over it, as over the
  // stage's own; the land stands.
  float cutaway = scenerySeaCutawayAlong(cameraPosition, world);
  float seabed = under ? scenerySeaCutawaySeabed(cutaway) : 1.0;
  #ifdef RELIEF_OCCUPANTS
  // Over an occupant the cutaway takes the water, not the ground, as over its own seabed.
  if(reliefOnOccupant(xz))
    seabed = 1.0;
  #endif
  // Land the view reaches only through the sea's surface (met, not grazed) lies past the
  // horizon, behind the globe's bulge: left to what the sea draws in front of it, whether a
  // stage's or the background's (`clears`, below).
  bool beyond = false;
  if(seenInWater) {
    #ifdef WATER_TINT_DEPTH
    // By its own depth, through the water between; from in it, land too, through the water the view
    // crosses before it leaves the sea.
    color = scenerySeaTinted(color, world, height);
    #endif
    // Seabed met in front of the sea, or behind it by less than 1e-4 of the distance (shallow
    // water at the coast), writes the depth of the point 1e-4 behind where the view meets the
    // sea: only its depth, not where it is drawn nor its colour. Behind it by less than the
    // depth buffer tells apart, the two tied, and where the seabed won it showed without its
    // water, speckled along every coast as the view moved (until 2026-11-17; before, only seabed
    // in front of the sea was put behind it). That takes water shallower than some 1e-4 of the
    // camera's height (15 m from 150 km up, 10 cm from 1 km). ⚠️ What lies between the seabed
    // and that depth — buried less than 1e-4 of the distance under shallow seabed — would show
    // through it (documents/working/tiles.md, "Land past the horizon stays behind").
    if(altitude > 0.0 && dist < sea * 1.0001)
      gl_FragDepth = reliefDepthAt(dir, sea * 1.0001);
  } else if(altitude > 0.0 || !water) {
    // In the air: above the sea, or anywhere over a dry sea's bed, its level no surface of
    // anything (relief.md: a dry seabed fades through the air). Until 2026-11-27 only from above
    // the sea's level: below it the seabed showed unhazed, a step darker as the camera crossed
    // the level.
    color = skyFromSpaceOver(reliefThroughAir(color, dir, dist), lit, world);
    // Also where the land only just clears the sea: there the two depths tie, and the sea
    // won. Land met in front of the sea clears it, however near: its own depth lay within the
    // depth buffer's grain of the sea's, and the two fought along every coast, speckled as tiles
    // loaded and blended (until 2026-11-17 the ground where the view met the sea, behind it,
    // decided this too, and over open water it was left to the fight). Land met past the sea:
    // where the tile holds the point the view meets the sea and it is land, the land stands in
    // front of the sea. Otherwise — the point open water, or off the tile — land met within a
    // couple of its cells of the sea stands for the sea's point: a coast whose triangles dip
    // under the sea just past it, the view meeting the water just off it. Farther, the land
    // met past the sea lies past the horizon, reached only under the sea where the coarse
    // tiles' chords sag. Until 2026-12-01 the leeway was off the tile only: over the tile's
    // own water, the land along every coast seen from low down, meeting the sea a few metres
    // short of it at a grazing angle, was taken past the horizon and left a sawtooth of the
    // background. (A test by the horizon's distance instead drew low land far off over nearer
    // land: pulled to where its view meets the sea, under the nearer shore.) Land past the
    // horizon used to keep its own depth for the stage's sea to hide, but the stage leaves a
    // few pixels at the horizon to the background, and none far off or from space.
    if(water) {
      float ground = sea < dist ? reliefTileGroundAt(cameraPosition + dir * sea) : -1.0;
      bool clears = height >= 0.0 && (sea >= dist || ground > 0.5 || dist - sea < 2.0 * reliefTileCell());
      // Land whose triangle sags under the sea by no more than it may lie off the data clears
      // it too: under the sea's level itself (land past the horizon is not: it lies over it,
      // the view having passed under the sea's bulge to reach it), and the view between the sea
      // and it no deeper (where it passes nearest the sphere's centre, if on the way).
      if(height >= 0.0 && !clears && drawnAltitude < 0.0) {
        float nearest = dot(cameraPosition - uGlobeDisc.xyz, dir) + uGlobe.y * dot(dir, uGlobeUp);
        float deepest = min(drawnAltitude, globeAltitude(cameraPosition + dir * clamp(-nearest, sea, dist)));
        clears = deepest >= -reliefDataTolerance();
      }
      if(sea < dist * 1.0001 && clears)
        gl_FragDepth = reliefDepthAt(dir, min(sea, dist) * (1.0 - RELIEF_DEPTH_TIE));
      beyond = seaHit.z < 0.5 && sea < dist && !clears;
    }
  }
  #ifdef RELIEF_DRAPE
  color = reliefDrapeOver(color, drapeLit, drapeScale);
  if(reliefDrapeLinesOver())
    color = mix(color, reliefLinesOver(color, drapeLines), drape.a);
  #endif
  // Bitten through: the subsurface, as the background draws it through the gap.
  if(seabed < 1.0)
    color = mix(scenerySeaThroughCutaway(sceneryVoidBelow(dir, cameraPosition), dir, cameraPosition), color, seabed);
  #endif

  #if defined(RELIEF_DEBUG_TILES) || defined(RELIEF_DEBUG_LAYERS)
  color = reliefTileDebug(color);
  #endif
  gl_FragColor = vec4(color, 1.0);
  gl_FragColor.rgb = sceneryDebugTint(gl_FragColor.rgb, vec3(0.95, 0.6, 0.1));
  gl_FragColor.rgb *= uSceneryIntensity;
  // The tiles' skirts (relief-tiles.glsl): the overview past them draws none.
  #ifndef RELIEF_FAR
  gl_FragColor.rgb = reliefDataSkirt(gl_FragColor.rgb);
  #endif

  #include <tonemapping_fragment>
  gl_FragColor.rgb = sceneryWallFogged(gl_FragColor.rgb, -position.z);
  #include <colorspace_fragment>
  gl_FragColor.rgb = sceneFogged(gl_FragColor.rgb, -position.z);
  // Its smooth gradients over large areas, dark at dusk, step in 8 bits otherwise.
  #include <dithering_fragment>

  #ifndef RELIEF_FAR
  // Once the derivatives above are taken. Seabed under water only where the stage's sea
  // covers it: past it the background's sea lies behind.
  bool past = under && water && altitude > 0.0 ? !staged : dist > uReliefReach;
  if(seabed < 1e-3 || past || beyond || reliefTileLeftToOther(world) || reliefCutAway())
    discard;
  #endif

  #ifdef RELIEF_SEE_THROUGH
  // As the stage's see-through seabed is: at the sea's seabed opacity, bitten by the cutaway.
  gl_FragColor.a = seabed * uScenerySeabedOpacity;
  #endif
  #ifdef USE_OIT
  gl_FragColor = oitProcess(gl_FragColor);
  #endif
}
#endif
