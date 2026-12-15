import { expose } from 'comlink';

import {
  dataTile,
  dataTileMeshes,
} from '../../../components/Scenery/scenery-defs';
import {
  geoTubeNodes,
  geoValuePoints,
  vectorCells,
} from '../../../components/Layers/layer-defs';
import {
  generateDataTile,
  generateDataTileMeshes,
  generateGeoTubeNodes,
  generateGeoValuePoints,
  generateVectorCells,
} from '../../../generators';
import { GeneratorRegistry } from '../../../sdk';

// The sky's generators on workers of their own, a pool of them (see `SceneryGenerators`): a
// relief's tiles stream while a column builds on the story's. The geographic layers' tiles
// and tubes beside them. None keeps state between calls, so any worker takes any call.

const registry = new GeneratorRegistry({ concurrentStoreCalls: 50 });

registry.add(vectorCells, generateVectorCells);
registry.add(geoValuePoints, generateGeoValuePoints);
registry.add(geoTubeNodes, generateGeoTubeNodes);
// The relief's data tiles (a `GeoRelief`'s, a map's own).
registry.add(dataTile, generateDataTile);
registry.add(dataTileMeshes, generateDataTileMeshes);

expose(registry);
