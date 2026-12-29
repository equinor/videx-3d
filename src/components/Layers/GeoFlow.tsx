import { useEffect, useMemo } from 'react';
import { FlowGrid, type GeoFlowGrid } from '../../sdk/layers/flow-field';
import { GeoFlowTrails, type GeoFlowTrailsProps } from './GeoFlowTrails';
import { OVER_SEA_ORDER } from './layer-globe';

/**
 * GeoFlow props
 * @expand
 */
export type GeoFlowProps = GeoFlowTrailsProps & {
  /** the flow, on a grid of longitude and latitude. Null draws nothing. Keep it stable: a new one starts the trails anew */
  field: GeoFlowGrid | null;
  /**
   * how fast they run on screen: at 1, 75 pixels a second where the flow runs at `rampMax`, from any
   * height, and slower where it is slower. The real flow would stand still seen from afar. Default 1
   */
  speed?: number;
  /** the speed at the ramp's high end, in the field's units. Default the greatest in it */
  rampMax?: number;
  /**
   * metres over the sea they lie at, under it if negative; or between two, `[min, max]`, each at a height
   * of its own: the same flow at all of them, as deep a layer as that. They are seen from above, from
   * below and from among them. For the camera heights it shows at, see `minHeight` and `maxHeight`.
   * Default 0
   */
  height?: number | readonly [min: number, max: number];
  /** the order among see-through objects drawn without an `OITRenderPass`. Default 999, over the sea and under a `SceneryClouds` */
  renderOrder?: number;
};

/**
 * A flow over the Earth — an ocean current, a drift of ice, a forecast's wind — as short trails that
 * run along it, coloured by its speed: as dense on screen from any height. Its field is speeds toward
 * the east and the north on a grid of longitude and latitude, in any unit (`GeoFlowGrid`), of a region
 * or the whole Earth. There are none where it has no data, and they fade out as they come there.
 *
 * Drawn over the sea and all else see-through, behind what is solid, as a map's layer: under the sea the
 * water does not dim them. For the weather's own wind, see {@link GeoWind}.
 *
 * ⚠️ One camera at a time: the trails lie where the camera drawing looks.
 *
 * See [Geographic layers](/videx-3d/docs/documents/layers.html).
 *
 * @example
 * // 0.5 degrees apart, from 60° N, 0° E: rows from the north, each from the west.
 * const current = { west: 0, north: 60, cell: 0.5, nx: 12, ny: 8, eastward, northward };
 *
 * <World frame={frame}>
 *   <GeoFlow field={current} rampMax={0.8} />
 * </World>
 *
 * @group Components
 */
export const GeoFlow = ({
  field,
  rampMax,
  height = 0,
  renderOrder = OVER_SEA_ORDER,
  ...look
}: GeoFlowProps) => {
  const flow = useMemo(() => (field ? new FlowGrid(field) : null), [field]);
  useEffect(() => () => flow?.dispose(), [flow]);
  if (!flow || !(flow.greatest > 0)) return null;
  const top = rampMax ?? flow.greatest;
  return (
    <GeoFlowTrails
      {...look}
      flow={flow}
      top={top}
      rampMax={top}
      height={height}
      renderOrder={renderOrder}
    />
  );
};
