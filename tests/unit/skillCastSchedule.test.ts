import { describe, expect, it } from "vitest";
import {
  scheduleSkillCastSlice, skillClipTweenSeconds, startSkillCastStages, type SkillCastClipClock, type SkillCastSliceSchedule, type SkillCastStageTransition,
} from "../../src/animation/skillCastSchedule";
import { servedAttackShot167Record, servedPowerStrikeHitTimeMilliseconds, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";

const liveCapturePlayAnimRate = 1.0492424965;
const verifiedAniDuesSeconds = 1.6931407;
const verifiedShotTimeSeconds = 1.08;
const frameSeconds = 1 / 60;
const servedHitTimeSeconds = servedPowerStrikeHitTimeMilliseconds / 1000;

function scheduledPowerStrike(hitTimeSeconds = servedHitTimeSeconds, clip = servedSpecialAttackClip()): SkillCastSliceSchedule {
  const read = scheduleSkillCastSlice(clip, hitTimeSeconds);
  if (read.status !== "scheduled") throw new Error(read.reason);
  return read.schedule;
}

function pacedClockAt(schedule: SkillCastSliceSchedule, castSeconds: number): SkillCastClipClock {
  const elapsedSeconds = Math.min(schedule.durationSeconds, Math.max(0, castSeconds - schedule.tweenSeconds) * schedule.magicSpeed);
  return { clip: schedule.clip, elapsedSeconds, completed: elapsedSeconds >= schedule.durationSeconds };
}

function runFrames(schedule: SkillCastSliceSchedule, hasTarget: boolean, magicTimerNonZero: boolean) {
  const runner = startSkillCastStages(schedule, hasTarget), frames: { clock: SkillCastClipClock; fresh: readonly SkillCastStageTransition[] }[] = [];
  for (let frame = 1; !runner.ended && frame < 600; frame += 1) {
    const clock = pacedClockAt(schedule, frame * frameSeconds);
    frames.push({ clock, fresh: runner.observe(clock, magicTimerNonZero) });
  }
  return { runner, frames };
}

describe("skill cast slice schedule", () => {
  it("derives the verified Power Strike PlayAnim from the served clip and the event hit time", () => {
    const schedule = scheduledPowerStrike();
    expect(schedule).toMatchObject({ clip: "SpAtk01_1HS_MFighter", channel: 0, loop: false, hitTimeSeconds: 1.08,
      lastShotName: "AnimNotify_AttackShot Fighter.AnimNotify_AttackShot167", tweenSeconds: 0.20000000298023224 });
    expect(Math.fround(schedule.magicSpeed)).toBe(Math.fround(liveCapturePlayAnimRate));
    expect(Math.fround(schedule.aniDuesSeconds[0])).toBe(Math.fround(verifiedAniDuesSeconds));
    expect(schedule.shotTimeSeconds).toBeCloseTo(verifiedShotTimeSeconds, 9);
    expect(schedule.tweenSeconds).toBe(skillClipTweenSeconds);
  });

  it("names a clip without an AttackShot and a hit time inside the tween instead of scheduling", () => {
    const withoutShot = servedSpecialAttackClip([{ ...servedAttackShot167Record, type: "AnimNotify_AttackItem", object: "Fighter.AnimNotify_AttackItem136" }]);
    expect(scheduleSkillCastSlice(withoutShot, servedHitTimeSeconds)).toEqual({ status: "gap", reason: "skill-anim-attack-shot-missing:SpAtk01_1HS_MFighter" });
    expect(scheduleSkillCastSlice(servedSpecialAttackClip(), .2)).toEqual({ status: "gap", reason: "skill-anim-hit-time-within-tween:0.2" });
  });
});

describe("skill cast stage runner", () => {
  it("runs init at cast start and Finalize in the same frame as the AttackShot notify, then ends at AniDues", () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds;
    const { runner, frames } = runFrames(schedule, true, true);
    let previousClipSeconds = Number.NEGATIVE_INFINITY;
    for (const { clock, fresh } of frames) {
      const notifyCrossed = previousClipSeconds < notifySeconds && notifySeconds <= clock.elapsedSeconds;
      expect(fresh.filter(transition => transition.kind === "shot")).toHaveLength(notifyCrossed ? 1 : 0);
      previousClipSeconds = clock.elapsedSeconds;
    }
    const [init, shot, ended] = runner.transitions;
    expect(init).toEqual({ kind: "init", atSeconds: 0 });
    expect(shot).toMatchObject({ kind: "shot", trigger: "attack-shot-notify", pending: 2 });
    expect(shot!.atSeconds).toBeGreaterThanOrEqual(schedule.shotTimeSeconds - 1e-9);
    expect(shot!.atSeconds).toBeLessThan(schedule.shotTimeSeconds + frameSeconds);
    expect(ended).toEqual({ kind: "ended", atSeconds: schedule.aniDuesSeconds[0], reason: "slice-end" });
    expect(runner.transitions).toHaveLength(3);
  });

  it("clears the pending shot without Finalize when MagicTimer is zero and finalizes through the slice end fallback", () => {
    const schedule = scheduledPowerStrike(), { runner } = runFrames(schedule, true, false);
    expect(runner.transitions.map(transition => transition.kind)).toEqual(["init", "pending-cleared", "shot", "ended"]);
    expect(runner.transitions[2]).toEqual({ kind: "shot", atSeconds: schedule.aniDuesSeconds[0], trigger: "slice-end-fallback", pending: null });
  });

  it("sets no pending shot without a target, so only the slice end fallback finalizes", () => {
    const { runner } = runFrames(scheduledPowerStrike(), false, true);
    expect(runner.transitions.map(transition => transition.kind === "shot" ? transition.trigger : transition.kind))
      .toEqual(["init", "slice-end-fallback", "ended"]);
  });

  it("finalizes every crossed AttackShot, with pending 1 for an earlier shot and 2 for the last shot name", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    const { runner } = runFrames(scheduledPowerStrike(servedHitTimeSeconds, servedSpecialAttackClip([earlierShot, servedAttackShot167Record])), true, true);
    expect(runner.transitions.filter(transition => transition.kind === "shot").map(transition => transition.kind === "shot" && transition.pending)).toEqual([1, 2]);
  });

  it("ends a superseded or replaced cast once and fires nothing after it", () => {
    const schedule = scheduledPowerStrike(), superseded = startSkillCastStages(schedule, true);
    expect(superseded.supersede()).toEqual([{ kind: "ended", atSeconds: null, reason: "superseded" }]);
    expect(superseded.supersede()).toEqual([]);
    expect(superseded.observe(pacedClockAt(schedule, 1.5), true)).toEqual([]);
    const replaced = startSkillCastStages(schedule, true);
    expect(replaced.observe({ clip: "Wait_1HS_MFighter", elapsedSeconds: 0, completed: false }, true))
      .toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced" }]);
    expect(replaced.observe(pacedClockAt(schedule, 1.5), true)).toEqual([]);
  });
});
