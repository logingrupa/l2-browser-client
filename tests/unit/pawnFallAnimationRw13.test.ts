import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { fallAnimationNameUnservedReason } from "../../src/assets/native/pawnLocomotionAnimationSelection";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const rw13ManifestSha256 = "af1319ef550f84305f4d6ff8bc98b71e5cd6e3c5e1938018b27063c617c7e88d";
const rw13Citation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-8 q8.json b4864ea8, events.json 399213bf";
const fallFrameSeconds = 1 / 60;

interface EventRow {
  readonly ms: number;
  readonly event: string;
  readonly clip?: string;
  readonly rate?: number;
  readonly tween?: number;
  readonly loop?: number;
  readonly type?: number;
  readonly caller?: string;
  readonly repeats?: number;
  readonly physics34?: number;
}

interface PawnRow {
  readonly label: string;
  readonly weaponType71d: number;
  readonly names: Readonly<Record<"wait" | "death" | "deathWait", string>>;
}

interface Rw13Events {
  readonly pawns: readonly PawnRow[];
  readonly cases: Readonly<Record<string, readonly EventRow[]>>;
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/wait-movement-rw13/${fileName}`, import.meta.url));
}

function pinnedEvents(): Rw13Events {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(rw13ManifestSha256);
  const bytes = fixtureBytes("events.json");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["events.json"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return JSON.parse(bytes.toString("utf8")) as Rw13Events;
}

const events = pinnedEvents();

const exactReference = (key: string, line: number, name: string) =>
  ({ key, line, reference: name, selectionPath: "base-class-direct-getter", status: "exact", matchingExportedClips: [{ name }] });
const fallAnimNameServedWithoutHandValueReference = { key: "FallAnimName[5]", line: 40, reference: "synthetic_unmatched", selectionPath: "unverified",
  status: "missing", matchingExportedClips: [] };

function teleportedNpcCase(caseName: string, spawnLabel: string) {
  const pawn = events.pawns.find(row => row.label === spawnLabel)!;
  const [stopMove, stateAfterTeleport, fallPlay, landingPlay] = events.cases[caseName]!;
  return { pawn, stopMove: stopMove!, stateAfterTeleport: stateAfterTeleport!, fallPlay: fallPlay!, landingPlay: landingPlay! };
}

function locomotionWith(references: readonly unknown[], npc: boolean) {
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined,
    families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(references))),
    weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick,
    ...(npc ? { npcPawn: { npcSpeed: () => ({ status: "unread" as const }) } } : {}) });
  locomotion.setServedMoveMultiplier(1);
  return locomotion;
}

const tickOn = (clip: string): PawnMovementTick => ({ deltaSeconds: fallFrameSeconds, yawRadians: 0,
  channel: { clip, rate: 1, completed: false, isLoadedClip: () => true } });

describe(`the Physics 2 fall branch of UpdateMovementAnimation (${rw13Citation})`, () => {
  it.each([
    ["npc 20001, ground 0 below", "spawn npc 20001, ground 0 below"],
    ["npc 30001, ground 0 below", "spawn npc 30001, ground 0 below"],
  ])("RW13-8 %s: a dead NPC falls on WaitAnimName[w] when FallAnimName[w] is None, tween 0.1 with no restart, then DeathWait tween 0.2 on landing", (caseName, spawnLabel) => {
    const { pawn, stopMove, stateAfterTeleport, fallPlay, landingPlay } = teleportedNpcCase(caseName, spawnLabel);
    expect(pawn.weaponType71d).toBe(0);
    expect(stopMove).toMatchObject({ event: "AController::StopMove", caller: "Engine.dll!0x1049b84f" });
    expect(stateAfterTeleport).toMatchObject({ event: "state after the step", clip: pawn.names.deathWait, physics34: 1 });
    expect(fallPlay).toMatchObject({ event: "PlayAnim", clip: pawn.names.wait, loop: 1, type: 0, caller: "Engine.dll!0x106252ef" });
    expect(landingPlay).toMatchObject({ event: "PlayAnim", clip: pawn.names.deathWait, loop: 1, type: 0, caller: "Engine.dll!0x1062506a" });
    const locomotion = locomotionWith([exactReference("WaitAnimName[0]", 1, pawn.names.wait), exactReference("DeathAnimName[0]", 2, pawn.names.death),
      exactReference("DeathWaitAnimName[0]", 3, pawn.names.deathWait), fallAnimNameServedWithoutHandValueReference], true);
    locomotion.die();
    expect(locomotion.tickStationary(tickOn(pawn.names.wait))).toMatchObject({ kind: "play-once", clip: pawn.names.death });
    expect(locomotion.tickStationary(tickOn(stateAfterTeleport.clip!))).toEqual({ kind: "keep" });
    expect(locomotion.tickFalling(tickOn(stateAfterTeleport.clip!)))
      .toEqual({ kind: "play", clip: fallPlay.clip, pacing: { rate: fallPlay.rate, tweenSeconds: Math.fround(fallPlay.tween!) } });
    for (let repeat = 1; repeat < fallPlay.repeats!; repeat += 1) expect(locomotion.tickFalling(tickOn(fallPlay.clip!))).toEqual({ kind: "keep" });
    expect(locomotion.inspection()).toMatchObject({ elapsedMoveSeconds: 0, lastPlayed: { fall: { key: "WaitAnimName[0]", clip: fallPlay.clip } } });
    expect(locomotion.tickStationary(tickOn(fallPlay.clip!)))
      .toEqual({ kind: "play", clip: landingPlay.clip, pacing: { rate: landingPlay.rate, tweenSeconds: Math.fround(landingPlay.tween!) } });
  });

  it("RW13-8 an unserved FallAnimName row names fall-anim-name-unserved in namedGaps before any fall and keeps the channel, and a bound FallAnimName[w] plays that row", () => {
    const { pawn } = teleportedNpcCase("npc 20001, ground 0 below", "spawn npc 20001, ground 0 below");
    const handReferences = [exactReference("WaitAnimName[0]", 1, pawn.names.wait), exactReference("DeathWaitAnimName[0]", 3, pawn.names.deathWait)];
    const unserved = locomotionWith(handReferences, true);
    const namedGapNames = (locomotion: ReturnType<typeof locomotionWith>) => locomotion.inspection().namedGaps.map(gap => gap.name);
    expect(namedGapNames(unserved)).toContain(fallAnimationNameUnservedReason);
    expect(unserved.tickFalling(tickOn(pawn.names.deathWait))).toEqual({ kind: "keep" });
    expect(unserved.inspection().fall).toEqual({ status: "gap", reason: fallAnimationNameUnservedReason });
    const bound = locomotionWith([...handReferences, exactReference("FallAnimName[0]", 4, "synthetic_fall_clip")], true);
    expect(namedGapNames(bound)).not.toContain(fallAnimationNameUnservedReason);
    expect(bound.tickFalling(tickOn(pawn.names.deathWait))).toMatchObject({ kind: "play", clip: "synthetic_fall_clip" });
    expect(bound.tickFalling(tickOn("synthetic_fall_clip"))).toEqual({ kind: "keep" });
  });

  it("RW13-1 q1 a dead player frozen on DeathWait past frame 0 keeps the channel while falling, because the hold tests Physics != 3 only", () => {
    const locomotion = locomotionWith([...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences,
      ...servedMFighterHandWaitPoseReferences, fallAnimNameServedWithoutHandValueReference], false);
    locomotion.die();
    locomotion.tickStationary(tickOn("Wait_Hand_MFighter"));
    const deathWaitPastFrameZero = { clip: "DeathWait_MFighter", position: .08, channelRate: 15, frameCount: 2, animating: true };
    expect(locomotion.checkSameAnim(deathWaitPastFrameZero)).toEqual({ kind: "none" });
    expect(locomotion.checkSameAnim(deathWaitPastFrameZero).kind).toBe("freeze");
    expect(locomotion.tickFalling(tickOn("DeathWait_MFighter"))).toEqual({ kind: "keep" });
    const alive = locomotionWith([...servedMFighterRunAndWaitReferences, fallAnimNameServedWithoutHandValueReference], false);
    expect(alive.tickFalling(tickOn("Run_Hand_MFighter"))).toMatchObject({ kind: "play", clip: "Wait_Hand_MFighter" });
  });
});
