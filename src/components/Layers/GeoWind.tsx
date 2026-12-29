import { useThree } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Uniform, Vector2, type WebGLRenderer } from 'three';
import { precompile } from '../../rendering/precompile';
import { earthMapScene } from '../../sdk/materials/earth-map';
import type { WeatherWindAt } from '../../sdk/weather/weather';
import {
  acquireWindMapGenerator,
  releaseWindMapGenerator,
} from '../../sdk/weather/wind-map';
import { WindMapSeries } from '../../sdk/weather/wind-map-series';
import { useWeather, useWeatherWindField } from '../Weather/weather-context';
import { GeoFlowTrails, type GeoFlowTrailsProps } from './GeoFlowTrails';

/**
 * GeoWind props
 * @expand
 */
export type GeoWindProps = GeoFlowTrailsProps & {
  /**
   * how fast they travel: at 1, three pixels a second for each m/s of wind, from any height (from
   * space, the real wind would stand still). They keep to it whatever the weather's `timeScale`,
   * paused too. Default 1
   */
  speed?: number;
  /** the speed at the ramp's high end, m/s. Default 25 */
  rampMax?: number;
  /**
   * metres over the sea they are drawn at: over the mountains from afar. With the camera less than
   * four times as high, a quarter of its height. Default 12000
   */
  height?: number;
  /**
   * the order among see-through objects drawn without an `OITRenderPass`: 999 puts them under a
   * `SceneryClouds`. Default over it
   */
  renderOrder?: number;
};

// After a Scenery's clouds, which follow its sea (its `renderOrder`, 1e9, and 2).
const OVER_CLOUDS_ORDER = 1e9 + 3;
// The wind that runs at full pace, m/s, whatever the colours end at.
const TOP = 25;
const DEG = Math.PI / 180;

/**
 * The weather's wind as short trails that run along it, coloured by its speed: over the whole Earth
 * from space, and as dense on screen from any height. Inside a `Weather`: its wind the same
 * everywhere, or about its weather systems, going with a `SceneryClouds`' clouds and changing with
 * the weather's clock (`WeatherState.windField`). Without a wind it draws nothing. For another flow, or a
 * wind of your own data, see {@link GeoFlow}.
 *
 * It is the wind near the surface, some 80 km to a detail, and over land what it would be over open
 * sea: neither mountains nor gusts show. Drawn over the sea, the clouds and all else see-through, behind
 * what is solid, as a map's layer.
 *
 * ⚠️ One camera at a time: the trails lie where the camera drawing looks.
 *
 * See [Geographic layers](/videx-3d/docs/documents/layers.html).
 *
 * @example
 * <World frame={frame}>
 *   <Weather weather={{ windField: 'simulated', systems: { seed: 3 } }}>
 *     <Scenery>
 *       <ScenerySea />
 *       <SceneryClouds />
 *     </Scenery>
 *     <GeoWind />
 *   </Weather>
 * </World>
 *
 * @group Components
 */
export const GeoWind = ({
  rampMax = 25,
  height = 12000,
  renderOrder = OVER_CLOUDS_ORDER,
  ...look
}: GeoWindProps) => {
  const field = useWeatherWindField();
  // A new weather may take its wind from elsewhere: the field is the same object.
  const simulated = useWeather()?.windField === 'simulated';
  const gl = useThree(state => state.gl);
  const camera = useThree(state => state.camera);

  const [maps] = useState(() => new WindMapSeries());
  useEffect(() => () => maps.clear(), [maps]);
  const flow = useMemo(
    () => ({
      uniforms: { ...maps.uniforms, uWindStatic: new Uniform(new Vector2()) },
      defines: {},
    }),
    [maps],
  );

  // What draws the maps, compiled before the first is drawn: the browser would wait for it.
  const [compiled, setCompiled] = useState(false);
  useEffect(() => {
    if (!simulated) return;
    let current = true;
    const generator = acquireWindMapGenerator(gl, 'surface');
    const done = () => {
      if (current) setCompiled(true);
    };
    const wait = precompile(gl, generator, camera, earthMapScene, 'offscreen');
    if (wait) void wait.then(done);
    else done();
    return () => {
      current = false;
      setCompiled(false);
      releaseWindMapGenerator(gl, 'surface');
    };
  }, [gl, camera, simulated]);

  // The wind for a frame: the maps at the weather's time, or the one everywhere.
  const wind = useRef<WeatherWindAt>({ speed: 0, from: 0 });
  const onFrame = useCallback(
    (renderer: WebGLRenderer) => {
      if (!field) return false;
      if (field.seed !== null) {
        if (compiled) maps.update(renderer, field.seed, field.clock.time);
        return compiled;
      }
      const still = field.at(0, 0, wind.current);
      if (!still) return false;
      maps.clear();
      flow.uniforms.uWindStatic.value.set(
        -still.speed * Math.sin(still.from * DEG),
        -still.speed * Math.cos(still.from * DEG),
      );
      return true;
    },
    [field, compiled, maps, flow],
  );

  return (
    <GeoFlowTrails
      {...look}
      flow={flow}
      top={TOP}
      onFrame={onFrame}
      rampMax={rampMax}
      height={height}
      lowers
      renderOrder={renderOrder}
    />
  );
};
