import { vectorRotationUnits, type RotatorUnits } from "../../../shared/math/rotator";
import { float32Scaled } from "../../../shared/math/vector3";
import { celestialTiltedVector } from "../celestialTiltedVector";
import type { DayPart } from "../nativeEnvironmentManager";
import { moonAngles, sunAngles } from "../nativeSunMoonDirection";
import { DYNAMIC_LIGHT_CONSTANTS } from "./dynamicLightEngineConstants";

export interface MovableSunTickInput {
  readonly hour: number;
  readonly dayPart: DayPart;
  readonly celestialPhiDegrees: number;
  readonly slopeSunAngle: number;
  readonly frozen: boolean;
}

const nightDayPart: DayPart = 3;
const movableSunUnitRadius = 1;

export function movableSunRotation({ hour, dayPart, celestialPhiDegrees, slopeSunAngle, frozen }: MovableSunTickInput): RotatorUnits {
  const angles = dayPart === nightDayPart ? moonAngles(hour, celestialPhiDegrees) : sunAngles(hour, celestialPhiDegrees);
  const tilted = celestialTiltedVector({ angles, radius: movableSunUnitRadius, slopeDegrees: slopeSunAngle, slopeSignFlipped: frozen });
  return vectorRotationUnits(float32Scaled(tilted, DYNAMIC_LIGHT_CONSTANTS.movableSunNegation.value));
}
