import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { AssetPackage } from "../package/readAssetPackage";

export const nativeWeightsSourceFile = "native-weights-source.json";

export const actorSectionKindReasons = {
  unstaged: "actor-section-kind-unstaged",
  unmapped: "actor-section-kind-unmapped",
  mixed: "actor-section-kind-mixed",
  sectionless: "actor-section-kind-sectionless",
} as const;

export type ActorSectionKind =
  | { readonly kind: "smooth" }
  | { readonly kind: "rigid" }
  | { readonly kind: "unresolved"; readonly reason: string };

export type ActorPartSectionKinds = (partName: string) => ActorSectionKind;

const smooth: ActorSectionKind = { kind: "smooth" };
const rigid: ActorSectionKind = { kind: "rigid" };
const unstaged: ActorSectionKind = { kind: "unresolved", reason: actorSectionKindReasons.unstaged };
const unmapped: ActorSectionKind = { kind: "unresolved", reason: actorSectionKindReasons.unmapped };
const mixed: ActorSectionKind = { kind: "unresolved", reason: actorSectionKindReasons.mixed };
const sectionless: ActorSectionKind = { kind: "unresolved", reason: actorSectionKindReasons.sectionless };
const sectionKindsByAsset = new WeakMap<Pick<AssetPackage, "files">, ActorPartSectionKinds>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sectionCount(part: Record<string, unknown>, field: "softSections" | "rigidSections"): number {
  const sections = part[field];
  if (sections === null || sections === undefined) return 0;
  if (!Array.isArray(sections) || !sections.every(section => isRecord(section) && Number.isSafeInteger(section.numFaces) && Number(section.numFaces) > 0)) {
    throw new Error(`Native weights source part ${String(part.sourceObject)} has an invalid ${field} list.`);
  }
  return sections.length;
}

function partSectionKind(part: Record<string, unknown>): ActorSectionKind {
  const soft = sectionCount(part, "softSections"), rigidSections = sectionCount(part, "rigidSections");
  if (soft > 0 && rigidSections > 0) return mixed;
  if (soft > 0) return smooth;
  return rigidSections > 0 ? rigid : sectionless;
}

function decodeNativeSectionKinds(bytes: Uint8Array): ReadonlyMap<string, ActorSectionKind> {
  const document: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isRecord(document) || !Array.isArray(document.parts)) throw new Error(`${nativeWeightsSourceFile} has no parts list.`);
  const kinds = new Map<string, ActorSectionKind>();
  for (const part of document.parts) {
    if (!isRecord(part) || typeof part.sourceObject !== "string" || part.sourceObject.length === 0) throw new Error(`${nativeWeightsSourceFile} has a part without a source object.`);
    const partName = part.sourceObject.split(".").at(-1)!;
    if (kinds.has(partName)) throw new Error(`${nativeWeightsSourceFile} names part ${partName} more than once.`);
    kinds.set(partName, partSectionKind(part));
  }
  return kinds;
}

export function readNativeSectionKinds(asset: Pick<AssetPackage, "files">): ActorPartSectionKinds {
  const cached = sectionKindsByAsset.get(asset);
  if (cached !== undefined) return cached;
  const bytes = asset.files.get(nativeWeightsSourceFile);
  const kinds = bytes === undefined ? null : decodeNativeSectionKinds(bytes);
  const sectionKindOf: ActorPartSectionKinds = partName => kinds === null ? unstaged : kinds.get(partName) ?? unmapped;
  sectionKindsByAsset.set(asset, sectionKindOf);
  return sectionKindOf;
}

export function readMeshSectionKinds(asset: Pick<AssetPackage, "files">, parts: ReadonlyMap<string, readonly AbstractMesh[]>): (mesh: AbstractMesh) => ActorSectionKind {
  const sectionKindOfPart = readNativeSectionKinds(asset), partOfMesh = new Map<AbstractMesh, string>();
  for (const [partName, primitives] of parts) for (const primitive of primitives) partOfMesh.set(primitive, partName);
  return mesh => {
    const partName = partOfMesh.get(mesh);
    return partName === undefined ? unmapped : sectionKindOfPart(partName);
  };
}
