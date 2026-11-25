import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { HardwareSunUniforms } from "../../../materials/ue2/babylon/material";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { StaticMeshHardwareSunLight } from "./staticMeshHardwareLights";

export type StaticMeshHardwareSunInspection = HardwareSunUniforms & Pick<StaticMeshHardwareSunLight, "exportIndex" | "hour" | "dayPart" | "rotation">;

const unlitHardwareSun: HardwareSunUniforms = { direction: [0, 0, 0], diffuse: [0, 0, 0] };

export function hardwareSunUniforms(sun: RebuildFieldResult<StaticMeshHardwareSunLight>): HardwareSunUniforms {
  if (sun.status !== "resolved") return unlitHardwareSun;
  const { direction, diffuse } = sun.value.record;
  return { direction, diffuse: [diffuse[0], diffuse[1], diffuse[2]] };
}

export function hardwareSunInspection(sun: RebuildFieldResult<StaticMeshHardwareSunLight>): RebuildFieldResult<StaticMeshHardwareSunInspection> {
  if (sun.status !== "resolved") return sun;
  const { exportIndex, hour, dayPart, rotation } = sun.value;
  return resolvedResult({ exportIndex, hour, dayPart, rotation, ...hardwareSunUniforms(sun) });
}
