import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Color,
  ColorRepresentation,
  DataArrayTexture,
  Mesh,
  Vector2,
} from 'three';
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
import { useWorldRelief } from '../World/world-relief';
import { RELIEF_TILES_MAIN, useTileSelection } from '../World/world-tiles';
import { GeoTileStyles } from './geo-tile-layer';
import {
  createGeoTubeGeometry,
  createGeoTubeMaterial,
  GEO_TUBE_RELIEF_STRIDE,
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
  /** the least width drawn, in pixels, however far: the tube reads as a line from afar. 0 for none: drawn as built, thinning out of sight with distance as any geometry does. Default 2 */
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

/**
 * Lines in longitude and latitude — pipelines, cables — as 3D tubes lying on the ground:
 * inside a `Scenery`, on the relief its stage draws, as drawn, through its swaps between
 * levels of detail (the relief's heights read per node on the GPU; with the World's data
 * tiles, on their triangles as drawn, `DataTileDrawnPoints`); a pipe's free spans over
 * the hollows (`span`) laid on the CPU. Each its diameter as built, exaggerated, and never
 * thinner than `minPixels` (as a `Trajectory` is), so the same tube reads as a line from
 * afar, at any angle; its silhouette shaded; seen through the sea as the seabed is (`water`).
 *
 * One instanced draw for the whole network. Nodes are laid every `spacing` metres near the
 * camera and farther apart farther off (`spacingPerDistance`), and laid again as the camera
 * moves: by the `geoTubeNodes` generator where one is registered (`generateGeoTubeNodes`),
 * else on the main thread. The free spans near the camera are laid on the main thread, where
 * the relief's heights are.
 *
 * See `documents/layers.md`.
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
  const drawn = useMemo(
    () => (dataTiles ? new DataTileDrawnPoints(dataTiles) : null),
    [dataTiles],
  );
  useEffect(() => () => drawn?.dispose(), [drawn]);
  // Else the relief's tiles drawn: the World's, else the sky's.
  const reliefHub = useWorldRelief()?.tiles ?? scenerySea?.reliefTiles ?? null;
  const hub = drawn ? null : reliefHub;
  const size = useThree(state => state.size);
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

  const nodes = useMemo(() => new GeoTubeNodes(maxNodes), [maxNodes]);
  useEffect(() => () => nodes.dispose(), [nodes]);
  const geometry = useMemo(
    () => createGeoTubeGeometry(radialSegments, nodes),
    [radialSegments, nodes],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);

  // The relief's heights, once one is drawn: the material is made with them (as
  // GeoTileLayer's drape), kept when it goes.
  const [reliefTextures, setReliefTextures] = useState<{
    heights: DataArrayTexture;
    cells: number;
    detail: number;
  } | null>(null);
  useEffect(() => {
    if (!hub) return;
    const take = () => {
      const current = hub.current;
      if (!current) return;
      setReliefTextures(known =>
        known?.heights === current.heights &&
        known.cells === current.cells &&
        known.detail === current.detail
          ? known
          : {
              heights: current.heights,
              cells: current.cells,
              detail: current.detail,
            },
      );
    };
    take();
    return hub.subscribe(take);
  }, [hub]);

  const definesKey = scenery ? scenerySea?.definesKey : '';
  const material = useMemo(
    () =>
      globe
        ? createGeoTubeMaterial({
            globe,
            styles: styleTexture,
            relief: hub ? reliefTextures : null,
            groups: nodes.groups,
            drawn,
            scenery,
            translucent,
            only: split ? 'opaque' : undefined,
          })
        : null,
    // The style's texture is set below; the sky's defines are compiled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      globe,
      hub,
      reliefTextures,
      nodes,
      drawn,
      scenery,
      translucent,
      split,
      definesKey,
    ],
  );
  useEffect(() => () => material?.dispose(), [material]);
  // Drawn apart: the see-through features, after the opaque ones.
  const seeThrough = useMemo(
    () =>
      globe && split
        ? createGeoTubeMaterial({
            globe,
            styles: styleTexture,
            relief: hub ? reliefTextures : null,
            groups: nodes.groups,
            drawn,
            scenery,
            translucent: true,
            only: 'translucent',
          })
        : null,
    // The style's texture is set below; the sky's defines are compiled in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globe, hub, reliefTextures, nodes, drawn, scenery, split, definesKey],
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

  // The relief chose again: the groups' tiles as drawn now, the nodes over tiles no longer
  // drawn placed again.
  useEffect(
    () => hub?.subscribe(() => nodes.groups.update(nodes, hub.current)),
    [hub, nodes],
  );

  const packed = useMemo(() => packGeoTubeRoutes(routes), [routes]);
  // Laid on a worker where the generator is registered; on this thread if not.
  const generate = useGenerator<GeoTubeNodesLaid>(geoTubeNodes);

  // What the nodes were laid for: laid again once the camera has moved a fifth of its height
  // (or of 20 nodes near it) from there, along or up, or anything they are laid from changed.
  const built = useRef({
    key: '',
    routes: null as GeoTubeRoutes | null,
    at: [0, 0] as LonLat,
    altitude: 0,
    resident: -1,
    time: 0,
    // What the ground under the nodes no drawn tile holds was last taken from.
    ground: '',
    groundTime: 0,
    // The drawn points the nodes were last placed on (with the data tiles).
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
  const visibility = useRef<LayerVisibility>({});
  visibility.current = { visible, minHeight, maxHeight, fade };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  const mesh = useRef<Mesh>(null);
  const seeThroughMesh = useRef<Mesh>(null);

  // The nodes near the camera on the ground the relief has in, free spans over the hollows.
  const lift = () => {
    const store = drawn?.selection.store;
    const written = liftGeoTubeNodes(
      nodes.arrays,
      nodes.count,
      { span, smoothing },
      store
        ? (longitude, latitude) => store.heightAt(longitude, latitude)
        : (longitude, latitude) =>
            hub?.current?.heightAt(longitude, latitude) ?? null,
      height,
    );
    if (written) nodes.upload(written[0], written[1]);
  };
  // The nodes no relief tile drawn holds — past the far plane, say — on the ground of the
  // relief's tiles in there (the overview's, coarser), as GeoSymbols stand: else a pipeline
  // on land would lie at `height`, and be taken to lie under the sea.
  const ground = () => {
    const points = drawnRef.current;
    if (points) {
      const store = points.selection.store;
      const written = groundGeoTubeNodes(
        nodes.arrays,
        nodes.count,
        i => points.located(i),
        (longitude, latitude) => store.heightAt(longitude, latitude),
        height,
        span > 0,
      );
      if (written) nodes.upload(written[0], written[1]);
      return;
    }
    const relief = hubRef.current?.current;
    if (!relief) return;
    const onTiles = nodes.relief.array as Float32Array;
    const written = groundGeoTubeNodes(
      nodes.arrays,
      nodes.count,
      i => onTiles[i * GEO_TUBE_RELIEF_STRIDE + 2] >= 0,
      (longitude, latitude) => relief.heightAt(longitude, latitude),
      height,
      span > 0,
    );
    if (written) nodes.upload(written[0], written[1]);
  };
  // Read when a request comes back, frames later.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const hubRef = useRef(hub);
  hubRef.current = hub;
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const liftRef = useRef(lift);
  liftRef.current = lift;
  const groundRef = useRef(ground);
  groundRef.current = ground;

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
    const relief = hub?.current ?? null;
    const origin = globe.conformalOrigin!;
    const key = `${spacing}|${spacingPerDistance}|${maxDistance}|${span}|${smoothing}|${height}|${maxNodes}|${origin.sphere.latitude0},${origin.longitude0}`;
    const state = built.current;
    const now = performance.now();
    const above = Math.max(Math.abs(altitude), spacing * 20);
    const moved =
      geoDistance(here, state.at) > 0.2 * above ||
      Math.abs(altitude - state.altitude) > 0.2 * above;
    if (
      !job.current.pending &&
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
          nodes.capacity,
        );
      const take = (laid: GeoTubeNodesLaid) => {
        // Laid for what no longer is: laid again next frame.
        if (
          !job.current.alive ||
          state.key !== key ||
          state.routes !== packed ||
          nodesRef.current !== nodes
        ) {
          state.key = '';
          return;
        }
        nodes.set(laid);
        const points = drawnRef.current;
        state.resident = points
          ? points.selection.store.version
          : (hubRef.current?.current?.resident ?? -1);
        state.time = performance.now();
        liftRef.current();
        // Placed on what is drawn now, before the ground is read where nothing is.
        if (points) {
          points.place(nodes.lonLat, nodes.count);
          points.update(globe);
          state.placed = points;
        } else nodes.groups.place(nodes, hubRef.current?.current ?? null);
        groundRef.current();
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
          nodes.capacity,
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
    // The ground on the CPU (for the spans) sharpens as finer relief tiles come in: the
    // nodes near the camera rest on it again, no more often than every half second.
    const store = drawn?.selection.store ?? null;
    const resident = store ? store.version : relief ? relief.resident : null;
    if (
      span > 0 &&
      resident !== null &&
      resident !== state.resident &&
      now - state.time > 500
    ) {
      state.resident = resident;
      state.time = now;
      lift();
    }
    // Again as tiles come in or the relief chooses again, no more often than every half
    // second; after the spans, which ground the near nodes over the whole of their parts.
    if (drawn) {
      // Drawn points anew (another selection): the nodes laid placed on them.
      if (state.placed !== drawn) {
        drawn.place(nodes.lonLat, nodes.count);
        state.placed = drawn;
        state.ground = '';
      }
      drawn.update(globe);
    }
    const keys = drawn ? drawn.selection.keysVersion : relief?.keysVersion;
    const groundKey = resident !== null ? `${resident}|${keys}` : '';
    if (
      resident !== null &&
      groundKey !== state.ground &&
      now - state.groundTime > 500
    ) {
      state.ground = groundKey;
      state.groundTime = now;
      ground();
    }
    geometry.instanceCount = Math.max(nodes.count - 1, 0);
    show(nodes.count > 1);
  });
  if (!material) return null;
  return (
    <>
      <mesh
        ref={mesh}
        geometry={geometry}
        material={material}
        frustumCulled={false}
        layers={LAYERS_TUBES}
        visible={false}
        onBeforeRender={scenery ? scenery.onBeforeDraw : undefined}
      />
      {seeThrough && (
        <mesh
          ref={seeThroughMesh}
          geometry={geometry}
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
