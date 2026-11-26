import type { CameraZoneFogRecord } from "../../../materials/ue2/babylon/material";
import type { FogColourBytes } from "../../../shared/fogInfoHourlyColours";
import {
  isJsonRecord, readLightingFields, requireLightingRecords, unresolvedFieldProvenance, type LightingFieldValue, type LightingFields,
} from "./lightingFieldRecords";
import { decodeFogInfos, type DecodedFogInfo } from "./tileFogInfoRecords";
import { decodeTilePhysicsVolumes, type TilePhysicsVolumeRecords } from "./tilePhysicsVolumeRecords";
import { TileLightingDecodeError } from "./tileLightingDecodeError";
import { parseSunLensFlareSlots, type SunLensFlareSlotReading } from "../sunLensFlareSlots";

export type ZoneFogBlendTime =
  | { readonly status: "staged"; readonly seconds: number }
  | { readonly status: "unstaged"; readonly reason: string };

export type ZoneClearToFogColour =
  | { readonly status: "clears-to-fog-colour"; readonly rgbBytes: FogColourBytes }
  | { readonly status: "keeps-clear" }
  | { readonly status: "unresolved"; readonly reason: string };

export interface TileLightingZone {
  readonly zoneIndex: number;
  readonly fog: CameraZoneFogRecord | null;
  readonly distanceFogAlpha: number | null;
  readonly unresolvedReason: string | null;
  readonly distanceFogBlendTime: ZoneFogBlendTime;
  readonly clearToFogColour: ZoneClearToFogColour;
  readonly sunLensFlareSlots: SunLensFlareSlotReading | null;
}

export interface TileLightingRecords {
  readonly zones: readonly TileLightingZone[];
  readonly fogInfos: readonly DecodedFogInfo[];
  readonly physicsVolumes: TilePhysicsVolumeRecords;
}

export type TileLightingRecordsDocument = Readonly<Record<string, unknown>>;

const recordsKind = "native-tile-lighting-records";
const recordsSchemaVersion = 4;
const distanceFogEnableField = "bDistanceFog";
const distanceFogRangeFields = ["DistanceFogColor", "DistanceFogStart", "DistanceFogEnd"] as const;
const terrainZoneField = "bTerrainZone";
const blendTimeField = "DistanceFogBlendTime";
const clearToFogColourField = "bClearToFogColor";
const keepsClear: ZoneClearToFogColour = { status: "keeps-clear" };
const zoneFogBlendTimeUnstagedReason = "fog-zone-blend-time-unstaged";
const fogColourChannels = ["R", "G", "B", "A"] as const;
const sunLensFlareSlotsField = "sunLensFlareSlots";
const sunLensFlareTileSlotsUnstaged: SunLensFlareSlotReading = { status: "unresolved", reasons: ["sun-lens-flare-tile-slots-unstaged"] };

function readFogColourRgba(value: unknown, label: string): readonly [number, number, number, number] {
  requireLightingRecords(isJsonRecord(value), `${label} DistanceFogColor is not a colour struct.`);
  const channels = fogColourChannels.map(channel => value[channel]);
  requireLightingRecords(channels.every(channel => Number.isInteger(channel) && (channel as number) >= 0 && (channel as number) <= 255),
    `${label} DistanceFogColor channels must be bytes.`);
  return channels as unknown as readonly [number, number, number, number];
}

function readClearToFogColour(fields: LightingFields, distanceFog: boolean | null, unresolvedReason: (field: string) => string, label: string): ZoneClearToFogColour {
  const field = fields.get(clearToFogColourField);
  if (field === undefined || field.provenance === unresolvedFieldProvenance) return { status: "unresolved", reason: unresolvedReason(clearToFogColourField) };
  requireLightingRecords(typeof field.value === "boolean" || field.value === null, `${label} bClearToFogColor is not a boolean.`);
  if (field.value !== true || distanceFog === false) return keepsClear;
  if (distanceFog === null) return { status: "unresolved", reason: unresolvedReason(distanceFogEnableField) };
  const colour = fields.get("DistanceFogColor");
  if (colour === undefined || colour.provenance === unresolvedFieldProvenance) return { status: "unresolved", reason: unresolvedReason("DistanceFogColor") };
  const [red, green, blue] = readFogColourRgba(colour.value, label);
  return { status: "clears-to-fog-colour", rgbBytes: [red, green, blue] };
}

function readTerrainZone(field: LightingFieldValue | undefined, label: string): boolean | null {
  if (field === undefined || field.provenance === unresolvedFieldProvenance) return null;
  requireLightingRecords(typeof field.value === "boolean" || field.value === null, `${label} bTerrainZone is not a boolean.`);
  return field.value === true;
}

function readBlendTime(field: LightingFieldValue | undefined, unresolvedReason: string, label: string): ZoneFogBlendTime {
  if (field === undefined) return { status: "unstaged", reason: zoneFogBlendTimeUnstagedReason };
  if (field.provenance === unresolvedFieldProvenance) return { status: "unstaged", reason: unresolvedReason };
  const seconds = field.value === null ? 0 : field.value;
  requireLightingRecords(typeof seconds === "number" && Number.isFinite(seconds), `${label} DistanceFogBlendTime is not a number.`);
  return { status: "staged", seconds };
}

function readSunLensFlareSlots(zone: Readonly<Record<string, unknown>>, label: string): SunLensFlareSlotReading | null {
  if (Object.hasOwn(zone, sunLensFlareSlotsField)) return zone.sunLensFlareSlots === null ? null : parseSunLensFlareSlots(zone.sunLensFlareSlots, label);
  return zone.sky === true ? sunLensFlareTileSlotsUnstaged : null;
}

function readZone(value: unknown, position: number): TileLightingZone {
  const label = `zones[${position}]`;
  requireLightingRecords(isJsonRecord(value) && Number.isSafeInteger(value.zoneIndex) && Array.isArray(value.distanceFog), `${label} has no zoneIndex and distanceFog list.`);
  const zoneIndex = value.zoneIndex as number;
  const sunLensFlareSlots = readSunLensFlareSlots(value, label);
  const fields: LightingFields = readLightingFields(value.distanceFog, `${label}.distanceFog`);
  const isUnresolved = (field: string) => fields.get(field) === undefined || fields.get(field)!.provenance === unresolvedFieldProvenance;
  const unresolvedReason = (field: string) => `lighting-zone-fog-unresolved:${zoneIndex}:${field}`;
  const distanceFogBlendTime = readBlendTime(fields.get(blendTimeField), unresolvedReason(blendTimeField), label);
  const zoneOf = (fog: CameraZoneFogRecord | null, reason: string | null, distanceFogAlpha: number | null = null): TileLightingZone => ({ zoneIndex, fog,
    distanceFogAlpha, unresolvedReason: reason, distanceFogBlendTime,
    clearToFogColour: readClearToFogColour(fields, fog === null ? null : fog.distanceFog, unresolvedReason, label), sunLensFlareSlots });
  if (isUnresolved(distanceFogEnableField)) return zoneOf(null, unresolvedReason(distanceFogEnableField));
  const enabled = fields.get(distanceFogEnableField)!.value;
  requireLightingRecords(typeof enabled === "boolean" || enabled === null, `${label} bDistanceFog is not a boolean.`);
  const terrainZone = readTerrainZone(fields.get(terrainZoneField), label);
  if (enabled !== true) return zoneOf({ distanceFog: false, terrainZone, fog: null }, null);
  if (terrainZone !== false) return zoneOf({ distanceFog: true, terrainZone, fog: null }, null);
  const zoneWithoutRange = (reason: string) => zoneOf({ distanceFog: true, terrainZone, fog: null }, reason);
  const unresolvedRangeField = distanceFogRangeFields.find(isUnresolved);
  if (unresolvedRangeField !== undefined) return zoneWithoutRange(unresolvedReason(unresolvedRangeField));
  const start = fields.get("DistanceFogStart")!.value, end = fields.get("DistanceFogEnd")!.value;
  requireLightingRecords(typeof start === "number" && typeof end === "number" && Number.isFinite(start) && Number.isFinite(end), `${label} fog range is not two numbers.`);
  if (end <= start) return zoneWithoutRange(`lighting-zone-fog-range-not-increasing:${zoneIndex}:${start}:${end}`);
  const [red, green, blue, alpha] = readFogColourRgba(fields.get("DistanceFogColor")!.value, label);
  return zoneOf({ distanceFog: true, terrainZone, fog: { colourBytes: [red, green, blue], startSourceUnits: start, endSourceUnits: end } }, null, alpha);
}

export function readTileLightingRecordsDocument(bytes: Uint8Array): TileLightingRecordsDocument {
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new TileLightingDecodeError(`RECS.canonicalJson is not UTF-8 JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  requireLightingRecords(isJsonRecord(document) && document.kind === recordsKind && document.schemaVersion === recordsSchemaVersion,
    `RECS.canonicalJson must be ${recordsKind} schema ${recordsSchemaVersion}.`);
  return document;
}

export function decodeTileLightingRecords(document: TileLightingRecordsDocument): TileLightingRecords {
  requireLightingRecords(Array.isArray(document.zones) && Array.isArray(document.fogInfos) && Array.isArray(document.physicsVolumes) && Array.isArray(document.levelInfos),
    "the records need zones, fogInfos, physicsVolumes and levelInfos lists.");
  const zones = (document.zones as unknown[]).map(readZone);
  requireLightingRecords(new Set(zones.map(zone => zone.zoneIndex)).size === zones.length, "two zone records share a zoneIndex.");
  return { zones, fogInfos: decodeFogInfos(document.fogInfos),
    physicsVolumes: decodeTilePhysicsVolumes(document.physicsVolumes as unknown[], document.levelInfos as unknown[], document.spawnedDefaultPhysicsVolume) };
}
