import { actorSoundsCatalogKey, type NativeCatalogIndex, type NativeSkillSoundRowJoin } from "../assets/native/nativeCatalogIndex";

export const skillSoundRowJoinUnstagedReason = "skill-sound-row-join-unstaged";
const skillSoundRowEntityKeyPrefix = "skill-sound-row:";
const skillSoundRowBundleKeyPrefix = actorSoundsCatalogKey(skillSoundRowEntityKeyPrefix);
const skillSoundFallbackLevel = 1;

export interface SkillSoundRowCandidate {
  readonly bundleKey: string;
  readonly entityCatalogKey: string;
  readonly rowIndex: number;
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

function rowIndexOf(entityCatalogKey: string): number | null {
  const rowIndex = Number(entityCatalogKey.slice(skillSoundRowEntityKeyPrefix.length));
  return entityCatalogKey.startsWith(skillSoundRowEntityKeyPrefix) && Number.isSafeInteger(rowIndex) && rowIndex >= 0 ? rowIndex : null;
}

export function readSkillSoundRowCatalog(catalogIndex: Pick<NativeCatalogIndex, "keys" | "lookup">): SkillSoundRowCatalog {
  const rowsBySkill = new Map<number, SkillSoundRowCandidate[]>();
  const catalogGaps = new Set<string>();
  for (const bundleKey of catalogIndex.keys(skillSoundRowBundleKeyPrefix)) {
    const lookup = catalogIndex.lookup(bundleKey);
    if (lookup.status !== "converted" || !("entityCatalogKey" in lookup.record)) continue;
    const { entityCatalogKey, skillSoundRow } = lookup.record;
    if (skillSoundRow === undefined) { catalogGaps.add(skillSoundRowJoinUnstagedReason); continue; }
    const rowIndex = rowIndexOf(entityCatalogKey);
    if (rowIndex === null) { catalogGaps.add(`skill-sound-row-index-unreadable:${bundleKey}`); continue; }
    rowsBySkill.set(skillSoundRow.skillId, [...rowsBySkill.get(skillSoundRow.skillId) ?? [], { bundleKey, entityCatalogKey, rowIndex, join: skillSoundRow }]);
  }
  const [firstCatalogGap] = catalogGaps;
  return {
    select(skillId, level) {
      if (firstCatalogGap !== undefined) return selectionGap(firstCatalogGap);
      const rowsOfSkill = [...rowsBySkill.get(skillId) ?? []].sort((left, right) => left.rowIndex - right.rowIndex);
      const lastRowOfLevel = rowsOfSkill.filter(row => row.join.level === level).at(-1);
      if (lastRowOfLevel !== undefined) return { status: "selected", row: lastRowOfLevel, levelFallback: false };
      const firstFallbackRow = rowsOfSkill.find(row => row.join.level === skillSoundFallbackLevel);
      if (firstFallbackRow === undefined) return selectionGap(`skill-sound-row-unresolved:${skillId}:${level}`);
      return { status: "selected", row: firstFallbackRow, levelFallback: true };
    },
  };
}
