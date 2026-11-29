import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createSkillgrpHitTimeOfCast, parseSkillgrpHitTimes } from "../../src/assets/native/skillgrpHitTimes";
import { skillgrpTableId } from "../../src/assets/native/skillgrpSkillColumns";
import {
  servedIceBoltRow, servedPowerStrikeRow, servedSkillgrpManifest as manifest, servedSkillgrpTable as servedTable, skillgrpDocument,
} from "./support/servedSkillgrpFixture";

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
