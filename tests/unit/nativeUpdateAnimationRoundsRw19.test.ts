import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runUpdateAnimationRounds, type NativeClipNotify, type UpdateAnimationChannel } from "../../src/assets/package/nativeUpdateAnimationRounds";
import { nativeChannelRate, nativeLastPosition, tweenZeroStartPosition } from "../../src/assets/package/nativeClipPlayback";

const rw19ManifestSha256 = "02513dd246a22170";

interface EdgeNotify { readonly index: number; readonly time: number; readonly object: string }
interface EdgeRound { readonly previous: number; readonly new: number; readonly hitList: readonly EdgeNotify[]; readonly wrapSecondsCarried?: number }
interface EdgeUpdate {
  readonly update: number; readonly previousPosition: number; readonly rounds: readonly EdgeRound[];
  readonly fired: readonly { readonly index: number; readonly positionWhenFired: number }[];
  readonly positionAfter: number; readonly animEnd: boolean; readonly positionInAnimEnd: number | null;
}
interface EdgeCase {
  readonly case: string; readonly clip: string; readonly frames: number; readonly clipRate: number; readonly playRate: number; readonly loop: 0 | 1;
  readonly dt: number; readonly start: { readonly position: number; readonly last14: number; readonly channelRate: number };
  readonly positionWrittenByFixture: readonly [number, number] | null; readonly notifies: readonly EdgeNotify[]; readonly updates: readonly EdgeUpdate[];
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/rw19-notify-edges/${fileName}`, import.meta.url));
}

function pinnedEdgeCases(): readonly EdgeCase[] {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw19ManifestSha256.length)).toBe(rw19ManifestSha256);
  const bytes = fixtureBytes("notify-edge-steps.json");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["notify-edge-steps.json"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return (JSON.parse(bytes.toString("utf8")) as { cases: EdgeCase[] }).cases;
}

const edgeCases = pinnedEdgeCases();

function hitListRoleOfObject(object: string): NativeClipNotify["hitListRole"] {
  if (object.startsWith("AnimNotify_AttackShot")) return "attack-shot";
  return object.startsWith("AnimNotify_BoneScale") ? "bone-scale" : "other";
}

const float32Bits = (value: number) => new Uint32Array(new Float32Array([value]).buffer)[0];

function expectSameFloat32(actual: number, expected: number, label: string): void {
  expect(Math.fround(actual), `${label} is a float32`).toBe(actual);
  expect(float32Bits(actual), label).toBe(float32Bits(expected));
}

describe("UpdateAnimation rounds replayed against every update of the 25 RW-19 notify-edge-steps.json cases (rea-deliveries/20261231-notify-edges-rw19, manifest 02513dd2)", () => {
  it("holds 25 cases and 1422 updates", () => {
    expect(edgeCases).toHaveLength(25);
    expect(edgeCases.reduce((sum, edgeCase) => sum + edgeCase.updates.length, 0)).toBe(1422);
  });

  it.each(edgeCases.map(edgeCase => [edgeCase.case, edgeCase] as const))("matches the start, every round, hit list, fired notify, AnimEnd and position bit of %s", (_label, edgeCase) => {
    const durationSeconds = edgeCase.frames / edgeCase.clipRate, looping = edgeCase.loop === 1;
    expect(nativeChannelRate(edgeCase.playRate, durationSeconds)).toBe(edgeCase.start.channelRate);
    expect(nativeLastPosition({ durationSeconds, frameCount: edgeCase.frames })).toBe(edgeCase.start.last14);
    expect(tweenZeroStartPosition(looping ? "loop" : "once")).toBe(edgeCase.start.position);
    const clip = { channelRate: edgeCase.start.channelRate, tweenRate: 0, lastPosition: edgeCase.start.last14, looping,
      notifies: edgeCase.notifies.map(notify => ({ normalizedTime: notify.time, hitListRole: hitListRoleOfObject(notify.object), eventOrdinal: notify.index })) };
    let channel: UpdateAnimationChannel = { position: edgeCase.start.position, completedLoops: 0 };
    for (const update of edgeCase.updates) {
      if (edgeCase.positionWrittenByFixture?.[0] === update.update) channel = { ...channel, position: update.previousPosition };
      expectSameFloat32(channel.position, update.previousPosition, `${edgeCase.case} update ${update.update} start`);
      const outcome = runUpdateAnimationRounds(channel, clip, edgeCase.dt);
      expect(outcome.rounds.map(round => [round.previousPosition, round.storedPosition, round.hitList]), `${edgeCase.case} update ${update.update} rounds`)
        .toEqual(update.rounds.map(round => [round.previous, round.new, round.hitList.map(notify => notify.index)]));
      expect(outcome.rounds.map(round => round.wrapCarriedLeft), `${edgeCase.case} update ${update.update} carried left`)
        .toEqual(update.rounds.map(round => round.wrapSecondsCarried ?? null));
      expect(outcome.fired.map(fired => [fired.eventOrdinal, fired.normalizedTime]), `${edgeCase.case} update ${update.update} fired`)
        .toEqual(update.fired.map(fired => [fired.index, fired.positionWhenFired]));
      expect(outcome.animEnd, `${edgeCase.case} update ${update.update} AnimEnd`).toBe(update.animEnd);
      const positionAtTheEnd = update.animEnd ? update.positionInAnimEnd! : update.positionAfter;
      expectSameFloat32(outcome.position, positionAtTheEnd, `${edgeCase.case} update ${update.update} position`);
      if (outcome.animEnd) break;
      channel = outcome;
    }
  });
});
