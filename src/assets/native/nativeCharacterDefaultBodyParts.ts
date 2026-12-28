import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "./actorModelProvenanceMetadata";
import { armorRenderSlots, type ArmorRenderSlot } from "./nativeArmorRenderSlots";

export const characterBodyMeshSlotUnservedReasonPrefix = "character-body-mesh-slot-unserved:";

export const characterDefaultBodyPartRule = "without an item a render slot draws the chargrp default: slot 0 body_mesh[3] User+0x160, 1 body_mesh[1]"
  + " +0x158, 2 body_mesh[0] +0x154, 3 body_mesh[2] +0x15c (verified-equipment.md Q6, EQ-1 q4 f84691ad); the DDF fields body_mesh1 to body_mesh4"
  + " are native [0] to [3], so slot 2 is body_mesh1, 1 body_mesh2, 3 body_mesh3 and 0 body_mesh4, read from the meshPath"
  + " [Char, row, body_mesh, body_meshN] the character package provenance cites on each assembly part";

const bodyMeshCollection = "body_mesh";
const bodyMeshPathLength = 4;

const bodyMeshFieldOfArmorRenderSlot: Readonly<Record<ArmorRenderSlot, string>> = { 0: "body_mesh4", 1: "body_mesh2", 2: "body_mesh1", 3: "body_mesh3" };
const bodyMeshFields: ReadonlySet<string> = new Set(Object.values(bodyMeshFieldOfArmorRenderSlot));

export type CharacterDefaultBodyPart =
  | { readonly status: "served"; readonly slot: ArmorRenderSlot; readonly bodyMeshField: string; readonly sourceObject: string }
  | { readonly status: "gap"; readonly slot: ArmorRenderSlot; readonly bodyMeshField: string; readonly reason: string };

interface ServedBodyMeshPart {
  readonly bodyMeshField: string;
  readonly chargrpRow: number;
  readonly sourceObject: string;
}

function refuseBodyMeshPart(asset: AssetPackage, index: number, problem: string): never {
  throw new Error(`Native character ${asset.manifest.id} provenance part ${index} ${problem}`);
}

function assemblyMembers(asset: AssetPackage): ReadonlySet<string> {
  const assembly: unknown = asset.manifest.source.assembly;
  if (!Array.isArray(assembly) || !assembly.every(member => typeof member === "string")) {
    throw new Error(`Native character ${asset.manifest.id} declares no source assembly of part objects.`);
  }
  return new Set(assembly);
}

function readServedBodyMeshPart(asset: AssetPackage, part: unknown, index: number, members: ReadonlySet<string>): ServedBodyMeshPart | null {
  if (!isPlainRecord(part)) refuseBodyMeshPart(asset, index, "is not an object.");
  if (part.sourceBinding === undefined) return null;
  const binding = part.sourceBinding;
  if (!isPlainRecord(binding) || !Array.isArray(binding.meshPath)) refuseBodyMeshPart(asset, index, "has a sourceBinding without a meshPath list.");
  const meshPath: readonly unknown[] = binding.meshPath;
  if (meshPath[2] !== bodyMeshCollection) return null;
  const [collection, chargrpRow, , bodyMeshField] = meshPath;
  if (meshPath.length !== bodyMeshPathLength || typeof collection !== "string" || !Number.isSafeInteger(chargrpRow) || (chargrpRow as number) < 0
    || typeof bodyMeshField !== "string" || !bodyMeshFields.has(bodyMeshField)) {
    refuseBodyMeshPart(asset, index, `has the meshPath ${JSON.stringify(meshPath)}, which is no [collection, row, body_mesh, body_mesh1 to body_mesh4].`);
  }
  const sourceObject = part.sourceObject;
  if (typeof sourceObject !== "string" || !members.has(sourceObject)) {
    refuseBodyMeshPart(asset, index, `${bodyMeshField} names ${JSON.stringify(sourceObject)}, which is no member of the source assembly.`);
  }
  if (binding.meshReference !== sourceObject) {
    refuseBodyMeshPart(asset, index, `${bodyMeshField} cites the meshReference ${JSON.stringify(binding.meshReference)} for ${sourceObject}.`);
  }
  return { bodyMeshField, chargrpRow: chargrpRow as number, sourceObject };
}

function readServedBodyMeshParts(asset: AssetPackage): ReadonlyMap<string, ServedBodyMeshPart> {
  const metadata = readActorModelProvenanceMetadata(asset);
  if (metadata === null || metadata.parts === undefined) return new Map();
  if (!Array.isArray(metadata.parts)) throw new Error(`Native character ${asset.manifest.id} provenance metadata.parts is not a list.`);
  const members = assemblyMembers(asset), served = new Map<string, ServedBodyMeshPart>();
  metadata.parts.forEach((part: unknown, index: number) => {
    const bodyMeshPart = readServedBodyMeshPart(asset, part, index, members);
    if (bodyMeshPart === null) return;
    if (served.has(bodyMeshPart.bodyMeshField)) refuseBodyMeshPart(asset, index, `serves ${bodyMeshPart.bodyMeshField} a second time.`);
    const partOfOtherRow = [...served.values()].find(other => other.chargrpRow !== bodyMeshPart.chargrpRow);
    if (partOfOtherRow !== undefined) {
      refuseBodyMeshPart(asset, index, `cites chargrp row ${bodyMeshPart.chargrpRow}, but ${partOfOtherRow.bodyMeshField} cites row ${partOfOtherRow.chargrpRow}.`);
    }
    served.set(bodyMeshPart.bodyMeshField, bodyMeshPart);
  });
  return served;
}

export function readCharacterDefaultBodyParts(asset: AssetPackage): readonly CharacterDefaultBodyPart[] {
  const served = readServedBodyMeshParts(asset);
  return armorRenderSlots.map((slot): CharacterDefaultBodyPart => {
    const bodyMeshField = bodyMeshFieldOfArmorRenderSlot[slot], part = served.get(bodyMeshField);
    if (part === undefined) return { status: "gap", slot, bodyMeshField, reason: `${characterBodyMeshSlotUnservedReasonPrefix}${bodyMeshField}` };
    return { status: "served", slot, bodyMeshField, sourceObject: part.sourceObject };
  });
}
