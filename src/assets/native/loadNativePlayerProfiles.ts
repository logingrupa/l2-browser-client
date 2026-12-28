import { validatePackageModel, type AssetPackage } from "../package/readAssetPackage";
import { fetchVerifiedNativeResource } from "./fetchVerifiedNativeResource";
import { isConvertedActorForwardAxis } from "./convertedActorForwardAxis";
import { actorClassDefaultBoneProperties } from "./nativeCharacterBoneAnchor";
import {
  boundAliasStatuses, isNativeAnimationAlias, requiredNativeAliases, unboundAliasStatuses,
  type NativeAliasEvidence, type NativeAliasEvidenceRow, type NativeAliasStatus, type NativePlayerClips,
} from "./nativeAnimationAliases";
import {
  isZeroPrePivot, parseNativePrePivotZeroSource, prePivotOfAxisRecord, type NativePrePivot,
} from "./nativePrePivotZeroSource";
import { parseNativeAnimationRates, profileAnimationRatesUnservedGap, type NativeAnimationRates } from "./nativeProfileAnimationRates";

export interface NativePlayerProfile {
  readonly id: string;
  readonly name: string;
  readonly catalogId: string;
  readonly assetId: string;
  readonly sourceObject: string;
  readonly sourceSha256: string;
  readonly clips: NativePlayerClips;
  readonly aliasEvidence?: NativeAliasEvidence;
  readonly actorScale: readonly [number, number, number];
  readonly collisionRadius: number;
  readonly collisionHeight: number;
  readonly sourceUnitsPerMetre: 100;
  readonly sourceEvidence: Readonly<Record<string, unknown>>;
  readonly limitations: readonly string[];
  readonly chargrpIndex?: number;
  readonly prePivot?: NativePrePivot;
  readonly animationRates?: NativeAnimationRates;
  readonly unservedFields: readonly NativeUnservedPlayerProfileField[];
}

export interface NativeUnservedPlayerProfileField {
  readonly field: "prePivot" | "animationRates";
  readonly reason: string;
}

export const playerProfilePrePivotUnservedGap = "player-profile-pre-pivot-unserved";

const hash = /^[a-f0-9]{64}$/;
const identity = /^[a-z0-9][a-z0-9:-]{0,95}$/;
const qualified = /^[A-Za-z_][A-Za-z_0-9]*(?:\.[A-Za-z_][A-Za-z_0-9]*)+$/;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Native player profile object is invalid.");
  return value as Record<string, unknown>;
}
function string(value: unknown, pattern?: RegExp): string {
  if (typeof value !== "string" || !value || value.length > 512 || (pattern && !pattern.test(value))) throw new Error("Native player profile string is invalid.");
  return value;
}
function dimension(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > 10000) throw new Error("Native player collision dimension is invalid.");
  return value;
}
export const nativePlayerProfileAcceptedFields: ReadonlySet<string> = new Set(["id", "name", "catalogId", "assetId", "sourceObject", "sourceSha256",
  "clips", "forwardAxis", "actorScale", "collisionRadius", "collisionHeight", "sourceUnitsPerMetre", "upperItems", "sourceEvidence", "limitations",
  "aliasEvidence", "chargrpIndex", "prePivot", "animationRates", "unresolved"]);

export type NativeUnresolvableProfileField = "collisionRadius" | "collisionHeight";
export interface NativeUnresolvedProfileField {
  readonly field: NativeUnresolvableProfileField;
  readonly reason: string;
}
export interface NativePlayerProfileCatalog {
  readonly profiles: ReadonlyMap<string, NativePlayerProfile>;
  readonly unresolved: ReadonlyMap<string, readonly NativeUnresolvedProfileField[]>;
}
const sourceFieldByUnresolvableProfileField: Readonly<Record<NativeUnresolvableProfileField, string>> = {
  collisionRadius: "CollisionRadius", collisionHeight: "CollisionHeight",
};
const unresolvedEntryFields = ["reason", "previousValue"];
function isUnresolvableProfileField(field: string): field is NativeUnresolvableProfileField {
  return Object.hasOwn(sourceFieldByUnresolvableProfileField, field);
}
function parseUnresolvedFields(value: unknown): readonly NativeUnresolvedProfileField[] {
  if (value === undefined) return [];
  const entries = Object.entries(object(value));
  if (!entries.length || entries.some(([field]) => !isUnresolvableProfileField(field))) throw new Error("Native player profile unresolved field is not a collision dimension.");
  return entries.map(([field, entryValue]) => {
    const entry = object(entryValue), profileField = field as NativeUnresolvableProfileField;
    if (Object.keys(entry).length !== unresolvedEntryFields.length || Object.keys(entry).some(key => !unresolvedEntryFields.includes(key))) {
      throw new Error(`Native player profile unresolved entry ${field} must hold exactly ${unresolvedEntryFields.join(" and ")}.`);
    }
    const reason = `actor-default-unresolved:${sourceFieldByUnresolvableProfileField[profileField]}`;
    if (entry.reason !== reason) throw new Error(`Native player profile unresolved reason for ${field} must be ${reason}.`);
    return { field: profileField, reason };
  });
}
type ParsedNativePlayerProfile =
  | { readonly kind: "resolved"; readonly profile: NativePlayerProfile }
  | { readonly kind: "unresolved"; readonly id: string; readonly fields: readonly NativeUnresolvedProfileField[] };
function collisionDimensions(row: Record<string, unknown>, unresolvedFields: readonly NativeUnresolvedProfileField[]) {
  const listed = new Set(unresolvedFields.map(entry => entry.field));
  for (const field of listed) if (row[field] !== null) throw new Error(`Native player profile ${field} is unresolved and must be null.`);
  return {
    collisionRadius: listed.has("collisionRadius") ? null : dimension(row.collisionRadius),
    collisionHeight: listed.has("collisionHeight") ? null : dimension(row.collisionHeight),
  };
}
function optionalChargrpIndex(value: unknown): { readonly chargrpIndex?: number } {
  if (value === undefined) return {};
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Native player profile chargrpIndex is invalid.");
  return { chargrpIndex: value };
}
function parseClips(value: unknown): NativePlayerClips {
  const raw = object(value), clips: Record<string, string> = {};
  for (const alias of requiredNativeAliases) if (!Object.hasOwn(raw, alias)) throw new Error(`Native player clip alias ${alias} is required.`);
  if (Object.keys(raw).length > 64) throw new Error("Native player clip mapping is invalid.");
  for (const [alias, clip] of Object.entries(raw)) {
    if (!isNativeAnimationAlias(alias)) throw new Error(`Native player clip alias ${alias} is unknown.`);
    clips[alias] = string(clip);
  }
  return clips as NativePlayerClips;
}
const bound: ReadonlySet<string> = new Set(boundAliasStatuses), unbound: ReadonlySet<string> = new Set(unboundAliasStatuses);
const evidenceFields = ["generator", "report", "reportSha256", "family", "familySource", "familySourceSha256", "rows"];
const evidenceRowFields = ["alias", "key", "status", "reference", "line", "selectionPath", "reason"];
function parseAliasEvidence(value: unknown, clips: NativePlayerClips): NativeAliasEvidence {
  const row = object(value);
  if (Object.keys(row).some(key => !evidenceFields.includes(key)) || !Array.isArray(row.rows) || !row.rows.length || row.rows.length > 64) {
    throw new Error("Native player alias evidence is invalid.");
  }
  const seen = new Set<string>();
  const rows = row.rows.map((value: unknown): NativeAliasEvidenceRow => {
    const entry = object(value), alias = string(entry.alias), status = string(entry.status);
    if (!isNativeAnimationAlias(alias) || seen.has(alias) || (!bound.has(status) && !unbound.has(status)) ||
      Object.keys(entry).some(key => !evidenceRowFields.includes(key))) throw new Error("Native player alias evidence row is invalid or duplicated.");
    seen.add(alias);
    const clip = clips[alias];
    if (bound.has(status) ? clip === undefined : clip !== undefined || entry.reason === undefined) {
      throw new Error(`Native player alias ${alias} evidence disagrees with its clip.`);
    }
    if (entry.line !== undefined && (!Number.isSafeInteger(entry.line) || (entry.line as number) <= 0)) throw new Error("Native player alias evidence line is invalid.");
    return { alias, key: string(entry.key), status: status as NativeAliasStatus,
      ...(entry.reference !== undefined ? { reference: string(entry.reference) } : {}),
      ...(entry.line !== undefined ? { line: entry.line as number } : {}),
      ...(entry.selectionPath !== undefined ? { selectionPath: string(entry.selectionPath) } : {}),
      ...(entry.reason !== undefined ? { reason: string(entry.reason) } : {}) };
  });
  for (const alias of Object.keys(clips)) if (!seen.has(alias)) throw new Error(`Native player alias ${alias} has no evidence row.`);
  return { generator: string(row.generator), report: string(row.report), reportSha256: string(row.reportSha256, hash),
    family: string(row.family), familySource: string(row.familySource), familySourceSha256: string(row.familySourceSha256, hash), rows };
}
export function nativePlayerProfileUnservedFields(profile: { readonly prePivot?: unknown; readonly animationRates?: unknown }):
  readonly NativeUnservedPlayerProfileField[] {
  return [...(profile.prePivot === undefined ? [{ field: "prePivot" as const, reason: playerProfilePrePivotUnservedGap }] : []),
    ...(profile.animationRates === undefined ? [{ field: "animationRates" as const, reason: profileAnimationRatesUnservedGap }] : [])];
}
function classChainPrePivotSource(sourceEvidence: Record<string, unknown>): Record<string, unknown> {
  const classChain = sourceEvidence.classChain, presentation = classChain && typeof classChain === "object" ? (classChain as Record<string, unknown>).presentation : undefined;
  const source = presentation && typeof presentation === "object" ? (presentation as Record<string, unknown>).prePivot : undefined;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("Native player profile prePivot has no class chain source.");
  return source as Record<string, unknown>;
}
function requireClassChainPrePivotSource(prePivot: NativePrePivot, source: Record<string, unknown>): void {
  const sourced = prePivotOfAxisRecord(source.value, "Native player profile");
  if (sourced.some((axis, position) => axis !== prePivot[position])) throw new Error("Native player profile prePivot differs from its class chain source.");
  const sourceFields = Object.keys(source).sort().join(",");
  if (sourceFields === "class,value") {
    if (typeof source.class !== "string" || !qualified.test(source.class)) throw new Error("Native player profile prePivot source class is invalid.");
    return;
  }
  if (sourceFields !== "answer,answerSha256,classChain,unportedWriters,value" || !Array.isArray(source.classChain) || !source.classChain.length ||
    source.classChain.some(reference => typeof reference !== "string" || !qualified.test(reference)) || !isZeroPrePivot(prePivot)) {
    throw new Error("Native player profile prePivot must name its authoring class or the zero source of an unauthored class chain.");
  }
  parseNativePrePivotZeroSource(source, "Native player profile");
}
function optionalPrePivot(value: unknown, sourceEvidence: Record<string, unknown>): { readonly prePivot?: NativePrePivot } {
  if (value === undefined) return {};
  if (!Array.isArray(value) || value.length !== 3 || !value.every(axis => typeof axis === "number" && Number.isFinite(axis))) {
    throw new Error("Native player profile prePivot must hold three finite numbers.");
  }
  const prePivot: NativePrePivot = [value[0], value[1], value[2]];
  requireClassChainPrePivotSource(prePivot, classChainPrePivotSource(sourceEvidence));
  return { prePivot };
}
function optionalAnimationRates(value: unknown, aliasEvidence: NativeAliasEvidence | undefined): { readonly animationRates?: NativeAnimationRates } {
  if (value === undefined) return {};
  const animationRates = parseNativeAnimationRates(value, "Native player profile");
  if (aliasEvidence && (animationRates.section !== aliasEvidence.family || animationRates.source.path !== aliasEvidence.familySource ||
    animationRates.source.sha256 !== aliasEvidence.familySourceSha256)) throw new Error("Native player profile animation rates name another section or source than its alias evidence.");
  return { animationRates };
}
function refuseMalformedActorClassDefaultBones(classDefaults: unknown): void {
  if (typeof classDefaults !== "object" || classDefaults === null || Array.isArray(classDefaults)) return;
  for (const boneProperty of actorClassDefaultBoneProperties) {
    if (!Object.hasOwn(classDefaults, boneProperty)) continue;
    const boneName: unknown = (classDefaults as Record<string, unknown>)[boneProperty];
    if (boneName !== null && (typeof boneName !== "string" || !boneName || boneName.length > 512)) {
      throw new Error(`Native player profile actorClassDefaults ${boneProperty} must be a bone name or null.`);
    }
  }
}
function parseProfile(value: unknown): ParsedNativePlayerProfile {
  const row = object(value);
  if (Object.keys(row).some(key => !nativePlayerProfileAcceptedFields.has(key))) throw new Error("Native player profile has unknown fields.");
  const unresolvedFields = parseUnresolvedFields(row.unresolved);
  const { collisionRadius, collisionHeight } = collisionDimensions(row, unresolvedFields);
  const clips = parseClips(row.clips);
  if (!isConvertedActorForwardAxis(row.forwardAxis)) throw new Error("Native player forward axis must be the converted actor forward axis [1, 0, 0].");
  const scale = row.actorScale;
  if (!Array.isArray(scale) || scale.length !== 3 || !scale.every(axisScale => typeof axisScale === "number" && Number.isFinite(axisScale) && axisScale > 0 && axisScale <= 100)) throw new Error("Native player actor scale is invalid.");
  if (row.sourceUnitsPerMetre !== 100 || !Array.isArray(row.limitations) || !row.limitations.length || row.limitations.length > 64) {
    throw new Error("Native player profile coverage is invalid.");
  }
  if (row.upperItems !== undefined && (!Array.isArray(row.upperItems) || row.upperItems.length > 0)) {
    throw new Error(`Native player profile ${String(row.id)} binds upperItems, but armor draws only through the body part render slots 0 to 3.`);
  }
  const sourceEvidence = object(row.sourceEvidence);
  if (!Object.keys(sourceEvidence).length) throw new Error("Native player profile source evidence is missing.");
  refuseMalformedActorClassDefaultBones(sourceEvidence.actorClassDefaults);
  const aliasEvidence = row.aliasEvidence === undefined ? undefined : parseAliasEvidence(row.aliasEvidence, clips);
  const served = { ...optionalPrePivot(row.prePivot, sourceEvidence), ...optionalAnimationRates(row.animationRates, aliasEvidence) };
  const profileIdentity = { id: string(row.id, identity), name: string(row.name), catalogId: string(row.catalogId, identity),
    assetId: string(row.assetId), sourceObject: string(row.sourceObject, qualified), sourceSha256: string(row.sourceSha256, hash),
    clips, ...(aliasEvidence ? { aliasEvidence } : {}),
    actorScale: [scale[0], scale[1], scale[2]] as const, sourceUnitsPerMetre: 100 as const,
    sourceEvidence, limitations: row.limitations.map((limitation: unknown) => string(limitation)), ...optionalChargrpIndex(row.chargrpIndex),
    ...served, unservedFields: nativePlayerProfileUnservedFields(served) };
  if (collisionRadius === null || collisionHeight === null) return { kind: "unresolved", id: profileIdentity.id, fields: unresolvedFields };
  return { kind: "resolved", profile: { ...profileIdentity, collisionRadius, collisionHeight } };
}

export async function loadNativePlayerProfiles(records: unknown, signal: AbortSignal): Promise<NativePlayerProfileCatalog> {
  if (!Array.isArray(records) || records.length > 16) throw new Error("Native player profile catalog is invalid.");
  const profiles = new Map<string, NativePlayerProfile>(), bundles = new Set<string>();
  const unresolved = new Map<string, readonly NativeUnresolvedProfileField[]>();
  for (const value of records) {
    const entry = object(value), id = string(entry.id, identity), expectedHash = string(entry.manifestSha256, hash);
    if (bundles.has(id) || entry.manifest !== `/l2/player-profiles/${expectedHash}/manifest.json` ||
      !Number.isSafeInteger(entry.manifestBytes) || (entry.manifestBytes as number) <= 0 || (entry.manifestBytes as number) > 2_000_000) throw new Error("Native player manifest reference is invalid.");
    bundles.add(id);
    const bytes = await fetchVerifiedNativeResource(entry.manifest, expectedHash, signal, entry.manifestBytes as number);
    const manifest = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown);
    if (manifest.schemaVersion !== 1 || manifest.kind !== "native-player-profiles" || !Array.isArray(manifest.profiles) ||
      !manifest.profiles.length || manifest.profiles.length > 128) throw new Error("Native player manifest is invalid.");
    for (const row of manifest.profiles) {
      const parsed = parseProfile(row);
      const id = parsed.kind === "resolved" ? parsed.profile.id : parsed.id;
      if (profiles.has(id) || unresolved.has(id)) throw new Error("Native player profile identity is duplicated.");
      if (parsed.kind === "resolved") profiles.set(id, parsed.profile);
      else unresolved.set(id, parsed.fields);
    }
  }
  signal.throwIfAborted();
  return { profiles, unresolved };
}

export function validateNativePlayerAssets(profile: NativePlayerProfile, assets: ReadonlyMap<string, AssetPackage>): void {
  const body = assets.get(profile.catalogId);
  if (!body || body.manifest.kind !== "model" || body.manifest.id !== profile.assetId || body.manifest.source.edition !== "interlude" ||
    body.manifest.source.object !== profile.sourceObject || body.manifest.source.sha256 !== profile.sourceSha256) throw new Error("Native player body source identity mismatch.");
  const glb = body.files.get(body.manifest.model?.file ?? "");
  if (!glb) throw new Error("Native player geometry is unavailable.");
  const clips = validatePackageModel(glb).animations;
  for (const name of Object.values(profile.clips)) if (clips.filter(clip => clip.name === name).length !== 1) throw new Error(`Native player clip ${name} is missing or ambiguous.`);
}
