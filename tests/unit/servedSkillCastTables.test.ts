import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createServedSkillCastTables } from "../../src/assets/native/servedSkillCastTables";
import { readCastSkillIndex } from "../../src/effects/castSkillIndex";
import { servedIceBoltRow, servedPowerStrikeRow, servedSkillgrpTable, skillgrpDocument } from "./support/servedSkillgrpFixture";
import { servedSkillEffectAgentRecord } from "./support/servedSkillEffectAgentFixture";
import { skillEffectAgentFlyingTimeUeZeroReasonPrefix } from "../../src/effects/servedSkillEffectAgent";
import { rw7CastTimingCasesSource } from "./support/rw7CastTimingCases";

describe("served skill cast tables", () => {
  it("reads skillgrp once for the hit time, the animation token, the MagicType and the effect agent description, and reads weapongrp only when a handness is asked", async () => {
    const readTable = vi.fn((recordId: string) => Promise.resolve<ServedNativeTableRead>(recordId === "skillgrp"
      ? servedSkillgrpTable(skillgrpDocument([servedPowerStrikeRow]), 1)
      : { status: "not-in-catalog", key: `table:${recordId}`, reason: `${recordId} has no tables record in the served catalog` }));
    const tables = createServedSkillCastTables(readTable, readCastSkillIndex([]), new AbortController().signal);
    expect(await tables.hitTimeOfCast(3, 1)).toEqual({ status: "resolved", milliseconds: 1080 });
    expect(await tables.animationTokenOfSkill(3, 1)).toEqual({ status: "resolved", token: "S" });
    expect(await tables.magicTypeOfSkill(3, 1)).toEqual({ status: "resolved", magicType: 3 });
    expect(await tables.hitOffsetAgentOfSkill(3, 1)).toEqual({ status: "resolved", agent: { status: "no-agent" } });
    expect(readTable.mock.calls.map(([recordId]) => recordId)).toEqual(["skillgrp"]);
    expect(await tables.handnessOfItem(7826)).toEqual({ status: "unresolved", reason: "weapongrp-not-in-catalog" });
    expect(readTable.mock.calls.map(([recordId]) => recordId)).toEqual(["skillgrp", "weapongrp"]);
  });

  it(`reads the Ice Bolt agent FlyingTime from its served description-action record named by the skillgrp description, ue-zero as case row row 3167, type 2 with agent 0 (${rw7CastTimingCasesSource})`, async () => {
    const readTable = () => Promise.resolve<ServedNativeTableRead>(servedSkillgrpTable(skillgrpDocument([servedIceBoltRow]), 1));
    const record = servedSkillEffectAgentRecord({ skillId: servedIceBoltRow.skill_id, level: servedIceBoltRow.skill_level, reference: servedIceBoltRow.description,
      flyingTime: { status: "absent", reason: `${skillEffectAgentFlyingTimeUeZeroReasonPrefix}Engine.SkillVisualEffect` } });
    const tables = createServedSkillCastTables(readTable, readCastSkillIndex([record]), new AbortController().signal);
    expect(await tables.hitOffsetAgentOfSkill(servedIceBoltRow.skill_id, servedIceBoltRow.skill_level))
      .toEqual({ status: "resolved", agent: { status: "flying-time", flyingTimeSeconds: 0 } });
  });
});
