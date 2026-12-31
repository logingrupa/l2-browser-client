import { describe, expect, it } from "vitest";
import type { SkillCastSchedule } from "../../src/animation/skillCastSchedule";
import { startSkillCastStages, type SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativeActorClockOf, type NativeClipClockStepper } from "./support/nativeActorClockFixture";
import { castClipClockStepperOf } from "./support/castClipClock";
import { rw7CastTimingCases, rw7CastTimingCasesSource, type Rw7CastTimingCaseRow } from "./support/rw7CastTimingCases";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { expectTransitionInTheTickThatStartsPastTheDue, magicProcessDueTestSource } from "./support/magicProcessDueTick";
import { startSkillCastStagesThroughTheFirstMagicProcessTick } from "./support/skillCastFirstMagicProcessTick";
import { servedMFighterCastClip, servedMFighterSlicesOf } from "./support/servedMFighterCastClipsFixture";

const frameSeconds = 1 / 60;
const q6Source = "rea-deliveries/20261230-cast-timing-rw7 q6.json sha256 e0a8729ddcddcb806bfa3e8919ed4f381782d09c20df7bf10e622a133bedc5e9";
const q6LoopShotsMilliseconds = [624, 1675, 2727, 3783];
const q6LoopPlayRate = 1.5;

interface ReplacedClip { readonly clip: string; readonly fromSeconds: number }

function sliceClipStepperOf(schedule: SkillCastSchedule, slice: number): NativeClipClockStepper | null {
  const scheduledSlice = schedule.slices[slice]!;
  return scheduledSlice.clip === null ? null
    : castClipClockStepperOf(servedMFighterCastClip(scheduledSlice.clip), scheduledSlice.loop ? "loop" : "once", scheduledSlice.tweenSeconds);
}

function runCastOnClips(schedule: SkillCastSchedule, magicType: number, replaced: ReplacedClip | null = null) {
  const runner = startSkillCastStages(schedule, true, magicType), frames: { castSeconds: number; fresh: readonly SkillCastStageTransition[] }[] = [];
  let sliceClip: NativeClipClockStepper | null = null, tweenLeftSeconds = 0;
  let replacedClock: NativeActorClock | null = null, replacementDone = false;
  for (let frame = 1; !runner.ended && frame < 900; frame += 1) {
    const tweenSpentSeconds = Math.min(tweenLeftSeconds, frameSeconds);
    tweenLeftSeconds -= tweenSpentSeconds;
    if (replaced !== null && !replacementDone && runner.castSeconds + frameSeconds > replaced.fromSeconds) {
      replacedClock = nativeActorClockOf(replaced.clip, 0, 1, "loop"); replacementDone = true;
    }
    const clock = replacedClock ?? sliceClip?.advance(frameSeconds - tweenSpentSeconds, schedule.playRate) ?? null;
    const fresh = runner.observe(clock, frameSeconds);
    frames.push({ castSeconds: runner.castSeconds, fresh });
    for (const transition of fresh) {
      if (transition.kind !== "slice") continue;
      sliceClip = sliceClipStepperOf(schedule, transition.slice); tweenLeftSeconds = schedule.slices[transition.slice]!.tweenSeconds; replacedClock = null;
    }
  }
  return { runner, frames };
}

function atSecondsOfKind(transitions: readonly SkillCastStageTransition[], kind: SkillCastStageTransition["kind"]): readonly number[] {
  return transitions.flatMap(transition => transition.kind === kind && transition.atSeconds !== null ? [transition.atSeconds] : []);
}

function scheduleOfCase(rowName: Rw7CastTimingCaseRow) {
  const row = rw7CastTimingCases[rowName];
  return scheduledSkillCastOrThrow(servedMFighterSlicesOf(row.slices, row.loopSlice), row.hitTimeSeconds, row.magicType, row.castSpeedRate);
}

function sliceFramesOf(rowName: Rw7CastTimingCaseRow) {
  const schedule = scheduleOfCase(rowName), runner = startSkillCastStages(schedule, true, rw7CastTimingCases[rowName].magicType);
  const sliceFrames = new Map<number, number>();
  for (let frame = 1; !runner.ended && frame < 600; frame += 1) {
    for (const transition of runner.observe(null, frameSeconds) as readonly SkillCastStageTransition[]) {
      if (transition.kind === "slice") sliceFrames.set(transition.slice, frame);
    }
  }
  return { schedule, runner, sliceFrames };
}

describe(`skill cast stage runner of the RW-7 cases (${rw7CastTimingCasesSource})`, () => {
  it.each([
    "row 1177, hit 4000, cast speed 0.5", "row 1177, hit 1500, cast speed 1.0", "row 1177, hit 1500, cast speed 2.0",
  ] satisfies Rw7CastTimingCaseRow[])("shows the 0 s loop slice for exactly one tick at tween 0 and plays the next slice one tick later, case row %s (q10)", rowName => {
    const { schedule, runner, sliceFrames } = sliceFramesOf(rowName);
    expect(schedule.aniDuesSeconds[1]).toBe(schedule.aniDuesSeconds[0]);
    expect(sliceFrames.get(2)! - sliceFrames.get(1)!).toBe(1);
    expect(schedule.slices[1]).toMatchObject({ clip: "CastEnd_MFighter", loop: true, tweenSeconds: 0, durationSeconds: 0 });
    expect(runner.transitions.at(-1)).toMatchObject({ kind: "ended", reason: "slice-end" });
  });

  it(`starts each slice in the first tick whose starting ActiveTime is past the due before it, case row row 1177, hit 4000, cast speed 1.0 (${magicProcessDueTestSource})`, () => {
    const rowName = "row 1177, hit 4000, cast speed 1.0", { sliceFrames } = sliceFramesOf(rowName), dues = rw7CastTimingCases[rowName].duesSeconds;
    for (const slice of [1, 2]) expectTransitionInTheTickThatStartsPastTheDue(sliceFrames.get(slice)! * frameSeconds, dues[slice - 1]!, frameSeconds);
  });

  it("keeps a one slice cast running when its channel 0 clip is replaced: no AttackShot, so no shot, stage 2 or Finalize, and the cast ends at its due, case row swap in one slice (q6)", () => {
    const rowName = "swap in one slice", row = rw7CastTimingCases[rowName], schedule = scheduleOfCase(rowName);
    const { runner } = runCastOnClips(schedule, row.magicType, { clip: "Wait_1HS_MFighter", fromSeconds: .3 });
    expect(runner.transitions.map(transition => transition.kind)).toEqual(["init", "slice", "ended"]);
    const [endedAtSeconds] = atSecondsOfKind(runner.transitions, "ended");
    expectTransitionInTheTickThatStartsPastTheDue(endedAtSeconds!, row.duesSeconds[0]!, frameSeconds);
  });

  it("plays the next slice on time and the shot as planned after slice 0 of 3 is replaced at 400 ms, case row swap in slice 0 of 3 (q6)", () => {
    const rowName = "swap in slice 0 of 3", row = rw7CastTimingCases[rowName], schedule = scheduleOfCase(rowName);
    const { runner } = runCastOnClips(schedule, row.magicType, { clip: "Wait_1HS_MFighter", fromSeconds: .4 });
    expect(runner.transitions.map(transition => transition.kind)).toEqual(["init", "slice", "slice", "slice", "shot", "ended"]);
    const [firstSliceStart, ...laterSliceStarts] = atSecondsOfKind(runner.transitions, "slice"), [shotAtSeconds] = atSecondsOfKind(runner.transitions, "shot");
    expect(firstSliceStart).toBe(frameSeconds);
    laterSliceStarts.forEach((startSeconds, index) => expectTransitionInTheTickThatStartsPastTheDue(startSeconds, row.duesSeconds[index]!, frameSeconds));
    const ticksTheShotSliceStartsAfterItsDue = 2, tickToTheShotTickEnd = 1;
    expect(shotAtSeconds! - row.shotDueSeconds).toBeGreaterThanOrEqual(-1e-6);
    expect(shotAtSeconds! - row.shotDueSeconds).toBeLessThanOrEqual((ticksTheShotSliceStartsAfterItsDue + tickToTheShotTickEnd) * frameSeconds);
  });

  it("counts one loop pass to the next AttackShot after every pass on which the loop clock stopped exactly on the shot, where the double floor of that pass fails", () => {
    const read = scheduledSkillCastOrThrow(servedMFighterSlicesOf(["SpAtk01_1HS_MFighter", "Magicshot_MFighter"], 0), 6, 3, q6LoopPlayRate);
    const loopSeconds = servedMFighterCastClip("SpAtk01_1HS_MFighter").durationSeconds, shotSeconds = read.slices[0]!.attackShots[0]!.clipSeconds;
    const runner = startSkillCastStagesThroughTheFirstMagicProcessTick(read, true, 3, frameSeconds), passes = Array.from({ length: 60 }, (_, pass) => pass);
    const stopsOnTheShot = (pass: number) => pass * loopSeconds + shotSeconds;
    expect(passes.filter(pass => !(shotSeconds + (Math.floor((stopsOnTheShot(pass) - shotSeconds) / loopSeconds) + 1) * loopSeconds > stopsOnTheShot(pass))).length).toBeGreaterThan(0);
    for (const pass of passes) {
      runner.observe(nativeActorClockOf("SpAtk01_1HS_MFighter", stopsOnTheShot(pass), loopSeconds, "loop"), 0);
      expect(runner.castSecondsUntilNextShot).toBeCloseTo(loopSeconds / read.playRate, 9);
    }
  });

  it(`fires the AttackShot of a looped slice on every pass, one pass of SpAtk01 at rate 1.5 apart (${q6Source} loopShotsMs)`, () => {
    const read = scheduledSkillCastOrThrow(servedMFighterSlicesOf(["SpAtk01_1HS_MFighter", "Magicshot_MFighter"], 0), 6, 3, q6LoopPlayRate);
    expect(read.playRate).toBe(q6LoopPlayRate);
    const { runner } = runCastOnClips(read, 3);
    const loopShots = runner.transitions.flatMap(transition => transition.kind === "shot" && transition.pending === 1 ? [transition.atSeconds] : []);
    const measuredPassSeconds = (q6LoopShotsMilliseconds.at(-1)! - q6LoopShotsMilliseconds[0]!) / (q6LoopShotsMilliseconds.length - 1) / 1000;
    const passSeconds = servedMFighterCastClip("SpAtk01_1HS_MFighter").durationSeconds / q6LoopPlayRate;
    expect(loopShots.length).toBeGreaterThanOrEqual(q6LoopShotsMilliseconds.length);
    loopShots.slice(1).forEach((atSeconds, index) => expect(Math.abs(atSeconds - loopShots[index]! - passSeconds)).toBeLessThanOrEqual(frameSeconds));
    expect(Math.abs(passSeconds - measuredPassSeconds)).toBeLessThan(frameSeconds);
    expect(runner.transitions.filter(transition => transition.kind === "shot" && transition.pending === 2)).toHaveLength(1);
  });
});
