import { pawnCanJumpClassDefaultUnservedGap } from "../../scene/world/movement/core/terrainWindowPlacement";
import { fetchVerifiedNativeResource } from "./fetchVerifiedNativeResource";
import {
  parseNativeAnimationFamilyRecipeIdentity, parseNativeNpcAnimationFamilies, parseNativeNpcAnimationRates,
  servedClassLocalizationFooterDecisions, type NativeNpcAnimationFamilies, type NativeServedClassLocalizations,
} from "./nativeNpcAnimationFamilies";
import { npcAnimationFamiliesUnservedGap } from "./npcAnimationFamilyGapNames";
import { parseNativeNpcAnimationFamilyClips } from "./nativeNpcAnimationFamilyClips";
import type { NativeAnimationFamilyClips } from "./nativeAnimationFamilyClips";
import { isZeroPrePivot, parseExactNativePrePivotZeroSource, type NativePrePivotZeroSource } from "./nativePrePivotZeroSource";
import { profileAnimationRatesUnservedGap, type NativeAnimationRates } from "./nativeProfileAnimationRates";

export interface NativeNpcProfile {
  readonly id: string;
  readonly npcId: number;
  readonly name: string;
  readonly mesh: string;
  readonly actorClass: string;
  readonly drawScale: number;
  readonly drawScale3D: readonly [number, number, number];
  readonly collisionRadius: number;
  readonly collisionHeight: number;
  readonly sourceUnitsPerMetre: 100;
  readonly prePivot?: readonly [number, number, number];
  readonly prePivotSource?: NativePrePivotZeroSource;
  readonly canJump?: boolean;
  readonly modelCatalogId?: string;
  readonly animationFamilies?: NativeNpcAnimationFamilies;
  readonly animationFamilyClips?: NativeAnimationFamilyClips;
  readonly animationRates?: NativeAnimationRates;
  readonly unsupportedFields: readonly { field: string; reason: string }[];
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Native NPC profile object is invalid.");
  return value as Record<string, unknown>;
}
function vector(value: unknown): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3 || !value.every(item => typeof item === "number" && Number.isFinite(item))) {
    throw new Error("Native NPC profile vector is invalid.");
  }
  return [value[0] as number, value[1] as number, value[2] as number];
}
export const npcModelCatalogIdPattern = /^npc-model:[a-f0-9]{64}$/;
export const sharedStoreNpcProfileRecordId = "native-npc-profiles";
export const maximumNpcProfileBundles = 64;
export const maximumProfilesPerBundle = 256;
function optionalModelCatalogId(value: unknown, profileId: string, recordId: string): { readonly modelCatalogId?: string } {
  if (value === undefined) {
    if (recordId !== sharedStoreNpcProfileRecordId) throw new Error(`Native NPC profile ${profileId} in bundle ${recordId} has no model catalog id.`);
    return {};
  }
  if (typeof value !== "string" || !npcModelCatalogIdPattern.test(value)) throw new Error("Native NPC profile model catalog id is invalid.");
  return { modelCatalogId: value };
}
type NativeNpcUnsupportedField = NativeNpcProfile["unsupportedFields"][number];
function withUnservedFieldGap(unsupportedFields: readonly NativeNpcUnsupportedField[], field: string, reason: string): readonly NativeNpcUnsupportedField[] {
  return unsupportedFields.some(gap => gap.field === field) ? unsupportedFields : [...unsupportedFields, { field, reason }];
}
function optionalCanJump(value: unknown): { readonly canJump?: boolean } {
  if (value === undefined) return {};
  if (typeof value !== "boolean") throw new Error("Native NPC profile canJump flag is invalid.");
  return { canJump: value };
}
function servedClassLocalizations(manifest: Record<string, unknown>): NativeServedClassLocalizations | null {
  if (manifest.animationFamilies === undefined) return null;
  return { recipe: parseNativeAnimationFamilyRecipeIdentity(manifest.animationFamilies),
    footerDecisionOfSource: servedClassLocalizationFooterDecisions(manifest.sourceFiles) };
}
interface NativeNpcClassAnimation {
  readonly served: { readonly animationFamilies?: NativeNpcAnimationFamilies; readonly animationFamilyClips?: NativeAnimationFamilyClips;
    readonly animationRates?: NativeAnimationRates };
  readonly rateGapReason: string | null;
}
function classAnimation(row: Record<string, unknown>, actorClass: string, localizations: NativeServedClassLocalizations | null): NativeNpcClassAnimation {
  if ((row.animationFamilies === undefined) !== (localizations === null) || (row.animationRates === undefined) !== (localizations === null)) {
    throw new Error(`Native NPC profile ${actorClass} animation families and rates disagree with the manifest animation family recipe.`);
  }
  if (localizations === null) {
    if (row.animationFamilyClips !== undefined) throw new Error(`Native NPC profile ${actorClass} binds animation family clips without served animation families.`);
    return { served: {}, rateGapReason: profileAnimationRatesUnservedGap };
  }
  const animationFamilies = parseNativeNpcAnimationFamilies(row.animationFamilies, actorClass, localizations);
  const familyClips = row.animationFamilyClips === undefined ? {}
    : { animationFamilyClips: parseNativeNpcAnimationFamilyClips(row.animationFamilyClips, actorClass, animationFamilies) };
  const rates = parseNativeNpcAnimationRates(row.animationRates, actorClass, animationFamilies);
  return rates.status === "served" ? { served: { animationFamilies, ...familyClips, animationRates: rates.animationRates }, rateGapReason: null }
    : { served: { animationFamilies, ...familyClips }, rateGapReason: rates.reason };
}
function optionalPrePivotSource(value: unknown, prePivot: readonly [number, number, number] | undefined): { readonly prePivotSource?: NativePrePivotZeroSource } {
  if (value === undefined) return {};
  if (prePivot === undefined || !isZeroPrePivot(prePivot)) throw new Error("Native NPC profile PrePivot zero source names a nonzero or absent PrePivot.");
  return { prePivotSource: parseExactNativePrePivotZeroSource(value, "Native NPC profile") };
}
function unsupportedFieldsWithUnservedGaps(servedUnsupportedFields: readonly NativeNpcUnsupportedField[], canJump: boolean | undefined,
  animation: NativeNpcClassAnimation): readonly NativeNpcUnsupportedField[] {
  const withCanJump = canJump === undefined
    ? withUnservedFieldGap(servedUnsupportedFields, "canJump", pawnCanJumpClassDefaultUnservedGap) : servedUnsupportedFields;
  const withFamilies = animation.served.animationFamilies === undefined
    ? withUnservedFieldGap(withCanJump, "animationFamilies", npcAnimationFamiliesUnservedGap) : withCanJump;
  return animation.rateGapReason === null ? withFamilies : withUnservedFieldGap(withFamilies, "animationRates", animation.rateGapReason);
}
function positive(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error("Native NPC profile dimension is invalid.");
  return value;
}

export async function loadNativeNpcProfiles(records: unknown, signal: AbortSignal): Promise<ReadonlyMap<string, NativeNpcProfile>> {
  if (!Array.isArray(records) || records.length > maximumNpcProfileBundles) throw new Error("Native NPC profile catalog is invalid.");
  const result = new Map<string, NativeNpcProfile>(), bundles = new Set<string>();
  for (const item of records as unknown[]) {
    const record = object(item);
    if (typeof record.id !== "string" || bundles.has(record.id) || typeof record.manifestSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(record.manifestSha256) ||
      record.manifest !== `/l2/npc-profiles/${record.manifestSha256}/manifest.json` ||
      !Number.isSafeInteger(record.manifestBytes) || (record.manifestBytes as number) <= 0 || (record.manifestBytes as number) > 8_000_000) {
      throw new Error("Native NPC profile catalog entry is invalid.");
    }
    bundles.add(record.id);
    const bytes = await fetchVerifiedNativeResource(record.manifest, record.manifestSha256, signal, record.manifestBytes as number);
    const manifest = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown);
    if (manifest.schemaVersion !== 1 || manifest.kind !== "native-npc-profiles" || manifest.support !== "source-profile-fields-ready" ||
      !Array.isArray(manifest.unsupported) || manifest.unsupported.length ||
      !Array.isArray(manifest.profiles) || !manifest.profiles.length || manifest.profiles.length > maximumProfilesPerBundle) throw new Error("Native NPC profile manifest is incomplete.");
    const localizations = servedClassLocalizations(manifest);
    for (const candidate of manifest.profiles as unknown[]) {
      const row = object(candidate);
      if (!Number.isSafeInteger(row.npcId) || (row.npcId as number) <= 0 || row.id !== `npc:${row.npcId}` ||
        result.has(row.id as string) || typeof row.name !== "string" || !row.name || row.sourceUnitsPerMetre !== 100 ||
        typeof row.mesh !== "string" || !/^\w+(?:\.\w+)+$/.test(row.mesh) ||
        typeof row.actorClass !== "string" || !/^\w+(?:\.\w+)+$/.test(row.actorClass)) throw new Error("Native NPC profile identity is invalid or duplicated.");
      const drawScale3D = vector(row.drawScale3D), prePivot = row.prePivot === undefined ? undefined : vector(row.prePivot);
      const gaps = row.unsupportedFields ?? [];
      if (!Array.isArray(gaps) || gaps.length > 16) throw new Error("Native NPC unsupported-field record is invalid.");
      const unsupportedFields = (gaps as unknown[]).map(item => {
        const gap = object(item);
        if (typeof gap.field !== "string" || !gap.field || typeof gap.reason !== "string" || !gap.reason) throw new Error("Native NPC unsupported-field record is invalid.");
        return { field: gap.field, reason: gap.reason };
      });
      if (!prePivot && !unsupportedFields.some(gap => gap.field === "prePivot")) throw new Error("Unresolved native actor pivot must be explicit.");
      if (drawScale3D.some(value => value <= 0)) throw new Error("Native NPC profile scale must be positive.");
      const canJump = optionalCanJump(row.canJump), animation = classAnimation(row, row.actorClass, localizations);
      result.set(row.id as string, { id: row.id as string, npcId: row.npcId as number, name: row.name,
        mesh: row.mesh, actorClass: row.actorClass, drawScale: positive(row.drawScale), drawScale3D,
        collisionRadius: positive(row.collisionRadius), collisionHeight: positive(row.collisionHeight),
        sourceUnitsPerMetre: 100, ...(prePivot ? { prePivot } : {}), ...optionalPrePivotSource(row.prePivotSource, prePivot),
        ...canJump, ...animation.served, unsupportedFields: unsupportedFieldsWithUnservedGaps(unsupportedFields, canJump.canJump, animation),
        ...optionalModelCatalogId(row.modelCatalogId, row.id as string, record.id) });
    }
  }
  signal.throwIfAborted();
  return result;
}
