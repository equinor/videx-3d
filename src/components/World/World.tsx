import { context as fiberContext, type RootState } from '@react-three/fiber';
import {
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Matrix4 } from 'three';
import { useStableBoundary } from '../../hooks/useStableBoundary';
import { Boundary, boundaryDisc } from '../../sdk/geometries/boundary';
import type { GeoFrame } from '../../sdk/projection/geo-frame';
import { Globe } from '../../sdk/projection/globe';
import {
  geoFrameChangeMatrix,
  type GlobeCarry,
  globeCarry,
} from '../../sdk/projection/place-frame';
import type { Vec2 } from '../../sdk/types/common';
import { TileRegistry } from '../../sdk/tiles/tile-registry';
import { TILE_BUDGET } from '../../sdk/tiles/tile-store';
import type { ReliefTileLoader } from '../Layers/relief-tile-loader';
import type { ScenerySeaState } from '../Scenery/scenery-context';
import { SceneryReliefHub } from '../Scenery/scenery-relief-hub';
import { WorldContext, WorldState } from './world-context';
import {
  WorldField,
  WorldFieldsContext,
  WorldFieldsState,
} from './world-fields';
import {
  WorldReliefContext,
  WorldReliefGround,
  WorldReliefStage,
  WorldReliefState,
} from './world-relief';
import { registerSceneWorld } from './world-scene';
import { WorldReliefHeights } from './world-relief-heights';
import { useWorldTilesFrame, WorldTilesContext } from './world-tiles';

// The World's tiles' frame, run each frame: inside a canvas only.
const WorldTilesFrame = ({
  registry,
}: {
  registry: TileRegistry<RootState>;
}) => {
  useWorldTilesFrame(registry);
  return null;
};

/**
 * What a {@link World} tells its host when its `frame` changes: how to carry the camera, and
 * what else the host keeps in the scene's coordinates, from the old frame's to the new.
 *
 * @group Components
 */
export type WorldFrameChange = {
  /** the frame before */
  from: GeoFrame;
  /** the frame now */
  to: GeoFrame;
  /**
   * From the old coordinates to the new as the new anchored field is carried
   * (`geoFrameChangeMatrix`): exact for its own content, about the middle of its stage's disc
   * (the `World`'s `boundary`); an affine fit elsewhere (a camera 500 m over a field 123 km
   * away lands 37 m low)
   */
  matrix: Matrix4;
  /**
   * Points and directions by their latitude, longitude and height over the sea
   * (`globeCarry`): exact wherever the globe places things — a camera and its target over
   * the ground, the relief, the layers — at any distance
   */
  carry: GlobeCarry;
};

/**
 * World props
 * @expand
 */
export type WorldProps = {
  /**
   * The scene's frame on the Earth — the anchored field's, usually: world X/Z are its map's,
   * about its origin (at its `offset`). Changing it moves what is placed in the world, not
   * the camera: that is the host's, told by `onFrameChange`.
   */
  frame: GeoFrame;
  /**
   * The anchored stage's area in world X/Z (see {@link Boundary}): a box, `[minX, minZ, maxX,
   * maxZ]`; a turned box, `{ box, rotation }`; a circle, `{ centre, radius }`; or a polygon
   * (a `PlanarPolygonGeometry`, or a ring of `[x, z]` points). The globe is cut flat over the
   * smallest disc that holds it (`boundaryDisc`), so the stage's fields meet the sea and the
   * relief there exactly, with or without a `Scenery`. A `SceneryStage` takes it by default.
   * Without it, a `SceneryStage` sets the disc while it is drawn. Change it with `frame`, at
   * once.
   */
  boundary?: Boundary;
  /**
   * The Earth is curved: the sea, the relief, the geographic layers and every field placed in
   * the world lie on a sphere, flat over the disc. Off, everything lies on the level plane, as
   * on a map. Default true
   */
  globe?: boolean;
  /**
   * Told once the `frame` has changed, before the first frame is drawn with it: carry the
   * camera, its controls' target and its up, and whatever else is kept in the scene's
   * coordinates, by `change.carry` or `change.matrix`, or set a new view. The library never
   * moves the camera. Everything in the world is placed anew in that frame.
   */
  onFrameChange?: (change: WorldFrameChange) => void;
  /**
   * Told after the first frame drawn with everything placed in the new `frame`: the moment
   * to uncover a switch the host covered. What still loads (relief tiles, the sky's bake)
   * reports through the progress reports (`Scenery.onProgress`). With `frameloop="demand"`,
   * after the next two animation frames whether drawn or not: invalidate on `onFrameChange`.
   */
  onFrameSettled?: () => void;
  /**
   * Bytes the tiles of every store in it (the `GeoRelief`'s) may hold together, their base levels
   * not counted: past it the least recently used are let go, and a view that would need more is
   * chosen coarser. Changing it loads nothing again. Default 512 MB
   */
  tileBudget?: number;
  children?: ReactNode;
};

/**
 * Where the scene lies on the Earth, said once, and the Earth everything is placed on: the
 * world holds its frame, the disc it is cut flat over and its `Globe`, whatever is drawn. What
 * is inside takes them from here:
 *
 * - a `UtmArea` in another frame (another UTM zone, a field 300 km off) places itself:
 *   where the world's map has its origin, turned and scaled to the world's grid there, and
 *   on the globe. One in the world's own frame is not moved.
 * - a `Scenery` draws on the globe, and takes its `observer`'s place from the frame when the
 *   observer gives only a date;
 * - the geographic layers lie on the globe;
 * - a `SceneryStage` takes `boundary`, and the `relief` (a `GeoRelief`) is read in the frame.
 *
 * Renders nothing of its own: with or without a `Scenery`, everything is placed the same. See
 * `documents/world.md`.
 *
 * Switching the anchored field is changing `frame` and `boundary` together, when the host
 * chooses: everything is placed anew before the next frame is drawn, `onFrameChange` says
 * how to carry the camera, and `onFrameSettled` when the first frame with it has been drawn.
 * How the switch is covered — a fade, say — is the host's.
 *
 * @example
 * <World
 *   frame={anchor.frame}
 *   boundary={anchor.boundary}
 *   onFrameChange={({ carry }) => carryCamera(carry)}
 *   onFrameSettled={uncover}
 * >
 *   <Scenery observer={{ date }}>
 *     <ScenerySea />
 *     <SceneryStage />
 *   </Scenery>
 *   <GeoRelief layers={layers} />
 *   <UtmArea frame={volve.frame} boundary={volve.boundary}>{volveData}</UtmArea>
 *   <UtmArea frame={other.frame} boundary={other.boundary}>{otherData}</UtmArea>
 * </World>
 *
 * @group Components
 */
export const World = ({
  frame,
  boundary: givenBoundary,
  globe: curved = true,
  onFrameChange,
  onFrameSettled,
  tileBudget = TILE_BUDGET,
  children,
}: WorldProps) => {
  // By its content: a frame written inline is a new object every render.
  const key = JSON.stringify(frame);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by content above
  const stable = useMemo(() => frame, [key]);
  const boundary = useStableBoundary(givenBoundary);
  const disc = useMemo(
    () => (boundary ? boundaryDisc(boundary) : null),
    [boundary],
  );
  // On the Earth from the start, as what is placed in it may ask before an effect has run.
  const [globe] = useState(() => {
    const earth = new Globe();
    earth.setFrame(stable);
    earth.enabled = curved;
    if (disc) earth.setDisc(disc);
    return earth;
  });

  // The host's handlers as last given, for a change to call; before the effect below.
  const handlers = useRef({ onFrameChange, onFrameSettled });
  useLayoutEffect(() => {
    handlers.current = { onFrameChange, onFrameSettled };
  });
  // The frame the globe lies in, to tell a change from the first; and the animation frame a
  // change waits on to settle.
  const applied = useRef<GeoFrame | null>(null);
  const settling = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (settling.current !== null) cancelAnimationFrame(settling.current);
    },
    [],
  );

  // Frame, disc and curvature together, in one place: synchronously after the render that
  // changed them, so no frame is drawn with some of it old.
  useLayoutEffect(() => {
    const from = applied.current;
    const changed = from !== null && from !== stable;
    const tell = changed ? handlers.current.onFrameChange : undefined;
    // The globe as it lay in the old frame, to carry from.
    const before = tell ? globe.clone() : null;
    if (globe.frame !== stable) globe.setFrame(stable);
    if (globe.enabled !== curved) globe.enabled = curved;
    if (disc) globe.setDisc(disc);
    applied.current = stable;
    if (!changed) return;
    if (tell && before && from) {
      // The new stage's disc's middle, in its own X/Z: what the new field is placed about.
      const [ox, oz] = stable.offset ?? [0, 0];
      const pivot: Vec2 | undefined = disc
        ? [disc.centre[0] - ox, disc.centre[1] - oz]
        : undefined;
      tell({
        from,
        to: stable,
        matrix: geoFrameChangeMatrix(
          from,
          stable,
          before,
          new Matrix4(),
          pivot,
        ),
        carry: globeCarry(before, globe),
      });
    }
    // The next animation frame draws everything placed anew; the one after follows it.
    if (settling.current !== null) cancelAnimationFrame(settling.current);
    settling.current = requestAnimationFrame(() => {
      settling.current = requestAnimationFrame(() => {
        settling.current = null;
        handlers.current.onFrameSettled?.();
      });
    });
  }, [globe, stable, curved, disc]);
  const state = useMemo<WorldState>(
    () => ({ frame: stable, boundary, globe }),
    [stable, boundary, globe],
  );

  // The relief's: what it shares (the tiles it draws), and the sky and the stage that join it.
  const [tiles] = useState(() => new SceneryReliefHub());
  // The tiles' stores and selections, shared by all in it (documents/tiles-redesign.md, "Tiles as
  // a service"): the data tiles' only, for now.
  const [tileRegistry] = useState(
    () => new TileRegistry<RootState>(tileBudget),
  );
  // From the next frame's flush on.
  useEffect(() => {
    tileRegistry.setBudget(tileBudget);
  }, [tileRegistry, tileBudget]);
  // Its relief's heights where its tiles are in: from its relief store, else from the hub.
  const [heights] = useState(() => new WorldReliefHeights(tileRegistry, tiles));

  // The scene it is drawn in hears of it (`sceneWorld`), for what lies outside it there. None
  // outside a canvas.
  const fiber = useContext(fiberContext) as {
    getState: () => { scene: object };
  } | null;
  useLayoutEffect(() => {
    const scene = fiber?.getState().scene;
    if (!scene) return;
    return registerSceneWorld(scene, { globe, heights });
  }, [fiber, globe, heights]);
  const [reliefs, setReliefs] = useState(0);
  const [ground, setGround] = useState<WorldReliefGround | null>(null);
  const [scenery, setScenery] = useState<ScenerySeaState | null>(null);
  const [stage, setStage] = useState<WorldReliefStage | null>(null);
  const addRelief = useCallback(() => {
    setReliefs(count => count + 1);
    return () => setReliefs(count => count - 1);
  }, []);
  const provideGround = useCallback((handed: WorldReliefGround) => {
    setGround(handed);
    return () => setGround(current => (current === handed ? null : current));
  }, []);
  const provideScenery = useCallback((offered: ScenerySeaState) => {
    setScenery(offered);
    return () => setScenery(current => (current === offered ? null : current));
  }, []);
  const provideStage = useCallback((handed: WorldReliefStage) => {
    setStage(handed);
    return () => setStage(current => (current === handed ? null : current));
  }, []);
  const [loader, setLoader] = useState<ReliefTileLoader | null>(null);
  const provideLoader = useCallback((handed: ReliefTileLoader) => {
    setLoader(handed);
    return () => setLoader(current => (current === handed ? null : current));
  }, []);
  const relief = useMemo<WorldReliefState>(
    () => ({
      tiles,
      heights,
      present: reliefs > 0,
      ground,
      scenery,
      stage,
      loader,
      addRelief,
      provideGround,
      provideScenery,
      provideStage,
      provideLoader,
    }),
    [
      tiles,
      heights,
      reliefs,
      ground,
      scenery,
      stage,
      loader,
      addRelief,
      provideGround,
      provideScenery,
      provideStage,
      provideLoader,
    ],
  );
  useEffect(() => {
    if (reliefs > 1)
      console.warn(
        'World: more than one GeoRelief drawing tiles; the first one drawn is the one layers lie on.',
      );
  }, [reliefs]);

  // The fields loaded, the anchored one and its neighbours: what the relief is see-through
  // over, each in its own frame.
  const [fieldList, setFieldList] = useState<readonly WorldField[]>([]);
  const addField = useCallback((field: WorldField) => {
    setFieldList(list => [...list, field]);
    return () => setFieldList(list => list.filter(f => f !== field));
  }, []);
  const fields = useMemo<WorldFieldsState>(
    () => ({ fields: fieldList, addField }),
    [fieldList, addField],
  );

  return (
    <WorldContext.Provider value={state}>
      <WorldFieldsContext.Provider value={fields}>
        <WorldReliefContext.Provider value={relief}>
          <WorldTilesContext.Provider value={tileRegistry}>
            {fiber && <WorldTilesFrame registry={tileRegistry} />}
            {children}
          </WorldTilesContext.Provider>
        </WorldReliefContext.Provider>
      </WorldFieldsContext.Provider>
    </WorldContext.Provider>
  );
};
