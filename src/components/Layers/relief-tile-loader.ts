import { useContext, useMemo } from 'react';
import { GeneratorsContext } from '../../contexts/GeneratorsContext';
import { useGenerator } from '../../hooks/useGenerator';
import {
  plainReliefLayer,
  type GeoReliefGrid,
  type GeoReliefGridRequest,
  type ReliefLayer,
  type ReliefLayersSource,
  type ReliefTile,
} from '../../sdk/geometries/relief-tiles';
import {
  sceneryReliefTile,
  type SceneryReliefGridResponse,
  type SceneryReliefTileResponse,
} from '../Scenery/scenery-defs';

/**
 * A relief's geographic tiles on demand, merged from its layers by the `sceneryReliefTile`
 * generator: for what draws or samples the same ground as a `GeoRelief` (a `GeoMap`, the
 * clouds' terrain).
 */
export type ReliefTileLoader = {
  /** what the tiles are merged from, its layers and its base: a new key, other tiles */
  key: string;
  /** the height where no layer has data, metres above mean sea level */
  base: number;
  /**
   * a geographic tile (`geoTileKeyAt`) with `cells` along its side, null where the generator
   * gives none; with `heightsOnly`, its heights alone (`buildGeoReliefTile`'s)
   */
  load: (
    key: number,
    cells: number,
    heightsOnly?: boolean,
  ) => Promise<ReliefTile | null>;
  /**
   * a grid of geographic tiles' heights with `cells` along each tile's side, stitched where
   * they are built (`buildGeoReliefTileGrid`), null where the generator gives none
   */
  loadGrid: (
    request: GeoReliefGridRequest,
    cells: number,
  ) => Promise<GeoReliefGrid | null>;
};

/**
 * What a relief's tiles are merged from, as a key: its layers (`plainReliefLayer`) and its base.
 * A loader and a store of the same key hold the same ground ({@link ReliefTileLoader}'s `key`,
 * the data tiles' store's).
 */
export function reliefSourceKey(
  layers: readonly ReliefLayer[],
  base: number,
): string {
  return `${JSON.stringify(layers.map(plainReliefLayer))}:${base}`;
}

/**
 * A {@link ReliefTileLoader} for `layers` over `base`, the same object while their content is
 * the same (layers written inline are new objects each render); null without layers or a
 * `GeneratorsProvider`.
 */
export function useReliefTileLoader(
  layers: readonly ReliefLayer[],
  base: number,
): ReliefTileLoader | null {
  const provided = useContext(GeneratorsContext) !== null;
  const generate = useGenerator<SceneryReliefTileResponse>(sceneryReliefTile);
  const generateGrid =
    useGenerator<SceneryReliefGridResponse>(sceneryReliefTile);
  const layerKey = JSON.stringify(layers.map(plainReliefLayer));
  return useMemo<ReliefTileLoader | null>(() => {
    const specs = JSON.parse(layerKey) as ReliefLayer[];
    if (!specs.length || !provided) return null;
    const source: ReliefLayersSource = {
      layers: specs,
      base,
    };
    return {
      key: reliefSourceKey(specs, base),
      base,
      load: (key, cells, heightsOnly) =>
        generate(source, key, cells, heightsOnly ?? false),
      loadGrid: (request, cells) => generateGrid(source, request, cells),
    };
    // Without a provider the generator is new each render, and there are no tiles: null.
  }, [provided, generate, generateGrid, layerKey, base]);
}
