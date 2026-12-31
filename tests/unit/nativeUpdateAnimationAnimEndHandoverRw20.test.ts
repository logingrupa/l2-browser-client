import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  runUpdateAnimationRounds, type NativeClipNotify, type UpdateAnimationChannel, type UpdateAnimationClip,
} from "../../src/assets/package/nativeUpdateAnimationRounds";
import { nativeClipStartOf, nativeLastPosition } from "../../src/assets/package/nativeClipPlayback";
import { expectSameFloat32 } from "./support/float32Bits";

const rw20ManifestSha256 = "aa7559ef09a42413";
const updateAnimationRoundLimit = 4;

interface ChannelState {
  readonly clip: string; readonly position: number; readonly rate: number; readonly tweenRate18: number; readonly last14: number; readonly loop30: 0 | 1;
}
interface HandoverRound {
  readonly clip: string; readonly previous: number; readonly new: number; readonly result: string; readonly hitList?: readonly number[];
  readonly secondsLeftAfter?: number;
}
interface ClipStart { readonly name: string; readonly rate: number; readonly tween: number; readonly loop: 0 | 1; readonly start: ChannelState }
interface HandoverTick {
  readonly tick: number; readonly dt: number; readonly before: ChannelState; readonly rounds: readonly HandoverRound[]; readonly animEnd: boolean;
  readonly positionInAnimEnd: number | null; readonly clipStartedByAnimEnd: ClipStart | null; readonly afterUpdate: ChannelState;
  readonly clipStartedLaterInTheTick: ClipStart | null; readonly atTickEnd: ChannelState;
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/rw20-clip-start-leftover/${fileName}`, import.meta.url));
}

function pinnedHandoverCases(): Readonly<Record<string, readonly HandoverTick[]>> {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw20ManifestSha256.length)).toBe(rw20ManifestSha256);
  const bytes = fixtureBytes("handover-ticks.json");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["handover-ticks.json"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return (JSON.parse(bytes.toString("utf8")) as { cases: Record<string, HandoverTick[]> }).cases;
}

const handoverCases = pinnedHandoverCases();

function notifyFiredInTick(tick: HandoverTick): readonly NativeClipNotify[] {
  const endingRounds = tick.rounds.filter(round => round.clip === tick.before.clip), hitList = endingRounds.flatMap(round => round.hitList ?? []);
  if (hitList.length === 0) return [];
  expect(hitList, `tick ${tick.tick} fires one notify`).toHaveLength(1);
  const normalizedTime = tick.animEnd ? tick.positionInAnimEnd! : tick.afterUpdate.position;
  if (tick.animEnd) expect(endingRounds.at(-1)!.secondsLeftAfter, `tick ${tick.tick} notify at the last key leaves no time`).toBe(0);
  return [{ normalizedTime, hitListRole: "other", eventOrdinal: hitList[0]! }];
}

function updateAnimationClipOfState(state: ChannelState, notifies: readonly NativeClipNotify[]): UpdateAnimationClip {
  return { channelRate: state.rate, tweenRate: state.tweenRate18, lastPosition: state.last14, looping: state.loop30 === 1, notifies };
}

function expectClipStartOf(started: ClipStart, label: string): void {
  const frameCount = Math.round(1 / (1 - started.start.last14));
  const start = nativeClipStartOf(started.loop === 1 ? "loop" : "once", frameCount, started.tween);
  expectSameFloat32(start.position, started.start.position, `${label} start position`);
  expectSameFloat32(start.tweenRate, started.start.tweenRate18, `${label} tween rate`);
  expectSameFloat32(nativeLastPosition({ frameCount }), started.start.last14, `${label} last position`);
}

const roundsOf = (rounds: readonly HandoverRound[], clip: string) => rounds.filter(round => round.clip === clip).map(round => [round.previous, round.new]);

describe("the clip AnimEnd starts runs on with the time left in the same update, a slice MagicProcess starts later in the tick does not, replaying handover-ticks.json (RW-20 q2 95174b6c, rea-deliveries/20261231-clip-start-leftover-rw20 manifest aa7559ef)", () => {
  it("holds the sword attack, skill 6 and skill 3169 cases at their own dt and at 1/60, 1/30 and 1/20", () => {
    expect(Object.keys(handoverCases)).toEqual(["sword attack, own dt", "sword attack, dt 1/30", "sword attack, dt 1/20", "skill 6, own dt", "skill 6, dt 1/60",
      "skill 6, dt 1/30", "skill 3169, dt 1/30"]);
  });

  it.each(Object.entries(handoverCases))("matches every round, AnimEnd leftover, started clip and tick end position of %s", (caseName, ticks) => {
    let previous: HandoverTick | null = null;
    for (const tick of ticks) {
      const label = `${caseName} tick ${tick.tick}`;
      if (previous?.tick === tick.tick - 1) {
        expect(tick.before.clip, `${label} clip carried from the last tick`).toBe(previous.atTickEnd.clip);
        expectSameFloat32(previous.atTickEnd.position, tick.before.position, `${label} position carried from the last tick`);
      }
      const channel: UpdateAnimationChannel = { position: tick.before.position, completedLoops: 0 };
      const outcome = runUpdateAnimationRounds(channel, updateAnimationClipOfState(tick.before, notifyFiredInTick(tick)), tick.dt);
      expect(outcome.rounds.map(round => [round.previousPosition, round.storedPosition]), `${label} rounds`).toEqual(roundsOf(tick.rounds, tick.before.clip));
      expect(outcome.fired.map(fired => fired.eventOrdinal), `${label} fired`)
        .toEqual(tick.rounds.filter(round => round.clip === tick.before.clip).flatMap(round => round.hitList ?? []));
      expect(outcome.animEnd, `${label} AnimEnd`).toBe(tick.animEnd);
      let positionAfterUpdate = outcome.position;
      if (outcome.animEnd) {
        expectSameFloat32(outcome.position, tick.positionInAnimEnd!, `${label} position in AnimEnd`);
        const started = tick.clipStartedByAnimEnd!;
        expectClipStartOf(started, `${label} ${started.name}`);
        const startedOutcome = runUpdateAnimationRounds({ position: started.start.position, completedLoops: 0 }, updateAnimationClipOfState(started.start, []),
          outcome.leftAtAnimEnd, updateAnimationRoundLimit - outcome.rounds.length);
        expect(startedOutcome.rounds.map(round => [round.previousPosition, round.storedPosition]), `${label} ${started.name} rounds`)
          .toEqual(roundsOf(tick.rounds, started.name));
        positionAfterUpdate = startedOutcome.position;
      }
      expect(tick.afterUpdate.clip, `${label} clip after the update`).toBe(tick.clipStartedByAnimEnd?.name ?? tick.before.clip);
      expectSameFloat32(positionAfterUpdate, tick.afterUpdate.position, `${label} position after the update`);
      const laterStart = tick.clipStartedLaterInTheTick;
      if (laterStart !== null) {
        expectClipStartOf(laterStart, `${label} ${laterStart.name}`);
        expect(tick.atTickEnd, `${label} ${laterStart.name} keeps its start position at the tick end`).toEqual(laterStart.start);
      } else {
        expect(tick.atTickEnd, `${label} tick end`).toEqual(tick.afterUpdate);
      }
      previous = tick;
    }
  });
});
