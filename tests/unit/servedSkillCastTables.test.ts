import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createServedSkillCastTables } from "../../src/assets/native/servedSkillCastTables";
import { servedPowerStrikeRow, servedSkillgrpTable, skillgrpDocument } from "./support/servedSkillgrpFixture";

describe("served skill cast tables", () => {
  it("reads skillgrp once for the hit time, the animation token and the MagicType, and reads weapongrp only when a handness is asked", async () => {
    const readTable = vi.fn((recordId: string) => Promise.resolve<ServedNativeTableRead>(recordId === "skillgrp"
      ? servedSkillgrpTable(skillgrpDocument([servedPowerStrikeRow]), 1)
      : { status: "not-in-catalog", key: `table:${recordId}`, reason: `${recordId} has no tables record in the served catalog` }));
    const tables = createServedSkillCastTables(readTable, new AbortController().signal);
    expect(await tables.hitTimeOfCast(3, 1)).toEqual({ status: "resolved", milliseconds: 1080 });
    expect(await tables.animationTokenOfSkill(3, 1)).toEqual({ status: "resolved", token: "S" });
    expect(await tables.magicTypeOfSkill(3, 1)).toEqual({ status: "resolved", magicType: 3 });
    expect(readTable.mock.calls.map(([recordId]) => recordId)).toEqual(["skillgrp"]);
    expect(await tables.handnessOfItem(7826)).toEqual({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(readTable.mock.calls.map(([recordId]) => recordId)).toEqual(["skillgrp", "weapongrp"]);
  });
});
