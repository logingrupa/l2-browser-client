import { fixedFunctionVertexColour } from "./fixedFunctionVertexLighting";
import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { BgraBytes } from "./nativeColourBytes";
import type { NativePlane } from "./nativePlane";
import { TERRAIN_GROUP_LIGHTING_CONSTANTS } from "./terrainGroupLightingEngineConstants";

const byteMaximum = 255;
const { inheritedAmbient, whiteMaterialDiffuse } = TERRAIN_GROUP_LIGHTING_CONSTANTS;

export function terrainFixedFunctionDiffuse(colour0: BgraBytes, groupLightDiffuseSum: NativeVector3): NativePlane {
  const emissive: NativeVector3 = [colour0[2] / byteMaximum, colour0[1] / byteMaximum, colour0[0] / byteMaximum];
  const [red, green, blue] = fixedFunctionVertexColour(emissive, inheritedAmbient.value, groupLightDiffuseSum);
  return [red, green, blue, whiteMaterialDiffuse.value[3]];
}
