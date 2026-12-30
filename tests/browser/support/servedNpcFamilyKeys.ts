import { boundAliasStatuses } from "../../../src/assets/native/nativeAnimationAliases";

export interface ServedClipReference {
  readonly key: string;
  readonly status: string;
  readonly matchingExportedClips: readonly { readonly name: string }[];
}

export interface ServedNpcProfile {
  readonly npcId: number;
  readonly modelCatalogId?: string;
  readonly animationFamilies?: { readonly gaps: readonly { readonly family: string; readonly reason: string }[] };
  readonly animationFamilyClips?: { readonly clipResolution: { readonly references: readonly ServedClipReference[] } };
  readonly animationRates?: { readonly arrays: Readonly<Record<string, { readonly values: readonly (number | null)[] }>> };
}

export type ExpectedKeySelection =
  | { readonly kind: "play"; readonly clip: string }
  | { readonly kind: "gap"; readonly reasonSuffix: string }
  | { readonly kind: "keep-current" };

export const boundReferenceStatuses: ReadonlySet<string> = new Set(boundAliasStatuses);

export const familyKey = (family: string, weaponType: number) => `${family}[${weaponType}]`;

export const servesAnimationFamilyClips = (profile: ServedNpcProfile) => profile.animationFamilyClips !== undefined;

export function expectedSelectionOfKey(profile: ServedNpcProfile, key: string): ExpectedKeySelection {
  const references = profile.animationFamilyClips?.clipResolution.references;
  if (references === undefined) throw new Error(`npc:${profile.npcId} serves no animation family clips, so ${key} has no expected selection.`);
  const reference = references.find(candidate => candidate.key === key);
  if (reference !== undefined) {
    if (!boundReferenceStatuses.has(reference.status)) return { kind: "gap", reasonSuffix: `${key}:${reference.status}` };
    const boundClip = reference.matchingExportedClips[0];
    if (boundClip === undefined) throw new Error(`npc:${profile.npcId} binds ${key} to no exported clip.`);
    return { kind: "play", clip: boundClip.name };
  }
  const family = key.slice(0, key.indexOf("["));
  const familyGap = profile.animationFamilies?.gaps.find(gap => gap.family === family);
  return familyGap === undefined ? { kind: "keep-current" } : { kind: "gap", reasonSuffix: `${key}:${familyGap.reason}` };
}
