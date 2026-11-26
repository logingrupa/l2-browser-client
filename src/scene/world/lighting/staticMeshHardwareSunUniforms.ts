import { fillDirect3dDirectionalLightRecord, halfColourType, type Direct3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../../environment/model/hardwareLightingEngineConstants";
import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { HardwareSunUniforms } from "../../../materials/ue2/babylon/material";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";
import { movableSunHardwareSource, type MovableSunHardwareSource, type WorldHardwareLight } from "./worldHardwareLights";

export interface StaticMeshHardwareSunLight extends Pick<MovableSunHardwareSource, "exportIndex" | "hour" | "dayPart" | "rotation"> {
  readonly record: Direct3dLightRecord;
}

export type StaticMeshHardwareSunInspection = HardwareSunUniforms & Pick<StaticMeshHardwareSunLight, "exportIndex" | "hour" | "dayPart" | "rotation">;

const unlitHardwareSun: HardwareSunUniforms = { direction: [0, 0, 0], diffuse: [0, 0, 0] };
const { capturedOverbrightLighting } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;

export function staticMeshHardwareSunLight(movableSuns: readonly RebuildFieldResult<WorldHardwareLight>[], levelBrightness: number,
  environment: RebuildLightEnvironment): RebuildFieldResult<StaticMeshHardwareSunLight> {
  const source = movableSunHardwareSource(movableSuns, levelBrightness, environment);
  if (source.status !== "resolved") return source;
  const { exportIndex, hour, dayPart, rotation, direction, colour } = source.value;
  return resolvedResult({ exportIndex, hour, dayPart, rotation,
    record: fillDirect3dDirectionalLightRecord({ direction, colour }, halfColourType, capturedOverbrightLighting.value) });
}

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
