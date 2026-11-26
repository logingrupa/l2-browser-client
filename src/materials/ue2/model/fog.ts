import type { FogFamily } from "./constants/blendFactorTypes";
import { FOG_CONSTANTS } from "./constants/fogConstants";
import type { FogColourBytes, FogRangeBounds, FogSourcePosition } from "../../../shared/fogInfoHourlyColours";

export type FogSourceName = "volume" | "local-fog-list" | "terrain-zone-environment" | "camera-zone";

export interface FogRangeRecord {
  readonly colourBytes: FogColourBytes;
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
}

export interface CameraZoneFogRecord {
  readonly distanceFog: boolean;
  readonly terrainZone: boolean | null;
  readonly fog: FogRangeRecord | null;
}

export interface FogState {
  readonly enabled: boolean;
  readonly source: FogSourceName | "none" | "zone-without-fog" | "unresolved";
  readonly colour: readonly [number, number, number];
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
}

export interface EnvironmentFogRanges {
  readonly startRanges: readonly number[];
  readonly endRanges: readonly number[];
}

export interface EnvironmentFogPresetRange {
  readonly slot: number;
  readonly startSourceUnits: number;
  readonly endSourceUnits: number;
}

export interface ClippingRangeSettings {
  readonly terrainClipRange: number;
  readonly keepMinFrameRate: boolean;
  readonly netLogin: boolean;
}

export const FOG_DISABLED: FogState = { enabled: false, source: "none", colour: [0, 0, 0], startSourceUnits: 0, endSourceUnits: 0 };
export const FOG_UNRESOLVED: FogState = { ...FOG_DISABLED, source: "unresolved" };
export const FOG_ZONE_WITHOUT_FOG: FogState = { ...FOG_DISABLED, source: "zone-without-fog" };
export const FOG_RANGE_SLOT_COUNT = 5;

const fogRangeSlotFloors = [5, 6, 7, 8] as const;
const keepMinFrameRateSlot = 0;

export function terrainClipRangeFogSlot(terrainClipRange: number): number {
  const slot = fogRangeSlotFloors.findIndex(floor => terrainClipRange < floor);
  return slot < 0 ? fogRangeSlotFloors.length : slot;
}

export function environmentFogPresetSlot(terrainClipRange: number, keepMinFrameRate: boolean): number {
  return keepMinFrameRate ? keepMinFrameRateSlot : terrainClipRangeFogSlot(terrainClipRange);
}

export function liveTerrainClipRange(settings: ClippingRangeSettings): number {
  return settings.netLogin && settings.keepMinFrameRate ? FOG_CONSTANTS.keepMinFrameRateTerrainClipRange.runtimeDefault : settings.terrainClipRange;
}

export function fogInfoRangeSlot(settings: ClippingRangeSettings): number {
  return terrainClipRangeFogSlot(liveTerrainClipRange(settings));
}

export function nativeFogInfoDistance(referencePosition: FogSourcePosition, fogInfoPosition: FogSourcePosition): number {
  const deltaX = Math.fround(Math.fround(fogInfoPosition.x) - Math.fround(referencePosition.x));
  const deltaY = Math.fround(Math.fround(fogInfoPosition.y) - Math.fround(referencePosition.y));
  const deltaZ = Math.fround(Math.fround(fogInfoPosition.z) - Math.fround(referencePosition.z));
  const squareX = Math.fround(deltaX * deltaX), squareY = Math.fround(deltaY * deltaY), squareZ = Math.fround(deltaZ * deltaZ);
  return Math.fround(Math.sqrt(squareX + squareY + squareZ));
}

export function fogInfoWeight(affectRange: FogRangeBounds, distance: number, colourCount: number): number {
  if (colourCount < 2 || affectRange.max <= distance) return 0;
  if (affectRange.min > distance) return 1;
  return Math.fround((affectRange.max - distance) / (affectRange.max - affectRange.min));
}

export function environmentFogPresetRange(ranges: EnvironmentFogRanges, slot: number): EnvironmentFogPresetRange {
  const unit = FOG_CONSTANTS.rangeUnit.runtimeDefault;
  return { slot, startSourceUnits: Math.fround(Math.fround(ranges.startRanges[slot]!) * unit), endSourceUnits: Math.fround(Math.fround(ranges.endRanges[slot]!) * unit) };
}

const blackFogColour = [0, 0, 0] as const;
const neutralGreyUnit = FOG_CONSTANTS.neutralGreyByte.runtimeDefault / 255;
const neutralGreyFogColour = [neutralGreyUnit, neutralGreyUnit, neutralGreyUnit] as const;

export function fogTargetColour(family: FogFamily, state: FogState): readonly [number, number, number] | null {
  if (!state.enabled) return null;
  switch (family) {
    case "fog-colour": return state.colour;
    case "black": return blackFogColour;
    case "neutral-grey": return neutralGreyFogColour;
    case "none": return null;
  }
}
