import { describe, expect, it } from "vitest";
import {
  skillCastClockStep, skillCastClockStopReached, skillCastClockStopRefusal, type PlayedSkillCast, type SkillCastClockStop,
} from "../../src/animation/skillCastClockStop";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { servedPowerStrikeMagicType } from "./support/servedSpecialAttackClipFixture";

const frameStepSeconds = .1;
const initTransition: SkillCastStageTransition = { kind: "init", atSeconds: 0, shotTimeSeconds: 1.08, magicType: servedPowerStrikeMagicType };
const shotTransition: SkillCastStageTransition = { kind: "shot", atSeconds: 1.08, clipSeconds: .9, notifyClipSeconds: .9, pending: 2 };

function playedCast(cast: number, castSeconds: number, transitions: readonly SkillCastStageTransition[] = [initTransition],
  castSecondsUntilNextShot = Number.POSITIVE_INFINITY): PlayedSkillCast {
  return { cast, runner: { castSeconds, castSecondsUntilNextShot, transitions } };
}

describe("skill cast clock stop", () => {
  const halfSecond: SkillCastClockStop = { cast: 1, kind: "cast-seconds", castSeconds: .5 };

  it("passes the frame step through with no stop, before the cast plays and for another cast", () => {
    expect(skillCastClockStep(null, playedCast(1, .2), frameStepSeconds)).toBe(frameStepSeconds);
    expect(skillCastClockStep(halfSecond, null, frameStepSeconds)).toBe(frameStepSeconds);
    expect(skillCastClockStep(halfSecond, playedCast(2, .45), frameStepSeconds)).toBe(frameStepSeconds);
    expect(skillCastClockStopReached(halfSecond, playedCast(2, .7))).toBe(false);
  });

  it("clamps the frame step that crosses the target so the cast clock lands on it, then steps 0", () => {
    const step = skillCastClockStep(halfSecond, playedCast(1, .4375), frameStepSeconds);
    expect(.4375 + step).toBe(.5);
    expect(skillCastClockStopReached(halfSecond, playedCast(1, .4375))).toBe(false);
    expect(skillCastClockStopReached(halfSecond, playedCast(1, .5))).toBe(true);
    expect(skillCastClockStep(halfSecond, playedCast(1, .5), frameStepSeconds)).toBe(0);
  });

  it("holds a cast at castSeconds 0 from its first frame", () => {
    const castStart: SkillCastClockStop = { cast: 1, kind: "cast-seconds", castSeconds: 0 };
    expect(skillCastClockStep(castStart, playedCast(1, 0), frameStepSeconds)).toBe(0);
    expect(skillCastClockStopReached(castStart, playedCast(1, 0))).toBe(true);
  });

  it("clamps a shot stop step onto the next AttackShot notify, runs the frame step while no notify is ahead, then steps 0 at the shot", () => {
    const shotStop: SkillCastClockStop = { cast: 1, kind: "shot" };
    expect(skillCastClockStep(shotStop, playedCast(1, .95, [initTransition], .3), frameStepSeconds)).toBe(frameStepSeconds);
    expect(skillCastClockStep(shotStop, playedCast(1, 1.05, [initTransition], .03), frameStepSeconds)).toBe(.03);
    expect(skillCastClockStep(shotStop, playedCast(1, .05), frameStepSeconds)).toBe(frameStepSeconds);
    expect(skillCastClockStopReached(shotStop, playedCast(1, 1.05, [initTransition], .03))).toBe(false);
    const atShot = playedCast(1, shotTransition.atSeconds, [initTransition, shotTransition]);
    expect(skillCastClockStep(shotStop, atShot, frameStepSeconds)).toBe(0);
    expect(skillCastClockStopReached(shotStop, atShot)).toBe(true);
  });

  it("refuses a stop behind the cast clock, past the shot, for a cast that is neither played nor next, or at invalid seconds", () => {
    expect(skillCastClockStopRefusal(halfSecond, 1, playedCast(1, .6))).toBe("Cast 1 is at 0.6 s, past the 0.5 s stop.");
    expect(skillCastClockStopRefusal({ cast: 1, kind: "shot" }, 1, playedCast(1, 1.2, [initTransition, shotTransition])))
      .toBe("Cast 1 is at 1.2 s, past its shot at 1.08 s.");
    expect(skillCastClockStopRefusal({ cast: 3, kind: "shot" }, 1, playedCast(1, .2))).toBe("Cast 3 is neither the played cast 1 nor the next cast 2.");
    expect(skillCastClockStopRefusal({ cast: 1, kind: "cast-seconds", castSeconds: -1 }, 0, null)).toMatch(/finite, non-negative/);
  });

  it("admits the next cast, the held shot frame and a stop ahead of the cast clock", () => {
    expect(skillCastClockStopRefusal({ cast: 2, kind: "cast-seconds", castSeconds: 0 }, 1, playedCast(1, 3))).toBeNull();
    expect(skillCastClockStopRefusal({ cast: 1, kind: "shot" }, 1, playedCast(1, shotTransition.atSeconds, [initTransition, shotTransition]))).toBeNull();
    expect(skillCastClockStopRefusal({ cast: 1, kind: "cast-seconds", castSeconds: 1.2 }, 1, playedCast(1, shotTransition.atSeconds))).toBeNull();
  });
});
