import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { movableSunRotation } from "../../../environment/model/lightmapRebuild/movableSunRotation";
import { rotatorVector } from "../../../environment/model/lightmapRebuild/rotatorVector";
import type { RotatorUnits } from "../../../shared/math/rotator";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";

export type MovableSunEnvironment = Pick<RebuildLightEnvironment, "hour" | "dayPart" | "celestialPhiDegrees" | "slopeSunAngle" | "frozen">;

export interface MovableSunState {
  readonly rotation: RotatorUnits;
  readonly direction: NativeVector3;
}

export function movableSunState(environment: MovableSunEnvironment): MovableSunState {
  const rotation = movableSunRotation({ ...environment, frozen: environment.frozen.value });
  return { rotation, direction: rotatorVector(rotation) };
}
