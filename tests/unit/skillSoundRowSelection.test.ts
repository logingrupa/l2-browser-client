import { describe, expect, it } from "vitest";
import { readSkillSoundRowCatalog, skillSoundRowJoinUnstagedReason } from "../../src/audio/skillSoundRowSelection";
import { powerStrikeRowJoin, servedPowerStrikeRowBundleKey, servedPowerStrikeRowEntityKey, skillSoundRowCatalogIndex } from "./support/servedPowerStrikeSkillSoundRowFixture";

const powerStrikeRow = { entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin };

describe("skill sound row selection", () => {
  it("selects the row of the requested skill id and level", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow,
      { entityCatalogKey: "skill-sound-row:3", join: { skillId: 3, level: 2, stageByRole: { cast: 1, shot: 2 } } }]));
    expect(rows.select(3, 1)).toEqual({ status: "selected", levelFallback: false,
      row: { bundleKey: servedPowerStrikeRowBundleKey, entityCatalogKey: servedPowerStrikeRowEntityKey, rowIndex: 2, join: powerStrikeRowJoin } });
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

  it("walks the rows newest first like GetSkillSoundData: the last file row of an exact level, else the earliest level 1 row", () => {
    const battleRoarCast = { skillId: 4180, level: 1, stageByRole: { cast: 1 } };
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: "skill-sound-row:905", join: battleRoarCast },
      { entityCatalogKey: "skill-sound-row:904", join: battleRoarCast }, { entityCatalogKey: "skill-sound-row:1000", join: { ...battleRoarCast, level: 2 } },
      { entityCatalogKey: "skill-sound-row:1001", join: { ...battleRoarCast, level: 2 } }]));
    expect(rows.select(4180, 1)).toMatchObject({ status: "selected", levelFallback: false, row: { rowIndex: 905 } });
    expect(rows.select(4180, 999)).toMatchObject({ status: "selected", levelFallback: true, row: { rowIndex: 904 } });
    expect(rows.select(4180, 2)).toMatchObject({ status: "selected", levelFallback: false, row: { rowIndex: 1001 } });
  });

  it("names a served skill sound row key without a row index instead of ordering it", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow, { entityCatalogKey: "skill-sound-row:second", join: powerStrikeRowJoin }]));
    expect(rows.select(3, 1)).toEqual({ status: "gap", reason: "skill-sound-row-index-unreadable:actor-sounds:skill-sound-row:second" });
  });

  it("reports the unstaged join and selects nothing while any served skill sound row record lacks skillId, level and stageByRole", () => {
    const rows = readSkillSoundRowCatalog(skillSoundRowCatalogIndex([powerStrikeRow, { entityCatalogKey: "skill-sound-row:20" },
      { entityCatalogKey: "npc:20001" }]));
    expect(rows.select(3, 1)).toEqual({ status: "gap", reason: skillSoundRowJoinUnstagedReason });
    expect(skillSoundRowJoinUnstagedReason).toBe("skill-sound-row-join-unstaged");
  });
});
