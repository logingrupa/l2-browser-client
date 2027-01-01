import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { createMeleeAttackAnimation, type MeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClipTiming, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { tweenZeroOneShotStartPosition } from "../fixtures/rw17bChannelPosition";
import { attackShotNotifyType } from "../../src/assets/native/nativeClipNotifies";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { localPlayerAnimationOwnersOf } from "./support/nativeVisualPawnLocomotionFixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterMeleeAttackReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const rw18ManifestSha256 = "8af7a4344e72d00ee37abc2cac6b7edf3a8455422c2d14a5d215e76e78a43009";

interface PawnTickState { readonly clip: string; readonly action62c: number; readonly attackState394: number; readonly yaw1cc: number }
interface PawnTickCall { readonly call: string; readonly at: PawnTickState }
interface ClipEndTick { readonly tickFromEnd: number; readonly dt: number; readonly before: PawnTickState; readonly after: PawnTickState;
  readonly callOrder: readonly string[]; readonly calls: readonly PawnTickCall[] }
interface ClipEndCase { readonly fixture: { readonly what: string } | null; readonly ticks: readonly ClipEndTick[] }
interface SameTickRow { readonly tick13?: number; readonly animEnd?: unknown; readonly instanceCall?: { readonly name: string };
  readonly update13?: string; readonly playAnim?: { readonly name: string; readonly updateType: number } }

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/rw18-clip-end-tick/${fileName}`, import.meta.url));
}

function pinnedFixtureJson<Document>(fileName: string): Document {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(rw18ManifestSha256);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  const bytes = fixtureBytes(fileName);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return JSON.parse(bytes.toString("utf8")) as Document;
}

const clipEndCases = pinnedFixtureJson<{ cases: Record<string, ClipEndCase> }>("clip-end-ticks.json").cases;
const swordCaseNames = ["sword attack", "sword attack, yaw + 90 degrees at mid clip", "sword attack, still turning at the clip end"];
const nativeYawUnitsPerTurn = 65536;
const handClipOfNativeSwordClip: Readonly<Record<string, string>> = { AtkWait_1HS_MFighter: "AtkWait_Hand_MFighter", Walk_1HS_MFighter: "Walk_Hand_MFighter",
  Atk01_1HS_MFighter: "Atk01_Hand_MFighter" };
const clipEndTickOf = (endCase: ClipEndCase, tickFromEnd: number) => endCase.ticks.find(tick => tick.tickFromEnd === tickFromEnd)!;
const callIndex = (tick: ClipEndTick, prefix: string) => tick.callOrder.findIndex(call => call.startsWith(prefix));

describe("the clip-end tick of a one-shot channel 0 clip (RW-18, rea-deliveries/20261231-clip-end-tick-rw18 manifest 8af7a434)", () => {
  it("runs the animation update with AnimEnd and PlayWaiting before physics, UpdateMovementAnimation and NActionProcess in all five cases", () => {
    expect(Object.keys(clipEndCases)).toHaveLength(5);
    for (const endCase of Object.values(clipEndCases)) {
      const clipEnd = clipEndTickOf(endCase, 0);
      const order = ["NotifyAnimEnd", "script AnimEnd", "PlayWaiting's PlayAnim", "physics", "UpdateMovementAnimation", "NActionProcess"].map(call => callIndex(clipEnd, call));
      expect(order.every((index, position) => index >= 0 && (position === 0 || index > order[position - 1]!))).toBe(true);
      for (const tick of endCase.ticks.filter(tick => tick.tickFromEnd !== 0)) expect(callIndex(tick, "NotifyAnimEnd")).toBe(-1);
    }
  });

  it("stops a sword action in state 5 in the clip-end tick, after UpdateMovementAnimation", () => {
    for (const name of swordCaseNames) {
      const clipEnd = clipEndTickOf(clipEndCases[name]!, 0);
      expect(clipEnd.before).toMatchObject({ action62c: 1, attackState394: 5 });
      expect(callIndex(clipEnd, "NActionStop")).toBeGreaterThan(callIndex(clipEnd, "NActionProcess"));
      expect(clipEnd.after).toMatchObject({ action62c: 0, attackState394: 0 });
    }
  });

  it("plays the move clip of a type 2 clip in its AnimEnd tick, between the same two end-of-tick rows as AnimEnd (RW13-2 rows re-read)", () => {
    const rows = pinnedFixtureJson<{ rows: readonly SameTickRow[] }>("rw13-same-tick.json").rows;
    const tickRows = rows.flatMap((row, index) => row.tick13 === undefined ? [] : [index]);
    expect(tickRows).toHaveLength(2);
    const between = rows.slice(tickRows[0]! + 1, tickRows[1]);
    const animEndIndex = between.findIndex(row => row.animEnd !== undefined);
    const waitIndex = between.findIndex(row => row.instanceCall?.name === "Wait_Hand_MFighter");
    const updateIndex = between.findIndex(row => row.update13 !== undefined);
    const runIndex = between.findIndex(row => row.playAnim?.name === "Run_Hand_MFighter");
    expect([animEndIndex, waitIndex, updateIndex, runIndex].every((index, position, all) => index >= 0 && (position === 0 || index > all[position - 1]!))).toBe(true);
    expect(between[runIndex]!.playAnim!.updateType).toBe(0);
    expect(clipEndTickOf(clipEndCases["type 2 nod, then a move"]!, 0).after.clip).toBe("Run_1HS_MFighter");
  });
});

describe("the port's clip-end tick on the WT_HAND family, replaying the RW-18 sword ticks", () => {
  const servedLocomotionReferences = [...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences];
  const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument(servedLocomotionReferences));
  const servedFamiliesWithMeleeAttacksPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedLocomotionReferences,
    ...servedMFighterMeleeAttackReferences]));
  const servedClips = ["Wait_Hand_MFighter", "AtkWait_Hand_MFighter", "Walk_Hand_MFighter", "Run_Hand_MFighter", "Atk01_Hand_MFighter"];
  const attackClip = "Atk01_Hand_MFighter", attackShotPosition = Math.fround(.2), channelStepPerSecond = Math.fround(1 / nativeVisualClipTiming.durationSeconds);
  const attackShotRecord = { animationSet: "Fixture.Fixture_anim", clip: attackClip, function: "None", normalizedTime: attackShotPosition,
    object: "Fixture.AnimNotify_AttackShot0", properties: {}, sound: null, sourceFrames: nativeVisualClipTiming.frameCount,
    sourceRate: nativeVisualClipTiming.frameCount / nativeVisualClipTiming.durationSeconds, timeSeconds: attackShotPosition * nativeVisualClipTiming.durationSeconds,
    timingBasis: "source normalized notification time * (NumFrames / Rate)", type: attackShotNotifyType };
  const localPlayer: WorldEntity = { id: "fixture-player", kind: "local-player", displayName: "Fixture player", appearanceId: "fixture",
    health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
  let engine: NullEngine, scene: Scene, visual: CharacterVisual, locomotion: PawnLocomotionAnimation, meleeAttack: MeleeAttackAnimation;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); });
  afterEach(() => { visual.dispose(); scene.dispose(); engine.dispose(); });

  async function attackingPawn(withAttackShot: boolean) {
    const handWeaponType = () => ({ status: "resolved" as const, weaponType: 0 });
    locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesPackage),
      weaponType: handWeaponType, runStart: () => npcRunsFromFirstTick });
    meleeAttack = createMeleeAttackAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedFamiliesWithMeleeAttacksPackage),
      weaponType: handWeaponType, appRand: () => 0,
      currentWaitAnimation: () => locomotion.currentWaitAnimation() });
    const fixture = await nativeVisualFixture({ additionalClipNames: servedClips });
    const asset = withAttackShot ? { ...fixture, manifest: { ...fixture.manifest, animationEvents: [attackShotRecord] } } : fixture;
    visual = nativeCharacterFactory(new Map([["fixture", { asset, localPlayerAnimationOwners: localPlayerAnimationOwnersOf(locomotion, meleeAttack) }]]),
      itemlessEquippedItemSource, unlistedActorMaterialPrograms)(scene, localPlayer);
    await visual.ready;
    visual.animation.update(0); visual.animation.update(.3);
    locomotion.setCombatStance(true);
    visual.animation.setState("attack");
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(attackClip);
    expect(meleeAttack.inspection().action).toMatchObject({ attackState: 3, attackShotCount: withAttackShot ? 1 : 0 });
  }
  const setNativeYaw = (yaw: number) => { visual.root.rotation.y = yaw * 2 * Math.PI / nativeYawUnitsPerTurn; };
  const midClipYawOf = (endCase: ClipEndCase) => endCase.fixture?.what.startsWith("pawn yaw + ") ? Number(endCase.fixture.what.slice("pawn yaw + ".length)) : null;
  const secondsToLastPositionFrom = (position: number) => (nativeLastPositionOfFixtureClip - position) / channelStepPerSecond;
  const nativeLastPositionOfFixtureClip = Math.fround(1 - 1 / nativeVisualClipTiming.frameCount);
  const advanceToJustBeforeTheEndTicks = (endCase: ClipEndCase, fromPosition: number) => {
    const [beforeEnd, clipEnd] = [clipEndTickOf(endCase, -1), clipEndTickOf(endCase, 0)];
    setNativeYaw(beforeEnd.before.yaw1cc);
    visual.animation.update(secondsToLastPositionFrom(fromPosition) - beforeEnd.dt - clipEnd.dt / 2);
  };

  for (const name of swordCaseNames) {
    it(`stops an attack whose AttackShot set state 5 in the clip-end tick, after the wait or turn takes channel 0: ${name}`, async () => {
      const endCase = clipEndCases[name]!;
      await attackingPawn(true);
      visual.animation.update(1);
      expect(visual.sourceClock()).toMatchObject({ clip: attackClip, elapsedSeconds: attackShotPosition * nativeVisualClipTiming.durationSeconds });
      const midClipYaw = midClipYawOf(endCase);
      if (midClipYaw !== null) { setNativeYaw(midClipYaw); visual.animation.update(0); }
      advanceToJustBeforeTheEndTicks(endCase, attackShotPosition);
      for (const tick of endCase.ticks) {
        setNativeYaw(tick.after.yaw1cc);
        visual.animation.update(tick.dt);
        expect(visual.animation.playback?.activeClip).toBe(handClipOfNativeSwordClip[tick.after.clip]);
        expect(meleeAttack.inspection().action).toMatchObject(tick.after.action62c === 0 ? { process: "none", action: 0, targetHeld: false } : { action: 1, targetHeld: true });
      }
    });
  }

  it("sets state 5 in the clip-end tick of an attack clip without AttackShot and stops it one tick later, as NPC 30001 did at ms 5232, 5238 and 5244 (RW-5)", async () => {
    const endCase = clipEndCases["sword attack"]!;
    await attackingPawn(false);
    advanceToJustBeforeTheEndTicks(endCase, tweenZeroOneShotStartPosition);
    const [beforeEnd, clipEnd, ...afterEnd] = endCase.ticks;
    visual.animation.update(beforeEnd!.dt);
    expect(meleeAttack.inspection().action).toMatchObject({ attackState: 3, clip: attackClip });
    visual.animation.update(clipEnd!.dt);
    expect(visual.animation.playback?.activeClip).toBe("AtkWait_Hand_MFighter");
    expect(meleeAttack.inspection().action).toEqual({ process: "SwordAttackProcess", action: 1, attackState: 5, clip: attackClip, targetHeld: true });
    for (const tick of afterEnd) {
      visual.animation.update(tick.dt);
      expect(visual.animation.playback?.activeClip).toBe("AtkWait_Hand_MFighter");
      expect(meleeAttack.inspection().action).toEqual({ process: "none", action: 0, targetHeld: false });
    }
  });
});
