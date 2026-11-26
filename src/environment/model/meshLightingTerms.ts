import { HOURLY_LIGHTING_CONSTANTS } from "./hourlyLightingEngineConstants";
import { fColorFromPlane, type BgraBytes, type RgbaBytes } from "./nativeColourBytes";
import type { NativePlane } from "./nativePlane";
import type { RgbBytes } from "./sampleNativeTimeTables";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "./skinnedActorLightingConstants";
import { lowByte, truncateToInt32 } from "../../shared/math/x87IntegerConversion";

export type AmbientLight<Reason extends string> =
  | { readonly status: "resolved"; readonly value: RgbaBytes }
  | { readonly status: "unresolved"; readonly reason: Reason };

type RenderDataAmbient =
  | { readonly status: "resolved"; readonly value: BgraBytes }
  | { readonly status: "unresolved"; readonly reason: typeof renderDataGlowPulseTimeUnresolvedReason };

export interface StaticMeshAmbientInputs {
  readonly hourlyAmbient: RgbBytes;
  readonly selectedLevelOfDetail: number;
  readonly hasStaticMeshInstance: boolean;
  readonly staticSunPlane: NativePlane;
}

const { staticMeshSunTermScale, staticMeshSunTermLevelOfDetail } = HOURLY_LIGHTING_CONSTANTS;
const { actorAmbientShift, glowByteScale, glowPulseAmplitude, glowPulseFrequency, glowPulseOffset, glowPulseSelector } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const opaqueAlpha = 255;
const byteMaximum = 255;
const f32 = Math.fround;

export const renderDataGlowPulseTimeUnresolvedReason = "render-data-glow-pulse-time-unresolved";

function halvedAmbient(ambient: RgbBytes): RgbaBytes {
  return [ambient[0] >> 1, ambient[1] >> 1, ambient[2] >> 1, opaqueAlpha];
}

function sunTermChannel(halvedChannel: number, sunChannel: number): number {
  return Math.min(byteMaximum, lowByte(truncateToInt32(sunChannel * staticMeshSunTermScale.value)) + halvedChannel);
}

export function staticMeshAmbientLight(inputs: StaticMeshAmbientInputs): RgbaBytes {
  const halved = halvedAmbient(inputs.hourlyAmbient);
  if (inputs.hasStaticMeshInstance || inputs.selectedLevelOfDetail !== staticMeshSunTermLevelOfDetail.value) return halved;
  const plane = inputs.staticSunPlane;
  return [sunTermChannel(halved[0], plane[0]), sunTermChannel(halved[1], plane[1]), sunTermChannel(halved[2], plane[2]), opaqueAlpha];
}

function ambientGlowTerm(ambientGlow: number, levelSeconds: number | null): number | null {
  if (ambientGlow !== glowPulseSelector.value) return f32(ambientGlow / glowByteScale.value);
  if (levelSeconds === null) return null;
  return f32(glowPulseOffset.value + glowPulseAmplitude.value * Math.sin(f32(levelSeconds) * glowPulseFrequency.value));
}

export function renderDataAmbient(touchedZoneAmbientVectors: readonly NativePlane[], ambientGlow: number, levelSeconds: number | null): RenderDataAmbient {
  const glow = ambientGlowTerm(ambientGlow, levelSeconds);
  if (glow === null) return { status: "unresolved", reason: renderDataGlowPulseTimeUnresolvedReason };
  const maximum = [0, 0, 0];
  for (const vector of touchedZoneAmbientVectors) for (let channel = 0; channel < maximum.length; channel += 1) maximum[channel] = Math.max(maximum[channel]!, vector[channel]!);
  return { status: "resolved", value: fColorFromPlane([f32(maximum[0]! + glow), f32(maximum[1]! + glow), f32(maximum[2]! + glow), 0]) };
}

export function staticMeshRenderDataAmbientLight(cachedAmbient: BgraBytes): RgbaBytes {
  return halvedAmbient([cachedAmbient[2], cachedAmbient[1], cachedAmbient[0]]);
}

export function actorAmbientLight(hourlyAmbient: RgbBytes): RgbaBytes {
  const shift = actorAmbientShift.value;
  return [hourlyAmbient[0] >> shift, hourlyAmbient[1] >> shift, hourlyAmbient[2] >> shift, opaqueAlpha];
}
