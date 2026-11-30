import type { AssetPackage } from "../package/readAssetPackage";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { readRetainedGlbBoneIdentity } from "./nativeGlbBoneIdentity";

export interface NativeHandAnchorSelection {
  binding: { id: "right-hand"; sourceObject: string; boneName: string } | null;
  reason: string | null;
  sourceClass: string | null;
  modelSha256: string | null;
}

const classTemplateMappingUndecodedReason = "class-template-mapping-undecoded";
const rightHandBoneUnresolvedReason = "actor-default-unresolved:RightHandBone";

function unresolvedHandSelection(reason: string): NativeHandAnchorSelection {
  return { binding: null, reason, sourceClass: null, modelSha256: null };
}

function singleModelFileSha256(asset: AssetPackage): string | null {
  const modelFiles = asset.manifest?.files?.filter(file => file.path === asset.manifest.model?.file);
  return modelFiles?.length === 1 ? modelFiles[0]!.sha256 : null;
}

function sourceSkinHasJoint(asset: AssetPackage, sourceObject: string, boneName: string): boolean {
  try {
    readRetainedGlbBoneIdentity(asset, sourceObject, boneName);
    return true;
  } catch {
    return false;
  }
}

export function resolveNativeCharacterHandAnchor(profile: Pick<NativePlayerProfile, "sourceObject" | "sourceEvidence"> | undefined, asset: AssetPackage): NativeHandAnchorSelection {
  const classDefaults = profile?.sourceEvidence.actorClassDefaults;
  if (profile === undefined || classDefaults === undefined) return unresolvedHandSelection(rightHandBoneUnresolvedReason);
  if (typeof classDefaults !== "object" || classDefaults === null || Array.isArray(classDefaults)) {
    return unresolvedHandSelection(classTemplateMappingUndecodedReason);
  }
  const { class: sourceClass, RightHandBone: rightHandBone } = classDefaults as Record<string, unknown>;
  if (typeof sourceClass !== "string" || !sourceClass) return unresolvedHandSelection(classTemplateMappingUndecodedReason);
  if (typeof rightHandBone !== "string" || !rightHandBone) return unresolvedHandSelection(rightHandBoneUnresolvedReason);
  const modelSha256 = singleModelFileSha256(asset);
  if (modelSha256 === null || !sourceSkinHasJoint(asset, profile.sourceObject, rightHandBone)) return unresolvedHandSelection(rightHandBoneUnresolvedReason);
  return { binding: { id: "right-hand", sourceObject: profile.sourceObject, boneName: rightHandBone }, reason: null, sourceClass, modelSha256 };
}
