import type { NativePlane } from "../../src/environment/model/nativePlane";
import type { TerrainSectorWorldBox } from "../../src/environment/model/terrainSectorGroupLights";
import type { RebuildFieldResult } from "../../src/scene/world/lighting/rebuildFieldReaders";
import {
  bindTerrainSectorGroups, type TerrainGroupCandidate, type TerrainGroupLight, type TerrainSectorGroup,
} from "../../src/scene/world/lighting/terrainSectorGroupLights";

export function refreshedTerrainSectorGroup(candidates: readonly TerrainGroupCandidate[], worldBox: TerrainSectorWorldBox,
  colourOf: (light: TerrainGroupLight) => RebuildFieldResult<NativePlane>): RebuildFieldResult<TerrainSectorGroup> {
  const binding = bindTerrainSectorGroups(candidates, [worldBox]);
  binding.refresh(colourOf);
  return binding.groups[0]!;
}
