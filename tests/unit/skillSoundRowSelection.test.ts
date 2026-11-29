import { describe, expect, it } from "vitest";
import { readSkillSoundRowCatalog, skillSoundRowJoinUnstagedReason } from "../../src/audio/skillSoundRowSelection";
import { powerStrikeRowJoin, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey, skillSoundRowCatalogIndex } from "./support/servedPowerStrikeSkillSoundRowFixture";

const powerStrikeRow = { entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin };

describe("skill sound row selection", () => {
  it("selects the row of the requested skill id and level", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow,
      { entityCatalogKey: "skill-sound-row:3", join: { skillId: 3, level: 2, stageByRole: { cast: 1, shot: 2 } } }]));
    expect(rows.select(3, 1)).toEqual({ status: "selected", levelFallback: false,
      row: { bundleKey: servedPowerStrikeRowBundleKey, entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin } });
    expect(rows.select(3, 2)).toMatchObject({ status: "selected", levelFallback: false, row: { entityCatalogKey: "skill-sound-row:3" } });
  });

  it("falls back to the level 1 row when the requested level has no row", () => {
    expect(readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow])).select(3, 7)).toMatchObject({ status: "selected", levelFallback: true,
      row: { entityCatalogKey: servedPowerStrikeRowEntityKey, join: { level: 1 } } });
  });

  it("names a skill with neither its level nor a level 1 row as unresolved", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: "skill-sound-row:3",
      join: { skillId: 3, level: 2, stageByRole: { cast: 1 } } }]));
    expect(rows.select(3, 3)).toEqual({ status: "gap", reason: "skill-sound-row-unresolved:3:3" });
    expect(rows.select(4, 1)).toEqual({ status: "gap", reason: "skill-sound-row-unresolved:4:1" });
  });

  it("names two served records of one skill id and level as ambiguous rather than picking one", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow, { entityCatalogKey: "skill-sound-row:900", join: powerStrikeRowJoin }]));
    expect(rows.select(3, 1)).toEqual({ status: "gap", reason: "skill-sound-row-ambiguous:3" });
    expect(rows.select(3, 2)).toEqual({ status: "gap", reason: "skill-sound-row-ambiguous:3" });
  });

  it("reports the unstaged join and selects nothing while any served skill sound row record lacks skillId, level and stageByRole", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow, { entityCatalogKey: "skill-sound-row:20" },
      { entityCatalogKey: "npc:20001" }]));
    expect(rows.select(3, 1)).toEqual({ status: "gap", reason: skillSoundRowJoinUnstagedReason });
    expect(skillSoundRowJoinUnstagedReason).toBe("skill-sound-row-join-unstaged");
  });
});
