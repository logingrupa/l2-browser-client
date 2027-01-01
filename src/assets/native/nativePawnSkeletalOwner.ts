import { isPlainRecord } from "../../scene/world/nativeManifestRecordGuards";
import type { AssetPackage } from "../package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "./actorModelProvenanceMetadata";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { ue2ObjectPathPattern } from "./nativeCatalogRecords";

export interface NativePawnSkeletalOwner {
  readonly meshIdentity: string | null;
  readonly drawScale: number | null;
  readonly originZ: number | null;
}

export const unboundNativePawnSkeletalOwner: NativePawnSkeletalOwner = { meshIdentity: null, drawScale: null, originZ: null };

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
  const metadata = readActorModelProvenanceMetadata(asset);
  if (metadata === null || !Array.isArray(metadata.parts)) return null;
  const meshIdentities = [...new Set(metadata.parts.flatMap(part => classMeshObjectOfPart(asset, part) ?? []))];
  if (meshIdentities.length > 1) {
    throw new Error(`Native pawn model ${asset.manifest.id} cites more than one class ${classMeshProperty} default: ${meshIdentities.join(", ")}.`);
  }
  return meshIdentities[0] ?? null;
}

function meshOriginZOfPart(asset: AssetPackage, part: unknown): number | null {
  const transform = isPlainRecord(part) && isPlainRecord(part.nativeMeshTransform) ? part.nativeMeshTransform : null;
  if (transform === null) return null;
  const origin = transform.MeshOrigin;
  if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(value => typeof value === "number" && Number.isFinite(value))) {
    throw new Error(`Native pawn model ${asset.manifest.id} serves a nativeMeshTransform.MeshOrigin that is no finite 3-vector.`);
  }
  return origin[2] as number;
}

export function readNativePawnMeshOriginZ(asset: AssetPackage, meshIdentity: string): number | null {
  const metadata = readActorModelProvenanceMetadata(asset);
  if (metadata === null || !Array.isArray(metadata.parts)) return null;
  const meshParts = metadata.parts.filter(part => isPlainRecord(part) && typeof part.sourceObject === "string"
    && part.sourceObject.toLowerCase() === meshIdentity.toLowerCase());
  const originZs = [...new Set(meshParts.flatMap(part => meshOriginZOfPart(asset, part) ?? []))];
  if (originZs.length > 1) throw new Error(`Native pawn model ${asset.manifest.id} serves more than one MeshOrigin for ${meshIdentity}: ${originZs.join(", ")}.`);
  return originZs[0] ?? null;
}

export function readNativePlayerDrawScale(profile: Pick<NativePlayerProfile, "sourceEvidence">): number | null {
  const classChain = profile.sourceEvidence.classChain;
  const presentation = isPlainRecord(classChain) && isPlainRecord(classChain.presentation) ? classChain.presentation : null;
  const drawScale = presentation !== null && isPlainRecord(presentation.drawScale) ? presentation.drawScale.value : undefined;
  return typeof drawScale === "number" && Number.isFinite(drawScale) && drawScale > 0 ? drawScale : null;
}

export function readNativePlayerSkeletalOwner(profile: Pick<NativePlayerProfile, "sourceEvidence">, asset: AssetPackage): NativePawnSkeletalOwner {
  const meshIdentity = readNativePawnClassMeshIdentity(asset);
  return { meshIdentity, drawScale: readNativePlayerDrawScale(profile), originZ: meshIdentity === null ? null : readNativePawnMeshOriginZ(asset, meshIdentity) };
}
