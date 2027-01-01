import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { createNativeClipPreviewHub, type NativeClipPreviewHub } from "../../src/assets/native/nativeClipPreview";
import type { NativeNpcProfile } from "../../src/assets/native/loadNativeNpcProfiles";
import type { NativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { animationFamilyKeyAbsentReason, npcAnimationFamiliesUnservedGap } from "../../src/assets/native/npcAnimationFamilyGapNames";
import type { NpcSpeedOfNpc } from "../../src/assets/native/npcgrpNpcSpeed";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import { ordinaryGroundWaitTweenSeconds, pawnStateChangeTweenSeconds } from "../../src/animation/pawnMovementAnimationRates";
import { followPawnRunStarts, type PawnRunStarts } from "../../src/runtime/pawnRunStarts";
import { nativeNpcCharacterProfile } from "../../src/runtime/sandboxNpcAppearances";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import type { WorldEntity } from "../../src/world/worldTypes";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { npcSpeedRw4, traderNpcId } from "../fixtures/npcLocomotionRw4Fixture";
import { musverenProfile } from "../support/nativeCatalogIndexFixtures";
import { fakeSpawnedPawnAdapter, settleWeaponTypeReads, spawnedPawnInspection } from "./support/spawnedPawnLocomotionHarness";
import {
  everyRateRowAbsentAnimationRates, missingClipSlot, noneSlotName, syntheticNpcFamilyClipNames, syntheticNpcFamilyClips,
} from "./support/syntheticNpcAnimationFamilies";

const synthetic = { swordWait: "Synthetic_Npc_Wait_1HS", deathWait: "Synthetic_Npc_DeathWait", firstAttack: "Synthetic_Npc_Atk01",
  sit: "Synthetic_Npc_Sit", sitWait: "Synthetic_Npc_SitWait" } as const;
const servedSlots = {
  WaitAnimName: [nativeVisualClips.idle, synthetic.swordWait],
  RunAnimName: [nativeVisualClips.run, noneSlotName],
  DeathAnimName: [nativeVisualClips.death, missingClipSlot],
  DeathWaitAnimName: [synthetic.deathWait],
  Atk01AnimName: [synthetic.firstAttack, missingClipSlot],
  SitAnimName: [synthetic.sit],
  SitWaitAnimName: [synthetic.sitWait],
};
const keyAbsentFamilies = ["WalkAnimName", "TurnAnimName", "AtkWaitAnimName", "DeathStandAnimName"];
const swordItemId = 7826;
const swordHandness: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === swordItemId
  ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });
const unreadableNpcgrpNpcId = 90002;
const servedNpcSpeed: NpcSpeedOfNpc = npcId => npcId === unreadableNpcgrpNpcId ? Promise.reject(new Error("npcgrp manifest failed its sha256"))
  : Promise.resolve(npcSpeedRw4[npcId] === undefined ? { status: "no-factor", cause: "npcgrp-row-absent" } : { status: "factor", npcSpeed: npcSpeedRw4[npcId] });

const spawnedNpc = (id: string, fields: Partial<WorldEntity> = {}): WorldEntity => ({ id, kind: "monster", npcId: 21622, displayName: id, appearanceId: "npc",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", locomotion: "run", ...fields });

describe("spawned NPC UpdateMovementAnimation through the one pawn locomotion owner", () => {
  let engine: NullEngine, scene: Scene, npcPackage: AssetPackage, adapter: ReturnType<typeof fakeSpawnedPawnAdapter>;
  let runStarts: PawnRunStarts, spawned: SpawnedPawnLocomotion, clipPreview: NativeClipPreviewHub;
  const visuals: CharacterVisual[] = [];
  const createVisual = async (entity: WorldEntity, animationFamilyClips: NativeAnimationFamilyClips | null = syntheticNpcFamilyClips(servedSlots, keyAbsentFamilies)) => {
    const npcProfile = { ...musverenProfile, drawScale: 1, animationRates: everyRateRowAbsentAnimationRates, ...(animationFamilyClips ? { animationFamilyClips } : {}) } as unknown as NativeNpcProfile;
    const visual = nativeCharacterFactory(new Map([["npc", nativeNpcCharacterProfile(npcProfile, npcPackage)]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, clipPreview, spawned)(scene, entity);
    visuals.push(visual);
    await visual.ready;
    return visual;
  };
  const spawn = async (entity: WorldEntity) => { adapter.spawn(entity); await settleWeaponTypeReads(); };
  const gapNamesOf = (entityId: string) => spawnedPawnInspection(spawned, entityId).namedGaps.map(gap => gap.name);
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); adapter = fakeSpawnedPawnAdapter();
    clipPreview = createNativeClipPreviewHub();
    npcPackage = await nativeVisualFixture({ additionalClipNames: syntheticNpcFamilyClipNames(servedSlots).filter(name => !Object.values(nativeVisualClips)
      .includes(name as never)) });
    runStarts = followPawnRunStarts({ adapter, initialSpawns: [], walkAnimFrameOfRow: () => ({ status: "unserved", reason: "npc-has-no-chargrp-row" }), rules: pawnRules,
      walkSequenceOf: entityId => spawned.walkSequenceOf(entityId) });
    spawned = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: swordHandness, npcSpeedOfNpc: servedNpcSpeed,
      runStartOf: runStarts.runStartOf, appRand: () => 0 });
  });
  afterEach(() => { for (const visual of visuals.splice(0)) visual.dispose(); spawned.dispose(); runStarts.release(); scene.dispose(); engine.dispose(); });

  it("waits on its served Wait[w] for the hand it spawned with and switches it on the next tick after a resend changes CurWeaponType", async () => {
    const swordsman = spawnedNpc("npc-21622-1", { equipment: { "body-part:7": swordItemId } });
    await spawn(swordsman);
    const visual = await createVisual(swordsman);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.swordWait, looping: true });
    adapter.emit({ type: "update", entity: { ...swordsman, equipment: {} } });
    await settleWeaponTypeReads();
    expect(spawnedPawnInspection(spawned, swordsman.id).weaponType).toEqual({ status: "resolved", weaponType: 0 });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(spawnedPawnInspection(spawned, swordsman.id)).toMatchObject({ pawn: "npc",
      locomotion: { lastPlayed: { standingWait: { key: "WaitAnimName[0]", clip: nativeVisualClips.idle } } } });
  });

  it("runs on Run[0] and keeps the clip on a None Run[1] slot", async () => {
    const bareHanded = spawnedNpc("npc-21622-1"), swordsman = spawnedNpc("npc-21622-2", { equipment: { "body-part:7": swordItemId } });
    await spawn(bareHanded); await spawn(swordsman);
    const bareHandedVisual = await createVisual(bareHanded), swordsmanVisual = await createVisual(swordsman);
    for (const visual of [bareHandedVisual, swordsmanVisual]) { visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(.1); }
    expect(bareHandedVisual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    expect(swordsmanVisual.animation.playback).toMatchObject({ activeClip: synthetic.swordWait });
    expect(spawnedPawnInspection(spawned, swordsman.id).locomotion?.run).toEqual({ status: "keep-current", key: "RunAnimName[1]", cause: "none-name" });
  });

  it("plays Death[0] once on its die and loops DeathWait[0], ignores HP 0, and waits again on its revive with the key-absent DeathStand named", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0);
    adapter.emit({ type: "update", entity: { ...npc, health: 0 } }); visual.setEntity({ ...npc, health: 0 }); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    adapter.emit({ type: "die", entityId: npc.id });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, frame: 0, looping: false });
    visual.animation.update(2 + pawnStateChangeTweenSeconds);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.deathWait, looping: true });
    expect(spawnedPawnInspection(spawned, npc.id).locomotion?.waitPose).toMatchObject({ dead: true, lastTrigger: "die" });
    adapter.emit({ type: "revive", entityId: npc.id });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(spawnedPawnInspection(spawned, npc.id).namedGaps.find(gap => gap.name === "wait-anim-clip-unresolved:DeathStandAnimName")?.detail)
      .toMatch(`wait-anim-clip-unresolved:DeathStandAnimName[0]:${animationFamilyKeyAbsentReason}.`);
  });

  it("applies a die that arrived before its model loaded on the first tick, and names a missing Death[1] clip for a swordsman", async () => {
    const bareHanded = spawnedNpc("npc-21622-1"), swordsman = spawnedNpc("npc-21622-2", { equipment: { "body-part:7": swordItemId } });
    await spawn(bareHanded); await spawn(swordsman);
    for (const npc of [bareHanded, swordsman]) adapter.emit({ type: "die", entityId: npc.id });
    const bareHandedVisual = await createVisual(bareHanded), swordsmanVisual = await createVisual(swordsman);
    bareHandedVisual.animation.update(0); swordsmanVisual.animation.update(0);
    expect(bareHandedVisual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, frame: 0, looping: false });
    expect(swordsmanVisual.animation.playback?.activeClip).toBe("");
    expect(spawnedPawnInspection(spawned, swordsman.id).locomotion?.waitTypeTransition)
      .toEqual({ status: "gap", reason: "wait-anim-clip-unresolved:DeathAnimName[1]:missing" });
  });

  it("drops a move for a dead NPC at the input, so it plays Death then DeathWait and never Run, and a revive keeps it standing (RW-4 q2)", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0);
    adapter.emit({ type: "die", entityId: npc.id });
    visual.animation.update(0);
    visual.animation.setState("run"); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, looping: false });
    visual.animation.update(2 + pawnStateChangeTweenSeconds); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.deathWait, looping: true });
    expect(spawnedPawnInspection(spawned, npc.id).locomotion?.lastPlayed.run).toBeNull();
    adapter.emit({ type: "revive", entityId: npc.id });
    visual.animation.update(0); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(gapNamesOf(npc.id)).toEqual(expect.arrayContaining(["npc-teleport-unserved", "npc-stop-move-controller-turn-unverified"]));
    expect(gapNamesOf(npc.id)).not.toContain("npc-move-while-dead-untraced");
  });

  it("keeps no run sent while dead, so after its revive a clip preview hands back to Wait and a later run plays Run (RW-4 q2)", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0);
    adapter.emit({ type: "die", entityId: npc.id });
    visual.animation.update(0);
    visual.animation.setState("run");
    expect(visual.animation.state).toBe("idle");
    adapter.emit({ type: "revive", entityId: npc.id });
    visual.animation.update(0);
    expect(clipPreview.play(npc.id, nativeVisualClips.attack, { rate: 1, tweenSeconds: 0, loop: false })).toBeNull();
    visual.animation.update(3); visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    visual.animation.setState("run"); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
  });

  it("ends its run at the OnDie StopMove, so a running spawned NPC plays Death then DeathWait and stands after its revive (RW-3 q2, RW-4 q2)", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    adapter.emit({ type: "die", entityId: npc.id });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, frame: 0, looping: false });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.death, looping: false });
    visual.animation.update(2 + pawnStateChangeTweenSeconds);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.deathWait, looping: true });
    adapter.emit({ type: "revive", entityId: npc.id });
    visual.animation.update(0); visual.animation.update(3);
    expect(visual.animation.playback?.activeClip).not.toBe(nativeVisualClips.run);
  });

  it("ends its run at the OnChangeWaitType StopMove past the same wait type check, and keeps it on a repeated wait type (RW-3 q2)", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(.1);
    adapter.emit({ type: "change-wait-type", entityId: npc.id, waitType: "stand", position: { x: 0, y: 0, z: 0 } });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    adapter.emit({ type: "change-wait-type", entityId: npc.id, waitType: "sit", position: { x: 0, y: 0, z: 0 } });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.sit, frame: 0, looping: false });
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.sit, looping: false });
    visual.animation.update(2 + pawnStateChangeTweenSeconds);
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.sitWait, looping: true });
  });

  it("keeps its dead flag across a rebuilt visual, so the new model lies on DeathWait without replaying Death", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const firstVisual = await createVisual(npc);
    firstVisual.animation.update(0);
    adapter.emit({ type: "die", entityId: npc.id });
    firstVisual.animation.update(0); firstVisual.animation.update(2 + pawnStateChangeTweenSeconds);
    firstVisual.dispose();
    const rebuiltVisual = await createVisual(npc);
    rebuiltVisual.animation.update(0);
    expect(rebuiltVisual.animation.playback).toMatchObject({ activeClip: synthetic.deathWait, looping: true });
    expect(spawnedPawnInspection(spawned, npc.id).locomotion?.waitPose).toMatchObject({ dead: true, waitType: 1 });
  });

  it("takes its gait from the spawn and change-move-type only, never from an update, and never throws without a served Walk[w]", async () => {
    const walker = spawnedNpc("npc-21622-1", { animation: "run", locomotion: "walk" });
    await spawn(walker);
    const visual = await createVisual(walker);
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe("");
    expect(spawnedPawnInspection(spawned, walker.id)).toMatchObject({ gait: "walk", gaitSource: "spawn-move-type",
      locomotion: { walk: { status: "gap", reason: `walk-anim-clip-unresolved:WalkAnimName[0]:${animationFamilyKeyAbsentReason}` } } });
    expect(() => visual.setEntity({ ...walker, locomotion: "run" })).not.toThrow();
    adapter.emit({ type: "update", entity: { ...walker, locomotion: "run" } }); visual.animation.update(.1);
    expect([spawnedPawnInspection(spawned, walker.id).gait, visual.animation.playback?.activeClip]).toEqual(["walk", ""]);
    adapter.emit({ type: "change-move-type", entityId: walker.id, mode: "run" }); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    expect(spawnedPawnInspection(spawned, walker.id)).toMatchObject({ gait: "run", gaitSource: "change-move-type" });
    adapter.emit({ type: "change-move-type", entityId: walker.id, mode: "walk" }); visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
  });

  it("keeps its clip on a moving tick under npc-spawn-move-type-unserved when the spawn carried no MoveType", async () => {
    const { locomotion: _absent, ...unservedGait } = spawnedNpc("npc-21622-1");
    await spawn(unservedGait);
    const visual = await createVisual(unservedGait);
    visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    expect(spawnedPawnInspection(spawned, unservedGait.id)).toMatchObject({ gait: null, gaitSource: null, locomotion: { lastPlayed: { run: null, walk: null } } });
    expect(gapNamesOf(unservedGait.id)).toContain("npc-spawn-move-type-unserved");
  });

  it("holds the bind pose and names npc-animation-families-unserved for a profile without served family clips, without throwing", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc, null);
    visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(ordinaryGroundWaitTweenSeconds);
    expect(visual.hasNativeModel).toBe(true);
    expect(visual.animation.playback?.activeClip).toBe("");
    expect(gapNamesOf(npc.id)).toEqual(expect.arrayContaining([npcAnimationFamiliesUnservedGap, "run-anim-families-unavailable", "wait-anim-families-unavailable",
      "spawned-pawn-move-record-unserved"]));
    for (const retired of ["pawn-locomotion-spawned-pawns-unported", "pawn-run-rate-npc-scale-unported", "npc-auto-attack-handlers-untraced",
      "pawn-locomotion-both-hands-field-undecoded", "pawn-weapon-type-bow-with-left-item-unresolved", "spawned-pawn-handler-stops-unported"]) expect(gapNamesOf(npc.id)).not.toContain(retired);
    expect(spawnedPawnInspection(spawned, npc.id).namedGaps.find(gap => gap.name === "run-anim-families-unavailable")?.detail)
      .toMatch(new RegExp(`^${npcAnimationFamiliesUnservedGap} `));
  });

  it("plays its drawn Atk01[w] one update after the attack event, hands channel 0 back to its wait, and keeps the wait on a missing Atk01[1]", async () => {
    const bareHanded = spawnedNpc("npc-21622-1"), swordsman = spawnedNpc("npc-21622-2", { equipment: { "body-part:7": swordItemId } });
    await spawn(bareHanded); await spawn(swordsman);
    const bareHandedVisual = await createVisual(bareHanded), swordsmanVisual = await createVisual(swordsman);
    for (const visual of [bareHandedVisual, swordsmanVisual]) { visual.animation.update(0); visual.animation.setState("attack"); visual.animation.update(0); }
    expect(bareHandedVisual.animation.playback).toMatchObject({ activeClip: synthetic.firstAttack, looping: false });
    expect(spawnedPawnInspection(spawned, bareHanded.id).meleeAttack?.last).toEqual({ status: "play", process: "SwordAttackProcess", appRandDraw: 0,
      key: "Atk01AnimName[0]", clip: synthetic.firstAttack });
    bareHandedVisual.animation.setState("idle"); bareHandedVisual.animation.update(3); bareHandedVisual.animation.update(0);
    expect(bareHandedVisual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
    swordsmanVisual.animation.update(.1);
    expect(swordsmanVisual.animation.playback).toMatchObject({ activeClip: synthetic.swordWait, looping: true });
    expect(spawnedPawnInspection(spawned, swordsman.id).meleeAttack?.last).toEqual({ status: "gap", reason: "melee-attack-clip-unresolved:Atk01AnimName[1]:missing" });
    expect(gapNamesOf(swordsman.id)).not.toContain("npc-attack-process-unported");
  });

  it("reads its npc_speed from the npcgrp row of its npc id and scales only run and walk once a moveMultiplier is served", async () => {
    const trader = spawnedNpc("npc-30001-1", { npcId: traderNpcId }), unlisted = spawnedNpc("npc-21622-2");
    await spawn(trader); await spawn(unlisted);
    await createVisual(trader); await createVisual(unlisted);
    expect(spawnedPawnInspection(spawned, trader.id).npcSpeed).toEqual({ status: "factor", npcSpeed: Math.fround(1.2) });
    expect(spawnedPawnInspection(spawned, unlisted.id).npcSpeed).toEqual({ status: "no-factor", cause: "npcgrp-row-absent" });
    expect(spawnedPawnInspection(spawned, trader.id).locomotion?.rates.run).toEqual({ status: "unserved", missingInputs: ["move-multiplier-unserved"] });
    adapter.emit({ type: "update", entity: { ...trader, moveMultiplier: 1 } });
    expect(spawnedPawnInspection(spawned, trader.id).locomotion?.rates).toMatchObject({ run: { status: "served", rate: Math.fround(1.2) },
      wait: { status: "served", rate: 1 } });
    expect(gapNamesOf(trader.id)).not.toContain("pawn-npc-speed-unserved");
    const unreadable = spawnedNpc("npc-90002-3", { npcId: unreadableNpcgrpNpcId });
    await spawn(unreadable); await createVisual(unreadable);
    adapter.emit({ type: "update", entity: { ...unreadable, moveMultiplier: 1 } });
    expect(spawnedPawnInspection(spawned, unreadable.id).npcSpeed).toEqual({ status: "unserved", reason: "spawned-npc-speed-failed: npcgrp manifest failed its sha256" });
    expect(spawnedPawnInspection(spawned, unreadable.id).locomotion?.rates.run).toEqual({ status: "unserved", missingInputs: ["pawn-npc-speed-unserved"] });
    expect(gapNamesOf(unreadable.id)).toContain("pawn-npc-speed-unserved");
  });

  it("names an NPC spawned without an npcId by its own npc_speed gap, not as an unserved npcgrp table", async () => {
    const { npcId: _absent, ...withoutNpcId } = spawnedNpc("npc-unknown-1", { moveMultiplier: 1 });
    await spawn(withoutNpcId); await createVisual(withoutNpcId);
    expect(spawnedPawnInspection(spawned, withoutNpcId.id).npcSpeed).toEqual({ status: "npc-id-absent" });
    expect(spawnedPawnInspection(spawned, withoutNpcId.id).locomotion?.rates.run).toEqual({ status: "unserved", missingInputs: ["pawn-npc-speed-npc-id-absent"] });
    expect(gapNamesOf(withoutNpcId.id)).toContain("pawn-npc-speed-npc-id-absent");
    expect(gapNamesOf(withoutNpcId.id)).not.toContain("pawn-npc-speed-unserved");
  });
});
