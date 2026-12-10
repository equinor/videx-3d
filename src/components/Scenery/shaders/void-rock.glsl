// The subsurface's lid's rock (scenery-void-rock.ts): a tileable square of rock baked once
// (createRockTexture), read at three sizes, each turned its own way, so close up and far off
// the lid is rough rock. Needs globe.glsl.

// The rock: slope along u and v, shade, fissures; and the slope r and g span.
uniform sampler2D uSceneryVoidRockMap;
uniform float uSceneryVoidRockSlope;

// The rock at `uv` at mip level `lod`, its square turned by an angle whose cosine and sine are
// `turn`, so the sizes it is read at never line up along its lattice: its slope (per unit of
// `uv`, as height 0 to 1, turned back into `uv`'s frame), shade and fissures. No derivatives.
vec4 sceneryVoidRockLod(vec2 uv, vec2 turn, float lod) {
  mat2 m = mat2(turn.x, turn.y, -turn.y, turn.x);
  vec4 rock = textureLod(uSceneryVoidRockMap, m * uv, lod);
  rock.xy = transpose(m) * ((rock.xy * 2.0 - 1.0) * uSceneryVoidRockSlope);
  return rock;
}

// The mip level for reading the rock `size` world units a square where a pixel spans `pixel`.
float sceneryVoidRockLevel(float size, float pixel) {
  return log2(max(pixel * float(textureSize(uSceneryVoidRockMap, 0).x) / size, 1.0));
}

// Where `p` lies along true east and north from the globe's disc centre: the field's middle.
vec2 sceneryVoidPlane(vec3 p) {
  vec3 v = p - uGlobeDisc.xyz;
  return vec2(dot(v, uGlobeEast), dot(v, uGlobeNorth));
}

// The lid's rock at `hit`, where a pixel spans `pixel` world units: its mottle (about 0.9 on
// average), its roughness lit from along `toward` (true east and north), so it reads as a rough
// underside. Three sizes, each turned its own way; the slopes average out in the mips, so it
// smooths away far off. No derivatives.
float sceneryVoidLidRock(vec3 hit, float pixel, vec2 toward) {
  vec2 plane = sceneryVoidPlane(hit);
  vec4 a = sceneryVoidRockLod(plane / 40000.0 + vec2(0.31, 0.77), vec2(0.8, 0.6), sceneryVoidRockLevel(40000.0, pixel));
  vec4 b = sceneryVoidRockLod(plane / 6000.0 + vec2(0.11, 0.53), vec2(-0.5, 0.866), sceneryVoidRockLevel(6000.0, pixel));
  vec4 c = sceneryVoidRockLod(plane / 1000.0 + vec2(0.67, 0.29), vec2(0.6, -0.8), sceneryVoidRockLevel(1000.0, pixel));
  float mottle = 0.62 + 0.55 * a.z + 0.3 * (b.z - 0.5) + 0.18 * (c.z - 0.5);
  float relief = (0.25 * dot(a.xy, toward) + 0.35 * dot(b.xy, toward) + 0.3 * dot(c.xy, toward)) / uSceneryVoidRockSlope;
  return mottle * clamp(1.0 + relief, 0.4, 1.6);
}
