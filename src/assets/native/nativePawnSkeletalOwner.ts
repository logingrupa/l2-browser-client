import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { AssetPackage } from "../package/readAssetPackage";
import { decodeUtf8Json } from "./decodeUtf8Json";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { ue2ObjectPathPattern } from "./nativeCatalogRecords";

export interface NativePawnSkeletalOwner {
  readonly meshIdentity: string | null;
  readonly drawScale: number | null;
}

export const unboundNativePawnSkeletalOwner: NativePawnSkeletalOwner = { meshIdentity: null, drawScale: null };

const provenanceFileName = "provenance.json";
const classMeshProperty = "Mesh";
const skeletalMeshClass = "SkeletalMesh";

function classMeshObjectOfPart(asset: AssetPackage, part: unknown): string | null {
  const attachment = isPlainRecord(part) && isPlainRecord(part.rigidAttachment) ? part.rigidAttachment : null;
  const evidence = attachment !== null && isPlainRecord(attachment.sourceEvidence) ? attachment.sourceEvidence : null;
  if (evidence === null || !Array.isArray(evidence.meshPath) || evidence.meshPath.length !== 1 || evidence.meshPath[0] !== classMeshProperty) return null;
  const mesh = evidence.mesh;
  if (!isPlainRecord(mesh) || mesh.class !== skeletalMeshClass || typeof mesh.object !== "string" || !ue2ObjectPathPattern.test(mesh.object)) {
    throw new Error(`Native pawn model ${asset.manifest.id} cites a class ${classMeshProperty} default that is no qualified ${skeletalMeshClass}.`);
  }
  return mesh.object;
}

export function readNativePawnClassMeshIdentity(asset: AssetPackage): string | null {
  const bytes = asset.files.get(provenanceFileName);
  if (bytes === undefined) return null;
  const provenance = decodeUtf8Json(bytes, () => new Error(`Native pawn model ${asset.manifest.id} ${provenanceFileName} is not UTF-8 JSON.`));
  const metadata = isPlainRecord(provenance) && isPlainRecord(provenance.metadata) ? provenance.metadata : null;
  if (metadata === null || !Array.isArray(metadata.parts)) return null;
  const meshIdentities = [...new Set(metadata.parts.flatMap(part => classMeshObjectOfPart(asset, part) ?? []))];
  if (meshIdentities.length > 1) {
    throw new Error(`Native pawn model ${asset.manifest.id} cites more than one class ${classMeshProperty} default: ${meshIdentities.join(", ")}.`);
  }
  return meshIdentities[0] ?? null;
}

export function readNativePlayerDrawScale(profile: Pick<NativePlayerProfile, "sourceEvidence">): number | null {
  const classChain = profile.sourceEvidence.classChain;
  const presentation = isPlainRecord(classChain) && isPlainRecord(classChain.presentation) ? classChain.presentation : null;
  const drawScale = presentation !== null && isPlainRecord(presentation.drawScale) ? presentation.drawScale.value : undefined;
  return typeof drawScale === "number" && Number.isFinite(drawScale) && drawScale > 0 ? drawScale : null;
}

export function readNativePlayerSkeletalOwner(profile: Pick<NativePlayerProfile, "sourceEvidence">, asset: AssetPackage): NativePawnSkeletalOwner {
  return { meshIdentity: readNativePawnClassMeshIdentity(asset), drawScale: readNativePlayerDrawScale(profile) };
}
