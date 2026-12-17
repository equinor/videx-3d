import { useCallback, useMemo, useRef, useState } from 'react';
import { type Camera, Vector3 } from 'three';
import { useCameraSite } from '../../hooks/useCameraSite';
import type { ReliefContourLabelPoint } from '../../sdk/geometries/relief-contour-labels';
import type { LayerVisibility } from '../../sdk/layers/layer-visibility';
import {
  GEO_VALUE_TILE_SIZE,
  geoValueTileNodes,
} from '../../sdk/layers/geo-value-tiles';
import type { Globe } from '../../sdk/projection/globe';
import {
  GEO_TILE_ROOT_SPAN,
  geoTileRegion,
} from '../../sdk/tiles/geo-tile-keys';
import type { PublishedTileSelection } from '../../sdk/tiles/tile-registry';
import type { TileStore } from '../../sdk/tiles/tile-store';
import {
  ContourLabels,
  contourLevelText,
  type ContourLabelFrame,
  type ContourLabelGround,
  type ContourLabelLook,
  type ContourLabelTile,
} from '../Labels/ContourLabels';
import type { Label } from '../Labels/types';
import type { WorldReliefHeights } from '../World/world-relief-heights';
import type { GeoTileContent } from './geo-tile-layer';
import { useWorldRelief } from '../World/world-relief';
import { useScenerySea } from '../Scenery/scenery-context';
import type { GeoValueContourLook } from './geo-value-layer';
import { GeoTileLayer, type GeoTileLayerProps } from './GeoTileLayer';
import { layerShownAt, useLayerGlobe } from './layer-globe';

const DEG = Math.PI / 180;
const EARTH_RADIUS = 6371000;
// Its own nodes, the texels' middles: one fewer cells than texels a side.
const CELLS = GEO_VALUE_TILE_SIZE - 1;

const here = new Vector3();
const up = new Vector3();
const eastward = new Vector3();
const northward = new Vector3();
const normal = new Vector3();
const direction = new Vector3();

// A texel's height on the ground, metres, of a tile `span` degrees across.
const rowMetres = (span: number) =>
  (span / GEO_VALUE_TILE_SIZE) * DEG * EARTH_RADIUS;

/**
 * GeoValueContourLabels props
 * @internal
 */
type GeoValueContourLabelsProps = {
  /** what the layer draws (`GeoTileLayer`'s `onSelection`) */
  drawn: {
    selection: PublishedTileSelection;
    store: TileStore<GeoTileContent>;
  };
  globe: Globe;
  look: ContourLabelLook;
  /** the tiles' value at 0 and what 1 adds (the range they were made over), and whether they hold the value itself (`geoPointsAbsolute`) */
  decode: readonly [number, number];
  absolute: boolean;
  /** where it fades: no labels under it */
  minWeight: number;
  /** draped: the relief's heights, where the labels lie on it; else flat at `height` */
  ground: WorldReliefHeights | null;
  height: number;
  /** the layer's own visibility by the camera's height */
  visibility: LayerVisibility;
  /** the most a tile's texel spans on screen before it is split (the layer's `texelPixels`) */
  texelPixels: number;
};

/**
 * A value layer's contour lines' labels (`GeoValueContours.labels`), found as a relief's are
 * (`ContourLabels`) on each tile the layer draws, from its texels' values (`geoValueTileNodes`):
 * none where the layer fades. Draped, they lie on the relief's ground as its heights have it
 * (`WorldReliefHeights`), tilted with its slope; flat, at the layer's `height`. Shown while the
 * layer is (its `visible`, `minHeight`, `maxHeight`) and below the labels' own `maxHeight`.
 *
 * @internal
 */
export const GeoValueContourLabels = ({
  drawn,
  globe,
  look,
  decode,
  absolute,
  minWeight,
  ground,
  height,
  visibility,
  texelPixels,
}: GeoValueContourLabelsProps) => {
  const cameraSite = useCameraSite();
  const looks = useMemo(() => [look, null], [look]);

  // A tile's values as labels read them: look 0 where the layer is whole, 1 (none) where it fades.
  const nodesOf = useCallback(
    (content: GeoTileContent): ContourLabelGround | null => {
      if (content.empty || !(content.data instanceof Uint16Array)) return null;
      const { values, shown, low, high } = geoValueTileNodes(
        content.data,
        GEO_VALUE_TILE_SIZE,
        decode,
        absolute,
        minWeight,
      );
      if (!(low <= high)) return null;
      const marks = new Uint8Array(shown.length);
      for (let i = 0; i < shown.length; i++) marks[i] = shown[i] ? 0 : 1;
      return { cells: CELLS, heights: values, looks: marks, low, high };
    },
    [decode, absolute, minWeight],
  );

  // The ground under a place, metres over the sea.
  const groundAt = useCallback(
    (longitude: number, latitude: number) =>
      ground?.heightAt(longitude, latitude) ?? height,
    [ground, height],
  );

  const labelTile = useCallback(
    (
      key: number,
      content: GeoTileContent,
      camera: Camera,
    ): ContourLabelTile => {
      const [west, north, span] = geoTileRegion(key);
      const row = rowMetres(span);
      const middle = north - span / 2;
      const at = groundAt(west + span / 2, middle);
      globe.geodetic(middle, west + span / 2, at, here);
      const across = GEO_VALUE_TILE_SIZE * row;
      const half = Math.hypot(across, across * Math.cos(middle * DEG)) / 2;
      return {
        key,
        from: [content],
        away: Math.max(here.distanceTo(camera.position) - half, 0),
        rowMetres: row,
        aspect: Math.cos(middle * DEG),
        depth: Math.round(Math.log2(GEO_TILE_ROOT_SPAN / span)),
        ground: () => nodesOf(content),
      };
    },
    [globe, groundAt, nodesOf],
  );

  // The keys drawn, listed again as they change.
  const drawnKeys = useRef({ version: -1, keys: [] as number[] });
  const source = useCallback(
    (camera: Camera): ContourLabelFrame | null => {
      if (!globe.frame) return null;
      const { selection, store } = drawn;
      const listed = drawnKeys.current;
      if (listed.version !== selection.keysVersion) {
        listed.version = selection.keysVersion;
        listed.keys = selection.draws.map(draw => draw.key);
      }
      const { keys } = listed;
      return {
        version: selection.keysVersion,
        count: keys.length,
        rootRow: rowMetres(GEO_TILE_ROOT_SPAN),
        keys: () => keys.values(),
        tile: key => {
          const content = store.get(key);
          return content ? labelTile(key, content, camera) : null;
        },
      };
    },
    [drawn, globe, labelTile],
  );

  // On the ground under its place on the tile: the node `point` lies at is a texel's middle.
  const place = useCallback(
    (
      tile: ContourLabelTile,
      _cells: number,
      point: ReliefContourLabelPoint,
    ): Label => {
      const [west, north, span] = geoTileRegion(tile.key);
      const texel = span / GEO_VALUE_TILE_SIZE;
      const longitude = west + (point.column + 0.5) * texel;
      const latitude = north - (point.row + 0.5) * texel;
      const h = groundAt(longitude, latitude);
      globe.geodetic(latitude, longitude, h, here);
      globe.upAt(here, up);
      globe
        .geodetic(latitude, longitude + 1e-4, h, eastward)
        .sub(here)
        .normalize();
      globe
        .geodetic(latitude + 1e-4, longitude, h, northward)
        .sub(here)
        .normalize();
      const row = tile.rowMetres;
      const column = row * Math.cos(latitude * DEG);
      // Leaning with the ground: its rise over a texel east and north.
      const riseEast = groundAt(longitude + texel, latitude) - h;
      const riseNorth = groundAt(longitude, latitude + texel) - h;
      normal
        .copy(up)
        .addScaledVector(eastward, -riseEast / column)
        .addScaledVector(northward, -riseNorth / row)
        .normalize();
      direction
        .copy(eastward)
        .multiplyScalar(point.along[0] * column)
        .addScaledVector(northward, -point.along[1] * row)
        .normalize();
      return {
        text: contourLevelText(point.level),
        position: here.toArray(),
        normal: normal.toArray(),
        direction: direction.toArray(),
        id: `${tile.key}:${point.level}:${Math.round(point.column * 8)}:${Math.round(point.row * 8)}`,
      };
    },
    [globe, groundAt],
  );

  const shownRef = useRef(visibility);
  shownRef.current = visibility;
  const shownAt = useCallback(
    (style: { maxHeight?: number }, camera: Camera) => {
      const own = shownRef.current;
      const maxHeight =
        style.maxHeight === undefined
          ? own.maxHeight
          : Math.min(style.maxHeight, own.maxHeight ?? Infinity);
      return (
        layerShownAt(
          cameraSite.get(camera),
          globe,
          { ...own, maxHeight },
          'ground',
        ) > 0
      );
    },
    [cameraSite, globe],
  );

  return (
    <ContourLabels
      looks={looks}
      visible={visibility.visible ?? true}
      cellPixels={texelPixels}
      source={source}
      place={place}
      shownAt={shownAt}
      refresh={[globe.location, ground?.version, height, decode, absolute]}
    />
  );
};

/**
 * A value layer's tiles (`GeoTileLayer`) and its contour labels (`GeoValueContourLabels`), as
 * `GeoGridLayer` and `GeoPointHeatMap` draw them: the labels from what the layer draws, with
 * the tiles' decoding (`range`, `absolute`) and fade (`minWeight`).
 *
 * @internal
 */
export const GeoValueTileLayer = ({
  contours,
  range,
  absolute,
  minWeight,
  ...props
}: Omit<GeoTileLayerProps, 'onSelection'> & {
  contours: GeoValueContourLook;
  range: readonly [number, number];
  absolute: boolean;
  minWeight: number;
}) => {
  const [drawn, setDrawn] = useState<
    GeoValueContourLabelsProps['drawn'] | null
  >(null);
  const labelled = !!contours.labels;
  const placed = useLayerGlobe(props.frame);
  const worldRelief = useWorldRelief();
  const scenerySea = useScenerySea();
  const ground = props.drape
    ? (worldRelief?.heights ?? scenerySea?.reliefHeights ?? null)
    : null;
  const [low, high] = range;
  const decode = useMemo<[number, number]>(
    () => [low, high > low ? high - low : 1],
    [low, high],
  );
  const { visible, minHeight, maxHeight, fade } = props;
  const visibility = useMemo(
    () => ({ visible, minHeight, maxHeight, fade }),
    [visible, minHeight, maxHeight, fade],
  );
  return (
    <>
      <GeoTileLayer {...props} onSelection={labelled ? setDrawn : undefined} />
      {labelled && drawn && placed && (
        <GeoValueContourLabels
          drawn={drawn}
          globe={placed.globe}
          look={contours.labels!}
          decode={decode}
          absolute={absolute}
          minWeight={minWeight}
          ground={ground}
          height={props.height ?? 0}
          visibility={visibility}
          texelPixels={props.texelPixels ?? 2}
        />
      )}
    </>
  );
};
