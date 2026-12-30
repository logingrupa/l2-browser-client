import { describe, expect, it } from "vitest";
import type { SkillCastStageNotice } from "../../src/animation/skillCastAnimationWiring";
import { skillCastSpeedRateZeroRefusal, skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap } from "../../src/animation/skillCastSchedule";
import type { SkillMagicTypeRead } from "../../src/assets/native/skillgrpCastColumns";
import type { WorldEvent } from "../../src/world/worldTypes";
import { servedAttackShot167Record, servedPowerStrikeMagicType } from "./support/servedSpecialAttackClipFixture";
import { powerStrikeCast, servedTables, settle, untargetedPowerStrikeCast, wireWith } from "./support/skillCastAnimationWiringHarness";

describe("skill cast InitSkillProcess gate on the animation wiring", () => {
  const initRefusalCases: readonly (readonly [string, WorldEvent, SkillMagicTypeRead, string])[] = [
    ["an untargeted Power Strike", untargetedPowerStrikeCast, { status: "resolved", magicType: servedPowerStrikeMagicType }, "skill-cast-init-refused:target-null"],
    ["a targeted cast_style 0 cast without an agent, whose SpawnNTransientEffect route is not ported (RW-8 q2)", powerStrikeCast,
      { status: "resolved", magicType: 0 }, `skill-cast-init-refused:cast-style-0:${skillCastTypeZeroWithoutAgentSpawnTransientEffectUnportedGap}`],
    ["a cast whose MagicSkillUse hit time is negative", { ...powerStrikeCast, hitTimeMilliseconds: -1 } as WorldEvent,
      { status: "resolved", magicType: servedPowerStrikeMagicType }, "skill-cast-packet-refused:MagicSkillUse-hit-time-negative"],
    ["a skill whose MagicType is unresolved", powerStrikeCast, { status: "unresolved", reason: "skill-magic-type-unresolved:3:1" }, "skill-magic-type-unresolved:3:1"],
  ];
  it.each(initRefusalCases)("starts no clip and no stage for %s and records the refusal", async (_label, cast, magicType, reason) => {
    const { wiring, play, emit, showClip } = wireWith({ "body-part:7": 7826 }, "S", { tables: servedTables(magicType) });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    emit(cast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    expect(play).not.toHaveBeenCalled();
    expect(notices).toEqual([{ event: cast, stagesUnavailable: reason }]);
    expect(wiring.inspection()).toMatchObject({ casts: 1, played: 0, schedule: { status: "gap", reason } });
  });

  it("refuses InitSkillProcess at a served B of 0 before the target check: no clip, no stage, and the refusal on the existing init refusal route (q3)", async () => {
    const { wiring, play, emit, showClip } = wireWith({ "body-part:7": 7826 });
    const notices: SkillCastStageNotice[] = [];
    wiring.subscribeStages(notice => { notices.push(notice); });
    wiring.setServedCastSpeedRate(0);
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    expect(play).not.toHaveBeenCalled();
    expect(notices).toEqual([{ event: untargetedPowerStrikeCast, stagesUnavailable: skillCastSpeedRateZeroRefusal }]);
    expect(wiring.inspection()).toMatchObject({ played: 0, castSpeedRate: 0, schedule: { status: "gap", reason: skillCastSpeedRateZeroRefusal } });
  });

  it("schedules with the B served when the cast arrives, not one served while its tables load (q1)", async () => {
    const { wiring, emit } = wireWith({ "body-part:7": 7826 });
    wiring.setServedCastSpeedRate(0);
    emit(powerStrikeCast);
    wiring.setServedCastSpeedRate(1);
    await settle();
    expect(wiring.inspection().schedule).toEqual({ status: "gap", reason: skillCastSpeedRateZeroRefusal });
  });
});
