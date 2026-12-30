export interface ServedMeleeClipReference {
  readonly key: string;
  readonly status: string;
  readonly matchingExportedClips: readonly { readonly name: string }[];
}

export interface MeleeAttackPickProfile {
  readonly npcId: number;
  readonly animationFamilyClips?: { readonly clipResolution: { readonly references: readonly ServedMeleeClipReference[] } };
}

export interface DistinctMeleeAttackNpc<Profile extends MeleeAttackPickProfile> {
  readonly profile: Profile;
  readonly weaponType: number;
  readonly drawnClips: readonly string[];
}

const swordAttackFields = ["Atk01AnimName", "Atk02AnimName", "Atk03AnimName"] as const;

function boundSwordAttackClips(profile: MeleeAttackPickProfile, weaponType: number, boundStatuses: ReadonlySet<string>): readonly string[] | null {
  const references = profile.animationFamilyClips?.clipResolution.references ?? [];
  const clips = swordAttackFields.map(field => {
    const reference = references.find(candidate => candidate.key === `${field}[${weaponType}]`);
    return reference !== undefined && boundStatuses.has(reference.status) ? reference.matchingExportedClips[0]?.name ?? null : null;
  });
  return clips.every((clip): clip is string => clip !== null) ? clips : null;
}

export function pickNpcWithDistinctMeleeAttackClips<Profile extends MeleeAttackPickProfile>(profiles: readonly Profile[], weaponTypes: readonly number[],
  boundStatuses: ReadonlySet<string>): DistinctMeleeAttackNpc<Profile> | null {
  for (const profile of profiles) {
    for (const weaponType of weaponTypes) {
      const drawnClips = boundSwordAttackClips(profile, weaponType, boundStatuses);
      if (drawnClips !== null && new Set(drawnClips).size > 1) return { profile, weaponType, drawnClips };
    }
  }
  return null;
}
