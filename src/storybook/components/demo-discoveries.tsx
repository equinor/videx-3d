import { useMemo } from 'react';
import type {
  GeoFillPattern,
  GeoPolygonStyle,
} from '../../components/Layers/GeoPolygons';
import type { GeoFeature } from '../../sdk/layers/geo-features';
import { useDemoCollection } from './demo-pipelines';

// The demo's discoveries on the Norwegian continental shelf about the demo field at Volve (npm
// run generate-overlays; Sodir, NLOD 2.0), and how the stories draw them.

/** A demo discovery's properties. */
export type DemoDiscovery = {
  name: string;
  status: string;
  hcType: 'OIL' | 'GAS' | 'OIL/GAS' | 'GAS/CONDENSATE';
  year: number;
  field: string | null;
  url: string;
};

/** A discovery's colour by what it holds. */
export const DEMO_HC_COLORS: Record<DemoDiscovery['hcType'], string> = {
  OIL: '#2fbf4a',
  GAS: '#e5383b',
  'OIL/GAS': '#f59f00',
  'GAS/CONDENSATE': '#c44dff',
};

/** The demo discoveries, once loaded. */
export const useDemoDiscoveries = () =>
  useDemoCollection<DemoDiscovery>('/data/overlays/discoveries.json');

/** A demo pattern: one for all, by each discovery's status, or none. */
export type DemoDiscoveryPattern = GeoFillPattern | 'none' | 'by status';

// By status: producing plain, on its way hatched, shut down crosshatched, the rest dotted.
const PATTERN_BY_STATUS: Record<string, GeoFillPattern | undefined> = {
  Producing: undefined,
  'Approved for production': 'hatch',
  'Production likely but unclarified': 'hatch',
  'Production in clarification phase': 'hatch',
  'Shut down': 'crosshatch',
};

/** The pattern's look ({@link useDemoDiscoveryStyle}). */
export type DemoPatternLook = Pick<
  GeoPolygonStyle,
  'patternAngle' | 'patternSpacing' | 'patternWidth' | 'patternOpacity'
>;

/**
 * Filled by what each holds, `fillOpacity` through, with `pattern` over it in the outline's
 * colour: a stable style while they hold.
 */
export const useDemoDiscoveryStyle = (
  fillOpacity: number,
  pattern: DemoDiscoveryPattern = 'none',
  look: DemoPatternLook = {},
) => {
  const { patternAngle, patternSpacing, patternWidth, patternOpacity } = look;
  return useMemo(
    () =>
      (feature: GeoFeature<DemoDiscovery>): GeoPolygonStyle => ({
        fill: DEMO_HC_COLORS[feature.properties.hcType] ?? '#999999',
        fillOpacity,
        pattern:
          pattern === 'by status'
            ? feature.properties.status in PATTERN_BY_STATUS
              ? PATTERN_BY_STATUS[feature.properties.status]
              : 'dots'
            : pattern === 'none'
              ? undefined
              : pattern,
        patternAngle,
        patternSpacing,
        patternWidth,
        patternOpacity,
      }),
    [
      fillOpacity,
      pattern,
      patternAngle,
      patternSpacing,
      patternWidth,
      patternOpacity,
    ],
  );
};
