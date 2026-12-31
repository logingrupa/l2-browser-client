import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runUpdateAnimationRounds, type NativeClipNotify, type UpdateAnimationChannel, type UpdateAnimationClip } from "../../src/assets/package/nativeUpdateAnimationRounds";
import { nativeClipStartOf, nativeLastPosition, nativeUpdateAnimationClipOf } from "../../src/assets/package/nativeClipPlayback";
import { expectSameFloat32 } from "./support/float32Bits";

const rw20ManifestSha256 = "aa7559ef09a42413";
const updateAnimationRoundLimit = 4;

interface ChannelState {
  readonly clip: string; readonly position: number; readonly rate: number; readonly tweenRate18: number; readonly last14: number; readonly loop30: 0 | 1;
}
interface OneFrameRound {
  readonly clip: string; readonly previous: number; readonly secondsLeftAtStart: number; readonly new: number; readonly result: string;
  readonly secondsLeftAfter?: number; readonly hitList?: readonly number[];
}
interface StartedByAnimEnd {
  readonly name: string; readonly rate: number; readonly tween: number; readonly loop: 0 | 1; readonly start: ChannelState;
}
interface OneFrameUpdate {
  readonly update: number; readonly before: ChannelState; readonly rounds: readonly OneFrameRound[]; readonly animEnd: boolean;
  readonly positionInAnimEnd: number | null; readonly clipStartedByAnimEnd: StartedByAnimEnd | null; readonly after: ChannelState;
}
interface OneFrameCase {
  readonly case: string; readonly clip: string; readonly frames: number; readonly playRate: number; readonly tween: number; readonly loop: 0 | 1;
  readonly dt: number; readonly start: ChannelState; readonly updates: readonly OneFrameUpdate[];
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/rw20-clip-start-leftover/${fileName}`, import.meta.url));
}

function pinnedOneFrameCases(): readonly OneFrameCase[] {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw20ManifestSha256.length)).toBe(rw20ManifestSha256);
  const bytes = fixtureBytes("one-frame-steps.json");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["one-frame-steps.json"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return (JSON.parse(bytes.toString("utf8")) as { cases: OneFrameCase[] }).cases;
}

const oneFrameCases = pinnedOneFrameCases();

function notifiesOfClipFiredInTheFixture(clip: string): readonly NativeClipNotify[] {
  const timesOfNotify = new Map<number, Set<number>>();
  for (const update of oneFrameCases.flatMap(oneFrameCase => oneFrameCase.updates)) {
    const lastRound = update.rounds.at(-1);
    if (lastRound?.clip !== clip || lastRound.hitList?.length !== 1) continue;
    const notifyIndex = lastRound.hitList[0]!;
    timesOfNotify.set(notifyIndex, (timesOfNotify.get(notifyIndex) ?? new Set()).add(update.after.position));
  }
  return [...timesOfNotify.keys()].sort((left, right) => left - right).map((notifyIndex, listIndex) => {
    const times = [...timesOfNotify.get(notifyIndex)!];
    expect(notifyIndex, `${clip} notify list index`).toBe(listIndex);
    expect(times, `${clip} notify ${notifyIndex} fires at one position`).toHaveLength(1);
    return { normalizedTime: times[0]!, hitListRole: "other", eventOrdinal: notifyIndex };
  });
}

function updateAnimationClipOfState(state: ChannelState): UpdateAnimationClip {
  return { channelRate: state.rate, tweenRate: state.tweenRate18, lastPosition: state.last14, looping: state.loop30 === 1,
    notifies: notifiesOfClipFiredInTheFixture(state.clip) };
}

const modeOfState = (state: ChannelState) => state.loop30 === 1 ? "loop" : "once";
const oneFrameClipSecondsOfAnyLength = 1;
const notifyListedOnTheOneFrameClip: NativeClipNotify = { normalizedTime: 0, hitListRole: "other", eventOrdinal: 0 };

function expectClipStartOf(state: ChannelState, frameCount: number, tweenSeconds: number, label: string): void {
  const start = nativeClipStartOf(modeOfState(state), frameCount, tweenSeconds);
  expectSameFloat32(start.position, state.position, `${label} start position`);
  expectSameFloat32(start.tweenRate, state.tweenRate18, `${label} tween rate`);
  expectSameFloat32(nativeLastPosition({ frameCount }), state.last14, `${label} last position`);
}

function oneFrameUpdateAnimationClip(oneFrameCase: OneFrameCase): UpdateAnimationClip {
  const start = nativeClipStartOf(modeOfState(oneFrameCase.start), oneFrameCase.frames, oneFrameCase.tween);
  return nativeUpdateAnimationClipOf({ durationSeconds: oneFrameClipSecondsOfAnyLength, frameCount: oneFrameCase.frames }, modeOfState(oneFrameCase.start), start,
    oneFrameCase.playRate, [notifyListedOnTheOneFrameClip]);
}

const frameCountOfLastPosition = (lastPosition: number) => Math.round(1 / (1 - lastPosition));

describe("UpdateAnimation rounds replayed against every update of the 12 RW-20 one-frame-steps.json cases (rea-deliveries/20261231-clip-start-leftover-rw20, manifest aa7559ef)", () => {
  it("holds 12 cases of 22 updates at dt 1/60, 1/30 and 1/7", () => {
    expect(oneFrameCases).toHaveLength(12);
    expect(oneFrameCases.every(oneFrameCase => oneFrameCase.updates.length === 22 && oneFrameCase.frames === 1)).toBe(true);
    expect([...new Set(oneFrameCases.map(oneFrameCase => oneFrameCase.dt))]).toEqual([1 / 60, 1 / 30, 1 / 7]);
  });

  it.each(oneFrameCases.map(oneFrameCase => [oneFrameCase.case, oneFrameCase] as const))("matches the start, every round, the AnimEnd leftover and the started wait of %s", (_label, oneFrameCase) => {
    expectClipStartOf(oneFrameCase.start, oneFrameCase.frames, oneFrameCase.tween, oneFrameCase.case);
    let clip = oneFrameUpdateAnimationClip(oneFrameCase), clipName = oneFrameCase.clip;
    expect([clip.channelRate, clip.notifies], `${oneFrameCase.case} one-frame clip rate and notifies`).toEqual([oneFrameCase.start.rate, []]);
    let channel: UpdateAnimationChannel = { position: oneFrameCase.start.position, completedLoops: 0 };
    for (const update of oneFrameCase.updates) {
      const label = `${oneFrameCase.case} update ${update.update}`;
      expect(update.before.clip, `${label} clip`).toBe(clipName);
      expectSameFloat32(channel.position, update.before.position, `${label} start`);
      const outcome = runUpdateAnimationRounds(channel, clip, oneFrameCase.dt);
      const clipRounds = update.rounds.filter(round => round.clip === clipName);
      expect(outcome.rounds.map(round => [round.previousPosition, round.storedPosition, round.hitList]), `${label} rounds`)
        .toEqual(clipRounds.map(round => [round.previous, round.new, round.hitList ?? []]));
      expect(outcome.rounds.map(round => round.wrapCarriedLeft), `${label} carried left`)
        .toEqual(clipRounds.map(round => round.result === "wrap" ? round.secondsLeftAfter : null));
      expect(outcome.animEnd, `${label} AnimEnd`).toBe(update.animEnd);
      if (!outcome.animEnd) {
        expectSameFloat32(outcome.position, update.after.position, `${label} position`);
        channel = outcome;
        continue;
      }
      expectSameFloat32(outcome.position, update.positionInAnimEnd!, `${label} position in AnimEnd`);
      expectSameFloat32(outcome.leftAtAnimEnd, clipRounds.at(-1)!.secondsLeftAfter!, `${label} time left at AnimEnd`);
      const started = update.clipStartedByAnimEnd!;
      expectClipStartOf(started.start, frameCountOfLastPosition(started.start.last14), started.tween, `${label} ${started.name}`);
      clip = updateAnimationClipOfState(started.start); clipName = started.name;
      const startedOutcome = runUpdateAnimationRounds({ position: started.start.position, completedLoops: 0 }, clip, outcome.leftAtAnimEnd,
        updateAnimationRoundLimit - outcome.rounds.length);
      expect(startedOutcome.rounds.map(round => [round.previousPosition, round.storedPosition, round.hitList]), `${label} ${started.name} rounds`)
        .toEqual(update.rounds.filter(round => round.clip === started.name).map(round => [round.previous, round.new, round.hitList ?? []]));
      expect(startedOutcome.animEnd, `${label} ${started.name} AnimEnd`).toBe(false);
      expectSameFloat32(startedOutcome.position, update.after.position, `${label} ${started.name} position`);
      channel = startedOutcome;
    }
  });
});
