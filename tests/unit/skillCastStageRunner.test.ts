import { describe, expect, it } from "vitest";
import type { ActorClipClock } from "../../src/animation/actorClipPlayback";
import type { SkillCastSchedule } from "../../src/animation/skillCastSchedule";
import { startSkillCastStages, type SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { fixedRateMagicType } from "./support/skillCastMagicTypes";
import { servedIceBoltHitTimeMilliseconds, servedIceBoltMagicType, servedMMagicIceBoltSlices } from "./support/servedIceBoltClipsFixture";
import {
  servedAttackShot167Record, servedPowerStrikeHitTimeMilliseconds, servedPowerStrikeMagicType, servedSpecialAttackClip,
} from "./support/servedSpecialAttackClipFixture";

const frameSeconds = 1 / 60;

interface PlayingSliceClip { readonly clip: string; readonly loop: boolean; readonly durationSeconds: number; tweenSeconds: number; elapsedSeconds: number }

function scheduledPowerStrike(clip = servedSpecialAttackClip(), magicType = servedPowerStrikeMagicType,
  hitTimeSeconds = servedPowerStrikeHitTimeMilliseconds / 1000): SkillCastSchedule {
  return scheduledSkillCastOrThrow({ slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip }], flexibleSlice: null }, hitTimeSeconds, magicType);
}

function scheduledIceBolt(zeroedSlice: number | null = null): SkillCastSchedule {
  return scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(zeroedSlice), servedIceBoltHitTimeMilliseconds / 1000, servedIceBoltMagicType);
}

function playingSliceClip(schedule: SkillCastSchedule, slice: number): PlayingSliceClip | null {
  const scheduledSlice = schedule.slices[slice]!;
  return scheduledSlice.clip === null ? null : { clip: scheduledSlice.clip, loop: scheduledSlice.loop, durationSeconds: scheduledSlice.durationSeconds,
    tweenSeconds: scheduledSlice.tweenSeconds, elapsedSeconds: 0 };
}

function advancePlayingClip(playing: PlayingSliceClip, schedule: SkillCastSchedule, stepSeconds: number): ActorClipClock {
  const tweenSpentSeconds = Math.min(playing.tweenSeconds, stepSeconds), advancedSeconds = (stepSeconds - tweenSpentSeconds) * schedule.playRate;
  playing.tweenSeconds -= tweenSpentSeconds;
  const clipDurationSeconds = playing.loop ? Number.POSITIVE_INFINITY : playing.durationSeconds;
  playing.elapsedSeconds = Math.min(clipDurationSeconds, playing.elapsedSeconds + advancedSeconds);
  return { clip: playing.clip, elapsedSeconds: playing.elapsedSeconds, completed: playing.elapsedSeconds >= clipDurationSeconds };
}

function runFrames(schedule: SkillCastSchedule, hasTarget: boolean, stepSeconds = frameSeconds, magicType = servedPowerStrikeMagicType) {
  const runner = startSkillCastStages(schedule, hasTarget, magicType), frames: { clock: ActorClipClock | null; fresh: readonly SkillCastStageTransition[] }[] = [];
  let playing = playingSliceClip(schedule, 0), clock: ActorClipClock | null = null;
  for (let frame = 1; !runner.ended && frame < 600; frame += 1) {
    if (playing !== null) clock = advancePlayingClip(playing, schedule, stepSeconds);
    const fresh = runner.observe(clock, stepSeconds);
    frames.push({ clock, fresh });
    for (const transition of fresh) if (transition.kind === "slice") { playing = playingSliceClip(schedule, transition.slice); clock = null; }
  }
  return { runner, frames };
}

function kindsOf(transitions: readonly SkillCastStageTransition[]): readonly string[] {
  return transitions.map(transition => transition.kind === "slice" ? `slice:${transition.clip}` : transition.kind);
}

function atSecondsOf(transitions: readonly SkillCastStageTransition[], kind: string): number {
  const transition = transitions.find(candidate => kindsOf([candidate])[0] === kind);
  if (transition?.atSeconds === null || transition === undefined) throw new Error(`no ${kind} transition`);
  return transition.atSeconds;
}

describe("skill cast stage runner of one slice", () => {
  it("runs init at cast start and Finalize in the same frame as the AttackShot notify, then ends at AniDues", () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds;
    const { runner, frames } = runFrames(schedule, true);
    let previousClipSeconds = Number.NEGATIVE_INFINITY;
    for (const { clock, fresh } of frames) {
      const notifyCrossed = previousClipSeconds < notifySeconds && notifySeconds <= clock!.elapsedSeconds;
      expect(fresh.filter(transition => transition.kind === "shot")).toHaveLength(notifyCrossed ? 1 : 0);
      previousClipSeconds = clock!.elapsedSeconds;
    }
    const [init, shot, ended] = runner.transitions;
    expect(init).toEqual({ kind: "init", atSeconds: 0, shotTimeSeconds: schedule.shotTimeSeconds, magicType: servedPowerStrikeMagicType });
    expect(shot).toMatchObject({ kind: "shot", pending: 2 });
    const shotClipSeconds = shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN;
    expect(shotClipSeconds).toBeGreaterThanOrEqual(notifySeconds);
    expect(shotClipSeconds).toBeLessThan(notifySeconds + frameSeconds * schedule.magicSpeed);
    expect(shot!.atSeconds).toBeGreaterThanOrEqual(schedule.shotTimeSeconds - 1e-6);
    expect(shot!.atSeconds).toBeLessThan(schedule.shotTimeSeconds + frameSeconds);
    expect(ended).toMatchObject({ kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
    expect(ended!.atSeconds).toBeGreaterThanOrEqual(schedule.aniDuesSeconds[0]! - 1e-6);
    expect(ended!.atSeconds).toBeLessThan(schedule.aniDuesSeconds[0]! + frameSeconds);
    expect(runner.transitions).toHaveLength(3);
  });

  it("counts the cast seconds until the next AttackShot notify, so steps capped by it cross the notify on the clip exactly once", () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds, playing = playingSliceClip(schedule, 0)!;
    const runner = startSkillCastStages(schedule, true, servedPowerStrikeMagicType), cappedStepSeconds = .1;
    expect(runner.castSecondsUntilNextShot).toBeCloseTo(notifySeconds / schedule.playRate, 12);
    for (let frame = 0; frame < 40 && !runner.transitions.some(transition => transition.kind === "shot"); frame += 1) {
      const stepSeconds = Math.min(cappedStepSeconds, runner.castSecondsUntilNextShot);
      runner.observe(advancePlayingClip(playing, schedule, stepSeconds), stepSeconds);
    }
    const shot = runner.transitions.find(transition => transition.kind === "shot");
    expect(shot).toMatchObject({ kind: "shot", pending: 2, notifyClipSeconds: notifySeconds });
    expect(shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN).toBeCloseTo(notifySeconds, 12);
    expect(shot!.atSeconds).toBeCloseTo(schedule.tweenSeconds + notifySeconds / schedule.playRate, 12);
    expect(runner.castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
    expect(startSkillCastStages(schedule, false, servedPowerStrikeMagicType).castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
  });

  it("keeps counting the cast clock after the slice end without recording another transition", () => {
    const { runner, frames } = runFrames(scheduledPowerStrike(), true);
    const endedTransitions = runner.transitions.length;
    expect(runner.castSeconds).toBeCloseTo(frames.length * frameSeconds, 9);
    expect(runner.observe(null, .25)).toEqual([]);
    expect(runner.castSeconds).toBeCloseTo(frames.length * frameSeconds + .25, 9);
    expect(runner.transitions).toHaveLength(endedTransitions);
  });

  it("sets no pending shot without a target and runs no slice end fallback Finalize, since the AttackShot set LastShotName", () => {
    expect(kindsOf(runFrames(scheduledPowerStrike(), false).runner.transitions)).toEqual(["init", "ended"]);
  });

  it("finalizes every crossed AttackShot, with pending 1 for an earlier shot and 2 for the last shot name", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    const { runner } = runFrames(scheduledPowerStrike(servedSpecialAttackClip([earlierShot, servedAttackShot167Record])), true);
    expect(runner.transitions.flatMap(transition => transition.kind === "shot" ? [transition.pending] : [])).toEqual([1, 2]);
  });

  it("keeps only the first AttackShot crossed in one frame", () => {
    const nearShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotNear", timeSeconds: .9, normalizedTime: .9 / (47 / 30) };
    const { runner } = runFrames(scheduledPowerStrike(servedSpecialAttackClip([nearShot, servedAttackShot167Record])), true, .1);
    expect(runner.transitions.flatMap(transition => transition.kind === "shot" ? [transition.pending] : [])).toEqual([1]);
  });

  it("plays a MagicType 13 slice at rate 1.0, so its AttackShot follows the clip, and still ends after AniDues on the MagicSpeed divisor of the untraced flexIndex<0 path", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType), { runner } = runFrames(schedule, true);
    const clipShotSeconds = schedule.tweenSeconds + servedAttackShot167Record.timeSeconds / schedule.playRate;
    expect(kindsOf(runner.transitions)).toEqual(["init", "shot", "ended"]);
    expect(atSecondsOf(runner.transitions, "shot")).toBeGreaterThanOrEqual(clipShotSeconds - 1e-6);
    expect(atSecondsOf(runner.transitions, "shot")).toBeLessThan(clipShotSeconds + frameSeconds);
    expect(atSecondsOf(runner.transitions, "ended")).toBeGreaterThan(schedule.aniDuesSeconds[0]!);
    expect(atSecondsOf(runner.transitions, "ended")).toBeLessThanOrEqual(schedule.aniDuesSeconds[0]! + frameSeconds);
  });

  it("keeps a MagicType 13 cast without a flexible slice whose MagicSpeed is below 1 open after its rate 1.0 clip completes, until AniDues passes", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType, 2), { runner, frames } = runFrames(schedule, true);
    const clipCompletedSeconds = schedule.tweenSeconds + servedSpecialAttackClip().durationSeconds / schedule.playRate;
    expect(schedule.magicSpeed).toBeLessThan(1);
    expect(clipCompletedSeconds).toBeLessThan(schedule.aniDuesSeconds[0]!);
    expect(frames.some(({ clock }) => clock!.completed)).toBe(true);
    expect(kindsOf(runner.transitions)).toEqual(["init", "shot", "ended"]);
    expect(atSecondsOf(runner.transitions, "ended")).toBeGreaterThan(schedule.aniDuesSeconds[0]!);
    expect(atSecondsOf(runner.transitions, "ended")).toBeLessThanOrEqual(schedule.aniDuesSeconds[0]! + frameSeconds);
  });

  it("ends a MagicType 13 cast without a flexible slice at AniDues with no shot when its rate 1.0 clip reaches the AttackShot only after AniDues", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType, .4), { runner } = runFrames(schedule, true);
    expect(schedule.tweenSeconds + servedAttackShot167Record.timeSeconds / schedule.playRate).toBeGreaterThan(schedule.aniDuesSeconds[0]! + frameSeconds);
    expect(kindsOf(runner.transitions)).toEqual(["init", "ended"]);
    expect(atSecondsOf(runner.transitions, "ended")).toBeGreaterThan(schedule.aniDuesSeconds[0]!);
    expect(atSecondsOf(runner.transitions, "ended")).toBeLessThanOrEqual(schedule.aniDuesSeconds[0]! + frameSeconds);
  });

  it("ends a cast whose clip was replaced or cut short once and fires nothing after it", () => {
    const schedule = scheduledPowerStrike(), replaced = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    expect(replaced.observe({ clip: "Wait_1HS_MFighter", elapsedSeconds: 0, completed: false }, frameSeconds))
      .toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" }]);
    expect(replaced.observe({ clip: "SpAtk01_1HS_MFighter", elapsedSeconds: 1, completed: false }, frameSeconds)).toEqual([]);
    const cutShort = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    expect(cutShort.observe(null, frameSeconds)).toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" }]);
    expect(cutShort.ended).toBe(true);
  });

  it("ends a running cast once at its cast seconds on a stop, then fires no shot and admits no second stop", () => {
    const schedule = scheduledPowerStrike(), runner = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    runner.observe({ clip: "SpAtk01_1HS_MFighter", elapsedSeconds: .1, completed: false }, .5);
    expect(runner.stop("native-action-stop")).toEqual({ kind: "ended", atSeconds: .5, reason: "native-action-stop",
      effectEntries: "native-action-stop-effect-actor-cleanup-untraced" });
    expect(runner.stop("superseded")).toBeNull();
    expect(runner.castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
    expect(runner.observe({ clip: "SpAtk01_1HS_MFighter", elapsedSeconds: servedAttackShot167Record.timeSeconds, completed: false }, 1)).toEqual([]);
    expect(kindsOf(runner.transitions)).toEqual(["init", "ended"]);
    const superseded = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    expect(superseded.stop("superseded")).toEqual({ kind: "ended", atSeconds: 0, reason: "superseded", effectEntries: "superseding-cast-receive-path-untraced" });
  });
});

describe("skill cast stage runner of the f token slices", () => {
  it("starts CastEnd after AniDues[0] and MagicThrow after AniDues[1], fires stage 2 at the AttackShot96 notify and ends after AniDues[2]", () => {
    const schedule = scheduledIceBolt(), { runner } = runFrames(schedule, true, frameSeconds, servedIceBoltMagicType), transitions = runner.transitions;
    expect(kindsOf(transitions)).toEqual(["init", "slice:CastEnd_MMagic", "slice:MagicThrow_MMagic", "shot", "ended"]);
    const [firstDue, secondDue, lastDue] = schedule.aniDuesSeconds as [number, number, number];
    expect(atSecondsOf(transitions, "slice:CastEnd_MMagic")).toBeGreaterThan(firstDue);
    expect(atSecondsOf(transitions, "slice:CastEnd_MMagic")).toBeLessThanOrEqual(firstDue + frameSeconds);
    expect(atSecondsOf(transitions, "slice:MagicThrow_MMagic")).toBeGreaterThan(secondDue);
    expect(atSecondsOf(transitions, "slice:MagicThrow_MMagic")).toBeLessThanOrEqual(secondDue + frameSeconds);
    expect(atSecondsOf(transitions, "shot")).toBeGreaterThanOrEqual(schedule.shotTimeSeconds - 1e-6);
    expect(atSecondsOf(transitions, "shot")).toBeLessThan(schedule.shotTimeSeconds + 2 * frameSeconds);
    expect(transitions[3]).toMatchObject({ pending: 2 });
    expect(atSecondsOf(transitions, "ended")).toBeGreaterThan(lastDue);
    expect(atSecondsOf(transitions, "ended")).toBeLessThanOrEqual(lastDue + frameSeconds);
  });

  it("plays nothing during a zeroed first slice and starts CastEnd once its AniDues passes", () => {
    const schedule = scheduledIceBolt(0), { runner } = runFrames(schedule, true, frameSeconds, servedIceBoltMagicType);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:CastEnd_MMagic", "slice:MagicThrow_MMagic", "shot", "ended"]);
    expect(atSecondsOf(runner.transitions, "slice:CastEnd_MMagic")).toBeGreaterThan(schedule.aniDuesSeconds[0]!);
    expect(atSecondsOf(runner.transitions, "slice:CastEnd_MMagic")).toBeLessThanOrEqual(schedule.aniDuesSeconds[0]! + frameSeconds);
  });

  it("ends the cast as clip-replaced when the looped CastEnd slice is replaced", () => {
    const schedule = scheduledIceBolt(), runner = startSkillCastStages(schedule, true, servedIceBoltMagicType);
    runner.observe({ clip: "CastMid_MMagic", elapsedSeconds: 1.8, completed: false }, schedule.aniDuesSeconds[0]! + frameSeconds);
    expect(runner.observe({ clip: "Wait_Hand_MMagic", elapsedSeconds: 0, completed: false }, frameSeconds))
      .toEqual([{ kind: "ended", atSeconds: null, reason: "clip-replaced", effectEntries: "stop-or-cancel-unmapped" }]);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:CastEnd_MMagic", "ended"]);
  });
});
