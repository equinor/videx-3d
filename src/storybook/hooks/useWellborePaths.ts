import { useEffect, useState } from 'react';
import { useData } from '../../hooks/useData';
import type { PositionLog } from '../../sdk/data/types/PositionLog';
import type { WellboreHeader } from '../../sdk/data/types/WellboreHeader';
import type { CoordinatesTransformFunction } from '../../sdk/geometries/planar-geometry';
import type { Vec2 } from '../../sdk/types/common';
import { demoCrs } from '../data/demo-crs';

export type WellborePathsOptions = {
  /** restrict to these wellbores; default is every wellbore with a position log */
  wellboreIds?: string[];
  /** remap scene XZ to the frame the caller works in */
  transform?: CoordinatesTransformFunction;
};

const NO_PATHS: Vec2[][] = [];

/**
 * The demo field's trajectories seen from above, a polyline of scene XZ each — storybook only.
 * None until the position logs have loaded.
 */
export const useWellborePaths = ({
  wellboreIds,
  transform,
}: WellborePathsOptions = {}): Vec2[][] => {
  const store = useData();
  const [paths, setPaths] = useState(NO_PATHS);

  useEffect(() => {
    let cancelled = false;
    if (!store) return;

    const build = async () => {
      const headers =
        (await store.all<WellboreHeader>('wellbore-headers')) || [];
      const selected = wellboreIds
        ? headers.filter(h => wellboreIds.includes(h.id))
        : headers;

      const logs = await Promise.all(
        selected.map(async header => {
          const log = await store.get<PositionLog>('position-logs', header.id);
          if (!log || log.length < 8) return null;
          const points: Vec2[] = [];
          for (let i = 0; i + 3 < log.length; i += 4) {
            const p = demoCrs.utmToWorld(
              header.easting + log[i],
              header.northing + log[i + 2],
              0,
            );
            const xz: Vec2 = [p.x, p.z];
            points.push(transform ? transform(xz) : xz);
          }
          return points;
        }),
      );

      return logs.filter((p): p is Vec2[] => p !== null);
    };

    build().then(result => {
      if (!cancelled) setPaths(result);
    });

    return () => {
      cancelled = true;
    };
  }, [store, wellboreIds, transform]);

  return paths;
};
