// Stylised sky radiance for a world-space view direction.
//
// Colours are display-referred linear values, so with no tone mapping the result
// stays in [0, 1] everywhere except at the sun. The sun colour and daylight factor
// are computed on the CPU (sky-model.ts) and shared with the directional light.

#include ./sky-gradient.glsl
#include ./cloud-shadow.glsl

uniform mat4 uSceneryStageInverseProjection; // the camera drawing: its projection's inverse (SceneryMaterial.prepareDraw)
uniform vec4 uSceneryStageViewport; // the pixels being drawn: x, y, width, height

// The view ray through the point `fragCoord` of the screen (sceneryViewRay: this pixel's
// centre), from its place there: what the stage's sea and the relief both meet the sea along,
// so the two find the same point. ⚠️ Not from a drawn world point minus the camera: far from
// the scene's origin (240 km off, fp32 keeps 1.5 cm) that turned the relief's ray 1e-4 rad from
// the stage's, and looking level from a few metres up moved where it met the sea by 0.6 %,
// hundreds of times the land's tie with it: the coast fought (2026-12-01). Nor interpolated
// across far-reaching triangles, metres off. Built in view space: there no large world
// coordinates cancel.
vec3 sceneryViewRayAt(vec2 fragCoord) {
  vec2 ndc = (fragCoord - uSceneryStageViewport.xy) / uSceneryStageViewport.zw * 2.0 - 1.0;
  // A point on the ray, whichever way the depth range runs.
  vec4 point = uSceneryStageInverseProjection * vec4(ndc, 0.0, 1.0);
  return normalize(transpose(mat3(viewMatrix)) * (point.xyz / point.w));
}

vec3 sceneryViewRay() {
  return sceneryViewRayAt(gl_FragCoord.xy);
}

// How far apart this pixel's view ray and its neighbours' look (radians), as
// length(fwidth(dir)) has it, from the rays themselves. ⚠️ Not from fwidth where it is used
// past a branch some pixels of a quad take another way (a ternary too): Direct3D (ANGLE) takes
// a derivative where it is used, not where it is written, and there it is undefined. At the
// sea's horizon it read 0 at random, and its fringe left 1-px gaps along the Earth's rim
// (2026-12-09).
float sceneryPixelAngle() {
  vec3 dir = sceneryViewRay();
  vec3 across = sceneryViewRayAt(gl_FragCoord.xy + vec2(1.0, 0.0)) - dir;
  vec3 up = sceneryViewRayAt(gl_FragCoord.xy + vec2(0.0, 1.0)) - dir;
  return length(abs(across) + abs(up));
}

uniform vec3 uSceneryNorth; // normalised, perpendicular to uSceneryUp
uniform vec3 uSceneryEast;
uniform float uSkySunRadiance; // disc multiplier; > 1 only when tone mapped
uniform float uSkySunDisc; // 0 in the environment / light-probe bakes: no discs, no stars
uniform vec3 uSkyMoonDirection; // world space, normalised
uniform vec3 uSkyMoonColor;
uniform float uSkyMoonSize; // angular radius, radians
uniform float uSkyMoonGlow;
uniform float uSkyMoonPhase; // share of its disc lit: 1 opposite the sun
uniform float uSkyMoonDay; // 1 while it can be up by day (an observer's moon)
uniform sampler2D uSkyMoonMap; // its albedo, longitude by latitude (sky-moon.ts)
uniform float uSkyMoonMapped; // 1 once uSkyMoonMap is in: until then a plain disc
uniform float uSkyNight; // 0 by day to 1 at night: how much the moon and the stars show
uniform vec2 uSkyStars; // brightness, and the share of the sky's cells holding one
uniform mat3 uSkyStarFrame; // world direction -> the turning star sphere's
uniform float uSkyObserved; // 1 with an observer: the catalogue's stars and the planets, over a faint procedural filler
uniform vec4 uSkyPlanets[5]; // world direction, and apparent magnitude
// How many of them are set: 0 without an observer. A uniform also keeps the loop over
// them a loop in Direct3D.
uniform int uSkyPlanetCount;
uniform sampler2D uSkyStarCells; // each cell of a cube-face grid over the star sphere: its first entry, and count
uniform sampler2D uSkyStarList; // each entry: the star's direction scaled by 2 + its B-V, and its magnitude
uniform float uSkyHorizonBlend; // width of the horizon -> ground transition, in dot(dir, up)
uniform float uSceneryIntensity;
uniform float uSceneryDebug; // 1: tint each part by what draws it (SceneryDebug.tint)
// The sea's levels, and whether the camera is under a stage's ground above its seabed
// (SceneryMaterial.seaBuried), or over a stage's ground below it, in a trench
// (SceneryMaterial.seaTrench): every layer of the background starts its view from there
// (sceneryViewOrigin), with a sea or not.
uniform float uScenerySeaLevel; // along uSceneryUp
uniform float uScenerySeaDepth;
uniform float uScenerySeaBuried;
uniform float uScenerySeaTrench;
// How far above the sea's seabed a view from a trench starts (sceneryViewOrigin): within the
// water however shallow the sea. sceneryLayersShown takes the same.
#define SCENERY_SEA_TRENCH_LIFT min(1.0, 0.5 * uScenerySeaDepth)

// Debug tints (SceneryDebug.tint): the sky's own sea, seabed and subsurface; what it leaves to a
// stage; its surface layer.
#define SCENERY_DEBUG_SEA vec3(0.9, 0.15, 0.1)
#define SCENERY_DEBUG_STAGED vec3(0.55, 0.1, 0.8)
#define SCENERY_DEBUG_LAYER vec3(1.0, 0.55, 0.0)
// The moon's dark side in earthshine, as a share of its lit side, near new moon.
#define SKY_EARTHSHINE 0.05
// The moon's dark side shows the air in front of it, a shade darker than the sky around it.
#define SKY_MOON_DARK 0.75
// How bright the moon shows by day, over the sky behind it.
#define SKY_MOON_DAY 0.35
// The moon's axis on the star sphere (uSkyStarFrame's): within 1.5° of the ecliptic's pole
// (right ascension 18h, declination 66.56°).
#define SKY_MOON_AXIS vec3(0.0, -0.39777, 0.91748)
// uSkyMoonMap's mean over the near side as seen from the Earth, in linear light: the albedo is
// taken over it, so the moon is as bright on the whole as a plain disc.
#define SKY_MOON_MEAN 0.2242
// The procedural stars as a faint filler under an observer's catalogue, relative to their own,
// and the magnitude the brightest of them is held to: half the light of the catalogue's
// faintest (magnitude 5), so the real stars, the planets, the sun and the moon stand out.
#define SKY_STAR_FILLER 0.12
#define SKY_STAR_FILLER_BRIGHTEST 6.5
// A star's light pulled into a crisp centre, this much brighter, at the same size.
#define SKY_STAR_CORE 1.5

// A star's profile `d` from its centre, out to `radius`.
float skyStarCore(float shine, float d, float radius) {
  float t = 1.0 - smoothstep(0.0, radius, d);
  return min(shine * SKY_STAR_CORE, 1.0) * t * t;
}

// `color` shifted halfway toward the debug `tint` of the part that drew it, while debugging.
vec3 sceneryDebugTint(vec3 color, vec3 tint) {
  return uSceneryDebug > 0.5 ? mix(color, tint, 0.5) : color;
}

// The same of a layer (premultiplied), as much as it covers.
vec4 sceneryDebugTintOver(vec4 layer, vec3 tint) {
  return uSceneryDebug > 0.5 ? vec4(0.5 * (layer.rgb + tint * layer.a), layer.a) : layer;
}

// A hash in [0, 1) of a point.
float sceneryHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// The sun's disc without tone mapping: near white, warming a little at sunrise and sunset.
#define SKY_SUN_DISC_WARM vec3(1.0, 0.86, 0.66)
// The glare once white, without tone mapping: over the bright halo it clips to a white blob twice the disc.
#define SKY_SUN_DAY_GLARE 0.25

// The sun's disc as drawn. Tone mapped, past white, so the mapping burns its core; without,
// its light's own orange would read as a flat orange disc, so it is drawn near white.
vec3 skySunDiscRadiance(SkyLight seen) {
  if(uSkySunRadiance > 1.0)
    return skySunDiscColor(seen) * uSkySunRadiance;
  return mix(vec3(1.0), SKY_SUN_DISC_WARM, min(uSkyTwilight.x * seen.twilight, 1.0));
}

uniform vec3 uSkySunGlare; // glare, rays, and the rays' shimmer phase in radians

// The glare about a bright disc of angular radius `size`, `angle` from its centre, over its
// strength at the disc's edge: light scattered in the eye (and the air) falls as the inverse
// square of the angle from any bright source, reflected or not (Stiles and Holladay); full
// over the disc. The sun's and the moon's alike.
float skyGlare(float angle, float size) {
  float r = max(angle, size) / max(size, 1e-6);
  return 1.0 / (r * r);
}

// A ring of `count` rays about the sun: `around` the angle about it, `r` the distance from
// it in disc radii, `pixel` a pixel across the rays as a fraction of their spacing.
float skySunRayRing(float around, float r, float pixel, float count, float seed) {
  float s = around * count / 6.2831853;
  float i = floor(s + 0.5);
  float off = s - i;
  float id = mod(i, count);
  float strength = pow(sceneryHash(vec3(id, seed, 1.7)), 2.0);
  float reach = mix(3.0, 12.0, sceneryHash(vec3(id, seed, 4.3)));
  float twinkle = sceneryHash(vec3(id, seed, 8.9));
  strength *= 0.65 + 0.35 * sin(uSkySunGlare.z * (0.5 + twinkle) + twinkle * 6.2831853);
  // At least a pixel wide, with the same light, so the rays don't flicker near the disc.
  float width = 0.06;
  float w = max(width, pixel);
  return strength * (width / w) * exp(-off * off / (w * w)) * exp(-(r - 1.0) / reach);
}

// The glare hugging the sun's disc (skyGlare), and its rays, `angle` from its centre (`aa`
// that angle's change over a pixel).
float skySunGlare(vec3 dir, float angle, float aa) {
  float glare = uSkySunGlare.x * skyGlare(angle, uSkySunSize);
  if(uSkySunGlare.y <= 0.0)
    return glare;
  float r = max(angle, uSkySunSize) / uSkySunSize;
  // About the sun from its upper side, so the rays turn with neither the view nor the sun.
  vec3 side = normalize(cross(uSkySunDirection, abs(dot(uSkySunDirection, uSceneryUp)) < 0.999 ? uSceneryUp : uSceneryNorth));
  vec3 lift = cross(side, uSkySunDirection);
  float around = atan(dot(dir, lift), dot(dir, side));
  float pixel = aa / max(angle, 1e-6) / 6.2831853;
  float rays = skySunRayRing(around, r, pixel * 16.0, 16.0, 0.0) +
    0.5 * skySunRayRing(around, r * 1.6, pixel * 40.0, 40.0, 1.0);
  return glare + uSkySunGlare.y * rays;
}

// Faint stars along `dir`, on the star sphere: at most one in each cell of a grid around
// it, kept only where it falls in its own cell so none is cut off. ⚠️ Derivatives.
float skyStars(vec3 dir) {
  const float cells = 150.0;
  vec3 p = dir * cells;
  float pixel = max(length(fwidth(p)), 1e-4);
  vec3 cell = floor(p);
  if(sceneryHash(cell) > uSkyStars.y)
    return 0.0;
  vec3 jitter = vec3(sceneryHash(cell + 1.7), sceneryHash(cell + 3.1), sceneryHash(cell + 5.3)) - 0.5;
  vec3 star = normalize(cell + 0.5 + jitter * 0.6) * cells;
  if(any(notEqual(floor(star), cell)))
    return 0.0;
  // As star counts go, N(brighter than L) ~ L^-1.5: mostly faint, a rare few at full.
  float shine = min(0.08 * pow(max(sceneryHash(cell + 9.2), 1e-4), -2.0 / 3.0), 1.0);
  return skyStarCore(shine, length(p - star), 1.2 * pixel);
}

// How bright a star of magnitude `m` is drawn: 0.08 at magnitude 5, and the square root
// of its light brighter, as the eye's response compresses it.
float skyStarShine(float m) {
  return 0.08 * exp2(0.6644 * (5.0 - m));
}

// How much a star of magnitude `m` shows, for the sun's elevation in degrees: Venus by
// sunset, the brightest stars a few degrees later, magnitude 5 once it is 11.5° down.
float skyStarSeen(float m, float sunElevation) {
  float onset = -4.0 - (m < 0.0 ? 1.0 : 1.5) * m;
  return 1.0 - smoothstep(onset - 2.0, onset, sunElevation);
}

// A star's colour from its B-V index: faintly blue to faintly red, as the eye sees them.
vec3 skyStarColor(float bv) {
  vec3 color = mix(vec3(0.7, 0.8, 1.0), vec3(0.9, 0.93, 1.0), smoothstep(-0.3, 0.0, bv));
  color = mix(color, vec3(1.0, 0.96, 0.88), smoothstep(0.0, 0.6, bv));
  return mix(color, vec3(1.0, 0.78, 0.58), smoothstep(0.6, 1.6, bv));
}

// A point of light `shine` bright at `star`, along `dir`, `pixel` the angle a pixel spans:
// the brighter, the wider too, so the bright ones stand out of the faint.
float skyPoint(vec3 dir, vec3 star, float shine, float pixel) {
  return skyStarCore(shine, length(dir - star), 1.2 * pixel * (1.0 + sqrt(shine)));
}

// The catalogue's stars along `s`, on the star sphere: those listed in its cell of a
// cube-face grid. ⚠️ The cell is `skyStarCell`'s (sky-star-catalogue.ts).
vec3 skyCatalogue(vec3 s, float pixel, float sunElevation) {
  int cells = textureSize(uSkyStarCells, 0).x;
  vec3 a = abs(s);
  int face;
  vec2 uv;
  if(a.x >= a.y && a.x >= a.z) {
    face = s.x > 0.0 ? 0 : 1;
    uv = s.yz / a.x;
  } else if(a.y >= a.z) {
    face = s.y > 0.0 ? 2 : 3;
    uv = s.xz / a.y;
  } else {
    face = s.z > 0.0 ? 4 : 5;
    uv = s.xy / a.z;
  }
  ivec2 cell = clamp(ivec2(floor((uv * 0.5 + 0.5) * float(cells))), ivec2(0), ivec2(cells - 1));
  vec2 entries = texelFetch(uSkyStarCells, ivec2(cell.x, face * cells + cell.y), 0).xy;
  int first = int(entries.x);
  int count = int(entries.y);
  int width = textureSize(uSkyStarList, 0).x;
  vec3 light = vec3(0.0);
  for(int i = 0; i < count; i++) {
    int k = first + i;
    vec4 star = texelFetch(uSkyStarList, ivec2(k % width, k / width), 0);
    float scale = length(star.xyz);
    float shine = skyStarShine(star.w) * skyStarSeen(star.w, sunElevation);
    light += skyStarColor(scale - 2.0) * skyPoint(s, star.xyz / scale, shine * uSkyStars.x, pixel);
  }
  return light;
}

// The naked-eye planets along `dir`, with their B-V: Mercury, Venus, Mars, Jupiter, Saturn.
vec3 skyPlanets(vec3 dir, float pixel, float sunElevation) {
  const float colorIndex[5] = float[5](0.93, 0.82, 1.36, 0.83, 1.04);
  vec3 light = vec3(0.0);
  for(int i = 0; i < uSkyPlanetCount; i++) {
    vec4 planet = uSkyPlanets[i];
    float shine = skyStarShine(planet.w) * skyStarSeen(planet.w, sunElevation);
    light += skyStarColor(colorIndex[i]) * skyPoint(dir, planet.xyz, shine * uSkyStars.x, pixel);
  }
  return light;
}

// The moon's albedo over its mean where the view meets its sphere at `normal` (toward the camera
// at the disc's middle), seen `aa` (radians) to a pixel: from its map, its north toward its axis
// and its near side's middle toward the Earth; 1 until the map is in.
float skyMoonAlbedo(vec3 normal, float aa) {
  if(uSkyMoonMapped <= 0.0)
    return 1.0;
  vec3 toEarth = -uSkyMoonDirection;
  vec3 axis = SKY_MOON_AXIS * uSkyStarFrame;
  vec3 north = normalize(axis - toEarth * dot(axis, toEarth));
  vec3 east = cross(north, toEarth);
  float latitude = asin(clamp(dot(normal, north), -1.0, 1.0));
  float longitude = atan(dot(normal, east), dot(normal, toEarth));
  vec2 uv = vec2(0.5 + longitude * RECIPROCAL_PI2, 0.5 + latitude * RECIPROCAL_PI);
  // A quarter of the map's width spans the disc's radius.
  float texels = float(textureSize(uSkyMoonMap, 0).x) / (4.0 * max(uSkyMoonSize, 1e-6));
  return textureLod(uSkyMoonMap, uv, log2(max(aa * texels, 1.0))).r / SKY_MOON_MEAN;
}

// The moon's light as it reaches the eye through the air, over its light high up: by the air the
// view crosses from the horizon as seen from `height` (skyThroughAir), none from space. Its hue
// as the air leaves it, at the moon colour's brightest channel, dimmed as a screen shows the
// air's dimming (skyMoonDimmed): to 0.64 at 10°, 0.27 at 3°, 0.08 at 1° and 0.03 on the
// horizon, so a setting moon fades into the haze. On the CPU, scenery-model.ts's skyThroughAir.
vec3 skyMoonThroughAir(float height) {
  float sine = skyOverHorizon(dot(uSkyMoonDirection, globeCameraLook()), skyHorizon(uSkyMoonDirection));
  vec3 through = mix(skyThroughAir(sine), vec3(1.0), skySpace(uSkyMoonDirection, height));
  vec3 seen = uSkyMoonColor * through;
  float peak = max(uSkyMoonColor.r, max(uSkyMoonColor.g, uSkyMoonColor.b));
  return through * (peak * skyMoonDimmed(through) / max(max(seen.r, max(seen.g, seen.b)), 1e-12));
}

// The moon and the stars over `color`, as night falls, and by day where the sky is space; the
// moon by day too, while it can be up. ⚠️ Derivatives.
vec3 skyNight(vec3 color, vec3 dir, float blend) {
  float height = skyCameraHeight();
  if(uSkyNight <= 0.0 && uSkyMoonDay <= 0.0 && !skyNearSpace(height))
    return color;
  // By day too where the sky has gone all but black, under a twentieth of its light.
  float space = skySpace(dir, height);
  float black = smoothstep(0.95, 1.0, space);
  // From high up, by the sun over the lowered horizon, where it can still be up.
  float share = skyLightShare(dir, height);
  float night = max(mix(uSkyNight, 1.0 - uSkyAirLight.x, share), black);
  float y = skyOverSeaHorizon(dir);
  float above = smoothstep(-blend, blend, y);
  float cosMoon = dot(dir, uSkyMoonDirection);
  float angle = atan(length(cross(dir, uSkyMoonDirection)), cosMoon);
  float aa = max(fwidth(angle), 1e-5);
  float disc = 1.0 - smoothstep(uSkyMoonSize - aa, uSkyMoonSize + aa, angle);
  // The disc as a sphere lit from the sun: the phase, and which way the crescent faces.
  vec3 across = dir - uSkyMoonDirection * cosMoon;
  float r = min(angle / max(uSkyMoonSize, 1e-6), 1.0);
  vec3 normal = -uSkyMoonDirection * sqrt(1.0 - r * r) + across * (r / max(length(across), 1e-8));
  float edge = aa / max(uSkyMoonSize, 1e-6);
  float lit = smoothstep(-edge, edge, dot(normal, uSkySunDirection));
  float shown = disc * above * uSkySunDisc;
  float albedo = 1.0;
  if(shown > 0.0)
    albedo = skyMoonAlbedo(normal, aa);
  // Its glare, the sun's (skyGlare), by its light at its phase.
  float glare = uSkyMoonGlow * skyMoonPhaseLight(uSkyMoonPhase) * skyGlare(angle, uSkyMoonSize);
  // The stars come out late, once it is dark, and fade low down through more air.
  float airmass = 1.0 / (max(y, 0.0) + 0.05);
  vec3 starDir = uSkyStarFrame * dir;
  float pixel = length(fwidth(dir));
  float procedural = skyStars(starDir);
  // In space as if the sun were well down.
  float sunElevation = mix(degrees(asin(skyLight(share).sunY)), -18.0, black);
  vec3 stars;
  if(uSkyObserved > 0.5 && uSkySunDisc > 0.0) {
    // The procedural ones stand in, faintly, for those past the catalogue.
    float filler = min(procedural * SKY_STAR_FILLER, skyStarShine(SKY_STAR_FILLER_BRIGHTEST)) * skyStarSeen(SKY_STAR_FILLER_BRIGHTEST, sunElevation);
    stars = skyCatalogue(starDir, pixel, sunElevation) + skyPlanets(dir, pixel, sunElevation) + filler * uSkyStars.x;
  } else {
    stars = vec3(uSkyStars.x * procedural * night * night * night);
  }
  stars *= exp(-0.25 * (airmass - 1.0));
  // Its light through the air between: yellowing, then reddening and fading as it nears the
  // horizon; its glare with it, once it is dark (in twilight it is lost in the sky).
  vec3 through = skyMoonThroughAir(height);
  vec3 moon = uSkyMoonColor * through;
  float dark = skyStarSeen(2.0, sunElevation);
  vec3 front = color;
  vec3 air = front + moon * glare * dark * above;
  color = air + stars * uSkySunDisc * above;
  // By night it hides the stars behind it: its lit side seen through the air, the air's own
  // light in front of it and its own; its dark side faintly lit by the Earth (most near new
  // moon) and a shade darker than the air in front of it once they are out (in twilight it is
  // lost in the sky). By day it is a pale disc over the sky, grey as the moon is (its colour's
  // luminance): the sky in front of it gives it the sky's blue, and hides its dark side.
  float darkSide = mix(1.0, SKY_MOON_DARK, dark);
  vec3 shadow = air * darkSide + moon * SKY_EARTHSHINE * (1.0 - uSkyMoonPhase) * albedo;
  color = mix(color, mix(shadow, front + moon * albedo, lit), shown * night);
  vec3 grey = vec3(dot(uSkyMoonColor, vec3(0.2126, 0.7152, 0.0722))) * through;
  return color + grey * lit * albedo * shown * uSkyMoonDay * (1.0 - night) * SKY_MOON_DAY;
}

#if defined(SCENERY_VOID) || defined(SCENERY_SEA)
#include ../../../sdk/materials/shaderLib/procedural-normal.glsl
#endif

#ifdef SCENERY_SEA
// Where a stage's real geometry draws the sea instead: xy min, zw max in the scene's X and Z
// (scenerySeaStagePlane), as its planes are laid out.
uniform vec4 uScenerySeaStage;
// How far from the camera the stage draws it: out to the far plane, 0 while the camera is
// off its rectangle on the globe (SceneryMaterial.claimStage).
uniform float uScenerySeaStageReach;
// How far from the camera the relief draws its ground from tiles, 0 without one: from
// in the water and over a dry sea its seabed too (SceneryMaterial.seaReliefReach).
uniform float uScenerySeaReliefReach;
// 1 while a stage's occupant's cut opens its seabed to the subsurface (SceneryMaterial.voidOpenings).
uniform float uScenerySeaStageOpen;
// The pixels the sea eases out over at its curved horizon: a dry sea's seabed inside its own
// (scenerySeaLayer), and with no sky its surface over a fringe past it (scenerySeaSurfaceLayer, a
// stage's). Cut there a pixel at a time it is aliased, MSAA or not: with no sky a staircase
// against what lies past it (2026-11-25). The surface's fringe lies outside, so only what lies
// past the horizon shows through it: eased inside, the relief's seabed under the water showed
// as a dark line. With the sky the air hazes the surface to the sky's colour there, so the cut
// does not show, and the sky's darker ground below the horizon would show through as a line.
// Each pixel's size there from sceneryPixelAngle: the fringe is worked out past branches.
#define SCENERY_SEA_HORIZON_EDGE 2.0
// What draws itself in the sky (the 3D clouds) as seen from the scene, all round by direction:
// premultiplied colour and alpha, without the sky's intensity; while uScenerySeaCloudsOn. The sea
// reflects it over the sky (SceneryMaterial.seaClouds).
uniform samplerCube uScenerySeaClouds;
uniform float uScenerySeaCloudsOn;
// What the sea reflects of it away from where it was baked (scenerySeaReflectedClouds,
// SceneryMaterial.setSeaCloudReflection): the lowest clouds' base (world units); the weather
// far off, a cube map fixed on the Earth of the share under cloud (r low, b middle, a high),
// and world directions into its frame; how far the cover far off follows it (x, 0 for none),
// from the field's middle where it starts to and where it has (yz, world units), and its texels
// per world unit (w).
uniform float uScenerySeaCloudBase;
uniform samplerCube uScenerySeaCloudMap;
uniform mat3 uScenerySeaCloudEarth;
uniform vec4 uScenerySeaCloudFar;

// Coordinates in the wave plane the Water works in: world X/Z in the default frame. Under a
// projected grid (UTM) true east and south, turned from the scene's X and Z: what floats is
// taken into it on the CPU (WaterPlane: Scenery's sampler and contact foam).
vec2 scenerySeaPlane(vec3 p) {
  return vec2(dot(p, uSceneryEast), -dot(p, uSceneryNorth));
}

// Where the stage's rectangle (uScenerySeaStage) is tested: the scene's X and Z, which its planes
// are laid out in and sinking them under a camera far off (along up, +Y) leaves alone. Not the
// wave plane: under a projected grid that is turned against them (0.96° in the demo's UTM frame),
// which 3 000 km out left strips up to 50 km wide claimed where the stage has no plane, its
// water drawn by none (2026-12-17).
vec2 scenerySeaStagePlane(vec3 p) {
  return p.xz;
}

// Whether the stage draws the sea at `p`, reached `dist` along the view ray, more than
// `inset` inside its edge.
bool scenerySeaOnStage(vec2 p, float dist, float inset) {
  return all(greaterThan(p, uScenerySeaStage.xy + inset)) && all(lessThan(p, uScenerySeaStage.zw - inset)) &&
    dist < uScenerySeaStageReach - inset;
}
#endif

// The sea's cutaway through the water and the seabed in front of the view (see
// WaterFogCutaway, Sky's `cutaway`): read by scenery-sea.glsl, which declares the rest of its
// uniforms. Included once here: vite-plugin-glsl inlines every #include regardless of these
// guards, and warns on a chunk included twice.
#ifdef SCENERY_SEA
#include ../../../sdk/materials/shaderLib/water-fog.glsl
uniform vec3 uScenerySeaCutawayAnchor;
uniform vec3 uScenerySeaCutawayHeading;
uniform vec3 uScenerySeaCutawayShape;
uniform vec3 uScenerySeaCutawayWaveA;
uniform vec3 uScenerySeaCutawayWaveB;
uniform vec2 uScenerySeaCutawayCuts; // how much of the water it cuts (1 all, 0 none), and whether the seabed (1 or 0)
// The water from the cutaway's wall on, seen from the opening below the sea's level: its colour,
// and where along the view it begins and hides all (y 0, none).
uniform vec3 uScenerySeaWallFogColor;
uniform vec2 uScenerySeaWallFog;
#endif

// How much of what lies `depth` ahead of the camera, along its look, the water past the cutaway's
// wall hides. The scene's fog stands for the water in the view elsewhere, but it knows distance
// alone: here it would hide what lies open under the seabed too, with no water before it. So
// it is only for what the sea draws, and what lies in the sea.
float sceneryWallFogFactor(float depth) {
  float hidden = 0.0;
  #if defined(SCENERY_SEA) && !defined(WATER_TINT_DEPTH)
  if(uScenerySeaWallFog.y > 0.0)
    hidden = smoothstep(uScenerySeaWallFog.x, uScenerySeaWallFog.y, depth);
  #endif
  return hidden;
}

// `color`, `depth` ahead, in it: between <tonemapping_fragment> and <colorspace_fragment>, so it
// comes out as the scene's fog does.
vec3 sceneryWallFogged(vec3 color, float depth) {
  #if defined(SCENERY_SEA) && !defined(WATER_TINT_DEPTH)
  color = mix(color, uScenerySeaWallFogColor, sceneryWallFogFactor(depth));
  #endif
  return color;
}

#ifdef SCENERY_VOID
#include ./void-rock.glsl
uniform float uSceneryVoidLevel; // height of the lid along uSceneryUp, world units
uniform float uSceneryVoidTransition;
// The lid's light (ScenerySubsurfaceProps.lid): black from uSceneryVoidReach (world units) on,
// falling there in the shape uSceneryVoidLightShape (its index, SCENERY_SUBSURFACE_FALLOFF_INDEX), as
// steep near the camera as uSceneryVoidLightFade (world units) makes it, over the distance as a
// share of the reach raised to uSceneryVoidLightExponent (sceneryVoidLight). Its rock fades by e
// to its plain colour over uSceneryVoidRockFade (world units).
uniform float uSceneryVoidReach;
uniform float uSceneryVoidLightShape;
uniform float uSceneryVoidLightFade;
uniform float uSceneryVoidLightExponent;
uniform float uSceneryVoidRockFade;
// How far the eyes have adapted since the camera went under the seabed, each 0 to 1 (the eye
// adaptation, ScenerySubsurfaceProps.adaptation): x the share of its distances the lid's light reaches,
// y how near full strength it is.
uniform vec2 uSceneryVoidAdapt;
// The lid's colour, on average (ScenerySubsurfaceProps.lid.color), and the tint it takes on with
// distance (lid.tint), all but 1/e of it over uSceneryVoidTintFade (world units).
uniform vec3 uSceneryVoidLidColor;
uniform vec3 uSceneryVoidLidTintColor;
uniform float uSceneryVoidTintFade;
// 1 once the lid's rock (void-rock.glsl) is baked: until then it is even.
uniform float uSceneryVoidRock;
// Toward the light raking the lid (world): the subsurface light's bearing
// (SceneryMaterial.setVoidLight).
uniform vec3 uSceneryVoidLight;

// How strongly a relief's lid shows its shape in the raking light (sceneryVoidLidRake).
#define SCENERY_VOID_LID_RAKE 0.6
// The distance from the camera over which a relief's lid's shape in the raking light fades by
// e (sceneryVoidLidNear), and, on a flat world, its ground below the horizon into the black
// there.
#define SCENERY_VOID_LID_NEAR 60000.0

// How a lid facing `surface` (-`up` where it lies level) is lit, against a level lid, by
// the subsurface's raking light: 1 where level, so a relief's lid meets the flat one without
// a seam; lighter on a slope facing the light, darker on one facing away.
float sceneryVoidLidRake(vec3 surface, vec3 up) {
  return max(1.0 + SCENERY_VOID_LID_RAKE * dot(surface + up, uSceneryVoidLight), 0.2);
}

// How near a lid seen `reach` away is (SCENERY_VOID_LID_NEAR): 1 overhead, toward 0 far off.
float sceneryVoidLidNear(float reach) {
  return exp(-reach / SCENERY_VOID_LID_NEAR);
}

// How far a pixel spans at `hit` on the lid, world units, for sceneryVoidCeilingOver.
// ⚠️ Derivatives: taken before any pixel discards or branches its own way.
float sceneryVoidLidFootprint(vec3 hit) {
  vec2 d = fwidth(vec2(dot(hit, uSceneryEast), dot(hit, uSceneryNorth)));
  return max(d.x, d.y);
}

// Whether the subsurface's lid goes on below the horizon: on the globe it is the inside of the sphere
// through it, all round the camera; flat, it lies level, black below the horizon. The same for
// every pixel.
bool sceneryVoidLidCurves() {
  return globeOn();
}

// The lid's light `dist` from the camera: 1 at the camera, 0 from uSceneryVoidReach on, in the
// shape uSceneryVoidLightShape picks (ScenerySubsurfaceFalloff): `x` the distance as a share of the
// reach, raised to uSceneryVoidLightExponent; `k` the reach over uSceneryVoidLightFade.
float sceneryVoidLight(float dist) {
  float x = pow(clamp(dist / uSceneryVoidReach, 0.0, 1.0), uSceneryVoidLightExponent);
  float k = uSceneryVoidReach / uSceneryVoidLightFade;
  float shape = uSceneryVoidLightShape;
  float light;
  if(shape < 0.5) {
    light = 1.0 - x;
  } else if(shape < 1.5) {
    light = 1.0 - x * x * (3.0 - 2.0 * x);
  } else if(shape < 2.5) {
    light = pow(1.0 - x, k);
  } else if(shape < 3.5) {
    float end = exp(-k);
    light = (exp(-k * x) - end) / max(1.0 - end, 1e-6);
  } else if(shape < 4.5) {
    light = 1.0 - log(1.0 + k * x) / log(1.0 + k);
  } else {
    float end = 1.0 / (1.0 + k * k);
    light = (1.0 / (1.0 + k * k * x * x) - end) / max(1.0 - end, 1e-6);
  }
  return clamp(light, 0.0, 1.0);
}

// The lid seen at `hit`, `reach` away: its rock (sceneryVoidLidRock) about its own colour
// (uSceneryVoidLidColor), its roughness lit from the subsurface light's bearing, as the relief's
// lid is raked (sceneryVoidLidRake), washing out with distance to the plain colour
// (uSceneryVoidRockFade); tinted with distance (uSceneryVoidLidTintColor), as by light scattered
// between, and falling to black at uSceneryVoidReach (sceneryVoidLight). While the eyes adapt
// (uSceneryVoidAdapt), its light reaches out from the camera and brightens. The `footprint` a
// pixel spans there is given (sceneryVoidLidFootprint): it takes no derivatives.
vec3 sceneryVoidCeilingOver(vec3 hit, float reach, float footprint) {
  // The rock's mottle over its mean (about 0.9), so the lid's colour is its average; even
  // until baked, and where it has washed out (not read past 1%).
  float rock = 1.0;
  float shows = exp(-reach / uSceneryVoidRockFade);
  if(uSceneryVoidRock > 0.5 && shows > 0.01) {
    vec2 toward = vec2(dot(uSceneryVoidLight, uGlobeEast), dot(uSceneryVoidLight, uGlobeNorth));
    rock = mix(1.0, sceneryVoidLidRock(hit, footprint, toward * inversesqrt(max(dot(toward, toward), 1e-6))) / 0.9, shows);
  }
  // While the eyes adapt, as if it were farther off, and dimmer.
  float seen = reach / max(uSceneryVoidAdapt.x, 1e-4);
  float tint = 1.0 - exp(-seen / uSceneryVoidTintFade);
  return mix(uSceneryVoidLidColor * rock, uSceneryVoidLidTintColor, tint) * sceneryVoidLight(seen) * uSceneryVoidAdapt.y;
}

// The lid seen at `hit`, `reach` away (sceneryVoidCeilingOver). ⚠️ Derivatives.
vec3 sceneryVoidCeiling(vec3 hit, float reach) {
  return sceneryVoidCeilingOver(hit, reach, sceneryVoidLidFootprint(hit));
}

// How far the subsurface covers the view of a camera at `origin` below its level: fading in over
// uSceneryVoidTransition, or under a sea at once at its seabed. The same for every pixel.
float sceneryVoidUnder(vec3 origin) {
  float depth = uSceneryVoidLevel - globeViewHeight(origin);
  #ifdef SCENERY_SEA
    // The level is the seabed: going through it is going through rock.
  return step(0.0, depth);
  #else
  return smoothstep(0.0, uSceneryVoidTransition, depth);
  #endif
}

// How far along `dir` a view from `origin`, `depth` under the lid, meets the lid as it lies on
// the globe, seen from below: the sphere through it, from inside. Its radial at the camera's
// (globeCameraUp), and |origin − C|² − ρ² as −depth (2R + …): nothing near-equal subtracted.
float sceneryVoidLidCurved(vec3 dir, float depth) {
  float R = uGlobe.x;
  float lid = uSceneryVoidLevel - globeLevel();
  float h = lid - depth;
  float b = (R + h) * dot(dir, globeCameraUp());
  float c = -depth * (2.0 * R + h + lid);
  float root = sqrt(max(b * b - c, 0.0));
  return b > 0.0 ? -c / (b + root) : root - b;
}

// Below the level, the lid hides the sky, as a layer over everything else (premultiplied), as
// much as it has faded in (sceneryVoidUnder), as deep over the camera as the camera is under
// the seabed on the globe: far from the stage too, it is where that seabed is. On the globe it
// is the inside of the sphere through it all round the camera (sceneryVoidLidCurved); flat, it
// lies level over the camera, by its look up (globeCameraLook), and black below the horizon.
// Background only, so it never hides data.
vec4 sceneryVoid(vec3 dir, vec3 origin) {
  float depth = uSceneryVoidLevel - globeViewHeight(origin);
  float under = sceneryVoidUnder(origin);
  if(under <= 0.0)
    return vec4(0.0);

  float y = dot(dir, globeCameraLook());
  // Rays that never reach the lid take the mirrored hit, so the derivatives stay continuous.
  float reach = depth / max(abs(y), 1e-6);
  // The same for every pixel: the lid's derivatives stay sound.
  bool curved = sceneryVoidLidCurves();
  if(curved)
    reach = sceneryVoidLidCurved(dir, depth);
  vec3 ceiling = sceneryVoidCeiling(origin + dir * reach, reach);

  vec3 voidColor = y > 0.0 || curved ? ceiling : vec3(0.0);
  return vec4(voidColor * under, under);
}

// The subsurface seen from above its lid along `dir` from `origin`, wherever nothing at the seabed's
// level hides it — no seabed under the sea, or the cutaway or a stage occupant's cut taking it —
// so each is a window onto the same subsurface. On the globe the view passes through the lid into the
// sphere and meets its far side from inside, shaded as the lid is from below
// (sceneryVoidCeilingOver), lit by its distance from the camera. Flat, a view down never meets
// the level lid again: black. No derivatives: the lid's footprint from the pixel's angle
// (sceneryPixelAngle).
vec3 sceneryVoidBelow(vec3 dir, vec3 origin) {
  if(!sceneryVoidLidCurves())
    return vec3(0.0);
  float reach = sceneryVoidLidCurved(dir, uSceneryVoidLevel - globeViewHeight(origin));
  return sceneryVoidCeilingOver(origin + dir * reach, reach, reach * sceneryPixelAngle());
}
#else
vec3 sceneryVoidBelow(vec3 dir, vec3 origin) {
  return vec3(0.0);
}
#endif

// Draped layers, for the relief's tiles (relief-fragment.glsl) and for the sea where the relief
// leaves its seabed to it.
#include ./relief-drape.glsl

#ifdef SCENERY_SEA
#include ./scenery-sea.glsl
#endif

// The background is drawn in layers, each blended over those before it (scenery-layers.ts):
// the sky itself (skyAir), the subsurface (sceneryVoidLayer), the sea from
// the air (scenerySeaLayer) or the view in the water (sceneryWaterLayer), and the sea's surface
// (scenerySeaSurfaceLayer). Each but the sky is premultiplied: its alpha is how much it hides of
// those before it. Each is a program of its own, so each compiles on its own, and switching
// one recompiles only its own.

// Where every layer's view starts: the camera. Under a stage's ground it is in the rock:
// seen as from just below the sea's seabed, by its height over the globe, which far off lies
// well below the scene's level. Over a stage's ground below the sea's seabed, in a trench,
// it is in the water: seen as from just above that seabed.
vec3 sceneryViewOrigin() {
  float altitude = globeCameraHeight() - uScenerySeaLevel;
  if(uScenerySeaBuried > 0.5)
    return cameraPosition - uSceneryUp * (altitude + uScenerySeaDepth + 1.0);
  if(uScenerySeaTrench > 0.5)
    return cameraPosition - uSceneryUp * (altitude + uScenerySeaDepth - SCENERY_SEA_TRENCH_LIFT);
  return cameraPosition;
}

// The width of the horizon's blend along `dir`, at least a pixel, by the camera's look up
// (the sky as the camera sees it; what lies under the field, by the scene's).
float skyBlendAt(vec3 dir) {
  return max(uSkyHorizonBlend, fwidth(dot(dir, globeCameraLook())));
}

// The sky itself, under every other layer: the air with the sun, the moon and the stars. Not
// drawn with no sky (Scenery's `sky`): whatever the scene's background is shows instead.
// ⚠️ Derivatives.
vec3 skyAir(vec3 dir, float blend) {
  float y = dot(dir, globeCameraLook());
  float horizon = skyHorizon(dir);
  vec3 color = scenerySurface(dir, blend);
  if(uSkySunDisc > 0.0) {
    float cosSun = dot(dir, uSkySunDirection);
    // atan2 keeps the angle precise for the small radii a disc uses.
    float angle = atan(length(cross(dir, uSkySunDirection)), cosSun);
    float aa = max(fwidth(angle), 1e-5);
    float disc = 1.0 - smoothstep(uSkySunSize - aa, uSkySunSize + aa, angle);
    SkyLight seen = skyLight(skyLightShare(uSkySunDirection, skyCameraHeight()));
    // Reddened only by the air the view toward it crosses: from space, white, but through
    // the air along the Earth's edge still red.
    float bare = skySpace(uSkySunDirection, skyCameraHeight());
    seen.sun = mix(seen.sun, SKY_SUN_HIGH, bare);
    seen.twilight *= 1.0 - bare;
    color = mix(color, skySunDiscRadiance(seen), disc * uSkySunDisc);
    // Over the disc too, so it is never dimmer than its glare; above the horizon, while the sun is up.
    float sunOver = skyOverHorizon(dot(uSkySunDirection, globeCameraLook()), skyHorizon(uSkySunDirection));
    float up = smoothstep(-blend, 0.0, skyOverHorizon(y, horizon)) * smoothstep(-uSkySunSize, uSkySunSize, sunOver);
    vec3 light = skyTwilightLight(seen);
    // Full while warm (to ~15° up), a quarter once white (~20°).
    float white = min(light.r, min(light.g, light.b)) / max(max(light.r, max(light.g, light.b)), 1e-4);
    float glare = uSkySunRadiance > 1.0 ? 1.0 : mix(1.0, SKY_SUN_DAY_GLARE, smoothstep(0.3, 0.7, white));
    color += light * skySunGlare(dir, angle, aa) * glare * up * uSkySunDisc;
  }
  return skyNight(color, dir, blend);
}

#ifdef SCENERY_VOID
// The subsurface: for a camera below its level, the lid, over everything, as much as it has faded in
// (sceneryVoid). From above it, with a sea, the subsurface seen from above (sceneryVoidBelow) where the
// sea's layers leave it showing (scenerySeaShowsVoid), under those layers: nothing elsewhere.
// ⚠️ Derivatives.
vec4 sceneryVoidLayer(vec3 dir, vec3 origin) {
  #ifdef SCENERY_SEA
  ScenerySeaStagedView staged = scenerySeaStagedView(dir, origin);
  #endif
  float under = sceneryVoidUnder(origin);
  bool shown = under > 0.0;
  #ifdef SCENERY_SEA
  if(!shown)
    shown = scenerySeaShowsVoid(dir, origin, staged);
  #endif

  vec4 layer = vec4(0.0);
  // The same for every pixel: the lid's derivatives stay sound.
  if(under > 0.0)
    layer = sceneryVoid(dir, origin);
  else if(shown)
    layer = vec4(sceneryVoidBelow(dir, origin), 1.0);
  return sceneryDebugTintOver(layer, SCENERY_DEBUG_SEA);
}
#endif

#ifdef SCENERY_SEA
// Where a stage draws the sea, the sea's layer leaves what shows through its gaps: beyond
// its seabed, below the horizon, the water the cutaway left over the subsurface (sceneryVoidLayer);
// without a subsurface, the sky. `layer` is the sea's own elsewhere.
vec4 scenerySeaStagedOver(vec4 layer, ScenerySeaStagedView staged, vec3 dir, vec3 origin) {
  if(!staged.staged)
    return sceneryDebugTintOver(layer, SCENERY_DEBUG_SEA);
  #ifdef SCENERY_VOID
  if(staged.below)
    layer = scenerySeaThroughCutawayOver(dir, origin);
  #else
  layer = vec4(0.0);
  #endif
  return sceneryDebugTintOver(layer, SCENERY_DEBUG_STAGED);
}

// The sea seen from the air, or a dry sea's bed from below its level: the seabed through the
// water, over the subsurface (scenerySeaFromAir). Nothing from in the water (sceneryWaterLayer), nor from
// below the seabed. ⚠️ Derivatives.
vec4 scenerySeaLayer(vec3 dir, vec3 origin, float blend) {
  float dy = fwidth(dot(dir, globeCameraLook()));
  float altitude = scenerySeaViewAltitude(origin);
  // From the camera over the sea, nothing over its horizon (scenerySeaOverHorizon), left before
  // anything is worked out: clear of it by a few pixels, so a quad's pixels that go on lie over
  // it too and draw nothing either, the derivatives they take across those that left never
  // shown. Else all the sky worked out the seabed for nothing: ~1.5 ms of a frame at
  // 2440 × 2050 from 300 m (2026-11-25).
  if(altitude > 0.0 && scenerySeaOverHorizon(dir, altitude) >= 4.0 * dy)
    return vec4(0.0);
  ScenerySeaStagedView staged = scenerySeaStagedView(dir, origin);
  bool water = scenerySeaNeedsWaterView(origin);
  vec4 sea = vec4(0.0);
  // Staged pixels are left to the stage; their sea is skipped where the quad surely is.
  if(!staged.skip && !water && scenerySeaSeesBed(origin)) {
    vec3 reach = scenerySeabedReach(origin, dir, false);
    vec3 bedPoint = origin + dir * reach.x;
    vec3 bedUp = globeUpAt(bedPoint);
    float bedDepth = uScenerySeaDepth;
    float edge = 1.0;
    // From the air over water, the seabed the water in front of it reads (scenerySeaWaterUnder):
    // as deep as the ground lies there (scenerySeaDepthAt), on the line of sight, lit as that
    // deep. Not bent at the surface: the stage's seabed and the relief lie where they are, and
    // this one meets them. On the sea's own depth, near a shore the water let a bed through
    // that was lit as that deep: with clear water bright, the shallows reading as deep; with
    // realistic water black, a dark rim along every coast.
    if(uScenerySeaWater > 0.5 && altitude > 0.0) {
      vec3 at = origin + dir * scenerySeaReach(origin, dir, altitude).x;
      bedUp = globeUpAt(at);
      bedDepth = scenerySeaDepthAt(at);
      bedPoint = at + dir * (bedDepth / max(-dot(dir, bedUp), 1e-3));
    } else if(uScenerySeaWater < 0.5) {
      // Dry, as deep as the ground lies where the view meets the sea's own seabed
      // (scenerySeaDepthAt: the scene's ground where its maps cover, else that depth), met again
      // that deep, and again where that meets it: down a slope toward a basin the ground lies
      // deeper further on. A view that passes over deeper ground meets none, and the sky shows
      // past it. On the sea's depth alone, over a deep basin the seabed showed as a strip
      // between the relief's horizon and its own, higher one (0.5° from 13 km over 4 km,
      // 2026-11-19); taken once, a thinner one was left where the basin deepens.
      float ground = scenerySeaDepthAt(bedPoint);
      for(int i = 0; i < 2; i++) {
        if(ground <= bedDepth)
          break;
        reach = scenerySeaReach(origin, dir, altitude + ground);
        bedPoint = origin + dir * reach.x;
        bedDepth = ground;
        if(reach.z > 0.5)
          break;
        ground = scenerySeaDepthAt(bedPoint);
      }
      bedUp = globeUpAt(bedPoint);
      // Eased out over its last SCENERY_SEA_HORIZON_EDGE pixels toward its horizon: met or missed a
      // pixel at a time, the ground map's steps left it showing past the relief's in dashes a
      // pixel thick (2026-11-19).
      edge = smoothstep(0.0, SCENERY_SEA_HORIZON_EDGE * sceneryPixelAngle(), globeBelowHorizon(origin, dir, bedDepth));
    }
    vec3 bedLight;
    vec3 bed = scenerySeabedLit(bedPoint, bedUp, bedDepth, bedLight);
    // The layers draped on the relief, where it leaves its seabed to this one (relief-drape.glsl):
    // with 'fog' on the seabed, and seen through the water as it is; with
    // 'clear' over all of it, the surface drawn under them (reliefDrapeOverSurface).
    vec4 drape = reliefDrapeUnderSea(dir);
    float drapeScale = 1.0 / max(uSceneryIntensity, 1e-4);
    // Shaded as the ground (`drape.shade`): it lies level here, as the hillshade's level ground, or
    // lit by the scene's lights as this seabed is.
    drape = reliefDrapeLit(drape, reliefDrapeShadeFactor(vec3(0.0, 1.0, 0.0), bedLight));
    if(uReliefDrape.y > 0.5) {
      bed = bed * (1.0 - drape.a) + drape.rgb * drapeScale;
      drape = vec4(0.0);
    }
    bool reached;
    sea = scenerySeaFromAir(dir, origin, blend, reach, bed, reached);
    #ifdef WATER_TINT_DEPTH
    // Under the water, tinted by itself: the surface over it only reflects.
    if(reached && altitude > 0.0)
      sea = scenerySeaTintedOver(sea, bedPoint, -bedDepth);
    #endif
    #ifndef SCENERY_VOID
    if(reached)
      sea = scenerySeaOverVoid(sea, dir, origin);
    #endif
    sea *= edge;
    sea = vec4(reliefDrapeOver(sea.rgb, drape * edge, drapeScale), sea.a + drape.a * edge * (1.0 - sea.a));
  }
  return water ? vec4(0.0) : scenerySeaStagedOver(sea, staged, dir, origin);
}

// The view from in the water: the surface's underside above, the seabed below, water all
// round, over the subsurface (scenerySeaInWaterOver). Up through the cutaway's cut, which takes the
// surface over it too, the sky before it shows. Nothing from anywhere else. ⚠️ Derivatives.
vec4 sceneryWaterLayer(vec3 dir, vec3 origin, float blend) {
  ScenerySeaStagedView staged = scenerySeaStagedView(dir, origin);
  bool water = scenerySeaNeedsWaterView(origin);
  vec4 view = vec4(0.0);
  // Under an opaque seabed with no opening in it, below the horizon, the water's own view
  // everywhere, the stage's area included: what the stage draws hides it by depth, at no
  // cost, and a gap shows the water, as it would, not the subsurface. A relief's ground deeper
  // than the sea's depth curves away below the view a pixel or so short of the horizon the
  // sea's seabed has. The cutaway takes it as it takes the stage's.
  bool own = water && staged.staged && staged.below && uScenerySeabedOpacity >= 1.0 && uScenerySeaStageOpen < 0.5;
  #ifndef WATER_TINT_DEPTH
  // Left to a stage, what shows through its gaps lies past the seabed: the scene's fog hides it.
  if(water)
    sceneryLayerFogAhead = scenerySeabedReach(origin, dir, true).x * sceneryLookAlong(dir);
  #endif
  if((!staged.skip || own) && water) {
    vec3 reach = scenerySeabedReach(origin, dir, true);
    vec3 bedPoint = origin + dir * reach.x;
    vec3 bed = scenerySeabed(bedPoint, globeUpAt(bedPoint), uScenerySeaDepth);
    view = scenerySeaInWaterOver(origin, dir, blend, reach.x, bed);
    #ifndef SCENERY_VOID
    view = scenerySeaOverVoid(view, dir, origin);
    #endif
    float rise = dot(dir, globeCameraUp());
    bool through = rise > 0.0 && scenerySeaCutawayWall(origin, dir) * rise > -scenerySeaViewAltitude(origin);
    if(through)
      view *= 1.0 - uScenerySeaCutawayCuts.x;
  }
  if(own)
    return sceneryDebugTintOver(view, SCENERY_DEBUG_SEA);
  return water ? scenerySeaStagedOver(view, staged, dir, origin) : vec4(0.0);
}
#endif