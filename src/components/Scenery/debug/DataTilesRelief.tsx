import { useFrame, useThree } from '@react-three/fiber';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { PerspectiveCamera } from 'three';
import { GeneratorsContext } from '../../../contexts/GeneratorsContext';
import { dataTile } from '../../../generators/data-tile-generator';
import { useCompanionTask } from '../../../hooks/useCompanionTask';
import { useGenerator } from '../../../hooks/useGenerator';
import type { DataTile } from '../../../sdk/geometries/data-tile';
import {
  plainReliefLayer,
  type ReliefLayer,
} from '../../../sdk/geometries/relief-tiles';
import {
  dataTileFrameTask,
  type DataTileFrameInit,
} from '../../../sdk/tiles/data-tile-frame';
import { useWorld } from '../../World/world-context';
import { useWorldRelief } from '../../World/world-relief';
import {
  DataTilesView,
  type DataTilesDebug,
  type DataTilesStats,
} from './data-tiles-view';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug component, not
// exported. Its tiles come from the `dataTile` generator and its frame runs on the companion
// (`dataTileFrameTask`): the stories' workers register both.

export type DataTilesReliefProps = {
  /** the relief's layers, as a `GeoRelief`'s */
  layers: readonly ReliefLayer[];
  /** the height where no layer has data, metres above mean sea level */
  base: number;
  /** the most a mesh's error may show at its nearest point, pixels. Default 2 */
  pixelError?: number;
  /** the most pixels a cell of a tile not final may span before it splits. Default 4 */
  cellPixels?: number;
  /** ms a swap blends over. Default 300 */
  transition?: number;
  /** bytes the tiles may hold. Default `DATA_TILE_BUDGET` */
  budget?: number;
  debug?: DataTilesDebug;
  wireframe?: boolean;
  /** what it drew and holds, every few frames */
  onStats?: (stats: DataTilesStats) => void;
};

/**
 * The relief drawn from data tiles (the tiles redesign's prototype, documents/tiles-redesign.md),
 * in place of a `GeoRelief`, in a `World`, under a `GeneratorsProvider` and a `CompanionProvider`
 * whose workers register the `dataTile` generator and `dataTileFrameTask`: each tile a Delatin
 * mesh of its data, chosen and swapped on the companion, shaded per pixel from its grid.
 */
export const DataTilesRelief = ({
  layers,
  base,
  pixelError = 2,
  cellPixels = 4,
  transition = 300,
  budget,
  debug = 'none',
  wireframe = false,
  onStats,
}: DataTilesReliefProps) => {
  const world = useWorld();
  const provided = useContext(GeneratorsContext) !== null;
  const generate = useGenerator<DataTile>(dataTile);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const layerKey = JSON.stringify(layers.map(plainReliefLayer));
  const sourceKey = `${layerKey}:${base}`;

  // Started over when anything it chooses by, or loads from, changes.
  const init = useMemo<DataTileFrameInit>(
    () => ({ pixelError, cellPixels, transition, budget, source: sourceKey }),
    [pixelError, cellPixels, transition, budget, sourceKey],
  );
  const view = useMemo(() => {
    if (!world || !provided) return null;
    const source = { layers: JSON.parse(layerKey) as ReliefLayer[], base };
    return new DataTilesView(
      world.globe,
      key => generate(source, key) as Promise<DataTile | null>,
      init,
    );
    // A new view for new tiles; `init`'s other changes start the frame over, on the same tiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world, provided, generate, layerKey, base, budget]);
  useEffect(() => () => view?.dispose(), [view]);

  // The World knows a relief draws the ground, as a GeoRelief tells it: the sky draws no flat
  // seabed of its own under it, nor a stage.
  const addRelief = useWorldRelief()?.addRelief;
  const drawn = !!view;
  useLayoutEffect(
    () => (drawn ? addRelief?.() : undefined),
    [addRelief, drawn],
  );

  const generation = useRef(0);
  const instance = useCompanionTask(dataTileFrameTask, init, () =>
    view!.input(generation.current),
  );
  generation.current = instance?.generation ?? 0;

  const frames = useRef(0);
  useFrame(state => {
    if (!view) return;
    view.debug = debug;
    view.wireframe = wireframe;
    view.update(
      camera,
      state.size.height * state.viewport.dpr,
      camera.far,
      instance,
    );
    if (onStats && view.stats && frames.current++ % 10 === 0)
      onStats(view.stats);
  });

  if (!view) return null;
  return <primitive object={view.group} />;
};
