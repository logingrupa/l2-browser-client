import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import { decodeUtf8Json } from "./decodeUtf8Json";
import type { AssetPackage } from "../package/readAssetPackage";
import { boundAliasStatuses } from "./nativeAnimationAliases";

export const animationFamiliesFile = "animation-families.json";
const familyReferenceStatuses: ReadonlySet<string> = new Set(["exact", "case-only", "missing", "ambiguous", "unsupported-syntax"]);
const boundReferenceStatuses: ReadonlySet<string> = new Set(boundAliasStatuses);
const familyKeyPattern = /^[A-Za-z_][A-Za-z_0-9]*(?:\[(?:0|[1-9][0-9]{0,3})\])?$/;
const weaponTypeNamePattern = /^[A-Za-z_][A-Za-z_0-9]*$/;
const mostFamilyReferences = 4096;

export type NativeFamilyClipRead =
  | { readonly status: "bound"; readonly clip: string }
  | { readonly status: "none" }
  | { readonly status: "unbound"; readonly referenceStatus: string };

export interface NativeAnimationFamilyClips {
  weaponTypes(): readonly number[];
  weaponTypeName(weaponType: number): string | null;
  clipOfKey(key: string): NativeFamilyClipRead;
}

function invalidFamilies(asset: AssetPackage, problem: string): Error {
  return new Error(`Native package ${asset.manifest.id} ${animationFamiliesFile} is invalid: ${problem}.`);
}

function decodeFamilies(asset: AssetPackage): Record<string, unknown> {
  const bytes = asset.files.get(animationFamiliesFile);
  if (bytes === undefined) throw new Error(`Native package ${asset.manifest.id} has no ${animationFamiliesFile}.`);
  const document = decodeUtf8Json(bytes, () => invalidFamilies(asset, "not UTF-8 JSON"));
  if (!isPlainRecord(document) || document.schemaVersion !== 1 || typeof document.section !== "string" || !document.section) {
    throw invalidFamilies(asset, "schemaVersion must be 1 with a section");
  }
  return document;
}

function readWeaponTypeNames(asset: AssetPackage, value: unknown): ReadonlyMap<number, string> {
  if (!isPlainRecord(value)) throw invalidFamilies(asset, "weaponTypes must map names to indices");
  const names = new Map<number, string>();
  for (const [name, index] of Object.entries(value)) {
    if (!weaponTypeNamePattern.test(name) || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || names.has(index)) {
      throw invalidFamilies(asset, `weapon type ${name} has no unique index`);
    }
    names.set(index, name);
  }
  return names;
}

function readClipOfReference(asset: AssetPackage, value: unknown): { readonly key: string; readonly read: NativeFamilyClipRead } {
  if (!isPlainRecord(value) || typeof value.key !== "string" || !familyKeyPattern.test(value.key) || typeof value.status !== "string" ||
    !familyReferenceStatuses.has(value.status) || !Array.isArray(value.matchingExportedClips)) throw invalidFamilies(asset, "a clipResolution reference is malformed");
  if (!boundReferenceStatuses.has(value.status)) return { key: value.key, read: { status: "unbound", referenceStatus: value.status } };
  const [match] = value.matchingExportedClips;
  if (value.matchingExportedClips.length !== 1 || !isPlainRecord(match) || typeof match.name !== "string" || !match.name) {
    throw invalidFamilies(asset, `${value.key} is ${value.status} without exactly one exported clip`);
  }
  return { key: value.key, read: { status: "bound", clip: match.name } };
}

function sameClipRead(first: NativeFamilyClipRead, second: NativeFamilyClipRead): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

function readClipsOfKeys(asset: AssetPackage, value: unknown): ReadonlyMap<string, NativeFamilyClipRead> {
  if (!isPlainRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.references) || value.references.length > mostFamilyReferences) {
    throw invalidFamilies(asset, "clipResolution must be schemaVersion 1 with a bounded reference list");
  }
  const clips = new Map<string, NativeFamilyClipRead>();
  for (const reference of value.references) {
    const { key, read } = readClipOfReference(asset, reference);
    const earlier = clips.get(key);
    if (earlier !== undefined && !sameClipRead(earlier, read)) throw invalidFamilies(asset, `${key} resolves to differing clips`);
    clips.set(key, read);
  }
  return clips;
}

export function readNativeAnimationFamilyClips(asset: AssetPackage): NativeAnimationFamilyClips {
  const document = decodeFamilies(asset);
  const weaponTypeNames = readWeaponTypeNames(asset, document.weaponTypes);
  const clipsOfKeys = readClipsOfKeys(asset, document.clipResolution);
  const weaponTypes = [...weaponTypeNames.keys()].sort((first, second) => first - second);
  return {
    weaponTypes: () => weaponTypes,
    weaponTypeName: weaponType => weaponTypeNames.get(weaponType) ?? null,
    clipOfKey: key => clipsOfKeys.get(key) ?? { status: "none" },
  };
}

export function memoizedAnimationFamilyClipsOrReason(asset: AssetPackage, unavailableReasonPrefix: string): () => NativeAnimationFamilyClips | string {
  let families: NativeAnimationFamilyClips | string | null = null;
  return () => {
    if (families !== null) return families;
    try { families = readNativeAnimationFamilyClips(asset); } catch (failure) {
      families = `${unavailableReasonPrefix}:${failure instanceof Error ? failure.message : String(failure)}`;
    }
    return families;
  };
}
