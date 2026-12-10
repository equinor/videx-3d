import {
  ClampToEdgeWrapping,
  Color,
  ColorRepresentation,
  DataTexture,
  DataUtils,
  EquirectangularReflectionMapping,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  RGBAFormat,
} from 'three';

/**
 * A gradient all round, for a scene's background: `top` overhead fading down to the `horizon`,
 * and `bottom` below it. `<BackgroundGradient>` sets it as the scene's background: behind a
 * `Scenery` with `sky={false}`, or what shows while a `Scenery`'s sky compiles.
 *
 * @group Materials
 */
export type BackgroundGradientColors = {
  /** straight up. Default `#2a2d32` */
  top?: ColorRepresentation;
  /** at the horizon, where top and bottom meet. Default `#4a5058` */
  horizon?: ColorRepresentation;
  /** straight down. Default `#0e1013` */
  bottom?: ColorRepresentation;
  /** how it darkens below the horizon: the gradient's exponent; smaller reaches the bottom colour sooner. Default 0.5 */
  falloff?: number;
};

/**
 * The {@link BackgroundGradientColors}' defaults.
 *
 * @group Materials
 */
export const BACKGROUND_GRADIENT_DEFAULTS = {
  top: '#2a2d32',
  horizon: '#4a5058',
  bottom: '#0e1013',
  falloff: 0.5,
} as const;

/**
 * The {@link BackgroundGradientColors}' colour for a view `y` along up (−1 straight down to 1
 * straight up), in linear colour, into `target`.
 *
 * @group Materials
 */
export function backgroundGradientColor(
  y: number,
  gradient: BackgroundGradientColors = {},
  target = new Color(),
): Color {
  const horizon = new Color(
    gradient.horizon ?? BACKGROUND_GRADIENT_DEFAULTS.horizon,
  );
  if (y > 0) {
    const top = new Color(gradient.top ?? BACKGROUND_GRADIENT_DEFAULTS.top);
    return target.copy(horizon).lerp(top, Math.sqrt(Math.min(y, 1)));
  }
  const bottom = new Color(
    gradient.bottom ?? BACKGROUND_GRADIENT_DEFAULTS.bottom,
  );
  const falloff = Math.max(
    gradient.falloff ?? BACKGROUND_GRADIENT_DEFAULTS.falloff,
    0.01,
  );
  return target.copy(horizon).lerp(bottom, Math.pow(Math.min(-y, 1), falloff));
}

/**
 * Options of {@link createBackgroundGradientTexture}.
 *
 * @group Materials
 */
export type BackgroundGradientTextureOptions = {
  /** texels from straight down to straight up. Default 512 */
  rows?: number;
};

/**
 * The {@link BackgroundGradientColors} as an equirectangular texture, for `scene.background`
 * (or `scene.environment`): one column of half floats in linear colour, from straight down to
 * straight up. `<BackgroundGradient>` sets it as the scene's background. Dispose of it when
 * done.
 *
 * @example
 * scene.background = createBackgroundGradientTexture({ top: '#202428' });
 *
 * @group Materials
 */
export function createBackgroundGradientTexture(
  gradient: BackgroundGradientColors = {},
  options: BackgroundGradientTextureOptions = {},
): DataTexture {
  const rows = Math.max(Math.round(options.rows ?? 512), 2);
  const data = new Uint16Array(rows * 4);
  const color = new Color();
  for (let row = 0; row < rows; row++) {
    // Each row's centre, at three's equirectangular latitude: v = asin(y) / π + 0.5.
    const y = Math.sin(Math.PI * ((row + 0.5) / rows - 0.5));
    backgroundGradientColor(y, gradient, color);
    data[row * 4] = DataUtils.toHalfFloat(color.r);
    data[row * 4 + 1] = DataUtils.toHalfFloat(color.g);
    data[row * 4 + 2] = DataUtils.toHalfFloat(color.b);
    data[row * 4 + 3] = DataUtils.toHalfFloat(1);
  }
  const texture = new DataTexture(data, 1, rows, RGBAFormat, HalfFloatType);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = LinearSRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
