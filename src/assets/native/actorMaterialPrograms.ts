import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "./actorModelProvenanceMetadata";
import { hasExactKeys, isPlainRecord, nativeTileSha256Pattern } from "../../scene/world/nativeManifestRecordGuards";
import { fetchVerifiedNativeResource } from "./fetchVerifiedNativeResource";
import { readMaterialProgramCatalogRecord, ue2ObjectPathPattern, type NativeMaterialProgramCatalogRecord } from "./nativeCatalogRecords";
import type { NativeCatalog } from "./readNativeCatalog";

export interface ActorMaterialProgramListing {
  readonly sourceObject: string;
  readonly exportIndex: number | null;
  readonly programMaterialId: string | null;
  readonly rootPorted: boolean;
  readonly gapReasons: readonly string[];
}

export type ActorSlotProgramJoin =
  | { readonly kind: "program"; readonly sourceObject: string; readonly programMaterialId: string }
  | { readonly kind: "gap"; readonly sourceObject: string | null; readonly reasons: readonly string[] };

export interface ActorMaterialPrograms {
  joinSlot(sourceObject: string | null, exportIndex: number | null, signal: AbortSignal): Promise<ActorSlotProgramJoin>;
}

export type ActorModelSlotSourceObjects =
  | { readonly kind: "slots"; readonly sourceObjects: readonly (string | null)[]; readonly exportIndexes: readonly (number | null)[] }
  | { readonly kind: "absent" };

export interface ActorModelSlotMaterialRoot {
  readonly object: string;
  readonly materialClass: string;
}

const emptyMaterialGraphRootClass = "Texture";

export const servedSlotMaterialRootRule = "a served material slot root is the unsupportedMaterialAdapter object and class, else"
  + " nativeMaterialGraph[0] object and class, else the texture name as a Texture when nativeMaterialGraph is empty, because"
  + " MaterialLoader.material_texture_of_export in scripts/native_assets_lib/material_loader.py returns an empty graph only for the Texture class and the slot carries no class field";

export const actorSlotMaterialNoneReason = "actor-slot-material-none";
export const actorSlotMaterialUnlistedReason = "actor-slot-material-unlisted";
export const actorSlotProvenanceAbsentReason = "actor-slot-provenance-absent";
export const actorSlotMaterialExportDiffersReasonPrefix = "actor-slot-material-export-differs:";
const listingInvalidReasonPrefix = "actor-material-program-invalid:";
const listingKind = "native-actor-material-program";
const listingSchemaVersion = 1;
const listingFieldsSealedBeforeExportIndex = ["kind", "schemaVersion", "sourceObject", "program", "rootPorted", "gapReasons", "files"];
const listingFields = [...listingFieldsSealedBeforeExportIndex, "exportIndex"];
const programPinFields = ["directory", "programSha256"];

const sourceObjectKey = (sourceObject: string) => sourceObject.toLowerCase();
const isExportIndex = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

function listingError(label: string, problem: string): never {
  throw new Error(`${label} ${problem}`);
}

function parseProgramPin(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (!hasExactKeys(value, programPinFields) || typeof value.programSha256 !== "string" || !nativeTileSha256Pattern.test(value.programSha256) ||
    value.directory !== `native-materials/${value.programSha256}`) {
    listingError(label, "has a program that is no native-materials program pin.");
  }
  return value.programSha256;
}

export function parseActorMaterialProgramListing(input: unknown, expectedSourceObject: string): ActorMaterialProgramListing {
  const label = `Native actor material program ${expectedSourceObject}`;
  const holdsListingFields = hasExactKeys(input, listingFields) || hasExactKeys(input, listingFieldsSealedBeforeExportIndex);
  if (!holdsListingFields || input.kind !== listingKind || input.schemaVersion !== listingSchemaVersion) {
    listingError(label, `must be a ${listingKind} schema ${listingSchemaVersion} listing holding exactly ${listingFields.join(", ")}, `
      + `or ${listingFieldsSealedBeforeExportIndex.join(", ")} as sealed before the export index.`);
  }
  if (input.sourceObject !== expectedSourceObject) listingError(label, `names source object ${JSON.stringify(input.sourceObject)}.`);
  const exportIndex: unknown = Object.hasOwn(input, "exportIndex") ? input.exportIndex : null;
  if (exportIndex !== null && !isExportIndex(exportIndex)) listingError(label, "exportIndex must be null or an export index.");
  if (!isPlainRecord(input.files)) listingError(label, "files must be an object.");
  if (typeof input.rootPorted !== "boolean") listingError(label, "rootPorted must be a boolean.");
  if (!Array.isArray(input.gapReasons) || !input.gapReasons.every(reason => typeof reason === "string" && reason)) {
    listingError(label, "gapReasons must be a list of reasons.");
  }
  const programMaterialId = parseProgramPin(input.program, label);
  if (input.rootPorted && programMaterialId === null) listingError(label, "names a ported root without a program.");
  if (!input.rootPorted && input.gapReasons.length === 0) listingError(label, "names an unported root without a gap reason.");
  return { sourceObject: expectedSourceObject, exportIndex, programMaterialId, rootPorted: input.rootPorted,
    gapReasons: [...input.gapReasons as string[]] };
}

function joinOfListing(listing: ActorMaterialProgramListing): ActorSlotProgramJoin {
  if (listing.programMaterialId === null || !listing.rootPorted) return { kind: "gap", sourceObject: listing.sourceObject, reasons: listing.gapReasons };
  return { kind: "program", sourceObject: listing.sourceObject, programMaterialId: listing.programMaterialId };
}

type LoadedListing = { readonly kind: "listing"; readonly listing: ActorMaterialProgramListing } | { readonly kind: "invalid"; readonly join: ActorSlotProgramJoin };

async function loadListing(record: NativeMaterialProgramCatalogRecord, signal: AbortSignal): Promise<LoadedListing> {
  try {
    const bytes = await fetchVerifiedNativeResource(record.manifest, record.manifestSha256, signal, record.manifestBytes);
    const listing: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return { kind: "listing", listing: parseActorMaterialProgramListing(listing, record.sourceObject) };
  } catch (error) {
    signal.throwIfAborted();
    const reason = `${listingInvalidReasonPrefix}${error instanceof Error ? error.message : String(error)}`;
    return { kind: "invalid", join: { kind: "gap", sourceObject: record.sourceObject, reasons: [reason] } };
  }
}

function joinOfSlotExport(listing: ActorMaterialProgramListing, slotExportIndex: number | null): ActorSlotProgramJoin {
  if (listing.exportIndex !== slotExportIndex) {
    return { kind: "gap", sourceObject: listing.sourceObject,
      reasons: [`${actorSlotMaterialExportDiffersReasonPrefix}listing ${String(listing.exportIndex)} slot ${String(slotExportIndex)}`] };
  }
  return joinOfListing(listing);
}

export function actorMaterialProgramsOfCatalog(catalog: Pick<NativeCatalog, "materialPrograms">): ActorMaterialPrograms {
  const recordsBySourceObject = new Map<string, NativeMaterialProgramCatalogRecord>();
  for (const value of catalog.materialPrograms) {
    const record = readMaterialProgramCatalogRecord(value);
    if (recordsBySourceObject.has(sourceObjectKey(record.sourceObject))) throw new Error(`Native catalog materialPrograms lists ${record.sourceObject} twice.`);
    recordsBySourceObject.set(sourceObjectKey(record.sourceObject), record);
  }
  const loadedListings = new Map<string, LoadedListing>();
  return {
    async joinSlot(sourceObject, exportIndex, signal) {
      if (sourceObject === null) return { kind: "gap", sourceObject, reasons: [actorSlotMaterialNoneReason] };
      const record = recordsBySourceObject.get(sourceObjectKey(sourceObject));
      if (record === undefined) return { kind: "gap", sourceObject, reasons: [actorSlotMaterialUnlistedReason] };
      const loaded = loadedListings.get(sourceObjectKey(sourceObject)) ?? await loadListing(record, signal);
      loadedListings.set(sourceObjectKey(sourceObject), loaded);
      return loaded.kind === "invalid" ? loaded.join : joinOfSlotExport(loaded.listing, exportIndex);
    },
  };
}

function slotListOfProvenance(metadata: Record<string, unknown>): readonly unknown[] | null {
  if (Array.isArray(metadata.materialSlots)) return metadata.materialSlots;
  if (!Array.isArray(metadata.parts)) return null;
  return metadata.parts.flatMap(part => isPlainRecord(part) && Array.isArray(part.materialSlots) ? part.materialSlots as unknown[] : []);
}

interface ResolvedSlotMaterialRoot {
  readonly object: unknown;
  readonly materialClass: unknown;
  readonly exportIndex: unknown;
}

function resolvedSlotMaterialRoot(slot: unknown): ResolvedSlotMaterialRoot | undefined {
  if (!isPlainRecord(slot)) return undefined;
  if (isPlainRecord(slot.unsupportedMaterialAdapter)) {
    const adapter = slot.unsupportedMaterialAdapter;
    return { object: adapter.object, materialClass: adapter.class, exportIndex: adapter.exportIndex };
  }
  if (Array.isArray(slot.nativeMaterialGraph) && slot.nativeMaterialGraph.length > 0) {
    const root: unknown = slot.nativeMaterialGraph[0];
    return isPlainRecord(root) ? { object: root.object, materialClass: root.class, exportIndex: root.exportIndex } : undefined;
  }
  return { object: slot.texture, materialClass: Array.isArray(slot.nativeMaterialGraph) ? emptyMaterialGraphRootClass : undefined,
    exportIndex: slot.textureExportIndex };
}

function qualifiedSlotMaterialObject(asset: AssetPackage, index: number, materialObject: unknown): string | null {
  if (materialObject === undefined || materialObject === null) return null;
  if (typeof materialObject !== "string" || !ue2ObjectPathPattern.test(materialObject)) {
    throw new Error(`Native actor ${asset.manifest.id} material slot ${index} names ${JSON.stringify(materialObject)}, which is no qualified object name.`);
  }
  return materialObject;
}

function slotMaterialExportIndex(asset: AssetPackage, index: number, root: ResolvedSlotMaterialRoot | undefined): number | null {
  if (root === undefined || root.exportIndex === undefined || root.exportIndex === null) return null;
  if (!isExportIndex(root.exportIndex)) {
    throw new Error(`Native actor ${asset.manifest.id} material slot ${index} names ${JSON.stringify(root.exportIndex)}, which is no export index.`);
  }
  return root.exportIndex;
}

export function readActorModelSlotSourceObjects(asset: AssetPackage): ActorModelSlotSourceObjects {
  const metadata = readActorModelProvenanceMetadata(asset);
  const slots = metadata === null ? null : slotListOfProvenance(metadata);
  if (slots === null || slots.length === 0) return { kind: "absent" };
  const roots = slots.map(resolvedSlotMaterialRoot);
  return { kind: "slots", sourceObjects: roots.map((root, index) => qualifiedSlotMaterialObject(asset, index, root?.object)),
    exportIndexes: roots.map((root, index) => slotMaterialExportIndex(asset, index, root)) };
}

export function readActorModelSlotZeroMaterialRoot(asset: AssetPackage): ActorModelSlotMaterialRoot | null {
  const metadata = readActorModelProvenanceMetadata(asset);
  const slots = metadata === null ? null : slotListOfProvenance(metadata);
  if (slots === null) throw new Error(`Native actor ${asset.manifest.id} serves no provenance material slot list.`);
  const root = resolvedSlotMaterialRoot(slots[0]);
  if (root === undefined) return null;
  const object = qualifiedSlotMaterialObject(asset, 0, root.object);
  if (object === null) return null;
  if (typeof root.materialClass !== "string" || root.materialClass === "") {
    throw new Error(`Native actor ${asset.manifest.id} material slot 0 ${object} serves no material class.`);
  }
  return { object, materialClass: root.materialClass };
}
