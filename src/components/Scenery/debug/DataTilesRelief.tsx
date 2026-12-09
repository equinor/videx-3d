import { useThree } from '@react-three/fiber';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import { Group, type PerspectiveCamera, type ShaderMaterial } from 'three';
import { GeneratorsContext } from '../../../contexts/GeneratorsContext';
import {
  dataTile,
  dataTileMeshes,
} from '../../../generators/data-tile-generator';
import { useCameraProbe } from '../../../hooks/useCameraSite';
import { useCompanionTask } from '../../../hooks/useCompanionTask';
import { useGenerator } from '../../../hooks/useGenerator';
import { releaseMaterial } from '../../../rendering/precompile';
import {
  DATA_TILE_PARTS,
  dataTileBytes,
  dataTileWithMeshes,
  type DataTile,
  type DataTileMeshPart,
} from '../../../sdk/geometries/data-tile';
import {
  geoReliefTileHeightAt,
  plainReliefLayer,
  type ReliefLayer,
} from '../../../sdk/geometries/relief-tiles';
import { DATA_TILE_TRANSITION } from '../../../sdk/tiles/data-tile-draws';
import {
  dataTileFrameTask,
  type DataTileFrameInit,
} from '../../../sdk/tiles/data-tile-frame';
import {
  DATA_TILE_BASE_DEPTH,
  DataTileSelection,
} from '../../../sdk/tiles/data-tile-selection';
import { TileStore } from '../../../sdk/tiles/tile-store';
import {
  CAMERA_PROBE_ORDER,
  type CameraProbe,
} from '../../../sdk/utils/camera-site';
import type { GeoReliefProps } from '../../Layers/GeoRelief';
import { reliefSourceKey } from '../../Layers/relief-tile-loader';
import { useWorld } from '../../World/world-context';
import {
  useWorldRelief,
  type WorldReliefGround,
} from '../../World/world-relief';
import {
  RELIEF_TILES,
  RELIEF_TILES_MAIN,
  useTilesPhase,
  useWorldTiles,
} from '../../World/world-tiles';
import {
  createReliefTilePlainMaterial,
  createReliefTileWireframeMaterial,
  createSceneryReliefTileFromBelowMaterial,
  createSceneryReliefTileMaterial,
  setReliefPlainSeabed,
  type ReliefWaterline,
  type SceneryReliefTileDebug,
} from '../scenery-relief-tiles';
import { reliefStoreSlots } from '../scenery-relief-store';
import { useReliefLooks } from '../useReliefLooks';
import { DataTilesView, type DataTilesStats } from './data-tiles-view';
import vertexShader from './shaders/data-tile-mesh-vertex.glsl';

// ⚠️ A prototype of the tiles redesign (documents/tiles-redesign.md): a debug component, not
// exported. Its tiles come from the `dataTile` generator and its frame runs on the companion
// (`dataTileFrameTask`): the stories' workers register both.

export type DataTilesReliefProps = Pick<
  GeoReliefProps,
  'color' | 'contours' | 'layerLooks' | 'seabed' | 'fieldOpacity' | 'visible'
> & {
  /** the relief's layers, as a `GeoRelief`'s */
  layers: readonly ReliefLayer[];
  /** the height where no layer has data, metres above mean sea level */
  base: number;
  /** the most a mesh's error may show at its nearest point, pixels. Default 2 */
  pixelError?: number;
  /** the most pixels a cell of a tile not final may span before it splits. Default 4 */
  cellPixels?: number;
  /** the deepest tile chosen. Default 20 */
  maxDepth?: number;
  /** ms a swap's vertices move over, from the coarser ground to their own; its shading is its own at once. Default `DATA_TILE_TRANSITION` (150) */
  transition?: number;
  /** the skirts hung below the tiles' edges, closing the cracks between neighbours: false collapses them (a debug view of the cracks), 'highlight' paints them magenta. Default true */
  skirts?: boolean | 'highlight';
  /** the relief's own debug views (`GeoRelief`'s `debug`) */
  debug?: SceneryReliefTileDebug;
  wireframe?: boolean;
  waterline?: ReliefWaterline | boolean;
  /** what it drew and holds, every few frames */
  onStats?: (stats: DataTilesStats) => void;
};

// Today's relief material for the data tiles: its vertex shader the data meshes'.
function dataMaterial(material: ShaderMaterial): ShaderMaterial {
  material.vertexShader = vertexShader;
  material.defines.RELIEF_DATA_TILES = '';
  material.uniforms.uDataDraws = { value: null };
  material.uniforms.uDataSkirts = { value: 1 };
  material.uniforms.uDataSkirtHighlight = { value: 0 };
  return material;
}

/**
 * The relief drawn from data tiles (the tiles redesign's prototype, documents/tiles-redesign.md),
 * in place of a `GeoRelief`, in a `World`, under a `GeneratorsProvider` and a `CompanionProvider`
 * whose workers register the `dataTile` generator and `dataTileFrameTask`. Drawn as `GeoRelief`
 * draws its tiles — its materials, looks, the sky's air and water, the hollow and the lid — but
 * each tile a Delatin mesh of its data, all in one batched draw. Its tiles are the `World`'s
 * (documents/tiles-redesign.md, "Tiles as a service"): a store (`RELIEF_TILES`) with the base
 * level first, within the `World`'s budget, and the camera's selection of it
 * (`RELIEF_TILES_MAIN`), what to load chosen on the companion and what to draw here from the
 * tiles in, in the `World`'s tiles' `select` phase; drawn in its `read` phase. The `Scenery`'s
 * ground maps (the sea's depth, the clouds' terrain) are drawn from its store's tiles. Not drawn:
 * the overview past the far plane, see-through fields, the ground handed to a zone stack; nor
 * handed to the `World`: the hub (what lies on the ground).
 */
export const DataTilesRelief = ({
  layers,
  base,
  pixelError = 2,
  cellPixels = 4,
  maxDepth = 20,
  transition = DATA_TILE_TRANSITION,
  skirts = true,
  debug,
  wireframe = false,
  waterline,
  color,
  contours,
  layerLooks,
  seabed,
  fieldOpacity = 1,
  visible = true,
  onStats,
}: DataTilesReliefProps) => {
  const world = useWorld();
  const relief = useWorldRelief();
  const registry = useWorldTiles();
  const provided = useContext(GeneratorsContext) !== null;
  const generate = useGenerator<DataTile>(dataTile);
  const generateMeshes = useGenerator<DataTileMeshPart>(dataTileMeshes);
  const gl = useThree(state => state.gl);
  const camera = useThree(state => state.camera) as PerspectiveCamera;
  const sourceKey = reliefSourceKey(layers, base);
  const layerKey = JSON.stringify(layers.map(plainReliefLayer));
  const globe = world?.globe ?? null;

  // Its looks, as a GeoRelief's.
  const idsKey = JSON.stringify(layers.map(layer => layer.id));
  const layerIds = useMemo(() => JSON.parse(idsKey) as string[], [idsKey]);
  const { looks } = useReliefLooks({ color, contours, layerLooks }, layerIds);

  // The World knows a relief draws the ground, and its seabed, as a GeoRelief tells it.
  const scenery = relief?.scenery ?? null;
  const mounted =
    !!world && !!relief && !!registry && layers.length > 0 && provided;
  const addRelief = relief?.addRelief;
  useLayoutEffect(
    () => (mounted ? addRelief?.() : undefined),
    [addRelief, mounted],
  );
  const groundKey = JSON.stringify([seabed ?? null, fieldOpacity]);
  const ground = useMemo<WorldReliefGround>(() => {
    const [look, opacityOver] = JSON.parse(groundKey) as [
      WorldReliefGround['seabed'] | null,
      number,
    ];
    return { seabed: look ?? {}, fieldOpacity: opacityOver };
  }, [groundKey]);
  const provideGround = relief?.provideGround;
  useLayoutEffect(
    () => (mounted && visible ? provideGround?.(ground) : undefined),
    [mounted, visible, provideGround, ground],
  );

  // What is loaded is chosen by these on the companion: started over when any changes, or what
  // it loads from. The room it has comes with each run (the store's, within the World's budget).
  const init = useMemo<DataTileFrameInit>(
    () => ({
      pixelError,
      cellPixels,
      maxDepth,
      source: sourceKey,
    }),
    [pixelError, cellPixels, maxDepth, sourceKey],
  );
  // The World's relief store, the camera's selection of it, and their drawing: anew for new tiles.
  const tiles = useMemo(() => {
    if (!globe || !mounted || !registry) return null;
    const source = { layers: JSON.parse(layerKey) as ReliefLayer[], base };
    const store = new TileStore<DataTile>(
      {
        key: sourceKey,
        // Its relief alone for a map; its meshes built onto a relief in, from its heights.
        load: (key, parts = DATA_TILE_PARTS, have) =>
          have
            ? (
                generateMeshes(
                  source,
                  key,
                  have.final,
                  have.relief.heights,
                ) as Promise<DataTileMeshPart | null>
              ).then(meshes => meshes && dataTileWithMeshes(have, meshes))
            : (generate(source, key, parts) as Promise<DataTile | null>),
        bytes: dataTileBytes,
        parts: { all: DATA_TILE_PARTS, of: tile => tile.parts },
        baseDepth: DATA_TILE_BASE_DEPTH,
        heightAt: (tile, longitude, latitude) =>
          geoReliefTileHeightAt(tile.relief, longitude, latitude, true),
      },
      { room: registry.budgetBytes },
    );
    const selection = new DataTileSelection(store);
    return {
      store,
      selection,
      view: new DataTilesView(
        globe,
        store,
        selection,
        reliefStoreSlots(store, gl),
      ),
    };
  }, [
    globe,
    mounted,
    registry,
    generate,
    generateMeshes,
    layerKey,
    base,
    sourceKey,
    gl,
  ]);
  useEffect(() => {
    if (!tiles || !registry) return;
    const releases = [
      registry.addStore(RELIEF_TILES, tiles.store),
      registry.addSelection(RELIEF_TILES_MAIN, tiles.selection),
    ];
    return () => {
      for (const release of releases) release();
      tiles.view.dispose();
      tiles.selection.dispose();
      tiles.store.dispose();
    };
  }, [tiles, registry]);
  const view = tiles?.view ?? null;
  // What is drawn is chosen by the same, here: the next frame draws by them.
  useEffect(
    () => view?.configure({ pixelError, cellPixels, maxDepth, transition }),
    [view, pixelError, cellPixels, maxDepth, transition],
  );

  // Today's materials, their vertex shader the data meshes': with a sky, its own (and from below,
  // the lid); without, the plain one.
  const sceneryMaterial = scenery?.material ?? null;
  const waterlineKey = JSON.stringify(waterline ?? false);
  const material = useMemo(() => {
    if (!view || !globe) return null;
    const line = JSON.parse(waterlineKey) as ReliefWaterline | boolean;
    return dataMaterial(
      sceneryMaterial
        ? createSceneryReliefTileMaterial(
            sceneryMaterial,
            view.textures,
            looks.texture,
            undefined,
            debug,
            undefined,
            line,
          )
        : createReliefTilePlainMaterial(globe, view.textures, looks.texture, {
            debug,
            waterline: line,
          }),
    );
    // The sky's defines are compiled in: new ones need a new material.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    view,
    globe,
    sceneryMaterial,
    scenery?.definesKey,
    looks,
    debug,
    waterlineKey,
  ]);
  useEffect(
    () => () => {
      if (material) releaseMaterial(gl, material);
    },
    [gl, material],
  );
  const below = useMemo(
    () =>
      material && sceneryMaterial
        ? createSceneryReliefTileFromBelowMaterial(material)
        : null,
    [material, sceneryMaterial],
  );
  useEffect(
    () => () => {
      if (below) releaseMaterial(gl, below);
    },
    [gl, below],
  );
  const wire = useMemo(
    () =>
      material && wireframe
        ? createReliefTileWireframeMaterial(material)
        : null,
    [material, wireframe],
  );
  useEffect(
    () => () => {
      if (wire) releaseMaterial(gl, wire);
    },
    [gl, wire],
  );
  const reach = camera.far;
  useEffect(() => {
    if (!material) return;
    material.uniforms.uReliefReach.value = reach;
    // Shared by the undersides' material, and the wireframe's through its prototype.
    material.uniforms.uDataSkirts.value = skirts ? 1 : 0;
    material.uniforms.uDataSkirtHighlight.value =
      skirts === 'highlight' ? 1 : 0;
    setReliefPlainSeabed(material, seabed);
    if (material.uniforms.uReliefBedDepth)
      material.uniforms.uReliefBedDepth.value = Math.max(-base, 0);
  }, [material, reach, seabed, base, skirts]);
  useLayoutEffect(() => {
    if (view && material)
      view.setMaterials(
        { above: material, below, wire },
        sceneryMaterial?.onBeforeDraw,
      );
  }, [view, material, below, wire, sceneryMaterial]);
  // Where the tiles draw the seabed, the sea hides what lies below it (scenerySeaCover).
  useEffect(() => {
    if (!sceneryMaterial || !material) return;
    sceneryMaterial.seaReliefReach = visible ? reach : 0;
    sceneryMaterial.seaReliefLooks = looks.texture;
    return () => {
      sceneryMaterial.seaReliefReach = 0;
      sceneryMaterial.seaReliefLooks = null;
    };
  }, [sceneryMaterial, material, reach, visible, looks]);

  // The ground under the camera, for the camera site and the sky (`underground`).
  const level = scenery?.level ?? globe?.level ?? 0;
  const groundAt = useMemo(() => ({ latitude: 0, longitude: 0 }), []);
  const groundProbe = useCallback<CameraProbe>(
    site => {
      if (!view || !globe?.frame) return;
      const at = globe.geographic(site.position, groundAt);
      const height = view.heightAt(at.longitude, at.latitude);
      if (height === null) return;
      site.ground = level + height;
      site.underground = globe.altitude(site.position) < height;
    },
    [view, globe, level, groundAt],
  );
  const cameraSite = useCameraProbe(
    mounted && visible ? groundProbe : null,
    CAMERA_PROBE_ORDER.ground,
  );

  // Compiled with the sky's own; again when its parts may have changed.
  const root = useRef<Group>(null);
  const register = scenery?.stage;
  useLayoutEffect(() => {
    if (!register || !root.current || !material) return;
    return register(root.current);
  }, [register, material, below, wire, scenery?.definesKey]);

  const generation = useRef(0);
  const instance = useCompanionTask(dataTileFrameTask, init, () =>
    view!.input(generation.current),
  );
  generation.current = instance?.generation ?? 0;

  const frames = useRef(0);
  const shown = scenery ? scenery.seabed || scenery.hollow : true;
  // In the World's tiles' frame: what to load and draw chosen in `select`, drawn in `read`.
  useTilesPhase(
    'select',
    view
      ? state => {
          camera.updateMatrixWorld();
          view.select(
            camera,
            state.size.height * state.viewport.dpr,
            camera.far,
            instance,
          );
        }
      : null,
  );
  useTilesPhase(
    'read',
    view
      ? () => {
          view.read(cameraSite.get(camera).underground, visible && shown);
          if (onStats && view.stats && frames.current++ % 10 === 0)
            onStats(view.stats);
        }
      : null,
  );

  if (!view || !material) return null;
  return (
    <group
      ref={root}
      visible={scenery ? scenery.visible && scenery.ready : true}
    >
      <primitive object={view.group} />
    </group>
  );
};
