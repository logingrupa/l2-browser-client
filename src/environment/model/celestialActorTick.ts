import { vectorRotationUnits, type RotatorUnits } from "../../shared/math/rotator";
import { float32NormalizeVector, float32Scaled, float32Sum, type Vector3 } from "../../shared/math/vector3";
import { celestialTiltedVector } from "./celestialTiltedVector";
import { DYNAMIC_LIGHT_CONSTANTS } from "./lightmapRebuild/dynamicLightEngineConstants";
import type { EnvironmentTransitionGap } from "./nativeEnvironmentColours";
import { ENVIRONMENT_ENGINE_CONSTANTS } from "./nativeEnvironmentEngineConstants";
import type { DayPart } from "./nativeEnvironmentManager";
import { moonAngles, sunAngles } from "./nativeSunMoonDirection";
import type { TimeScaleSample } from "./sampleNativeTimeTables";

export type CelestialActorBody = "sun" | "moon";
export type CelestialScaleSample = TimeScaleSample | EnvironmentTransitionGap;
export type CelestialScaleReason = Extract<CelestialScaleSample, { readonly status: "unresolved" }>["reason"];
export type CelestialDrawScale = { readonly status: "resolved"; readonly value: number } | { readonly status: "unresolved"; readonly reason: CelestialScaleReason };

export interface CelestialActorTickInput {
  readonly body: CelestialActorBody;
  readonly managerHour: number;
  readonly dayPart: DayPart;
  readonly phiDegrees: number;
  readonly slopeDegrees: number;
  readonly slopeSignFlipped: boolean;
  readonly radius: number;
  readonly skyZoneLocation: Vector3;
  readonly scaleProperty: number;
  readonly scaleAtHour: (sampleHour: number) => CelestialScaleSample;
}

export interface CelestialActorTickResult {
  readonly actorLocation: Vector3;
  readonly rotation: RotatorUnits;
  readonly managerDirection: Vector3;
  readonly drawScale: CelestialDrawScale;
}

const nightDayPart: DayPart = 3;
const initialScaleLocal = 1;
const { sunFactor, sunNightSampleHour, moonDaySampleHour } = ENVIRONMENT_ENGINE_CONSTANTS.celestialDrawScale.value;
const negation = DYNAMIC_LIGHT_CONSTANTS.movableSunNegation.value;

function celestialScaleSampleHours(body: CelestialActorBody, managerHour: number, dayPart: DayPart): readonly number[] {
  const hour = Math.fround(managerHour);
  if (body === "sun") return dayPart === nightDayPart ? [hour, sunNightSampleHour] : [hour];
  return dayPart === nightDayPart ? [hour] : [hour, moonDaySampleHour];
}

function sampledScale({ body, managerHour, dayPart, scaleAtHour }: CelestialActorTickInput): CelestialDrawScale {
  return celestialScaleSampleHours(body, managerHour, dayPart).reduce<CelestialDrawScale>((local, sampleHour) => {
    const sample = scaleAtHour(sampleHour);
    if (sample.status === "unwritten") return local;
    if (sample.status === "unresolved") return sample;
    return { status: "resolved", value: sample.value };
  }, { status: "resolved", value: initialScaleLocal });
}

function tickDrawScale(input: CelestialActorTickInput): CelestialDrawScale {
  const sample = sampledScale(input);
  if (sample.status === "unresolved") return sample;
  const scaled = Math.fround(input.scaleProperty) * sample.value;
  return { status: "resolved", value: Math.fround(input.body === "sun" ? scaled * sunFactor : scaled) };
}

export function celestialActorTick(input: CelestialActorTickInput): CelestialActorTickResult {
  const angles = input.body === "sun" ? sunAngles(input.managerHour, input.phiDegrees) : moonAngles(input.managerHour, input.phiDegrees);
  const offset = celestialTiltedVector({ angles, radius: input.radius, slopeDegrees: input.slopeDegrees, slopeSignFlipped: input.slopeSignFlipped });
  return {
    actorLocation: float32Sum(input.skyZoneLocation, offset),
    rotation: vectorRotationUnits(float32Scaled(offset, negation)),
    managerDirection: float32Scaled(float32NormalizeVector(offset), negation),
    drawScale: tickDrawScale(input),
  };
}
