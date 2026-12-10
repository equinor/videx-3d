import { expose } from 'comlink';

import {
  dataTile,
  dataTileMeshes,
  sceneryReliefTile,
} from '../../../components/Scenery/scenery-defs';
import {
  geoTubeNodes,
  overlayTile,
} from '../../../components/Layers/layer-defs';
import {
  generateDataTile,
  generateDataTileMeshes,
  generateGeoTubeNodes,
  generateOverlayTile,
  generateSceneryReliefTile,
} from '../../../generators';
import { GeneratorRegistry } from '../../../sdk';

// The sky's generators on workers of their own, a pool of them (see `SceneryGenerators`): a
// relief's tiles stream while a column builds on the story's. The geographic layers' tiles
// and tubes beside them. None keeps state between calls, so any worker takes any call.

const registry = new GeneratorRegistry({ concurrentStoreCalls: 50 });

registry.add(sceneryReliefTile, generateSceneryReliefTile);
registry.add(overlayTile, generateOverlayTile);
registry.add(geoTubeNodes, generateGeoTubeNodes);
// The relief's data tiles (a `GeoRelief`'s).
registry.add(dataTile, generateDataTile);
registry.add(dataTileMeshes, generateDataTileMeshes);

expose(registry);
