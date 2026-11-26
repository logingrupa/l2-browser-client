import type { DayPart } from "../../environment/model/nativeEnvironmentManager";
import {
  sunLensFlarePass, sunLensFlareTraceUnresolvedReason, type ScreenPoint, type SunLensFlareCanvas, type SunLensFlareElement, type SunLensFlareVerdict,
} from "../../environment/model/sunLensFlareElements";
import type { Vector3 } from "../../shared/math/vector3";
import { boxCheckFlags, frustumFlagIntersects, type NativeSceneMatrices } from "./bspVisibility/core/nativeViewFrustum";
import type { SkyLevelPoseScene } from "./bspVisibility/core/skyLevelVisibilityFrame";
import type { SunLensFlareSlotReading } from "./sunLensFlareSlots";

export type SunLensFlarePassName = "sky" | "root";

export interface SunLensFlarePassInspection {
  readonly pass: SunLensFlarePassName;
  readonly verdict: SunLensFlareVerdict | "slots-unresolved";
  readonly canvasPoint: ScreenPoint | null;
  readonly elements: readonly SunLensFlareElement[];
  readonly reasons: readonly string[];
}

export interface SunLensFlareInspectionInput {
  readonly dayPart: DayPart;
  readonly sunLocation: Vector3;
  readonly sunInAdmittedLeaf: boolean;
  readonly skyScene: SkyLevelPoseScene;
  readonly canvas: SunLensFlareCanvas;
  readonly skySlots: SunLensFlareSlotReading;
  readonly rootSlots: SunLensFlareSlotReading;
}

export const sunLensFlareExclusionVolumesUnportedReason = "sun-lens-flare-exclusion-volumes-unported";
export const sunLensFlareTraceUnresolvedCauses = ["sun-lens-flare-trace-actor-filter-unported", "sun-lens-flare-trace-distance-unresolved",
  "sun-lens-flare-trace-start-unresolved"] as const;
export const sunLensFlareRootZoneBasis = "reading: the one slotted sky zone of the viewport tile stands for the first non-null SkyZone link (+0x3bc) of the root model, "
  + "DB-33 zone gate 0x10657c74";
const noWaterReflectionPass = false;
const matrixSize = 4;

export function projectScenePoint(matrices: NativeSceneMatrices, { x, y, z }: Vector3): Vector3 {
  const worldToScreen = matrices.worldToScreen;
  const clipCoordinate = (column: number) => Math.fround(x * worldToScreen[column]! + y * worldToScreen[matrixSize + column]! + z * worldToScreen[2 * matrixSize + column]!
    + worldToScreen[3 * matrixSize + column]!);
  const homogeneousW = clipCoordinate(3);
  return { x: Math.fround(clipCoordinate(0) / homogeneousW), y: Math.fround(clipCoordinate(1) / homogeneousW), z: Math.fround(clipCoordinate(2) / homogeneousW) };
}

function sunInsideInclusionVolume(skyScene: SkyLevelPoseScene, { x, y, z }: Vector3): boolean {
  return (boxCheckFlags(skyScene.frustum, [x, y, z, x, y, z]) & frustumFlagIntersects) !== 0;
}

function passInspection(pass: SunLensFlarePassName, input: SunLensFlareInspectionInput, slots: SunLensFlareSlotReading, projectedSun: Vector3,
  insideInclusionVolume: boolean): SunLensFlarePassInspection {
  if (slots.status === "unresolved") return { pass, verdict: "slots-unresolved", canvasPoint: null, elements: [], reasons: [...slots.reasons] };
  const result = sunLensFlarePass({ pass, dayPart: input.dayPart, sunInAdmittedLeaf: input.sunInAdmittedLeaf, sunInsideInclusionVolume: insideInclusionVolume,
    waterReflectionBetween: noWaterReflectionPass, skyZoneSlots: slots.slots, traceImpact: null, projectedSun, canvas: input.canvas });
  const traceCauses = result.reasons.includes(sunLensFlareTraceUnresolvedReason) ? sunLensFlareTraceUnresolvedCauses : [];
  return { pass, ...result, reasons: [...result.reasons, ...traceCauses, sunLensFlareExclusionVolumesUnportedReason] };
}

export function inspectSunLensFlarePasses(input: SunLensFlareInspectionInput): readonly SunLensFlarePassInspection[] {
  const projectedSun = projectScenePoint(input.skyScene.matrices, input.sunLocation);
  const insideInclusionVolume = sunInsideInclusionVolume(input.skyScene, input.sunLocation);
  return [passInspection("sky", input, input.skySlots, projectedSun, insideInclusionVolume),
    passInspection("root", input, input.rootSlots, projectedSun, insideInclusionVolume)];
}
