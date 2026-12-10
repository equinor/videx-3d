import { expose } from 'comlink';

import {
  generatorStatsKey,
  stackRelease,
  stackSea,
  surfaceZone,
  wellboreOutline,
} from '../../../components/Zones/zone-defs';
import {
  surfaceGeometry,
  surfaceTextures,
} from '../../../components/Surfaces/surface-defs';
import {
  dataTile,
  dataTileMeshes,
  sceneryReliefTile,
} from '../../../components/Scenery/scenery-defs';
import {
  geoTubeNodes,
  overlayTile,
} from '../../../components/Layers/layer-defs';
import { basicTrajectory } from '../../../components/Wellbores/BasicTrajectory/basic-trajectory-defs';
import { casingAnnotations } from '../../../components/Wellbores/Casings/CasingAnnotations/casing-annotations-defs';
import { casings } from '../../../components/Wellbores/Casings/casings-defs';
import { completionTools } from '../../../components/Wellbores/CompletionTools/completion-tools-defs';
import { completionToolAnnotations } from '../../../components/Wellbores/CompletionTools/CompletionAnnotations/completion-annotations-defs';
import { depthMarkers } from '../../../components/Wellbores/DepthMarkers/depth-markers-defs';
import { formationMarkerSymbols } from '../../../components/Wellbores/FormationMarkers/formation-markers-defs';
import { perforationSymbols } from '../../../components/Wellbores/Perforations/perforations-defs';
import { perimeterGeometry } from '../../../components/Wellbores/Perimeter/perimeter-defs';
import { positionMarkers } from '../../../components/Wellbores/PositionMarkers/position-markers-defs';
import { shoeSymbols } from '../../../components/Wellbores/Shoes/shoes-defs';
import { trajectory } from '../../../components/Wellbores/Trajectory/trajectory-defs';
import { tubeTrajectory } from '../../../components/Wellbores/TubeTrajectory/tube-geometry-defs';
import { wellboreBounds } from '../../../components/Wellbores/WellboreBounds/wellbore-bounds-defs';
import { wellboreFormationColumn } from '../../../components/Wellbores/WellboreFormationColumn/wellbore-formation-column-defs';
import { wellboreLabel } from '../../../components/Wellbores/WellboreLabel/wellbore-label-defs';

import {
  calculateWellboreBounds,
  generateBasicTrajectory,
  generateCasingAnnotations,
  generateCasings,
  generateCompletionToolAnnotations,
  generateCompletionTools,
  generateDataTile,
  generateDataTileMeshes,
  generateDepthMarkers,
  generateFormationMarkers,
  generatePerforations,
  generatePerimeterGeometry,
  generatePositionMarkers,
  generateShoes,
  generateGeoTubeNodes,
  generateOverlayTile,
  generateSceneryReliefTile,
  generateStackSea,
  generateSurfaceZone,
  generateSurfaceGeometry,
  generateSurfaceTexturesData,
  generateTrajectory,
  generateTubeTrajectory,
  generateWellboreFormationColumnGeometries,
  generateWellboreLabel,
  generateWellboreOutline,
  generateWellboreSeismicSection,
  generatorStats,
  releaseStackResources,
} from '../../../generators';

import { wellboreSeismicSection } from '../../../components/Wellbores/WellboreSeismicSection/wellbore-seismic-section-defs';
import { GeneratorRegistry } from '../../../sdk';

const registry = new GeneratorRegistry({ concurrentStoreCalls: 50 });

registry.add(wellboreBounds, calculateWellboreBounds);
registry.add(basicTrajectory, generateBasicTrajectory);
registry.add(trajectory, generateTrajectory);
registry.add(tubeTrajectory, generateTubeTrajectory);
registry.add(completionTools, generateCompletionTools);
registry.add(casings, generateCasings);
registry.add(perimeterGeometry, generatePerimeterGeometry);
registry.add(casingAnnotations, generateCasingAnnotations);
registry.add(completionToolAnnotations, generateCompletionToolAnnotations);
registry.add(shoeSymbols, generateShoes);
registry.add(formationMarkerSymbols, generateFormationMarkers);
registry.add(depthMarkers, generateDepthMarkers);
registry.add(wellboreLabel, generateWellboreLabel);
registry.add(surfaceGeometry, generateSurfaceGeometry);
registry.add(surfaceTextures, generateSurfaceTexturesData);
registry.add(sceneryReliefTile, generateSceneryReliefTile);
registry.add(dataTile, generateDataTile);
registry.add(dataTileMeshes, generateDataTileMeshes);
registry.add(overlayTile, generateOverlayTile);
registry.add(geoTubeNodes, generateGeoTubeNodes);
registry.add(surfaceZone, generateSurfaceZone);
registry.add(wellboreOutline, generateWellboreOutline);
registry.add(stackSea, generateStackSea);
registry.add(stackRelease, releaseStackResources);
registry.add(generatorStatsKey, generatorStats);
registry.add(perforationSymbols, generatePerforations);
registry.add(positionMarkers, generatePositionMarkers);
registry.add(
  wellboreFormationColumn,
  generateWellboreFormationColumnGeometries,
);
registry.add(wellboreSeismicSection, generateWellboreSeismicSection);

expose(registry);
