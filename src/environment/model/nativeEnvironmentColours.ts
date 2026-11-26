import type { NativeEnvironmentBlend } from "./nativeEnvironmentManager";
import type { BlackStartColourSection, HsvLightSection, NativeEnvironmentTables, NativeTimeColourSection, ScaleSection, SkyLayerColourSection } from "./nativeEnvironmentTypeTables";
import { lerpPlanes, zeroPlane, type NativePlane } from "./nativePlane";
import { interpolateByteChannel, sampleTimeColour, sampleTimeHsv, sampleTimeScale, type RgbBytes, type TimeScaleSample } from "./sampleNativeTimeTables";

export const environmentColourTransitionReason = "env-color-transition-unresolved";
export const environmentTransitionFieldWritersReason = "env-transition-field-writers-untraced";

export type EnvironmentTransitionGap = {
  readonly status: "unresolved";
  readonly reason: typeof environmentColourTransitionReason | typeof environmentTransitionFieldWritersReason;
};
export type EnvironmentResult<Value, Reason extends string = never> =
  | { readonly status: "resolved"; readonly value: Value }
  | EnvironmentTransitionGap
  | { readonly status: "unresolved"; readonly reason: Reason };

const defaultEnvironmentType = 0;
const blackStart: RgbBytes = [0, 0, 0];
const transitionGap: EnvironmentTransitionGap = { status: "unresolved", reason: environmentColourTransitionReason };
const getEnvColorTracedSection: BlackStartColourSection = "BSPAmbient";

function resolved<Value>(value: Value): { readonly status: "resolved"; readonly value: Value } {
  return { status: "resolved", value };
}

function settledEnvironmentValue<Value>(blend: NativeEnvironmentBlend, sampleType: (environmentType: number) => Value,
  mix: (defaultValue: Value, targetValue: Value, weight: number) => Value): EnvironmentResult<Value> {
  if (blend.oldType !== blend.targetType) return transitionGap;
  const defaultValue = sampleType(defaultEnvironmentType);
  if (blend.targetType === defaultEnvironmentType) return resolved(defaultValue);
  return resolved(mix(defaultValue, sampleType(blend.targetType), blend.weight));
}

function mixBytes(defaultColour: RgbBytes, targetColour: RgbBytes, weight: number): RgbBytes {
  return [interpolateByteChannel(defaultColour[0], targetColour[0], weight), interpolateByteChannel(defaultColour[1], targetColour[1], weight),
    interpolateByteChannel(defaultColour[2], targetColour[2], weight)];
}

function sampleColour(tables: NativeEnvironmentTables, environmentType: number, section: NativeTimeColourSection, hour: number): RgbBytes | null {
  return sampleTimeColour(tables.get(environmentType)?.colour[section] ?? [], hour);
}

function getEnvColor(blend: NativeEnvironmentBlend, sampleType: (environmentType: number) => RgbBytes, hour: number): EnvironmentResult<RgbBytes> {
  if (blend.oldType === blend.targetType) return settledEnvironmentValue(blend, sampleType, mixBytes);
  const fields = blend.transitionFields;
  if (fields.status === "untraced") return { status: "unresolved", reason: environmentTransitionFieldWritersReason };
  const defaultColour = sampleType(defaultEnvironmentType);
  const start = hour < Math.fround(fields.oldTypeEndHour) ? mixBytes(defaultColour, sampleType(blend.oldType), Math.fround(fields.oldTypeWeight)) : defaultColour;
  return resolved(mixBytes(start, sampleType(blend.targetType), Math.fround(fields.targetTypeWeight)));
}

export function environmentColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: BlackStartColourSection,
  hour: number): EnvironmentResult<RgbBytes> {
  const sampleType = (environmentType: number) => sampleColour(tables, environmentType, section, hour) ?? blackStart;
  return section === getEnvColorTracedSection ? getEnvColor(blend, sampleType, hour) : settledEnvironmentValue(blend, sampleType, mixBytes);
}

export const bspAmbientSubLightsUnportedReason = "bsp-ambient-sub-lights-unported";
export const actorAmbientSubLightBlendUnportedReason = "actor-ambient-sublight-blend-unported";
export const environmentSubLightCountUnstagedReason = "environment-sub-light-count-unstaged";

export type BspAmbientGapReason = typeof bspAmbientSubLightsUnportedReason | typeof environmentSubLightCountUnstagedReason;
export type BspAmbientResult = EnvironmentResult<RgbBytes, BspAmbientGapReason>;
export type ActorAmbientGapReason = typeof actorAmbientSubLightBlendUnportedReason | typeof environmentSubLightCountUnstagedReason;
export type ActorAmbientResult = EnvironmentResult<RgbBytes, ActorAmbientGapReason>;
export type SubLightCount = { readonly status: "staged"; readonly count: number } | { readonly status: "unstaged" };

function withoutSubLights<Reason extends string>(subLightCount: SubLightCount, subLightReason: Reason, colour: () => EnvironmentResult<RgbBytes>):
  EnvironmentResult<RgbBytes, Reason | typeof environmentSubLightCountUnstagedReason> {
  if (subLightCount.status === "unstaged") return { status: "unresolved", reason: environmentSubLightCountUnstagedReason };
  if (subLightCount.count > 0) return { status: "unresolved", reason: subLightReason };
  return colour();
}

export function bspAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, hour: number): BspAmbientResult {
  return withoutSubLights(subLightCount, bspAmbientSubLightsUnportedReason, () => environmentColour(tables, blend, getEnvColorTracedSection, hour));
}

export function actorAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, hour: number): ActorAmbientResult {
  return withoutSubLights(subLightCount, actorAmbientSubLightBlendUnportedReason, () => environmentColour(tables, blend, "ActorAmbient", hour));
}

export function skyLayerColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: SkyLayerColourSection,
  hour: number): EnvironmentResult<RgbBytes, "sky-layer-start-colour-unresolved"> {
  const result = settledEnvironmentValue(blend, environmentType => sampleColour(tables, environmentType, section, hour),
    (defaultColour, targetColour, weight) => defaultColour === null || targetColour === null ? null : mixBytes(defaultColour, targetColour, weight));
  if (result.status === "unresolved") return result;
  return result.value === null ? { status: "unresolved", reason: "sky-layer-start-colour-unresolved" } : resolved(result.value);
}

export function environmentLightPlane(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: HsvLightSection,
  hour: number): EnvironmentResult<NativePlane> {
  return settledEnvironmentValue(blend, environmentType => sampleTimeHsv(tables.get(environmentType)?.hsv[section] ?? [], hour) ?? zeroPlane, lerpPlanes);
}

export function environmentScale(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: ScaleSection,
  hour: number): TimeScaleSample | EnvironmentTransitionGap {
  if (blend.oldType !== blend.targetType) return transitionGap;
  return sampleTimeScale(tables.get(blend.targetType)?.scale[section] ?? [], hour);
}
