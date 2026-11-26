import { rotateAngleAxis } from "../../shared/math/rotator";
import type { Vector3 } from "../../shared/math/vector3";
import { truncateToInt32 } from "../../shared/math/x87IntegerConversion";
import { DYNAMIC_LIGHT_CONSTANTS } from "./lightmapRebuild/dynamicLightEngineConstants";
import type { CelestialAngles } from "./nativeSunMoonDirection";

export interface CelestialTiltInput {
  readonly angles: CelestialAngles;
  readonly radius: number;
  readonly slopeDegrees: number;
  readonly slopeSignFlipped: boolean;
}

const { movableSunNegation, movableSunSlopeShift, movableSunSlopeDivisor, movableSunAngleMask } = DYNAMIC_LIGHT_CONSTANTS;
const slopeRotationAxis: Vector3 = { x: 1, y: 0, z: 0 };

function celestialOrbitVector({ theta, phi }: CelestialAngles, radius: number): Vector3 {
  const sineThetaTimesRadius = Math.sin(theta) * radius;
  return { x: Math.fround(Math.cos(phi) * sineThetaTimesRadius), y: Math.fround(Math.sin(phi) * sineThetaTimesRadius), z: Math.fround(Math.cos(theta) * radius) };
}

function slopeRotationUnits(slopeDegrees: number, slopeSignFlipped: boolean): number {
  const slope = slopeSignFlipped ? Math.fround(Math.fround(slopeDegrees) * movableSunNegation.value) : Math.fround(slopeDegrees);
  const shiftedDegrees = truncateToInt32(slope) << movableSunSlopeShift.value;
  return Math.trunc(shiftedDegrees / movableSunSlopeDivisor.value) & movableSunAngleMask.value;
}

export function celestialTiltedVector({ angles, radius, slopeDegrees, slopeSignFlipped }: CelestialTiltInput): Vector3 {
  return rotateAngleAxis(celestialOrbitVector(angles, Math.fround(radius)), slopeRotationUnits(slopeDegrees, slopeSignFlipped), slopeRotationAxis);
}
