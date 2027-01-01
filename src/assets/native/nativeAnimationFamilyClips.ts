import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import { decodeUtf8Json } from "./decodeUtf8Json";
import type { AssetPackage } from "../package/readAssetPackage";
import { boundAliasStatuses } from "./nativeAnimationAliases";

export const animationFamiliesFile = "animation-families.json";
const familyReferenceStatuses: ReadonlySet<string> = new Set(["exact", "case-only", "missing", "ambiguous", "unsupported-syntax"]);
const boundReferenceStatuses: ReadonlySet<string> = new Set(boundAliasStatuses);
const familyKeyPattern = /^([A-Za-z_][A-Za-z_0-9]*)(?:\[(?:0|[1-9][0-9]{0,3})\])?$/;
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
  servesFamily(family: string): boolean;
}

export interface NativeAnimationFamilyClipsDocument {
  readonly section: string;
  readonly weaponTypeNames: ReadonlyMap<number, string>;
  readonly clipsOfKeys: ReadonlyMap<string, NativeFamilyClipRead>;
}

type InvalidFamilyClips = (problem: string) => Error;

export function familyOfAnimationFamilyKey(key: string): string {
  const family = familyKeyPattern.exec(key)?.[1];
  if (family === undefined) throw new Error(`${key} is not an animation family key.`);
  return family;
}

function readWeaponTypeNames(value: unknown, invalid: InvalidFamilyClips): ReadonlyMap<number, string> {
  if (!isPlainRecord(value)) throw invalid("weaponTypes must map names to indices");
  const names = new Map<number, string>();
  for (const [name, index] of Object.entries(value)) {
    if (!weaponTypeNamePattern.test(name) || typeof index !== "number" || !Number.isSafeInteger(index) || index < 0 || names.has(index)) {
      throw invalid(`weapon type ${name} has no unique index`);
    }
    names.set(index, name);
  }
  return names;
}

function readClipOfReference(value: unknown, invalid: InvalidFamilyClips): { readonly key: string; readonly read: NativeFamilyClipRead } {
  if (!isPlainRecord(value) || typeof value.key !== "string" || !familyKeyPattern.test(value.key) || typeof value.status !== "string" ||
    !familyReferenceStatuses.has(value.status) || !Array.isArray(value.matchingExportedClips)) throw invalid("a clipResolution reference is malformed");
  if (!boundReferenceStatuses.has(value.status)) return { key: value.key, read: { status: "unbound", referenceStatus: value.status } };
  const [match] = value.matchingExportedClips;
  if (value.matchingExportedClips.length !== 1 || !isPlainRecord(match) || typeof match.name !== "string" || !match.name) {
    throw invalid(`${value.key} is ${value.status} without exactly one exported clip`);
  }
  return { key: value.key, read: { status: "bound", clip: match.name } };
}

function sameClipRead(first: NativeFamilyClipRead, second: NativeFamilyClipRead): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

function readClipsOfKeys(value: unknown, invalid: InvalidFamilyClips): ReadonlyMap<string, NativeFamilyClipRead> {
  if (!isPlainRecord(value) || value.schemaVersion !== 1 || !Array.isArray(value.references) || value.references.length > mostFamilyReferences) {
    throw invalid("clipResolution must be schemaVersion 1 with a bounded reference list");
  }
  const clips = new Map<string, NativeFamilyClipRead>();
  for (const reference of value.references) {
    const { key, read } = readClipOfReference(reference, invalid);
    const earlier = clips.get(key);
    if (earlier !== undefined && !sameClipRead(earlier, read)) throw invalid(`${key} resolves to differing clips`);
    clips.set(key, read);
  }
  return clips;
}

export function readAnimationFamilyClipsDocument(document: unknown, invalid: InvalidFamilyClips): NativeAnimationFamilyClipsDocument {
  if (!isPlainRecord(document) || document.schemaVersion !== 1 || typeof document.section !== "string" || !document.section) {
    throw invalid("schemaVersion must be 1 with a section");
  }
  return { section: document.section, weaponTypeNames: readWeaponTypeNames(document.weaponTypes, invalid),
    clipsOfKeys: readClipsOfKeys(document.clipResolution, invalid) };
}

export function animationFamilyClipsOfDocument(document: NativeAnimationFamilyClipsDocument,
  clipOfUnreferencedKey: (key: string) => NativeFamilyClipRead): NativeAnimationFamilyClips {
  const weaponTypes = [...document.weaponTypeNames.keys()].sort((first, second) => first - second);
  const servedFamilies = new Set([...document.clipsOfKeys.keys()].map(familyOfAnimationFamilyKey));
  return {
    weaponTypes: () => weaponTypes,
    weaponTypeName: weaponType => document.weaponTypeNames.get(weaponType) ?? null,
    clipOfKey: key => document.clipsOfKeys.get(key) ?? clipOfUnreferencedKey(key),
    servesFamily: family => servedFamilies.has(family),
  };
}

const noneOfUnreferencedKey = (): NativeFamilyClipRead => ({ status: "none" });

export function readNativeAnimationFamilyClips(asset: AssetPackage): NativeAnimationFamilyClips {
  const bytes = asset.files.get(animationFamiliesFile);
  if (bytes === undefined) throw new Error(`Native package ${asset.manifest.id} has no ${animationFamiliesFile}.`);
  const invalid = (problem: string) => new Error(`Native package ${asset.manifest.id} ${animationFamiliesFile} is invalid: ${problem}.`);
  return animationFamilyClipsOfDocument(readAnimationFamilyClipsDocument(decodeUtf8Json(bytes, () => invalid("not UTF-8 JSON")), invalid),
    noneOfUnreferencedKey);
}

export function memoizedAnimationFamilyClipsOrFailure(asset: AssetPackage): () => NativeAnimationFamilyClips | string {
  let families: NativeAnimationFamilyClips | string | null = null;
  return () => {
    if (families !== null) return families;
    try { families = readNativeAnimationFamilyClips(asset); } catch (failure) {
      families = failure instanceof Error ? failure.message : String(failure);
    }
    return families;
  };
}

export function animationFamilyClipsOrUnavailableReason(families: () => NativeAnimationFamilyClips | string, reasonPrefix: string):
  () => NativeAnimationFamilyClips | string {
  return () => {
    const familiesOrFailure = families();
    return typeof familiesOrFailure === "string" ? `${reasonPrefix}-families-unavailable:${familiesOrFailure}` : familiesOrFailure;
  };
}
