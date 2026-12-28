import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "./actorModelProvenanceMetadata";
import { hasExactKeys, isPlainRecord, nativeTileSha256Pattern } from "../../scene/world/nativeManifestRecordGuards";
import { fetchVerifiedNativeResource } from "./fetchVerifiedNativeResource";
import { materialExportIndexSeparator, readMaterialProgramCatalogRecord, ue2ObjectPathPattern, type NativeMaterialProgramCatalogRecord } from "./nativeCatalogRecords";
import type { NativeCatalog } from "./readNativeCatalog";

export interface ActorMaterialProgramListing {
  readonly sourceObject: string;
  readonly programMaterialId: string | null;
  readonly rootPorted: boolean;
  readonly gapReasons: readonly string[];
}

export type ActorSlotProgramJoin =
  | { readonly kind: "program"; readonly sourceObject: string; readonly programMaterialId: string }
  | { readonly kind: "gap"; readonly sourceObject: string | null; readonly reasons: readonly string[] };

export interface ActorMaterialPrograms {
  joinSlot(sourceObject: string | null, signal: AbortSignal): Promise<ActorSlotProgramJoin>;
}

export type ActorModelSlotSourceObjects = { readonly kind: "slots"; readonly sourceObjects: readonly (string | null)[] } | { readonly kind: "absent" };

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
const listingInvalidReasonPrefix = "actor-material-program-invalid:";
const listingKind = "native-actor-material-program";
const listingSchemaVersion = 1;
const listingFields = ["kind", "schemaVersion", "sourceObject", "program", "rootPorted", "gapReasons", "files"];
const programPinFields = ["directory", "programSha256"];

const sourceObjectKey = (sourceObject: string) => sourceObject.toLowerCase();
const materialPathOfSourceIdentity = (sourceIdentity: string) => sourceIdentity.split(materialExportIndexSeparator, 1)[0]!;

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
  if (!hasExactKeys(input, listingFields) || input.kind !== listingKind || input.schemaVersion !== listingSchemaVersion) {
    listingError(label, `must be a ${listingKind} schema ${listingSchemaVersion} listing holding exactly ${listingFields.join(", ")}.`);
  }
  if (input.sourceObject !== expectedSourceObject) listingError(label, `names source object ${JSON.stringify(input.sourceObject)}.`);
  if (!isPlainRecord(input.files)) listingError(label, "files must be an object.");
  if (typeof input.rootPorted !== "boolean") listingError(label, "rootPorted must be a boolean.");
  if (!Array.isArray(input.gapReasons) || !input.gapReasons.every(reason => typeof reason === "string" && reason)) {
    listingError(label, "gapReasons must be a list of reasons.");
  }
  const programMaterialId = parseProgramPin(input.program, label);
  if (input.rootPorted && programMaterialId === null) listingError(label, "names a ported root without a program.");
  if (!input.rootPorted && input.gapReasons.length === 0) listingError(label, "names an unported root without a gap reason.");
  return { sourceObject: expectedSourceObject, programMaterialId, rootPorted: input.rootPorted, gapReasons: [...input.gapReasons as string[]] };
}

function joinOfListing(listing: ActorMaterialProgramListing): ActorSlotProgramJoin {
  if (listing.programMaterialId === null || !listing.rootPorted) return { kind: "gap", sourceObject: listing.sourceObject, reasons: listing.gapReasons };
  return { kind: "program", sourceObject: listing.sourceObject, programMaterialId: listing.programMaterialId };
}

async function loadListingJoin(record: NativeMaterialProgramCatalogRecord, signal: AbortSignal): Promise<ActorSlotProgramJoin> {
  try {
    const bytes = await fetchVerifiedNativeResource(record.manifest, record.manifestSha256, signal, record.manifestBytes);
    const listing: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return joinOfListing(parseActorMaterialProgramListing(listing, record.sourceObject));
  } catch (error) {
    signal.throwIfAborted();
    return { kind: "gap", sourceObject: record.sourceObject, reasons: [`${listingInvalidReasonPrefix}${error instanceof Error ? error.message : String(error)}`] };
  }
}

export function actorMaterialProgramsOfCatalog(catalog: Pick<NativeCatalog, "materialPrograms">): ActorMaterialPrograms {
  const recordsBySourceObject = new Map<string, NativeMaterialProgramCatalogRecord>();
  for (const value of catalog.materialPrograms) {
    const record = readMaterialProgramCatalogRecord(value);
    if (recordsBySourceObject.has(sourceObjectKey(record.sourceObject))) throw new Error(`Native catalog materialPrograms lists ${record.sourceObject} twice.`);
    recordsBySourceObject.set(sourceObjectKey(record.sourceObject), record);
  }
  const loadedJoins = new Map<string, ActorSlotProgramJoin>();
  return {
    async joinSlot(sourceObject, signal) {
      if (sourceObject === null) return { kind: "gap", sourceObject, reasons: [actorSlotMaterialNoneReason] };
      const record = recordsBySourceObject.get(sourceObjectKey(sourceObject))
        ?? recordsBySourceObject.get(sourceObjectKey(materialPathOfSourceIdentity(sourceObject)));
      if (record === undefined) return { kind: "gap", sourceObject, reasons: [actorSlotMaterialUnlistedReason] };
      const recordKey = sourceObjectKey(record.sourceObject);
      const loaded = loadedJoins.get(recordKey) ?? await loadListingJoin(record, signal);
      loadedJoins.set(recordKey, loaded);
      return loaded;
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

function slotMaterialSourceIdentity(asset: AssetPackage, index: number, root: ResolvedSlotMaterialRoot | undefined): string | null {
  const materialObject = qualifiedSlotMaterialObject(asset, index, root?.object);
  if (materialObject === null || root === undefined || root.exportIndex === undefined) return materialObject;
  if (typeof root.exportIndex !== "number" || !Number.isSafeInteger(root.exportIndex) || root.exportIndex < 1) {
    throw new Error(`Native actor ${asset.manifest.id} material slot ${index} names ${materialObject} at ${JSON.stringify(root.exportIndex)}, which is no export index.`);
  }
  return `${materialObject}${materialExportIndexSeparator}${root.exportIndex}`;
}

export function readActorModelSlotSourceObjects(asset: AssetPackage): ActorModelSlotSourceObjects {
  const metadata = readActorModelProvenanceMetadata(asset);
  const slots = metadata === null ? null : slotListOfProvenance(metadata);
  if (slots === null || slots.length === 0) return { kind: "absent" };
  return { kind: "slots", sourceObjects: slots.map((slot, index) => slotMaterialSourceIdentity(asset, index, resolvedSlotMaterialRoot(slot))) };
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
