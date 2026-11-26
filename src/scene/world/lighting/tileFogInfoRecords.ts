import { FOG_RANGE_SLOT_COUNT } from "../../../materials/ue2/model/fog";
import type { FogColourBytes, FogInfoColourKey, FogRangeBounds, L2FogInfoRecord } from "../../../shared/fogInfoHourlyColours";
import { isJsonRecord, readLightingFields, requireLightingRecords, ueZeroFieldProvenance, unresolvedFieldProvenance, type LightingFields, type LightingFieldValue } from "./lightingFieldRecords";

export interface FogInfoTickFlags {
  readonly isStatic: boolean;
  readonly deleteMe: boolean;
  readonly needTick: boolean;
}

export interface DecodedFogInfo {
  readonly exportIndex: number;
  readonly levelActorSlot: number | null;
  readonly tickFlags: FogInfoTickFlags | null;
  readonly record: L2FogInfoRecord | null;
  readonly unresolvedReason: string | null;
}

const fogRangeFields = Array.from({ length: FOG_RANGE_SLOT_COUNT }, (_, slot) => `FogRange${slot + 1}`);
const tickFlagFields = { isStatic: "bStatic", deleteMe: "bDeleteMe", needTick: "L2NeedTick" } as const;
const requiredFogInfoFields = [...Object.values(tickFlagFields), "Location", "AffectRange", "TextureDistance", ...fogRangeFields, "Colors"];
const colourChannels = ["R", "G", "B"] as const;
const locationAxes = ["X", "Y", "Z"] as const;

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function readLevelActorSlot(value: Readonly<Record<string, unknown>>, label: string): number | null {
  requireLightingRecords(Object.hasOwn(value, "levelActorSlot"), `${label} has no levelActorSlot.`);
  const slot = value.levelActorSlot;
  requireLightingRecords(slot === null || (Number.isSafeInteger(slot) && (slot as number) >= 0), `${label} levelActorSlot must be null or a non-negative integer.`);
  return slot as number | null;
}

function readTickFlag(field: LightingFieldValue, label: string): boolean {
  if (field.provenance === ueZeroFieldProvenance && field.value === null) return false;
  requireLightingRecords(typeof field.value === "boolean", `${label} is not a boolean.`);
  return field.value;
}

function readTickFlags(fields: LightingFields, label: string): FogInfoTickFlags {
  return { isStatic: readTickFlag(fields.get(tickFlagFields.isStatic)!, `${label}.${tickFlagFields.isStatic}`),
    deleteMe: readTickFlag(fields.get(tickFlagFields.deleteMe)!, `${label}.${tickFlagFields.deleteMe}`),
    needTick: readTickFlag(fields.get(tickFlagFields.needTick)!, `${label}.${tickFlagFields.needTick}`) };
}

function readRange(field: LightingFieldValue, label: string): FogRangeBounds {
  if (field.provenance === ueZeroFieldProvenance && field.value === null) return { min: 0, max: 0 };
  const value = field.value;
  requireLightingRecords(isJsonRecord(value) && isFiniteNumber(value.Min) && isFiniteNumber(value.Max), `${label} is not a Min and Max range.`);
  return { min: value.Min, max: value.Max };
}

function readTextureDistance(field: LightingFieldValue, label: string): number {
  if (field.provenance === ueZeroFieldProvenance && field.value === null) return 0;
  requireLightingRecords(isFiniteNumber(field.value), `${label} is not a finite distance.`);
  return field.value;
}

function readLocation(field: LightingFieldValue, label: string): L2FogInfoRecord["sourceLocation"] {
  if (field.provenance === ueZeroFieldProvenance && field.value === null) return { x: 0, y: 0, z: 0 };
  const value = field.value;
  requireLightingRecords(isJsonRecord(value) && locationAxes.every(axis => isFiniteNumber(value[axis])), `${label} is not an X, Y, Z location.`);
  return { x: value.X as number, y: value.Y as number, z: value.Z as number };
}

function readColourBytes(value: unknown, label: string): FogColourBytes {
  requireLightingRecords(isJsonRecord(value), `${label} is not a Color.`);
  const bytes = colourChannels.map(channel => value[channel]);
  requireLightingRecords(bytes.every(channel => Number.isInteger(channel) && (channel as number) >= 0 && (channel as number) <= 255), `${label} channels must be bytes.`);
  return bytes as unknown as FogColourBytes;
}

function readColourList(value: unknown, label: string): FogColourBytes[] {
  requireLightingRecords(Array.isArray(value), `${label} is not a Color list.`);
  return (value as unknown[]).map((entry, position) => readColourBytes(entry, `${label}[${position}]`));
}

function readColourKey(value: unknown, label: string): FogInfoColourKey {
  requireLightingRecords(isJsonRecord(value) && isFiniteNumber(value.Time), `${label} needs a Time.`);
  return { time: value.Time, fogColourBytes: readColourBytes(value.FogColor, `${label}.FogColor`), skyColourBytes: readColourBytes(value.SkyColor, `${label}.SkyColor`),
    cloudColourBytes: readColourList(value.CloudColor, `${label}.CloudColor`), hazeRingColourBytes: readColourList(value.HazeRingColor, `${label}.HazeRingColor`) };
}

function readColours(field: LightingFieldValue, label: string): FogInfoColourKey[] {
  if (field.provenance === ueZeroFieldProvenance && field.value === null) return [];
  requireLightingRecords(Array.isArray(field.value), `${label} is not a colour list.`);
  return (field.value as unknown[]).map((entry, position) => readColourKey(entry, `${label}[${position}]`));
}

function readFogInfo(value: unknown, position: number): DecodedFogInfo {
  const label = `fogInfos[${position}]`;
  requireLightingRecords(isJsonRecord(value) && Number.isSafeInteger(value.exportIndex) && Array.isArray(value.fields), `${label} has no exportIndex and fields list.`);
  const exportIndex = value.exportIndex as number, levelActorSlot = readLevelActorSlot(value, label);
  const fields = readLightingFields(value.fields, `${label}.fields`);
  const unresolved = requiredFogInfoFields.find(name => fields.get(name) === undefined || fields.get(name)!.provenance === unresolvedFieldProvenance);
  if (unresolved !== undefined) return { exportIndex, levelActorSlot, tickFlags: null, record: null, unresolvedReason: `lighting-fog-info-unresolved:${exportIndex}:${unresolved}` };
  const tickFlags = readTickFlags(fields, label);
  const colours = readColours(fields.get("Colors")!, `${label}.Colors`);
  if (colours.some((colour, index) => index > 0 && colour.time <= colours[index - 1]!.time)) {
    return { exportIndex, levelActorSlot, tickFlags, record: null, unresolvedReason: `lighting-fog-info-colour-times-not-increasing:${exportIndex}` };
  }
  return { exportIndex, levelActorSlot, tickFlags, unresolvedReason: null, record: {
    exportIndex, sourceLocation: readLocation(fields.get("Location")!, `${label}.Location`), affectRange: readRange(fields.get("AffectRange")!, `${label}.AffectRange`),
    textureDistance: readTextureDistance(fields.get("TextureDistance")!, `${label}.TextureDistance`),
    fogRanges: fogRangeFields.map(name => readRange(fields.get(name)!, `${label}.${name}`)), colours } };
}

export function decodeFogInfos(values: readonly unknown[]): DecodedFogInfo[] {
  const fogInfos = values.map(readFogInfo);
  const slots = fogInfos.flatMap(fogInfo => fogInfo.levelActorSlot === null ? [] : [fogInfo.levelActorSlot]);
  requireLightingRecords(new Set(slots).size === slots.length, "two fogInfos share a levelActorSlot.");
  return fogInfos;
}
