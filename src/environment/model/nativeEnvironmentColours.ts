import { ENVIRONMENT_ENGINE_CONSTANTS } from "./nativeEnvironmentEngineConstants";
import type { NativeEnvironmentBlend } from "./nativeEnvironmentManager";
import type { HsvLightSection, NativeEnvironmentTables, NativeTimeColourSection, ScaleSection, SkyLayerColourSection } from "./nativeEnvironmentTypeTables";
import { lerpPlanes, zeroPlane, type NativePlane } from "./nativePlane";
import { interpolateByteChannel, sampleTimeColour, sampleTimeHsv, sampleTimeScale, type NativeTimeScaleRow, type RgbBytes,
  type TimeScaleSample } from "./sampleNativeTimeTables";

export const environmentColourTransitionReason = "env-color-transition-unresolved";
export const groupedSkyTableReason = "grouped-sky-table-unresolved";

export type EnvironmentTransitionGap = { readonly status: "unresolved"; readonly reason: typeof environmentColourTransitionReason };
export type ResolvedEnvironmentValue<Value> = { readonly status: "resolved"; readonly value: Value };
export type EnvironmentResult<Value, Reason extends string = never> =
  | ResolvedEnvironmentValue<Value>
  | EnvironmentTransitionGap
  | { readonly status: "unresolved"; readonly reason: Reason };

const defaultEnvironmentType = 0;
const blackStart: RgbBytes = [0, 0, 0];
const transitionGap: EnvironmentTransitionGap = { status: "unresolved", reason: environmentColourTransitionReason };

type GetEnvColorScalarSection = typeof ENVIRONMENT_ENGINE_CONSTANTS.getEnvColorScalarSections.value[number];

function resolved<Value>(value: Value): ResolvedEnvironmentValue<Value> {
  return { status: "resolved", value };
}

function interpolateRgbBytes(from: RgbBytes, to: RgbBytes, weight: number): RgbBytes {
  return [interpolateByteChannel(from[0], to[0], weight), interpolateByteChannel(from[1], to[1], weight), interpolateByteChannel(from[2], to[2], weight)];
}

export function environmentTransitionColour(base: RgbBytes, target: RgbBytes, old: RgbBytes, blend: NativeEnvironmentBlend, hour: number): RgbBytes {
  if (blend.oldType === blend.targetType && blend.targetType === defaultEnvironmentType) return base;
  const weight = Math.fround(blend.weight);
  if (blend.oldType !== blend.targetType && Math.fround(hour) < Math.fround(blend.transitionPeak)) {
    return interpolateRgbBytes(interpolateRgbBytes(base, old, Math.fround(blend.oldWeight)), target, weight);
  }
  return interpolateRgbBytes(base, target, weight);
}

function sampleColour(tables: NativeEnvironmentTables, environmentType: number, section: NativeTimeColourSection, hour: number): RgbBytes | null {
  return sampleTimeColour(tables.get(environmentType)?.colour[section] ?? [], hour);
}

export function environmentColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: GetEnvColorScalarSection,
  hour: number): ResolvedEnvironmentValue<RgbBytes> {
  const sampleType = (environmentType: number) => sampleColour(tables, environmentType, section, hour) ?? blackStart;
  return resolved(environmentTransitionColour(sampleType(defaultEnvironmentType), sampleType(blend.targetType), sampleType(blend.oldType), blend, hour));
}

export const bspAmbientSubLightsUnportedReason = "bsp-ambient-sub-lights-unported";
export const actorAmbientSubLightBlendUnportedReason = "actor-ambient-sublight-blend-unported";
export const staticMeshAmbientSubLightBlendUnportedReason = "static-mesh-ambient-sublight-blend-unported";
export const terrainAmbientSubLightsUnportedReason = "terrain-ambient-sub-lights-unported";
export const skySubLightBlendUnportedReason = "sky-sublight-blend-unported";
export const environmentSubLightCountUnstagedReason = "environment-sub-light-count-unstaged";

type SubLightGapReason<Reason extends string> = Reason | typeof environmentSubLightCountUnstagedReason;
export type BspAmbientResult = EnvironmentResult<RgbBytes, SubLightGapReason<typeof bspAmbientSubLightsUnportedReason>>;
export type ActorAmbientResult = EnvironmentResult<RgbBytes, SubLightGapReason<typeof actorAmbientSubLightBlendUnportedReason>>;
export type StaticMeshAmbientResult = EnvironmentResult<RgbBytes, SubLightGapReason<typeof staticMeshAmbientSubLightBlendUnportedReason>>;
export type TerrainAmbientResult = EnvironmentResult<RgbBytes, SubLightGapReason<typeof terrainAmbientSubLightsUnportedReason>>;
export type SkyColourResult = EnvironmentResult<RgbBytes, SubLightGapReason<typeof skySubLightBlendUnportedReason> | typeof groupedSkyTableReason>;
export type SubLightCount = { readonly status: "staged"; readonly count: number } | { readonly status: "unstaged" };

function withoutSubLights<SubLightReason extends string, ColourReason extends string>(subLightCount: SubLightCount, subLightReason: SubLightReason,
  colour: () => EnvironmentResult<RgbBytes, ColourReason>): EnvironmentResult<RgbBytes, SubLightGapReason<SubLightReason> | ColourReason> {
  if (subLightCount.status === "unstaged") return { status: "unresolved", reason: environmentSubLightCountUnstagedReason };
  if (subLightCount.count > 0) return { status: "unresolved", reason: subLightReason };
  return colour();
}

export function bspAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, hour: number): BspAmbientResult {
  return withoutSubLights(subLightCount, bspAmbientSubLightsUnportedReason, () => environmentColour(tables, blend, "BSPAmbient", hour));
}

export function actorAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, hour: number): ActorAmbientResult {
  return withoutSubLights(subLightCount, actorAmbientSubLightBlendUnportedReason, () => environmentColour(tables, blend, "ActorAmbient", hour));
}

export function staticMeshAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount,
  hour: number): StaticMeshAmbientResult {
  return withoutSubLights(subLightCount, staticMeshAmbientSubLightBlendUnportedReason, () => environmentColour(tables, blend, "StaticMeshAmbient", hour));
}

export function terrainAmbientColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount,
  hour: number): TerrainAmbientResult {
  return withoutSubLights(subLightCount, terrainAmbientSubLightsUnportedReason, () => environmentColour(tables, blend, "TerrainAmbient", hour));
}

export function skyBoxColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, hour: number): SkyColourResult {
  return withoutSubLights(subLightCount, skySubLightBlendUnportedReason, () => environmentColour(tables, blend, "SkyBoxColor", hour));
}

function groupedSkyLayerColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: SkyLayerColourSection,
  hour: number): EnvironmentResult<RgbBytes, typeof groupedSkyTableReason> {
  const base = sampleColour(tables, defaultEnvironmentType, section, hour);
  const target = sampleColour(tables, blend.targetType, section, hour);
  const old = sampleColour(tables, blend.oldType, section, hour);
  if (base === null || target === null || old === null) return { status: "unresolved", reason: groupedSkyTableReason };
  return resolved(environmentTransitionColour(base, target, old, blend, hour));
}

export function skyLayerColour(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, subLightCount: SubLightCount, section: SkyLayerColourSection,
  hour: number): SkyColourResult {
  return withoutSubLights(subLightCount, skySubLightBlendUnportedReason, () => groupedSkyLayerColour(tables, blend, section, hour));
}

export function environmentLightPlane(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: HsvLightSection,
  hour: number): EnvironmentResult<NativePlane> {
  if (blend.oldType !== blend.targetType) return transitionGap;
  const samplePlane = (environmentType: number) => sampleTimeHsv(tables.get(environmentType)?.hsv[section] ?? [], hour) ?? zeroPlane;
  const defaultPlane = samplePlane(defaultEnvironmentType);
  if (blend.targetType === defaultEnvironmentType) return resolved(defaultPlane);
  return resolved(lerpPlanes(defaultPlane, samplePlane(blend.targetType), blend.weight));
}

export interface EnvironmentTransitionHours {
  readonly transitionStart: number;
  readonly transitionEnd: number;
}

const unwrittenTransitionScale = 0;

function scaleRows(tables: NativeEnvironmentTables, environmentType: number, section: ScaleSection): readonly NativeTimeScaleRow[] {
  return tables.get(environmentType)?.scale[section] ?? [];
}

function transitionScale(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, section: ScaleSection,
  { transitionStart, transitionEnd }: EnvironmentTransitionHours, hour: number): TimeScaleSample {
  const start = Math.fround(transitionStart), end = Math.fround(transitionEnd);
  const startSample = sampleTimeScale(scaleRows(tables, blend.oldType, section), start);
  const endSample = sampleTimeScale(scaleRows(tables, blend.targetType, section), end);
  if (startSample.status === "unresolved") return startSample;
  if (endSample.status === "unresolved") return endSample;
  const startScale = startSample.status === "sampled" ? startSample.value : unwrittenTransitionScale;
  const endScale = endSample.status === "sampled" ? endSample.value : unwrittenTransitionScale;
  const elapsedSpan = Math.fround(end - start);
  const span = end < start ? Math.fround(elapsedSpan + ENVIRONMENT_ENGINE_CONSTANTS.hoursPerDay.value) : elapsedSpan;
  return { status: "sampled", value: Math.fround((endScale - startScale) * ((Math.fround(hour) - start) / span) + startScale) };
}

export function environmentScale(tables: NativeEnvironmentTables, blend: NativeEnvironmentBlend, transitionHours: EnvironmentTransitionHours,
  section: ScaleSection, hour: number): TimeScaleSample {
  if (blend.oldType !== blend.targetType) return transitionScale(tables, blend, section, transitionHours, hour);
  return sampleTimeScale(scaleRows(tables, blend.targetType, section), hour);
}
