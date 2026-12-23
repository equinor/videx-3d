import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Color, ColorRepresentation, Mesh, Vector2 } from 'three';
import { useGenerator } from '../../hooks/useGenerator';
import { createLayers, LAYERS } from '../../layers/layers';
import {
  PlanarLineGeometry,
  type PlanarLineCoordinates,
} from '../../sdk/geometries/planar-geometry';
import type {
  GeoFeature,
  GeoJsonFeatureCollection,
} from '../../sdk/layers/geo-features';
import { geoDistance, type LonLat } from '../../sdk/layers/geo-lines';
import {
  geoTubeNodesAround,
  groundGeoTubeNodes,
  liftGeoTubeNodes,
  packGeoTubeRoutes,
  type GeoTubeNodesLaid,
  type GeoTubeRoute,
  type GeoTubeRoutes,
} from '../../sdk/layers/geo-tubes';
import {
  layerRevealAt,
  type LayerReveal,
  type LayerVisibility,
} from '../../sdk/layers/layer-visibility';
import type { GeoFrame } from '../../sdk/projection/geo-frame';
import { DataTileDrawnPoints } from '../../sdk/tiles/data-tile-drawn-points';
import type { DataTileSelection } from '../../sdk/tiles/data-tile-selection';
import { useScenerySea } from '../Scenery/scenery-context';
import { useCameraSite } from '../../hooks/useCameraSite';
import { RELIEF_TILES_MAIN, useTileSelection } from '../World/world-tiles';
import { GeoTileStyles } from './geo-tile-layer';
import {
  createGeoTubeGeometry,
  createGeoTubeMaterial,
  GeoTubeNodes,
} from './geo-tubes';
import { geoTubeNodes } from './layer-defs';
import {
  drawOverSea,
  layerShownAt,
  useGeoFeatures,
  useLayerGlobe,
} from './layer-globe';

/**
 * How a line is drawn by {@link GeoTubes}.
 *
 * @group Layers
 */
export type GeoTubeStyle = {
  /** Default '#ffb000' */
  color?: ColorRepresentation;
  /**
   * Below 1 drawn see-through, after the opaque features, which hide each other and it by
   * depth; see-through features do not hide each other. Default 1
   */
  opacity?: number;
  /** outer diameter as built, metres: drawn `exaggeration` times as wide, and never under `minPixels`. Default 0.5 */
  diameter?: number;
};

/**
 * GeoTubes props
 * @expand
 */
export type GeoTubesProps<P = Record<string, unknown>> = LayerVisibility & {
  /** the lines, in longitude and latitude: GeoJSON, or features read from it (`geoFeaturesFromGeoJson`). Other kinds are left out */
  data: GeoJsonFeatureCollection<P> | GeoFeature<P>[] | null;
  /** one style for all, or one per feature. Keep a function stable (`useCallback`) */
  style?: GeoTubeStyle | ((feature: GeoFeature<P>) => GeoTubeStyle);
  /** how many times wider than built each is drawn. Default 1 */
  exaggeration?: number;
  /** the least width drawn, in pixels, however far: the tube reads as a line from afar. Widened across, along the ground only: its height stays as built, so from the side or near the horizon it is as thin as it is. 0 for none: drawn as built, thinning out of sight with distance as any geometry does. Default 2 */
  minPixels?: number;
  /** metres between a tube's nodes near the camera. Default 20 */
  spacing?: number;
  /** farther off, nodes this share of the distance to the camera apart, if more than `spacing`. Default 0.01 */
  spacingPerDistance?: number;
  /** metres from the camera past which lines are not drawn. Default Infinity */
  maxDistance?: number;
  /** the longest hollow a pipe bridges, resting on the high points, metres. Default 0, on the ground everywhere */
  span?: number;
  /** rounds off the corners `span` leaves, over a window in metres. Default 0 */
  smoothing?: number;
  /** metres over the sea where there is no ground (no relief). Default 0 */
  height?: number;
  /** sides round a tube. Default 8 */
  radialSegments?: number;
  /** the colour the silhouette darkens toward. Default '#000000' */
  shadingColor?: ColorRepresentation;
  /** how much it darkens at the silhouette, 0 flat. Default 0.6 */
  shadingStrength?: number;
  /** higher hugs the silhouette, lower spreads inward. Default 2 */
  shadingFalloff?: number;
  /** the whole layer's. Default 1 */
  opacity?: number;
  /** inside a `Scenery` with a sea, `'fog'` is seen through the water as the seabed is; `'clear'` as it is. Default 'fog' */
  water?: 'fog' | 'clear';
  /** with `water` 'fog', revealed as a map: lifted to the sea's level where it lies below it, and drawn over the sea, through its surface and seabed. `true` always, or by the camera's height (see `LayerReveal`) */
  reveal?: LayerReveal;
  /** where the scene lies on the Earth, without a `World` or `Scenery` to say */
  frame?: GeoFrame;
  /** the most nodes made at once: past it, nodes are spaced farther apart until they fit. Default 131072 */
  maxNodes?: number;
};

const LAYERS_TUBES = createLayers(LAYERS.NOT_EMITTER);
const DEFAULT_STYLE: GeoTubeStyle = {};
const color = new Color();
const foot = { longitude: 0, latitude: 0 };
// Ms a frame the next nodes are made ready in (their points found, their ground read), and the
// drawn nodes' ground read again: a whole network at once took 25–30 ms, a stutter; 3 ms a
// frame still stood out on a busy frame's top (2026-12-14).
const STAGE_MS = 1.5;
// Nodes whose ground is read between looks at the time.
const GROUND_SLICE = 512;
// How far the camera moves, a share of its height (or of 20 nodes near it), before the nodes
// are laid again: their spacing follows the distance (1 % of it), so a lay half the height old
// spaces the nearest a few percent off. A fifth laid them again every ~8 frames on an orbit at
// 15 km, each made ready whole (2026-12-14).
const LAY_AGAIN = 0.5;

/**
 * Lines in longitude and latitude — pipelines, cables — as 3D tubes lying on the ground: on
 * the relief the `World`'s `GeoRelief` draws, as drawn, through its swaps between levels of
 * detail (on its data tiles' triangles as drawn, `DataTileDrawnPoints`); a pipe's free spans
 * over the hollows (`span`) laid on the CPU. Without a relief, at `height`. Each its diameter
 * as built, exaggerated, and never thinner than `minPixels` (as a `Trajectory` is), so the same
 * tube reads as a line from afar, at any angle; its silhouette shaded; seen through the sea as
 * the seabed is (`water`).
 *
 * One instanced draw for the whole network. Nodes are laid every `spacing` metres near the
 * camera and farther apart farther off (`spacingPerDistance`), and laid again as the camera
 * moves: by the `geoTubeNodes` generator where one is registered (`generateGeoTubeNodes`),
 * else on the main thread. The free spans near the camera are laid on the main thread, where
 * the relief's heights are; the rest of a new lay is made ready aside a few ms a frame (its
 * nodes found on the triangles drawn, their ground read) and drawn in place of the last at once.
 *
 * See [Geographic layers](/videx-3d/docs/documents/layers.html).
 *
 * @example
 * <World frame={frame} boundary={boundary}>
 *   <GeoRelief layers={layers} />
 *   <GeoTubes data={pipelines} style={f => ({ diameter: f.properties.diameter * 0.0254 })} exaggeration={20} />
 * </World>
 *
 * @group Components
 */
export const GeoTubes = <P,>({
  data,
  style = DEFAULT_STYLE,
  exaggeration = 1,
  minPixels = 2,
  spacing = 20,
  spacingPerDistance = 0.01,
  maxDistance = Infinity,
  span = 0,
  smoothing = 0,
  height = 0,
  radialSegments = 8,
  shadingColor = '#000000',
  shadingStrength = 0.6,
  shadingFalloff = 2,
  opacity = 1,
  water = 'fog',
  reveal,
  frame,
  maxNodes = 131072,
  visible = true,
  minHeight,
  maxHeight,
  fade,
}: GeoTubesProps<P>) => {
  const placed = useLayerGlobe(frame);
  const globe = placed?.globe ?? null;
  const scenerySea = useScenerySea();
  const cameraSite = useCameraSite();
  const scenery = water === 'fog' && scenerySea ? scenerySea.material : null;
  // The World's data tiles drawn, where it has them: the nodes on their triangles as drawn.
  const dataTiles = useTileSelection<DataTileSelection>(RELIEF_TILES_MAIN);
  // Two of each: the nodes and points drawn, and the nodes laid next made ready aside (their
  // points found, their ground read) a few ms a frame, then drawn in their place at once.
  const pointSets = useMemo(
    () =>
      dataTiles
        ? [
            new DataTileDrawnPoints(dataTiles),
            new DataTileDrawnPoints(dataTiles),
          ]
        : null,
    [dataTiles],
  );
  useEffect(
    () => () => pointSets?.forEach(points => points.dispose()),
    [pointSets],
  );
  const size = useThree(state => state.size);
  const renderer = useThree(state => state.gl);
  const features = useGeoFeatures(data);

  const routes = useMemo<GeoTubeRoute[]>(
    () =>
      features.flatMap((feature, id) =>
        feature.geometry instanceof PlanarLineGeometry
          ? [
              {
                id,
                parts: feature.geometry
                  .coordinates as PlanarLineCoordinates as LonLat[][],
                bounds: feature.bounds,
              },
            ]
          : [],
      ),
    [features],
  );

  const styles = useMemo(() => new GeoTileStyles(2), []);
  useEffect(() => () => styles.dispose(), [styles]);
  const styleKey = typeof style === 'function' ? style : JSON.stringify(style);
  const {
    texture: styleTexture,
    translucent: anyTranslucent,
    opaque: anyOpaque,
  } = useMemo(() => {
    let translucent = false;
    let opaque = false;
    const texture = styles.set(features.length, (id, out, at) => {
      const given = typeof style === 'function' ? style(features[id]) : style;
      color.set(given.color ?? '#ffb000');
      const alpha = given.opacity ?? 1;
      if (alpha < 1) translucent = true;
      else opaque = true;
      out.set([color.r, color.g, color.b, alpha], at);
      out.set([given.diameter ?? 0.5, 0, 0, 0], at + 4);
    });
    return { texture, translucent, opaque };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the style's content
  }, [styles, features, styleKey]);
  // Opaque and see-through features together: drawn apart, the opaque ones writing depth so
  // they hide each other (one see-through draw for all wrote none: every tube showed through
  // the others), then the see-through ones over them. Else one draw, see-through if any is.
  const split = anyTranslucent && anyOpaque && opacity >= 1;
  const translucent = !split && (anyTranslucent || opacity < 1);

  const sets = useMemo(
    () =>
      [0, 1].map(() => {
        const nodes = new GeoTubeNodes(maxNodes);
        return {
          nodes,
          geometry: createGeoTubeGeometry(radialSegments, nodes),
        };
      }),
    [maxNodes, radialSegments],
  );
  useEffect(() => () => sets.forEach(set => set.geometry.dispose()), [sets]);
  // Which of the two is drawn, and the other's making ready: its points found first, then its
  // ground read from node `ground` on.
  const live = useRef(0);
  const stage = useRef<{ set: number; ground: number } | null>(null);
  const drawn = pointSets?.[0] ?? null;

  const definesKey = scenery ? scenerySea?.definesKey : '';
  const material = useMemo(
    () =>
      globe
        ? createGeoTubeMaterial({
            globe,
            styles: styleTexture,
            drawn,
            scenery,
            translucent,
            only: split ? 'opaque' : undefined,
          })
        : null,
    // The style's texture is set below; the sky's defines are compiled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, drawn, scenery, translucent, split, definesKey],
  );
  useEffect(() => () => material?.dispose(), [material]);
  // Drawn apart: the see-through features, after the opaque ones.
  const seeThrough = useMemo(
    () =>
      globe && split
        ? createGeoTubeMaterial({
            globe,
            styles: styleTexture,
            drawn,
            scenery,
            translucent: true,
            only: 'translucent',
          })
        : null,
    // The style's texture is set below; the sky's defines are compiled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, drawn, scenery, split, definesKey],
  );
  useEffect(() => () => seeThrough?.dispose(), [seeThrough]);
  useEffect(() => {
    for (const m of [material, seeThrough]) {
      if (!m) continue;
      const u = m.uniforms;
      u.uTubeStyles.value = styleTexture;
      u.uTubeExaggeration.value = exaggeration;
      u.uTubeMinPixels.value = minPixels;
      (u.shadingColor.value as Color).set(shadingColor);
      u.shadingStrength.value = shadingStrength;
      u.shadingFalloff.value = shadingFalloff;
      (u.resolution.value as Vector2).set(size.width, size.height);
    }
  }, [
    material,
    seeThrough,
    styleTexture,
    exaggeration,
    minPixels,
    shadingColor,
    shadingStrength,
    shadingFalloff,
    size,
  ]);

  const packed = useMemo(() => packGeoTubeRoutes(routes), [routes]);
  // Laid on a worker where the generator is registered; on this thread if not.
  const generate = useGenerator<GeoTubeNodesLaid>(geoTubeNodes);

  // What the nodes were laid for: laid again once the camera has moved half its height
  // (LAY_AGAIN; or of 20 nodes near it) from there, along or up, or anything they are laid from
  // changed.
  const built = useRef({
    key: '',
    routes: null as GeoTubeRoutes | null,
    at: [0, 0] as LonLat,
    altitude: 0,
    resident: -1,
    time: 0,
    // What the ground under the nodes no drawn tile holds was last taken from, and the next
    // node its pass reads (-1: none under way).
    ground: '',
    groundTime: 0,
    groundFrom: -1,
    // The drawn points the nodes drawn were last placed on (with the data tiles).
    placed: null as DataTileDrawnPoints | null,
  });
  // One request out at a time; the worker given up on once it fails.
  const job = useRef({ pending: false, worker: true, alive: true });
  useEffect(() => {
    const current = job.current;
    current.alive = true;
    return () => {
      current.alive = false;
    };
  }, []);
  // New sets or points: what was being made ready dropped, laid again.
  useEffect(() => {
    stage.current = null;
    built.current.key = '';
    built.current.placed = null;
  }, [sets, pointSets]);
  const visibility = useRef<LayerVisibility>({});
  visibility.current = { visible, minHeight, maxHeight, fade };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const mesh = useRef<Mesh>(null);
  const seeThroughMesh = useRef<Mesh>(null);

  // The relief's heights: the data tiles', where it has them.
  const heightAt = (longitude: number, latitude: number) =>
    pointSets?.[0].selection.store.heightAt(longitude, latitude) ?? null;
  // Set `s`'s nodes near the camera on the ground the relief has in, free spans over the hollows.
  const lift = (s: number) => {
    const { nodes } = sets[s];
    const written = liftGeoTubeNodes(
      nodes.arrays,
      nodes.count,
      { span, smoothing },
      heightAt,
      height,
    );
    if (written) nodes.upload(written[0], written[1]);
  };
  // Set `s`'s nodes on the ground of the relief's tiles in (the overview's, coarser, past the
  // far plane), as GeoSymbols stand: what a node no relief tile drawn holds lies on — else a
  // pipeline on land would lie at `height`, and be taken to lie under the sea — those drawn
  // too, so one whose square goes lies near the ground drawn until it is found again. From node
  // `from` until `deadline`; returns the next node to read, the count when done.
  const ground = (s: number, from: number, deadline: number) => {
    const { nodes } = sets[s];
    if (!pointSets) return nodes.count;
    let at = from;
    while (at < nodes.count) {
      const written = groundGeoTubeNodes(
        nodes.arrays,
        nodes.count,
        () => false,
        heightAt,
        height,
        span > 0,
        at,
        at + GROUND_SLICE,
      );
      if (written) nodes.upload(written[0], written[1]);
      at += GROUND_SLICE;
      if (performance.now() > deadline) break;
    }
    return Math.min(at, nodes.count);
  };
  // Set `s` drawn in place of the other, at once.
  const swap = (s: number) => {
    live.current = s;
    stage.current = null;
    const { geometry } = sets[s];
    if (mesh.current) mesh.current.geometry = geometry;
    if (seeThroughMesh.current) seeThroughMesh.current.geometry = geometry;
    const state = built.current;
    state.placed = pointSets?.[s] ?? null;
    // Read in full as it was made ready: the next pass only as the relief changes again.
    state.groundTime = performance.now();
    state.groundFrom = -1;
  };
  // Read when a request comes back, frames later.
  const setsRef = useRef(sets);
  setsRef.current = sets;
  const pointSetsRef = useRef(pointSets);
  pointSetsRef.current = pointSets;
  const liftRef = useRef(lift);
  liftRef.current = lift;
  const swapRef = useRef(swap);
  swapRef.current = swap;

  useFrame(({ camera }) => {
    if (!mesh.current || !material) return;
    const second = seeThrough ? seeThroughMesh.current : null;
    const show = (on: boolean) => {
      mesh.current!.visible = on;
      if (second) second.visible = on;
    };
    if (!globe || !globe.frame || routes.length === 0) {
      show(false);
      return;
    }
    const altitude = globe.altitude(camera.position);
    const shown = layerShownAt(
      cameraSite.get(camera),
      globe,
      visibility.current,
      'ground',
    );
    if (shown <= 0) {
      show(false);
      return;
    }
    // Revealed as a map: on the sea, over it, fading in.
    const revealed = scenery ? layerRevealAt(altitude, revealRef.current) : 0;
    drawOverSea(mesh.current, revealed > 0, 0);
    if (second) drawOverSea(second, revealed > 0, 0);
    const points = pointSets?.[live.current] ?? null;
    for (const m of [material, seeThrough]) {
      if (!m) continue;
      (m.uniforms.uGeoReveal.value as Vector2).set(
        revealed > 0 ? 1 : 0,
        revealed > 0 ? revealed : 1,
      );
      m.uniforms.uTubeOpacity.value =
        opacity * shown * (revealed > 0 ? revealed : 1);
    }
    globe.geographic(camera.position, foot);
    const here: LonLat = [foot.longitude, foot.latitude];
    const origin = globe.conformalOrigin!;
    const key = `${spacing}|${spacingPerDistance}|${maxDistance}|${span}|${smoothing}|${height}|${maxNodes}|${origin.sphere.latitude0},${origin.longitude0}`;
    const state = built.current;
    const now = performance.now();
    const above = Math.max(Math.abs(altitude), spacing * 20);
    const moved =
      geoDistance(here, state.at) > LAY_AGAIN * above ||
      Math.abs(altitude - state.altitude) > LAY_AGAIN * above;
    // Laid again only once the last laid is drawn: a lay a few frames old differs only in how
    // densely its nodes lie, never in where.
    if (
      !job.current.pending &&
      !stage.current &&
      (key !== state.key || packed !== state.routes || moved)
    ) {
      state.key = key;
      state.routes = packed;
      state.at = here;
      state.altitude = altitude;
      const laying = {
        spacing,
        spacingPerDistance,
        maxDistance,
        span,
        smoothing,
      };
      const centre = here;
      const cameraHeight = Math.max(altitude, 0);
      const local = () =>
        geoTubeNodesAround(
          packed,
          centre,
          cameraHeight,
          laying,
          origin,
          height,
          sets[0].nodes.capacity,
        );
      const take = (laid: GeoTubeNodesLaid) => {
        // Laid for what no longer is: laid again next frame.
        if (
          !job.current.alive ||
          state.key !== key ||
          state.routes !== packed ||
          setsRef.current !== sets
        ) {
          state.key = '';
          return;
        }
        // Into the set not drawn, made ready there.
        const s = 1 - live.current;
        sets[s].nodes.set(laid);
        const made = pointSetsRef.current;
        state.resident = made ? made[0].selection.store.version : -1;
        state.time = performance.now();
        liftRef.current(s);
        if (made) {
          made[s].place(sets[s].nodes.lonLat, sets[s].nodes.count);
          stage.current = { set: s, ground: -1 };
        } else swapRef.current(s);
      };
      if (job.current.worker) {
        job.current.pending = true;
        generate(
          packed,
          centre,
          cameraHeight,
          laying,
          origin,
          height,
          sets[0].nodes.capacity,
        )
          .catch(() => null)
          .then(laid => {
            job.current.pending = false;
            if (laid) return take(laid);
            // Not registered: laid here from now on.
            job.current.worker = false;
            take(local());
          });
      } else {
        take(local());
      }
    }
    const s = live.current;
    const { nodes } = sets[s];
    // The ground on the CPU (for the spans) sharpens as finer relief tiles come in: the
    // nodes near the camera rest on it again, no more often than every half second.
    const store = points?.selection.store ?? null;
    const resident = store ? store.version : null;
    if (
      span > 0 &&
      resident !== null &&
      resident !== state.resident &&
      now - state.time > 500
    ) {
      state.resident = resident;
      state.time = now;
      lift(s);
    }
    // The drawn points follow what the relief draws (found again where it changed); the drawn
    // nodes' ground is read again below, after the spans, which ground the near nodes over the
    // whole of their parts.
    if (points) {
      // Drawn points anew (another selection): the nodes laid placed on them.
      if (state.placed !== points) {
        points.place(nodes.lonLat, nodes.count);
        state.placed = points;
        state.ground = '';
      }
      points.update(globe, renderer);
    }
    const deadline = performance.now() + STAGE_MS;
    // The set made ready: its points found, then its ground read, until the deadline; drawn
    // once both are done.
    const staged = stage.current;
    if (staged && pointSets) {
      const next = pointSets[staged.set];
      if (next.update(globe, renderer, deadline)) {
        staged.ground = ground(
          staged.set,
          Math.max(staged.ground, 0),
          deadline,
        );
        if (staged.ground >= sets[staged.set].nodes.count) swap(staged.set);
      }
    }
    // The drawn nodes' ground again as tiles come or go — what it is read from: the squares drawn
    // do not change it (a pass as they changed wrote nothing, every half second on the move) —
    // no more often than every half second.
    const groundKey = resident !== null ? `${resident}` : '';
    if (
      resident !== null &&
      groundKey !== state.ground &&
      now - state.groundTime > 500
    ) {
      state.ground = groundKey;
      state.groundTime = now;
      state.groundFrom = 0;
    }
    // The drawn nodes' ground read again, a slice at a time.
    if (state.groundFrom >= 0 && live.current === s) {
      state.groundFrom = ground(s, state.groundFrom, deadline);
      if (state.groundFrom >= nodes.count) state.groundFrom = -1;
    }
    // The set drawn, as it is after a swap this frame: its nodes and its points together, never
    // one set's nodes on the other's points (each node on another's ground: a frame of tubes at
    // random heights, every swap).
    const drawnSet = sets[live.current];
    const drawnPoints = pointSets?.[live.current];
    if (drawnPoints)
      for (const m of [material, seeThrough]) {
        if (!m) continue;
        m.uniforms.uDataTilePoints.value =
          drawnPoints.uniforms.uDataTilePoints.value;
        m.uniforms.uDataTilePointDraws.value =
          drawnPoints.uniforms.uDataTilePointDraws.value;
      }
    drawnSet.geometry.instanceCount = Math.max(drawnSet.nodes.count - 1, 0);
    show(drawnSet.nodes.count > 1);
  });
  if (!material) return null;
  return (
    <>
      <mesh
        ref={mesh}
        geometry={sets[live.current].geometry}
        material={material}
        frustumCulled={false}
        layers={LAYERS_TUBES}
        visible={false}
        onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
      />
      {seeThrough && (
        <mesh
          ref={seeThroughMesh}
          geometry={sets[live.current].geometry}
          material={seeThrough}
          frustumCulled={false}
          layers={LAYERS_TUBES}
          visible={false}
          onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
        />
      )}
    </>
  );
};
