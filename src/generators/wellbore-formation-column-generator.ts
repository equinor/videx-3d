import { transfer } from 'comlink';
import { BufferAttribute, BufferGeometry, Color } from 'three';
import {
  createTubeGeometry,
  getTrajectory,
  packBufferGeometry,
  PackedBufferGeometry,
  PositionLog,
  ReadonlyStore,
  TubeGeometryOptions,
} from '../sdk';

import { mergeBufferGeometries } from 'three-stdlib';
import {
  getWellboreFormations,
  mergeFormationIntervals,
} from '../sdk/data/helpers/formations-helpers';

/**
 * A coloured tube for each formation along a wellbore, for `WellboreFormationColumn`. Reads the
 * formations and `position-logs`.
 *
 * @group Generators
 */
export async function generateWellboreFormationColumnGeometries(
  this: ReadonlyStore,
  wellboreId: string,
  stratColumnId: string,
  segmentsPerMeter: number,
  fromMsl?: number,
  units?: string[],
  unitTypes?: string[],
  startRadius: number = 0.5,
  formationWidth: number = 2,
  caps: boolean = true,
  radialSegments: number = 16,
  simplificationThreshold: number = 0,
): Promise<PackedBufferGeometry | null> {
  const formationsData = await getWellboreFormations(
    wellboreId,
    stratColumnId,
    this,
  );

  if (!formationsData) return null;

  const surfaceIntervals = formationsData.filter(
    d =>
      (unitTypes === undefined || (d.type && unitTypes.includes(d.type))) &&
      (units === undefined || units.includes(d.name)),
  );

  if (!surfaceIntervals.length) return null;

  const mergedIntervals = mergeFormationIntervals(surfaceIntervals);

  const poslogMsl = await this.get<PositionLog>('position-logs', wellboreId);

  const trajectory = getTrajectory(wellboreId, poslogMsl);

  if (!trajectory) return null;

  const options: TubeGeometryOptions = {
    startCap: caps,
    endCap: caps,
    segmentsPerMeter,
    simplificationThreshold,
    radialSegments,
    computeRelativeLengths: true,
  };

  //const maxLevel = max(mergedIntervals, (d) => d.unit.level)!

  const geometries: BufferGeometry[] = [];

  mergedIntervals.forEach(interval => {
    if (fromMsl === undefined || interval.mdMslTo > fromMsl) {
      let top = interval.mdMslFrom;
      if (fromMsl !== undefined && fromMsl > top) {
        top = fromMsl;
      }
      const from = trajectory.getPositionAtDepth(top, true);
      const to = trajectory.getPositionAtDepth(interval.mdMslTo, true);
      if (from !== null && to !== null) {
        const radius = formationWidth + startRadius;
        const color = new Color(interval.color);

        const geometery = createTubeGeometry(trajectory.curve, {
          ...options,
          radius,
          from,
          to,
        });

        if (geometery?.attributes.position.count) {
          const colors = new Float32Array(
            geometery.attributes.position.count * 3,
          );

          for (let i = 0; i < geometery.attributes.position.count; i++) {
            color.toArray(colors, i * 3);
          }

          geometery.attributes.color = new BufferAttribute(colors, 3);
          geometries.push(geometery);
        }
      }
    }
  });

  if (!geometries.length) return null;

  const geometry = mergeBufferGeometries(geometries, false);

  if (!geometry) return null;

  const [packed, buffers] = packBufferGeometry(geometry);

  return transfer(packed, buffers);
}
