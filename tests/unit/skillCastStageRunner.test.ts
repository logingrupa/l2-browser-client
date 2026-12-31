import { describe, expect, it } from "vitest";
import type { NativeActorClock } from "../../src/assets/native/NativeActor";
import { nativeClipNotifiesOfClip, parseActorClipEvents } from "../../src/assets/native/actorClipEvents";
import type { ActorClip } from "../../src/animation/actorClipPlayback";
import { nativeChannelRate, nativeLastPosition } from "../../src/assets/package/nativeClipPlayback";
import { runUpdateAnimationRounds, type UpdateAnimationChannel, type UpdateAnimationOutcome } from "../../src/assets/package/nativeUpdateAnimationRounds";
import type { SkillCastSchedule } from "../../src/animation/skillCastSchedule";
import { startSkillCastStages, type SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { scheduledSkillCastOrThrow } from "./support/scheduledSkillCast";
import { castSpeedRateOfCaseRow1177CastSpeed1 } from "./support/rw7CastTimingCases";
import { fixedRateMagicType } from "./support/skillCastMagicTypes";
import { servedIceBoltHitTimeMilliseconds, servedIceBoltMagicType, servedMMagicCastClips, servedMMagicIceBoltSlices } from "./support/servedIceBoltClipsFixture";
import { firedNotifyOf, nativeActorClockOf, type NativeClipClockStepper } from "./support/nativeActorClockFixture";
import { castClipClockStepperOf, float32ClipClockDriftCastSeconds } from "./support/castClipClock";
import { servedMFighterCastClip } from "./support/servedMFighterCastClipsFixture";
import { expectTransitionInTheTickThatStartsPastTheDue, magicProcessDueTestSource } from "./support/magicProcessDueTick";
import { firstMagicProcessTickSource, startSkillCastStagesThroughTheFirstMagicProcessTick } from "./support/skillCastFirstMagicProcessTick";
import {
  servedAttackShot167Record, servedPowerStrikeHitTimeMilliseconds, servedPowerStrikeMagicType, servedSpecialAttackClip,
} from "./support/servedSpecialAttackClipFixture";

const frameSeconds = 1 / 60;
const servedPlayedClips: readonly ActorClip[] = [...servedMMagicCastClips(), servedSpecialAttackClip()];
const nativeRoundsSource = "UpdateAnimation 0x106ba890 rounds (rea-deliveries/20261231-notify-edges-rw19, manifest 02513dd2)";

interface PlayingSliceClip {
  readonly stepper: NativeClipClockStepper;
  tweenSeconds: number;
}

function scheduledPowerStrike(clip = servedSpecialAttackClip(), magicType = servedPowerStrikeMagicType,
  hitTimeSeconds = servedPowerStrikeHitTimeMilliseconds / 1000): SkillCastSchedule {
  return scheduledSkillCastOrThrow({ slices: [{ key: "SpAtk01AnimName[1]", status: "bound", clip }], flexibleSlice: null }, hitTimeSeconds, magicType);
}

function scheduledIceBolt(zeroedSlice: number | null = null): SkillCastSchedule {
  return scheduledSkillCastOrThrow(servedMMagicIceBoltSlices(zeroedSlice), servedIceBoltHitTimeMilliseconds / 1000, servedIceBoltMagicType,
    castSpeedRateOfCaseRow1177CastSpeed1);
}

function playingSliceClip(schedule: SkillCastSchedule, slice: number, playedClips: readonly ActorClip[]): PlayingSliceClip | null {
  const scheduledSlice = schedule.slices[slice]!;
  if (scheduledSlice.clip === null) return null;
  const served = playedClips.find(clip => clip.name === scheduledSlice.clip)!;
  return { stepper: castClipClockStepperOf(served, scheduledSlice.loop ? "loop" : "once", scheduledSlice.tweenSeconds), tweenSeconds: scheduledSlice.tweenSeconds };
}

function advancePlayingClip(playing: PlayingSliceClip, schedule: SkillCastSchedule, stepSeconds: number): NativeActorClock {
  const tweenSpentSeconds = Math.min(playing.tweenSeconds, stepSeconds);
  playing.tweenSeconds -= tweenSpentSeconds;
  return playing.stepper.advance(stepSeconds - tweenSpentSeconds, schedule.playRate);
}

function runFrames(schedule: SkillCastSchedule, hasTarget: boolean, stepSeconds = frameSeconds, magicType = servedPowerStrikeMagicType,
  playedClips = servedPlayedClips) {
  const runner = startSkillCastStages(schedule, hasTarget, magicType), frames: { clock: NativeActorClock | null; fresh: readonly SkillCastStageTransition[] }[] = [];
  let playing: PlayingSliceClip | null = null, clock: NativeActorClock | null = null;
  for (let frame = 1; !runner.ended && frame < 600; frame += 1) {
    if (playing !== null) clock = advancePlayingClip(playing, schedule, stepSeconds);
    const fresh = runner.observe(clock, stepSeconds);
    frames.push({ clock, fresh });
    for (const transition of fresh) if (transition.kind === "slice") { playing = playingSliceClip(schedule, transition.slice, playedClips); clock = null; }
  }
  return { runner, frames };
}

const servedSpecialAttackClipFrames = servedAttackShot167Record.sourceFrames;
const loopClipFrames = 46;

function nativeUpdatesOfClip(clip: ActorClip, frameCount: number, looping: boolean, playRate: number, startPosition = 0) {
  const roundsClip = { channelRate: nativeChannelRate(playRate, clip.durationSeconds), lastPosition: nativeLastPosition({ durationSeconds: clip.durationSeconds, frameCount }),
    looping, notifies: nativeClipNotifiesOfClip(clip.events, clip.name) };
  let channel: UpdateAnimationChannel = { position: startPosition, completedLoops: 0 };
  return (deltaSeconds: number) => {
    const outcome = runUpdateAnimationRounds(channel, roundsClip, deltaSeconds);
    channel = outcome;
    const firedNotifies = outcome.fired.map(fired => firedNotifyOf(clip.name, fired.eventOrdinal, (fired.completedLoops + fired.normalizedTime) * clip.durationSeconds));
    const clock = nativeActorClockOf(clip.name, (outcome.completedLoops + outcome.position) * clip.durationSeconds, clip.durationSeconds, looping ? "loop" : "once", firedNotifies);
    return { outcome, clock };
  };
}

function loopClipWithShotsAt(normalizedTimes: readonly number[]): ActorClip {
  const durationSeconds = loopClipFrames / servedAttackShot167Record.sourceRate;
  return { name: "Fixture_Loop_MFighter", durationSeconds, events: parseActorClipEvents(normalizedTimes.map((normalizedTime, index) => ({
    ...servedAttackShot167Record, clip: "Fixture_Loop_MFighter", object: `Fixture.AnimNotify_AttackShotLoop${index}`, normalizedTime,
    timeSeconds: normalizedTime * durationSeconds, sourceFrames: loopClipFrames }))) };
}

function scheduledLoopThenMagicshot(loopClip: ActorClip): SkillCastSchedule {
  return scheduledSkillCastOrThrow({ flexibleSlice: 0, slices: [{ key: "slice[0]", status: "bound", clip: loopClip },
    { key: "slice[1]", status: "bound", clip: servedMFighterCastClip("Magicshot_MFighter") }] }, 6, 3, 1.5);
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
  it(`runs init at cast start, slice 0 in the first tick and Finalize in the same frame as the AttackShot notify, then ends at AniDues (${firstMagicProcessTickSource})`, () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds;
    const { runner, frames } = runFrames(schedule, true);
    let previousClipSeconds = Number.NEGATIVE_INFINITY;
    expect(frames[0]!.clock).toBeNull();
    for (const { clock, fresh } of frames.slice(1)) {
      const notifyCrossed = previousClipSeconds < notifySeconds && notifySeconds <= clock!.elapsedSeconds;
      expect(fresh.filter(transition => transition.kind === "shot")).toHaveLength(notifyCrossed ? 1 : 0);
      previousClipSeconds = clock!.elapsedSeconds;
    }
    const [init, firstSlice, shot, ended] = runner.transitions;
    expect(init).toEqual({ kind: "init", atSeconds: 0, shotTimeSeconds: schedule.shotTimeSeconds, magicType: servedPowerStrikeMagicType });
    expect(firstSlice).toEqual({ kind: "slice", atSeconds: frameSeconds, slice: 0, clip: "SpAtk01_1HS_MFighter" });
    expect(shot).toMatchObject({ kind: "shot", pending: 2 });
    const shotClipSeconds = shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN;
    expect(shotClipSeconds).toBe(notifySeconds);
    expect(shot!.atSeconds).toBeGreaterThanOrEqual(frameSeconds + schedule.shotTimeSeconds - 1e-6);
    expect(shot!.atSeconds).toBeLessThan(frameSeconds + schedule.shotTimeSeconds + frameSeconds);
    expect(ended).toMatchObject({ kind: "ended", reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
    expectTransitionInTheTickThatStartsPastTheDue(ended!.atSeconds, schedule.aniDuesSeconds[0]!, frameSeconds);
    expect(runner.transitions).toHaveLength(4);
  });

  it("counts the cast seconds until the next AttackShot notify, so steps capped by it cross the notify on the clip exactly once", () => {
    const schedule = scheduledPowerStrike(), notifySeconds = servedAttackShot167Record.timeSeconds, playing = playingSliceClip(schedule, 0, servedPlayedClips)!;
    const cappedStepSeconds = .1;
    const runner = startSkillCastStagesThroughTheFirstMagicProcessTick(schedule, true, servedPowerStrikeMagicType, cappedStepSeconds);
    expect(runner.castSecondsUntilNextShot).toBeCloseTo(notifySeconds / schedule.playRate, 12);
    let clipUpdates = 0;
    for (let frame = 0; frame < 40 && !runner.transitions.some(transition => transition.kind === "shot"); frame += 1) {
      const stepSeconds = Math.min(cappedStepSeconds, runner.castSecondsUntilNextShot);
      if (stepSeconds > playing.tweenSeconds) clipUpdates += 1;
      runner.observe(advancePlayingClip(playing, schedule, stepSeconds), stepSeconds);
    }
    const shot = runner.transitions.find(transition => transition.kind === "shot");
    expect(shot).toMatchObject({ kind: "shot", pending: 2, notifyClipSeconds: notifySeconds });
    expect(shot!.kind === "shot" ? shot!.clipSeconds : Number.NaN).toBe(notifySeconds);
    expect(clipUpdates).toBe(Math.ceil((notifySeconds / schedule.playRate) / cappedStepSeconds));
    expect(Math.abs(shot!.atSeconds - (cappedStepSeconds + schedule.tweenSeconds + notifySeconds / schedule.playRate)))
      .toBeLessThanOrEqual(float32ClipClockDriftCastSeconds(clipUpdates, servedSpecialAttackClip().durationSeconds, schedule.playRate));
    expect(runner.castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
    expect(startSkillCastStages(schedule, false, servedPowerStrikeMagicType).castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
  });

  it(`changes no slice on a zero-length frame, a paused or held cast clock, since only a MagicProcess tick tests the due (${magicProcessDueTestSource})`, () => {
    const schedule = scheduledIceBolt(), runner = startSkillCastStages(schedule, true, servedIceBoltMagicType), firstDue = schedule.aniDuesSeconds[0]!;
    let ticks = 0;
    for (let frame = 0; frame < 3; frame += 1) expect(runner.observe(null, 0)).toEqual([]);
    expect(kindsOf(runner.transitions)).toEqual(["init"]);
    while (runner.castSeconds <= firstDue) { runner.observe(null, frameSeconds); ticks += 1; }
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:CastMid_MMagic"]);
    for (let frame = 0; frame < 3; frame += 1) expect(runner.observe(null, 0)).toEqual([]);
    expect(kindsOf(runner.observe(null, frameSeconds))).toEqual(["slice:CastEnd_MMagic"]);
    expect(ticks).toBeGreaterThan(0);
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
    expect(kindsOf(runFrames(scheduledPowerStrike(), false).runner.transitions)).toEqual(["init", "slice:SpAtk01_1HS_MFighter", "ended"]);
  });

  it("finalizes every crossed AttackShot, with pending 1 for an earlier shot and 2 for the last shot name", () => {
    const earlierShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotEarlier", timeSeconds: .5, normalizedTime: .5 / (47 / 30) };
    const clip = servedSpecialAttackClip([earlierShot, servedAttackShot167Record]);
    const { runner } = runFrames(scheduledPowerStrike(clip), true, frameSeconds, servedPowerStrikeMagicType, [clip]);
    expect(runner.transitions.flatMap(transition => transition.kind === "shot" ? [transition.pending] : [])).toEqual([1, 2]);
  });

  it(`fires only the first AttackShot of the hit list of one update and the next one on the following update, since the first moves the position back to its time (${nativeRoundsSource})`, () => {
    const nearShot = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotNear", timeSeconds: .9, normalizedTime: .9 / (47 / 30) };
    const clip = servedSpecialAttackClip([nearShot, servedAttackShot167Record]), schedule = scheduledPowerStrike(clip), stepSeconds = .1;
    const runner = startSkillCastStagesThroughTheFirstMagicProcessTick(schedule, true, servedPowerStrikeMagicType, stepSeconds);
    const update = nativeUpdatesOfClip(clip, servedSpecialAttackClipFrames, false, schedule.playRate);
    const shotFrames: { readonly outcome: UpdateAnimationOutcome; readonly shots: readonly SkillCastStageTransition[] }[] = [];
    let tweenLeftSeconds = schedule.tweenSeconds;
    for (let frame = 0; frame < 30 && shotFrames.length < 2; frame += 1) {
      const tweenSpentSeconds = Math.min(tweenLeftSeconds, stepSeconds);
      tweenLeftSeconds -= tweenSpentSeconds;
      const { outcome, clock } = update(stepSeconds - tweenSpentSeconds);
      const shots = runner.observe(clock, stepSeconds).filter(transition => transition.kind === "shot");
      if (shots.length > 0) shotFrames.push({ outcome, shots });
    }
    const [first, second] = shotFrames as [typeof shotFrames[number], typeof shotFrames[number]];
    expect(first.outcome.rounds[0]!.storedPosition * clip.durationSeconds).toBeGreaterThanOrEqual(servedAttackShot167Record.timeSeconds);
    expect(first.outcome.rounds[0]!.hitList).toEqual([0]);
    expect(first.shots).toMatchObject([{ notifyClipSeconds: nearShot.timeSeconds, pending: 1 }]);
    expect(first.outcome.position).toBe(nearShot.normalizedTime);
    expect(second.outcome.rounds[0]!.previousPosition).toBe(nearShot.normalizedTime);
    expect(second.shots).toMatchObject([{ notifyClipSeconds: servedAttackShot167Record.timeSeconds, pending: 2 }]);
    expect(second.shots[0]!.atSeconds - first.shots[0]!.atSeconds).toBeCloseTo(stepSeconds, 12);
  });

  it(`finalizes every AttackShot the rounds of one loop update fire, one per round, when a shot past normalized 1 carries the rest into the next pass (${nativeRoundsSource})`, () => {
    const loopClip = loopClipWithShotsAt([.3, 1.02]), schedule = scheduledLoopThenMagicshot(loopClip);
    const runner = startSkillCastStagesThroughTheFirstMagicProcessTick(schedule, true, 3, frameSeconds);
    const update = nativeUpdatesOfClip(loopClip, loopClipFrames, true, schedule.playRate, Math.fround(.99));
    const { outcome, clock } = update(.5 * loopClip.durationSeconds / schedule.playRate);
    expect(outcome.rounds.map(round => round.hitList)).toEqual([[1], [0]]);
    const shots = runner.observe(clock, frameSeconds).filter(transition => transition.kind === "shot");
    expect(shots.map(shot => shot.kind === "shot" ? [shot.notifyClipSeconds, shot.pending] : [])).toEqual([[loopClip.events[1]!.timeSeconds, 1], [loopClip.events[0]!.timeSeconds, 1]]);
    expect(shots.map(shot => shot.kind === "shot" ? shot.clipSeconds : Number.NaN)).toEqual(outcome.fired.map(fired => (fired.completedLoops + fired.normalizedTime) * loopClip.durationSeconds));
  });

  it(`finalizes the AttackShot the update in which the once clip completes fires, and none for a cast started after that update, since a cast reads only later updates (q6, ${nativeRoundsSource})`, () => {
    const shotAtClipEnd = { ...servedAttackShot167Record, object: "Fixture.AnimNotify_AttackShotAtClipEnd", timeSeconds: 47 / 30, normalizedTime: 1 };
    const clip = servedSpecialAttackClip([shotAtClipEnd]), schedule = scheduledPowerStrike(clip);
    const casterClip = castClipClockStepperOf(clip, "once", schedule.tweenSeconds);
    const runner = startSkillCastStagesThroughTheFirstMagicProcessTick(schedule, true, servedPowerStrikeMagicType, frameSeconds);
    expect(runner.observe(casterClip.advance(clip.durationSeconds / 2 / schedule.playRate, schedule.playRate), frameSeconds)).toEqual([]);
    const completingClock = casterClip.advance(clip.durationSeconds / schedule.playRate, schedule.playRate);
    expect(completingClock).toMatchObject({ playing: false, completed: true, firedNotifies: [{ eventOrdinal: clip.events[0]!.ordinal, elapsedSeconds: clip.durationSeconds }] });
    expect(runner.observe(completingClock, frameSeconds)).toMatchObject([{ kind: "shot", pending: 2, clipSeconds: clip.durationSeconds }]);
    const startedAfterTheCompletingUpdate = startSkillCastStages(schedule, true, servedPowerStrikeMagicType, completingClock);
    expect(kindsOf(startedAfterTheCompletingUpdate.observe(completingClock, frameSeconds))).toEqual([`slice:${clip.name}`]);
    const updateAfterTheEnd = casterClip.advance(frameSeconds, schedule.playRate);
    expect(updateAfterTheEnd.firedNotifies).toEqual([]);
    expect(startedAfterTheCompletingUpdate.observe(updateAfterTheEnd, frameSeconds)).toEqual([]);
  });

  it("plays a MagicType 13 slice at rate 1.0, so its AttackShot follows the clip, and still ends after AniDues on the MagicSpeed divisor of the untraced flexIndex<0 path", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType), { runner } = runFrames(schedule, true);
    const clipShotSeconds = frameSeconds + schedule.tweenSeconds + servedAttackShot167Record.timeSeconds / schedule.playRate;
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:SpAtk01_1HS_MFighter", "shot", "ended"]);
    expect(atSecondsOf(runner.transitions, "shot")).toBeGreaterThanOrEqual(clipShotSeconds - 1e-6);
    expect(atSecondsOf(runner.transitions, "shot")).toBeLessThan(clipShotSeconds + frameSeconds);
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(runner.transitions, "ended"), schedule.aniDuesSeconds[0]!, frameSeconds);
  });

  it("keeps a MagicType 13 cast without a flexible slice whose MagicSpeed is below 1 open after its rate 1.0 clip completes, until AniDues passes", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType, 2), { runner, frames } = runFrames(schedule, true);
    const clipCompletedSeconds = frameSeconds + schedule.tweenSeconds + servedSpecialAttackClip().durationSeconds / schedule.playRate;
    expect(schedule.magicSpeed).toBeLessThan(1);
    expect(clipCompletedSeconds).toBeLessThan(schedule.aniDuesSeconds[0]!);
    expect(frames.some(({ clock }) => clock?.completed === true)).toBe(true);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:SpAtk01_1HS_MFighter", "shot", "ended"]);
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(runner.transitions, "ended"), schedule.aniDuesSeconds[0]!, frameSeconds);
  });

  it("ends a MagicType 13 cast without a flexible slice at AniDues with no shot when its rate 1.0 clip reaches the AttackShot only after AniDues", () => {
    const schedule = scheduledPowerStrike(servedSpecialAttackClip(), fixedRateMagicType, .4), { runner } = runFrames(schedule, true);
    expect(frameSeconds + schedule.tweenSeconds + servedAttackShot167Record.timeSeconds / schedule.playRate).toBeGreaterThan(schedule.aniDuesSeconds[0]! + 2 * frameSeconds);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:SpAtk01_1HS_MFighter", "ended"]);
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(runner.transitions, "ended"), schedule.aniDuesSeconds[0]!, frameSeconds);
  });

  it("ends a running cast once at its cast seconds on a stop, then fires no shot and admits no second stop", () => {
    const schedule = scheduledPowerStrike(), runner = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    runner.observe(null, .5);
    expect(runner.stop("native-action-stop")).toEqual({ kind: "ended", atSeconds: .5, reason: "native-action-stop",
      effectEntries: "destroyed-by-magic-stop" });
    expect(runner.stop("superseded")).toBeNull();
    expect(runner.castSecondsUntilNextShot).toBe(Number.POSITIVE_INFINITY);
    const shot = schedule.slices[0]!.attackShots[0]!;
    const shotFiredAfterTheStop = nativeActorClockOf("SpAtk01_1HS_MFighter", shot.clipSeconds, 47 / 30, "once",
      [firedNotifyOf("SpAtk01_1HS_MFighter", shot.eventOrdinal, shot.clipSeconds)]);
    expect(runner.observe(shotFiredAfterTheStop, 1)).toEqual([]);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:SpAtk01_1HS_MFighter", "ended"]);
    const superseded = startSkillCastStages(schedule, true, servedPowerStrikeMagicType);
    expect(superseded.stop("superseded")).toEqual({ kind: "ended", atSeconds: 0, reason: "superseded", effectEntries: "superseding-cast-magic-stop-unported" });
  });
});

describe("skill cast stage runner of the f token slices", () => {
  it("starts CastEnd after AniDues[0] and MagicThrow after AniDues[1], fires stage 2 at the AttackShot96 notify and ends after AniDues[2]", () => {
    const schedule = scheduledIceBolt(), { runner } = runFrames(schedule, true, frameSeconds, servedIceBoltMagicType), transitions = runner.transitions;
    expect(kindsOf(transitions)).toEqual(["init", "slice:CastMid_MMagic", "slice:CastEnd_MMagic", "slice:MagicThrow_MMagic", "shot", "ended"]);
    expect(atSecondsOf(transitions, "slice:CastMid_MMagic")).toBe(frameSeconds);
    const [firstDue, secondDue, lastDue] = schedule.aniDuesSeconds as [number, number, number];
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(transitions, "slice:CastEnd_MMagic"), firstDue, frameSeconds);
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(transitions, "slice:MagicThrow_MMagic"), secondDue, frameSeconds);
    expect(atSecondsOf(transitions, "shot")).toBeGreaterThanOrEqual(schedule.shotTimeSeconds - 1e-6);
    const ticksTheShotSliceStartsAfterItsDue = 2, tickToTheShotTickEnd = 1;
    expect(atSecondsOf(transitions, "shot")).toBeLessThan(schedule.shotTimeSeconds + (ticksTheShotSliceStartsAfterItsDue + tickToTheShotTickEnd) * frameSeconds);
    expect(transitions[4]).toMatchObject({ pending: 2 });
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(transitions, "ended"), lastDue, frameSeconds);
  });

  it("plays nothing during a zeroed first slice and starts CastEnd once its AniDues passes", () => {
    const schedule = scheduledIceBolt(0), { runner } = runFrames(schedule, true, frameSeconds, servedIceBoltMagicType);
    expect(kindsOf(runner.transitions)).toEqual(["init", "slice:CastEnd_MMagic", "slice:MagicThrow_MMagic", "shot", "ended"]);
    expectTransitionInTheTickThatStartsPastTheDue(atSecondsOf(runner.transitions, "slice:CastEnd_MMagic"), schedule.aniDuesSeconds[0]!, frameSeconds);
  });
});
