import { useMemo } from 'react';
import { type GeoPolygonStyle } from '../../components/Layers/GeoPolygons';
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

/** Filled by what each holds, `fillOpacity` through: a stable style while it holds. */
export const useDemoDiscoveryStyle = (fillOpacity: number) =>
  useMemo(
    () =>
      (feature: GeoFeature<DemoDiscovery>): GeoPolygonStyle => ({
        fill: DEMO_HC_COLORS[feature.properties.hcType] ?? '#999999',
        fillOpacity,
      }),
    [fillOpacity],
  );
