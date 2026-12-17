import { useMemo } from 'react';
import {
  GEO_VALUE_TILE_SIZE,
  geoGridCovers,
  geoGridRange,
  geoGridTile,
  geoValueKey,
  type GeoGrid,
} from '../../sdk/layers/geo-value-tiles';
import {
  geoValueFormat,
  useGeoValueShader,
  type GeoValueRampProps,
} from './geo-value-layer';
import type { GeoTileLayerOptions, GeoTileLayerSource } from './GeoTileLayer';
import { GeoValueTileLayer } from './GeoValueContourLabels';

/**
 * GeoGridLayer props
 * @expand
 */
export type GeoGridLayerProps = GeoTileLayerOptions &
  GeoValueRampProps & {
    /** the values, on a grid of longitude and latitude. Null draws nothing. A new one makes every tile again: keep it stable */
    grid: GeoGrid | null;
    /** between the nodes, bilinear; false, each node's value over its cell, as a block. Default true */
    interpolate?: boolean;
  };

// A grid's weight under which it fades: at its edges and next to a node with none, over about
// half a cell.
const MIN_WEIGHT = 0.5;

/**
 * Values on a grid of longitude and latitude — a sediment thickness, a heat flow, a porosity
 * map — coloured through a colour ramp over the Earth: on the relief by default (`drape`; its
 * height over the sea where none is drawn), or flat at a height. A {@link GeoTileLayer}: placed
 * on the globe by the grid's longitudes and latitudes, no relief needed.
 *
 * Its tiles hold the data, not colours (`geoGridTile`: the values times their weight, and the
 * weight, as half floats): between the nodes the values are interpolated (`interpolate`) and
 * only then coloured, and the ramp (`colorRamp`, `rampMin`, `rampMax`, `reverseRamp`) changes
 * the look at once, no tile made again. Where the grid has no value (NaN) and past its edges it
 * fades out over about half a cell. A tile is split until its texels are at most half a cell;
 * past that there is nothing finer to see. With `contours`, lines over the values, and their
 * labels (see `GeoValueContours`).
 *
 * Its tiles are made on the main thread as they are first drawn (64 texels a side: a fraction of
 * a millisecond each). See `documents/heat-maps.md`.
 *
 * @example
 * <World frame={frame}>
 *   <GeoGridLayer grid={sedimentThickness} colorRamp="plasma" opacity={0.8} />
 * </World>
 *
 * @group Components
 */
export const GeoGridLayer = ({
  grid,
  interpolate = true,
  colorRamp,
  rampMin,
  rampMax,
  reverseRamp,
  contours,
  debug,
  drape = true,
  water = 'clear',
  ...options
}: GeoGridLayerProps) => {
  const range = useMemo(
    () => (grid ? geoGridRange(grid) : ([0, 0] as [number, number])),
    [grid],
  );
  const { shader, contours: contourLook } = useGeoValueShader(
    { colorRamp, rampMin, rampMax, reverseRamp, contours, debug },
    range,
    false,
    MIN_WEIGHT,
    range,
    interpolate,
  );

  const source = useMemo<GeoTileLayerSource | null>(() => {
    if (!grid) return null;
    const cell =
      typeof grid.cell === 'number' ? [grid.cell, grid.cell] : grid.cell;
    const dataKey = geoValueKey(
      grid.west,
      grid.north,
      cell[0],
      cell[1],
      grid.nx,
      grid.ny,
      grid.values,
    );
    return {
      key: `geo-grid:${dataKey}:${interpolate ? 'bilinear' : 'nearest'}`,
      size: GEO_VALUE_TILE_SIZE,
      format: geoValueFormat(interpolate),
      covers: key => geoGridCovers(grid, key),
      load: async key =>
        geoGridTile(grid, key, GEO_VALUE_TILE_SIZE, range, !interpolate),
    };
  }, [grid, interpolate, range]);

  return (
    <GeoValueTileLayer
      source={source}
      shader={shader}
      drape={drape}
      water={water}
      {...options}
      contours={contourLook}
      range={range}
      absolute={false}
      minWeight={MIN_WEIGHT}
    />
  );
};
