import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createSkillgrpCastColumns, parseSkillgrpCastColumns, skillgrpTableId } from "../../src/assets/native/skillgrpCastColumns";
import {
  servedIceBoltRow, servedPowerStrikeRow, servedSkillgrpManifest as manifest, servedSkillgrpTable as servedTable, skillgrpDocument,
} from "./support/servedSkillgrpFixture";

function castColumnsOver(rows: readonly unknown[]) {
  const readTable = vi.fn(() => Promise.resolve(servedTable(skillgrpDocument(rows), rows.length)));
  return { readTable, columns: createSkillgrpCastColumns(readTable, new AbortController().signal) };
}

describe("skillgrp cast columns", () => {
  it("rounds the served f32 hit_time to whole milliseconds and keeps the animation token and cast_style MagicType of Power Strike 3:1 and Ice Bolt 1184:1", () => {
    const columns = parseSkillgrpCastColumns(skillgrpDocument([servedPowerStrikeRow, servedIceBoltRow]), manifest, 2);
    expect([...columns]).toEqual([["3:1", { hitTimeMilliseconds: 1080, animationToken: "S", magicType: 3, description: null }],
      ["1184:1", { hitTimeMilliseconds: 3100, animationToken: "f", magicType: 1, description: "skill.el.1184" }]]);
  });

  it.each([
    ["a kind other than native-table", { ...skillgrpDocument([servedPowerStrikeRow]), kind: "native-table-name-index" }, 1, "kind must be native-table"],
    ["no skill row list", { kind: "native-table", recordCount: 1, records: { data: 1 } }, 1, "records.skill must be a list"],
    ["a row count other than the catalog recordCount", skillgrpDocument([servedPowerStrikeRow]), 2, "recordCount must equal"],
    ["a row without skill_level", skillgrpDocument([{ skill_id: 3, hit_time: 1.08 }]), 1, "row 0 has no skill_id and skill_level"],
    ["a negative hit_time", skillgrpDocument([{ ...servedPowerStrikeRow, hit_time: -0.5 }]), 1, "row 0 has no finite non-negative hit_time"],
    ["a row without an animation string", skillgrpDocument([{ ...servedPowerStrikeRow, animation: 3 }]), 1, "row 0 has no animation string"],
    ["a fractional cast_style", skillgrpDocument([{ ...servedPowerStrikeRow, cast_style: 1.5 }]), 1, "row 0 has no non-negative integer cast_style"],
    ["a missing cast_style", skillgrpDocument([{ ...servedPowerStrikeRow, cast_style: undefined }]), 1, "row 0 has no non-negative integer cast_style"],
    ["a row without a description string", skillgrpDocument([{ ...servedPowerStrikeRow, description: undefined }]), 1, "row 0 has no description string"],
    ["a repeated skill and level", skillgrpDocument([servedPowerStrikeRow, servedPowerStrikeRow]), 2, "row 1 repeats skill 3:1"],
  ])("refuses a skillgrp manifest with %s", (_label, document, recordCount, problem) => {
    expect(() => parseSkillgrpCastColumns(document, manifest, recordCount)).toThrow(problem);
  });

  it("serves the hit time, the animation token, the MagicType and the description from one served table read and names an unlisted skill level for each", async () => {
    const { readTable, columns } = castColumnsOver([servedPowerStrikeRow, servedIceBoltRow]);
    expect(await columns.hitTimeOfCast(3, 1)).toEqual({ status: "resolved", milliseconds: 1080 });
    expect(await columns.animationTokenOfSkill(3, 1)).toEqual({ status: "resolved", token: "S" });
    expect(await columns.animationTokenOfSkill(1184, 1)).toEqual({ status: "resolved", token: "f" });
    expect(await columns.hitTimeOfCast(3, 2)).toEqual({ status: "unresolved", reason: "skill-hit-time-unresolved:3:2" });
    expect(await columns.animationTokenOfSkill(3, 2)).toEqual({ status: "unresolved", reason: "skill-anim-token-unresolved:3:2" });
    expect(await columns.magicTypeOfSkill(3, 1)).toEqual({ status: "resolved", magicType: 3 });
    expect(await columns.magicTypeOfSkill(3, 2)).toEqual({ status: "unresolved", reason: "skill-magic-type-unresolved:3:2" });
    expect(await columns.descriptionOfSkill(3, 1)).toEqual({ status: "resolved", description: null });
    expect(await columns.descriptionOfSkill(1184, 1)).toEqual({ status: "resolved", description: "skill.el.1184" });
    expect(await columns.descriptionOfSkill(3, 2)).toEqual({ status: "unresolved", reason: "skill-description-unresolved:3:2" });
    expect(readTable).toHaveBeenCalledOnce();
    expect(readTable).toHaveBeenCalledWith(skillgrpTableId, expect.any(AbortSignal));
  });

  it("reads the MagicType synchronously only once the columns have loaded, for the packet-time NActionStop decision", async () => {
    const { columns } = castColumnsOver([servedPowerStrikeRow, servedIceBoltRow]);
    expect(columns.loadedMagicTypeOfSkill(3, 1)).toBeNull();
    await columns.loadCastColumns();
    expect(columns.loadedMagicTypeOfSkill(3, 1)).toEqual({ status: "resolved", magicType: 3 });
    expect(columns.loadedMagicTypeOfSkill(3, 2)).toEqual({ status: "unresolved", reason: "skill-magic-type-unresolved:3:2" });
    const notListed = createSkillgrpCastColumns(() => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:skillgrp",
      reason: "skillgrp has no tables record in the served catalog" }), new AbortController().signal);
    await notListed.loadCastColumns();
    expect(notListed.loadedMagicTypeOfSkill(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
  });

  it("names a skillgrp table the served catalog does not list for every column", async () => {
    const readTable = () => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:skillgrp", reason: "skillgrp has no tables record in the served catalog" });
    const columns = createSkillgrpCastColumns(readTable, new AbortController().signal);
    expect(await columns.hitTimeOfCast(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
    expect(await columns.animationTokenOfSkill(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
    expect(await columns.magicTypeOfSkill(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
    expect(await columns.descriptionOfSkill(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
  });

  it("refuses a served table that is not UTF-8 JSON", async () => {
    const table = servedTable({}, 0);
    const readTable = () => Promise.resolve<ServedNativeTableRead>({ ...table, bytes: new Uint8Array([0xff, 0xfe]) } as ServedNativeTableRead);
    await expect(createSkillgrpCastColumns(readTable, new AbortController().signal).hitTimeOfCast(3, 1)).rejects.toThrow("not UTF-8 JSON");
  });
});
