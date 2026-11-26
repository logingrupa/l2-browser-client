import type { SunLensFlareSlot } from "../../environment/model/sunLensFlareElements";
import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";
import type { TileLightingZone } from "./lighting/tileLightingRecords";
import { hasExactKeys, isPlainRecord } from "./nativeManifestRecordGuards";
import { sharedSkySnapshotLabel } from "./nativeSharedSkySource";

export type SunLensFlareSlotReading =
  | { readonly status: "resolved"; readonly slots: readonly SunLensFlareSlot[] }
  | { readonly status: "unresolved"; readonly reasons: readonly string[] };

export interface SharedSkySunLensFlare {
  readonly slots: SunLensFlareSlotReading;
  readonly stagedTextures: ReadonlySet<string>;
}

export const SUN_LENS_FLARE_SLOT_COUNT = confirmedInterludeConstantRow("sun-lens-flare.slot-count", 12,
  "DB-33 sun-lens-flare-db33/db33.json 0b5ab93d (manifest c2b25f94) elements: Engine.ZoneInfo declares LensFlare[12] +0x418, LensFlareOffset[12] +0x448 and LensFlareScale[12] +0x478, and the lens pass 0x10657c00 walks slots 0 to 11 in order, skipping a null texture");

const sunLensFlareSlotFieldUnresolvedPrefix = "sun-lens-flare-slot-field-unresolved:";
const sunLensFlareTileSkyZoneUnresolvedReason = "sun-lens-flare-tile-sky-zone-unresolved";
const sunLensFlareTileTextureUnstagedPrefix = "sun-lens-flare-tile-texture-unstaged:";

const slotKeys = ["slot", "texture", "fields"];
const textureField = "LensFlare", offsetField = "LensFlareOffset", scaleField = "LensFlareScale";
const slotFields = [textureField, offsetField, scaleField];
const fieldRecordKeys = ["field", "value", "provenance", "declaringClass", "source"];
const stagedTextureKeys = ["object", "class", "source"];
const unresolvedProvenance = "unresolved";

function requireSlots(condition: boolean, label: string, message: string): asserts condition {
  if (!condition) throw new Error(`${label} sunLensFlareSlots: ${message}`);
}

interface SlotFieldRecord {
  readonly value: unknown;
  readonly unresolved: boolean;
}

function slotFieldRecord(fields: Record<string, unknown>, field: string, slot: number, label: string): SlotFieldRecord {
  const record = fields[field];
  requireSlots(hasExactKeys(record, fieldRecordKeys) && record.field === field, label, `slot ${slot} ${field} is not a field record.`);
  const unresolved = record.provenance === unresolvedProvenance;
  requireSlots(!unresolved || record.value === null, label, `slot ${slot} ${field} is unresolved with a value.`);
  return { value: record.value, unresolved };
}

function slotTextureName(value: unknown, texture: string | null, slot: number, label: string): void {
  const named = isPlainRecord(value) && typeof value.object === "string" && value.object ? value.object : null;
  requireSlots(named === texture && (value === null || named !== null), label, `slot ${slot} texture ${String(texture)} does not match its LensFlare reference.`);
}

function slotNumber(record: SlotFieldRecord, slot: number, field: string, label: string): number {
  requireSlots(typeof record.value === "number" && Number.isFinite(record.value), label, `slot ${slot} ${field} must be a number.`);
  return record.value;
}

export function parseSunLensFlareSlots(values: unknown, label: string): SunLensFlareSlotReading {
  const slotCount = SUN_LENS_FLARE_SLOT_COUNT.value;
  requireSlots(Array.isArray(values) && values.length === slotCount, label, `must list ${slotCount} slots.`);
  const slots: SunLensFlareSlot[] = [], reasons: string[] = [];
  values.forEach((value: unknown, slot) => {
    requireSlots(hasExactKeys(value, slotKeys) && value.slot === slot && (value.texture === null || (typeof value.texture === "string" && value.texture.length > 0))
      && hasExactKeys(value.fields, slotFields), label, `slot ${slot} must hold its index, texture and the three lens flare fields.`);
    const texture = value.texture as string | null, fields = value.fields;
    const records = slotFields.map(field => slotFieldRecord(fields, field, slot, label));
    const unresolvedFields = slotFields.filter((_, index) => records[index]!.unresolved);
    if (unresolvedFields.length > 0) {
      reasons.push(...unresolvedFields.map(field => `${sunLensFlareSlotFieldUnresolvedPrefix}${slot}:${field}`));
      return;
    }
    const [textureRecord, offsetRecord, scaleRecord] = records;
    slotTextureName(textureRecord!.value, texture, slot, label);
    slots.push({ slot, texture, offset: slotNumber(offsetRecord!, slot, offsetField, label), scale: slotNumber(scaleRecord!, slot, scaleField, label) });
  });
  return reasons.length > 0 ? { status: "unresolved", reasons } : { status: "resolved", slots };
}

export function parseSharedSkySunLensFlare(snapshot: unknown): SharedSkySunLensFlare {
  requireSlots(isPlainRecord(snapshot) && Array.isArray(snapshot.sunLensFlareTextures), sharedSkySnapshotLabel, "the sky snapshot must list sunLensFlareTextures.");
  const textures = snapshot.sunLensFlareTextures as unknown[];
  requireSlots(textures.every(value => hasExactKeys(value, stagedTextureKeys) && typeof value.object === "string" && value.object.length > 0), sharedSkySnapshotLabel,
    "each staged lens flare texture must name its object.");
  return { slots: parseSunLensFlareSlots(snapshot.sunLensFlareSlots, sharedSkySnapshotLabel),
    stagedTextures: new Set(textures.map(value => (value as { object: string }).object.toLowerCase())) };
}

export function tileSkyZoneSunLensFlareSlots(zones: readonly TileLightingZone[], stagedTextures: ReadonlySet<string>): SunLensFlareSlotReading {
  const slotted = zones.flatMap(zone => (zone.sunLensFlareSlots === null ? [] : [zone.sunLensFlareSlots]));
  if (slotted.length !== 1) return { status: "unresolved", reasons: [sunLensFlareTileSkyZoneUnresolvedReason] };
  const reading = slotted[0]!;
  if (reading.status === "unresolved") return reading;
  const unstaged = [...new Set(reading.slots.flatMap(({ texture }) => (texture === null || stagedTextures.has(texture.toLowerCase()) ? [] : [texture])))];
  return unstaged.length === 0 ? reading : { status: "unresolved", reasons: unstaged.map(texture => `${sunLensFlareTileTextureUnstagedPrefix}${texture}`) };
}
