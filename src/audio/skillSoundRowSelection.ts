import { actorSoundsCatalogKey, type NativeCatalogIndex, type NativeSkillSoundRowJoin } from "../assets/native/nativeCatalogIndex";

export const skillSoundRowJoinUnstagedReason = "skill-sound-row-join-unstaged";
const skillSoundRowBundleKeyPrefix = actorSoundsCatalogKey("skill-sound-row:");
const skillSoundFallbackLevel = 1;

export interface SkillSoundRowCandidate {
  readonly bundleKey: string;
  readonly entityCatalogKey: string;
  readonly join: NativeSkillSoundRowJoin;
}

export type SkillSoundRowSelection =
  | { readonly status: "selected"; readonly row: SkillSoundRowCandidate; readonly levelFallback: boolean }
  | { readonly status: "gap"; readonly reason: string };

export interface SkillSoundRowCatalog {
  select(skillId: number, level: number): SkillSoundRowSelection;
}

function selectionGap(reason: string): SkillSoundRowSelection {
  return { status: "gap", reason };
}

export function readSkillSoundRowCatalog(catalogIndex: Pick<NativeCatalogIndex, "keys" | "lookup">): SkillSoundRowCatalog {
  const rowsBySkill = new Map<number, SkillSoundRowCandidate[]>();
  let rowsWithoutJoin = 0;
  for (const bundleKey of catalogIndex.keys(skillSoundRowBundleKeyPrefix)) {
    const lookup = catalogIndex.lookup(bundleKey);
    if (lookup.status !== "converted" || !("entityCatalogKey" in lookup.record)) continue;
    const { entityCatalogKey, skillSoundRow } = lookup.record;
    if (skillSoundRow === undefined) { rowsWithoutJoin += 1; continue; }
    rowsBySkill.set(skillSoundRow.skillId, [...rowsBySkill.get(skillSoundRow.skillId) ?? [], { bundleKey, entityCatalogKey, join: skillSoundRow }]);
  }
  return {
    select(skillId, level) {
      if (rowsWithoutJoin > 0) return selectionGap(skillSoundRowJoinUnstagedReason);
      const rowsOfSkill = rowsBySkill.get(skillId) ?? [];
      const rowsOfLevel = rowsOfSkill.filter(row => row.join.level === level);
      const chosenRows = rowsOfLevel.length > 0 ? rowsOfLevel : rowsOfSkill.filter(row => row.join.level === skillSoundFallbackLevel);
      if (chosenRows.length > 1) return selectionGap(`skill-sound-row-ambiguous:${skillId}`);
      const chosenRow = chosenRows[0];
      if (chosenRow === undefined) return selectionGap(`skill-sound-row-unresolved:${skillId}:${level}`);
      return { status: "selected", row: chosenRow, levelFallback: rowsOfLevel.length === 0 };
    },
  };
}
