import type { NativeCatalogIndex, NativeCatalogLookup, NativeSkillSoundRowJoin } from "../../../src/assets/native/nativeCatalogIndex";
import type { NativeCombatAudioBundle, NativeCombatSelection } from "../../../src/audio/loadNativeCombatAudio";

export const servedPowerStrikeRowEntityKey = "skill-sound-row:2";
export const servedPowerStrikeRowBundleKey = "actor-sounds:skill-sound-row:2";
const servedPowerStrikeManifestSha256 = "eacb1eb95170915917da3660dc1c6632846c784699ff49ac99040beb3c04c8b6";
export const servedPowerStrikeCastSoundKey = "native-combat:cf7d6fe320d0824e839407fa2f4fab020a522f28c9d313e0afc57ff68dc3d826";
export const servedPowerStrikeShotSoundKey = "native-combat:34f2c685189c4103448f363396e10a245ca002c9dcb7a2ebfb14b055de214466";
export const servedPowerStrikeVolumeByte = 250;
export const servedPowerStrikeRadiusUnits = 40;
export const powerStrikeRowJoin: NativeSkillSoundRowJoin = { skillId: 3, level: 1, stageByRole: { cast: 1, shot: 2 } };

function memberSelection(role: string, member: number, field: string, reference: string, object: string, key: string,
  numeric: Readonly<Record<string, number>>): NativeCombatSelection {
  const id = `skill-sound-row-2-skillsoundgrp-${role}-member-${member}`;
  return { id, kind: "skill", label: `skillsoundgrp row 2 (skill 3 level 1) ${role} member ${member}`, table: "skillsoundgrp", rowOrdinal: 2, skillId: 3, level: 1,
    numeric, roles: { [role]: { selection: id, table: "skillsoundgrp", field, unadmitted: [],
      slots: [{ index: 0, reference, object, status: "unique-package-leaf-candidate", sourcePointer: `/data/skillsound/2/${field}`, key }] } } };
}

export function skillSoundMemberSelection(role: string, member: number, key: string, numeric: Readonly<Record<string, number>>): NativeCombatSelection {
  return memberSelection(role, member, `fixture_${role}_sound_${member}`, `Fixture.${role}_${member}`, `fixture.skillsound.${role}_${member}`, key, numeric);
}

export function skillSoundCasterMeshTypeSelection(role: "cast" | "shot", meshType: number, meshClass: string, key: string,
  numeric: Readonly<Record<string, number>>, unadmittedIndexes: readonly number[] = []): NativeCombatSelection {
  const id = `skill-sound-row-2-skillsoundgrp-${role}-caster-mesh-type-${meshType}`;
  return { id, kind: "skill", label: `skillsoundgrp row 2 (skill 3 level 1) ${role} caster mesh type ${meshType} (${meshClass})`, table: "skillsoundgrp",
    rowOrdinal: 2, skillId: 3, level: 1, sourceObject: meshClass, numeric, roles: { [role]: { selection: id, table: "skillsoundgrp", field: `throw_bank_${meshType}`,
      unadmitted: unadmittedIndexes.map(index => ({ index, reference: `Fixture.unadmitted_${meshType}_${index}`, status: "unresolved" })),
      slots: [{ index: 0, reference: `Fixture.throw_${meshType}`, object: `fixture.voice.throw_${meshType}`, status: "exact-identity",
        sourcePointer: `/data/skillsound/2/throw_bank_${meshType}`, key }] } } };
}

export function skillSoundRowBundle(selections: readonly NativeCombatSelection[]): NativeCombatAudioBundle {
  const keys = [...new Set(selections.flatMap(selection => Object.values(selection.roles).flatMap(soundSet => soundSet.slots.map(slot => slot.key))))];
  return { id: servedPowerStrikeRowBundleKey, manifestSha256: servedPowerStrikeManifestSha256, configNumbers: new Map(), selections: [...selections],
    sounds: keys.map((key, index) => ({ key, bytes: new Uint8Array([index + 1]) })) };
}

export function servedPowerStrikeRowBundle(numeric: Readonly<Record<string, number>> = { soundVolume: servedPowerStrikeVolumeByte,
  soundRadius: servedPowerStrikeRadiusUnits }): NativeCombatAudioBundle {
  return skillSoundRowBundle([
    memberSelection("cast", 0, "spelleffect_sound_1", "SkillSound.power_strike_cast", "skillsound.power_strike.power_strike_cast", servedPowerStrikeCastSoundKey, numeric),
    memberSelection("shot", 0, "spelleffect_sound_2", "SkillSound.power_strike_shot", "skillsound.power_strike.power_strike_shot", servedPowerStrikeShotSoundKey, numeric),
  ]);
}

export function skillSoundRowCatalogIndex(rows: readonly { readonly entityCatalogKey: string; readonly join?: NativeSkillSoundRowJoin }[]):
  Pick<NativeCatalogIndex, "keys" | "lookup"> {
  const lookups = new Map<string, NativeCatalogLookup>(rows.map(row => [`actor-sounds:${row.entityCatalogKey}`, { status: "converted",
    key: `actor-sounds:${row.entityCatalogKey}`, namedGaps: [],
    record: { entityCatalogKey: row.entityCatalogKey, ...(row.join === undefined ? {} : { skillSoundRow: row.join }) } }]));
  return {
    keys: prefix => [...lookups.keys()].filter(key => key.startsWith(prefix)).sort(),
    lookup: key => lookups.get(key) ?? { status: "not-in-catalog", key, reason: "not in catalog" },
  };
}
