import type { AssetPackage } from "../package/readAssetPackage";
import type { NativePlayerProfile } from "./loadNativePlayerProfiles";
import { readRetainedGlbBoneIdentity } from "./nativeGlbBoneIdentity";

export const actorClassDefaultBoneProperties = ["RightHandBone", "LeftHandBone", "RightArmBone", "LeftArmBone"] as const;
export type ActorClassDefaultBoneProperty = typeof actorClassDefaultBoneProperties[number];

export type BoneAnchorProfile = Pick<NativePlayerProfile, "sourceObject" | "sourceEvidence">;

export interface NativeBoneAnchorSelection {
  readonly binding: { readonly boneProperty: ActorClassDefaultBoneProperty; readonly sourceObject: string; readonly boneName: string } | null;
  readonly reason: string | null;
  readonly sourceClass: string | null;
  readonly modelSha256: string | null;
}

const classTemplateMappingUndecodedReason = "class-template-mapping-undecoded";

function unresolvedBoneSelection(reason: string): NativeBoneAnchorSelection {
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

export function resolveNativeCharacterBoneAnchor(profile: BoneAnchorProfile | undefined, asset: AssetPackage,
  boneProperty: ActorClassDefaultBoneProperty): NativeBoneAnchorSelection {
  const boneUnresolvedReason = `actor-default-unresolved:${boneProperty}`;
  const classDefaults = profile?.sourceEvidence.actorClassDefaults;
  if (profile === undefined || classDefaults === undefined) return unresolvedBoneSelection(boneUnresolvedReason);
  if (typeof classDefaults !== "object" || classDefaults === null || Array.isArray(classDefaults)) {
    return unresolvedBoneSelection(classTemplateMappingUndecodedReason);
  }
  const { class: sourceClass, [boneProperty]: boneName } = classDefaults as Record<string, unknown>;
  if (typeof sourceClass !== "string" || !sourceClass) return unresolvedBoneSelection(classTemplateMappingUndecodedReason);
  if (typeof boneName !== "string" || !boneName) return unresolvedBoneSelection(boneUnresolvedReason);
  const modelSha256 = singleModelFileSha256(asset);
  if (modelSha256 === null || !sourceSkinHasJoint(asset, profile.sourceObject, boneName)) return unresolvedBoneSelection(boneUnresolvedReason);
  return { binding: { boneProperty, sourceObject: profile.sourceObject, boneName }, reason: null, sourceClass, modelSha256 };
}
