import type { NativeAnimationFamilyClips } from "../../../src/assets/native/nativeAnimationFamilyClips";
import type { NativeNpcAnimationFamilies } from "../../../src/assets/native/nativeNpcAnimationFamilies";
import { animationFamilyKeyAbsentReason } from "../../../src/assets/native/npcAnimationFamilyGapNames";
import { parseNativeNpcAnimationFamilyClips } from "../../../src/assets/native/nativeNpcAnimationFamilyClips";
import { parseNativeAnimationRates, servedAnimationRateArrayNames, type NativeAnimationRates } from "../../../src/assets/native/nativeProfileAnimationRates";
import { foldAsciiCase } from "../../../src/shared/foldAsciiCase";
import { servedMFighterWeaponTypes } from "./nativeAnimationFamiliesFixture";

export const noneSlotName = "None";
export const missingClipSlot = null;

export type SyntheticNpcFamilySlots = Readonly<Record<string, readonly (string | typeof missingClipSlot)[]>>;

export type ExportedClipNameOfReference = (reference: string) => string;

const exportedUnderTheReferenceName: ExportedClipNameOfReference = reference => reference;

function clipBindingOfReference(reference: string | typeof missingClipSlot, exportedClipNameOf: ExportedClipNameOfReference) {
  if (reference === missingClipSlot) return { status: "missing", matchingExportedClips: [] };
  const exported = exportedClipNameOf(reference);
  if (foldAsciiCase(exported) !== foldAsciiCase(reference)) throw new Error(`${exported} is no ASCII case variant of ${reference}`);
  return { status: exported === reference ? "exact" : "case-only", matchingExportedClips: [{ index: 0, name: exported }] };
}

export function syntheticNpcFamilyClips(slots: SyntheticNpcFamilySlots, keyAbsentFamilies: readonly string[],
  exportedClipNameOf: ExportedClipNameOfReference = exportedUnderTheReferenceName): NativeAnimationFamilyClips {
  let line = 0;
  const servedSlots = Object.entries(slots).map(([family, names]) => [family, names.flatMap((name, index) => name === noneSlotName ? []
    : [{ index, clip: name, line: line += 1 }])] as const);
  const families: NativeNpcAnimationFamilies = { source: { path: "system/LineageMonster.int", sha256: "c".repeat(64) }, section: "synthetic_npc",
    families: Object.fromEntries(servedSlots.map(([family, rows]) => [family, rows.map(({ index, clip, line: slotLine }) => ({ index, value: clip ?? "absent",
      line: slotLine }))])),
    gaps: keyAbsentFamilies.map(family => ({ family, reason: animationFamilyKeyAbsentReason })), unreadRows: [] };
  const references = servedSlots.flatMap(([family, rows]) => rows.map(({ index, clip, line: slotLine }) => ({ key: `${family}[${index}]`,
    reference: clip ?? "absent", line: slotLine, selectionPath: "synthetic-getter 0x0", ...clipBindingOfReference(clip, exportedClipNameOf) })));
  return parseNativeNpcAnimationFamilyClips({ schemaVersion: 1, section: "synthetic_npc", weaponTypes: servedMFighterWeaponTypes,
    clipResolution: { schemaVersion: 1, clipCount: references.length, referenceCount: references.length, counts: {}, references, policy: "synthetic",
      limitations: [] } }, "LineageMonster.synthetic_npc", families);
}

const weaponTypeIndexes = [0, 1, 2, 3, 4, 5, 6, 7];

export const everyRateRowAbsentAnimationRates: NativeAnimationRates = parseNativeAnimationRates({ source: { path: "system/LineageMonster.int",
  sha256: "c".repeat(64) }, section: "synthetic_npc", arrays: Object.fromEntries(servedAnimationRateArrayNames.map(array => [array,
  { values: weaponTypeIndexes.map(() => 0), rows: [], absent: { indexes: weaponTypeIndexes, reason: "animation-rate-row-absent" } }])) },
"Synthetic NPC section with every rate row absent");

export function syntheticNpcFamilyClipNames(slots: SyntheticNpcFamilySlots): readonly string[] {
  return [...new Set(Object.values(slots).flat().filter((name): name is string => name !== missingClipSlot && name !== noneSlotName))];
}
