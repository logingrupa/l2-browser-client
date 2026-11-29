import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createSkillgrpHitTimeOfCast, parseSkillgrpHitTimes, skillgrpTableId } from "../../src/assets/native/skillgrpHitTimes";

const manifest = "/l2/tables/c4cce5bd0d960eaaf9f62d62ded27e1ee42a83d5089ffec70c4f04532d4de1ec/skillgrp.json";
const servedPowerStrikeRow = { skill_id: 3, skill_level: 1, hit_time: 1.0800000429153442, animation: "S", cast_style: 3, is_magic: 0 };
const servedIceBoltRow = { skill_id: 1184, skill_level: 1, hit_time: 3.0999999046325684, animation: "f", cast_style: 1, is_magic: 1 };

function skillgrpDocument(rows: readonly unknown[]) {
  return { kind: "native-table", recordCount: rows.length, records: { data: rows.length, skill: rows } };
}

function servedTable(document: unknown, recordCount: number): ServedNativeTableRead {
  return { status: "converted", key: `table:${skillgrpTableId}`, bytes: new TextEncoder().encode(JSON.stringify(document)),
    record: { table: skillgrpTableId, manifest, manifestSha256: "c4cce5bd0d960eaaf9f62d62ded27e1ee42a83d5089ffec70c4f04532d4de1ec", manifestBytes: 1, recordCount,
      sourceSha256: "ab9b9849ff1012adb7bfdd95ae8b6e26115641e4b5aafb6e8af19bc9d7a54ded" } };
}

describe("skillgrp hit times", () => {
  it("rounds the served f32 hit_time of Power Strike 3:1 and Ice Bolt 1184:1 to whole milliseconds", () => {
    const hitTimes = parseSkillgrpHitTimes(skillgrpDocument([servedPowerStrikeRow, servedIceBoltRow]), manifest, 2);
    expect([...hitTimes]).toEqual([["3:1", 1080], ["1184:1", 3100]]);
  });

  it.each([
    ["a kind other than native-table", { ...skillgrpDocument([servedPowerStrikeRow]), kind: "native-table-name-index" }, 1, "kind must be native-table"],
    ["no skill row list", { kind: "native-table", recordCount: 1, records: { data: 1 } }, 1, "records.skill must be a list"],
    ["a row count other than the catalog recordCount", skillgrpDocument([servedPowerStrikeRow]), 2, "recordCount must equal"],
    ["a row without skill_level", skillgrpDocument([{ skill_id: 3, hit_time: 1.08 }]), 1, "row 0 has no skill_id and skill_level"],
    ["a negative hit_time", skillgrpDocument([{ ...servedPowerStrikeRow, hit_time: -0.5 }]), 1, "row 0 has no finite non-negative hit_time"],
    ["a repeated skill and level", skillgrpDocument([servedPowerStrikeRow, servedPowerStrikeRow]), 2, "row 1 repeats skill 3:1"],
  ])("refuses a skillgrp manifest with %s", (_label, document, recordCount, problem) => {
    expect(() => parseSkillgrpHitTimes(document, manifest, recordCount)).toThrow(problem);
  });

  it("reads the served table once, resolves a listed skill and names an unlisted one", async () => {
    const readTable = vi.fn(() => Promise.resolve(servedTable(skillgrpDocument([servedPowerStrikeRow]), 1)));
    const hitTimeOfCast = createSkillgrpHitTimeOfCast(readTable, new AbortController().signal);
    expect(await hitTimeOfCast(3, 1)).toEqual({ status: "resolved", milliseconds: 1080 });
    expect(await hitTimeOfCast(3, 2)).toEqual({ status: "unresolved", reason: "skill-hit-time-unresolved:3:2" });
    expect(readTable).toHaveBeenCalledTimes(1);
    expect(readTable).toHaveBeenCalledWith(skillgrpTableId, expect.any(AbortSignal));
  });

  it("names a skillgrp table the served catalog does not list", async () => {
    const readTable = () => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:skillgrp", reason: "skillgrp has no tables record in the served catalog" });
    const hitTimeOfCast = createSkillgrpHitTimeOfCast(readTable, new AbortController().signal);
    expect(await hitTimeOfCast(3, 1)).toEqual({ status: "unresolved", reason: "skillgrp-not-in-catalog" });
  });

  it("refuses a served table that is not UTF-8 JSON", async () => {
    const table = servedTable({}, 0);
    const readTable = () => Promise.resolve<ServedNativeTableRead>({ ...table, bytes: new Uint8Array([0xff, 0xfe]) } as ServedNativeTableRead);
    await expect(createSkillgrpHitTimeOfCast(readTable, new AbortController().signal)(3, 1)).rejects.toThrow("not UTF-8 JSON");
  });
});
