import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { exPlayAnimationTweenSeconds } from "../../src/animation/pawnPlayAnimationEvent";
import { animationFamiliesFile } from "../../src/assets/native/nativeAnimationFamilyClips";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import type { ChargrpWalkAnimFrameOfRow } from "../../src/assets/native/chargrpWalkAnimFrames";
import { followPawnRunStarts, type PawnRunStarts } from "../../src/runtime/pawnRunStarts";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture, runFrameAfterHalfSecondTweenedInAtTenthOfSecond } from "../fixtures/nativeVisualFixture";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads, spawnedPawnInspection as characterInspection } from "./support/spawnedPawnLocomotionHarness";
import { syntheticSectionAnimationRates } from "../fixtures/servedAnimationRatesFixture";
import type { NativeAnimationRates } from "../../src/assets/native/nativeProfileAnimationRates";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { waitPoseRw2 } from "../fixtures/waitPoseRw2Fixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterOneHandWalkReference, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const servedLocomotionClips = ["Run_Hand_MFighter", "Wait_Hand_MFighter", "Run_1HS_MFighter", "Wait_1HS_MFighter", "AtkWait_Hand_MFighter", "Walk_Hand_MFighter",
  "Walk_1HS_MFighter", "Social_nod_MFighter", ...servedMFighterHandWaitPoseReferences.map(reference => reference.reference)];
const servedFamiliesBytes = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterOneHandWalkReference, ...servedMFighterHandWaitPoseReferences]))
  .files.get(animationFamiliesFile)!;
const sourcePosition = { x: 0, y: 0, z: 0 };
const secondsPastTweenedFixtureClip = 2.2;
const servedHandnessOneItemId = 7826;
const handnessOneWeapon: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === servedHandnessOneItemId
  ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });
const unsettledHandness: WeaponHandnessOfItem = () => new Promise(() => undefined);
const swordInRightHand: WorldEntity["equipment"] = { "body-part:7": servedHandnessOneItemId };
const spawnedCharacter = (id: string, equipment?: WorldEntity["equipment"]): WorldEntity => ({ id, kind: "remote-player", displayName: id,
  appearanceId: "fixture", characterTemplateIndex: 0, health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0,
  animation: "idle", locomotion: "run", ...(equipment ? { equipment } : {}) });
const servedChargrpRowZeroWalkAnimFrame: ChargrpWalkAnimFrameOfRow = chargrpIndex => chargrpIndex === 0
  ? { status: "served", walkAnimFrame: 12 } : { status: "unserved", reason: `chargrp-row-${chargrpIndex}-not-served` };

describe("spawned character UpdateMovementAnimation through the local player's locomotion owner", () => {
  let engine: NullEngine, scene: Scene, characterPackage: AssetPackage, adapter: ReturnType<typeof fakeSpawnedPawnAdapter>, spawned: SpawnedPawnLocomotion;
  let runStarts: PawnRunStarts;
  const visuals: CharacterVisual[] = [];
  const wire = (handnessOfItem: WeaponHandnessOfItem = handnessOneWeapon) => {
    runStarts = followPawnRunStarts({ adapter, initialSpawns: [], walkAnimFrameOfRow: servedChargrpRowZeroWalkAnimFrame, rules: pawnRules,
      walkSequenceOf: entityId => spawned.walkSequenceOf(entityId) });
    spawned = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem, npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: runStarts.runStartOf,
      appRand: () => 0 });
  };
  const createVisual = async (entity: WorldEntity, animationRates?: NativeAnimationRates) => {
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: characterPackage, clips: nativeVisualClips,
      ...(animationRates ? { animationRates } : {}) }]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, undefined, spawned)(scene, entity);
    visuals.push(visual);
    await visual.ready;
    return visual;
  };
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); adapter = fakeSpawnedPawnAdapter();
    const visualPackage = await nativeVisualFixture({ additionalClipNames: servedLocomotionClips });
    characterPackage = { manifest: visualPackage.manifest, files: new Map([...visualPackage.files, [animationFamiliesFile, servedFamiliesBytes]]) };
  });
  afterEach(() => { for (const visual of visuals.splice(0)) visual.dispose(); spawned.dispose(); runStarts.release(); scene.dispose(); engine.dispose(); });

  it("waits on Wait_1HS for its own sword, runs Run_1HS once its run start limit passes, and forces Wait_1HS on the first stationary tick", async () => {
    wire();
    const character = spawnedCharacter("character-0-1", swordInRightHand);
    adapter.spawn(character);
    await settleWeaponTypeReads();
    const visual = await createVisual(character);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter", frame: 0, looping: true });
    visual.animation.setState("run");
    visual.animation.update(0);
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: 0, looping: true });
    visual.animation.update(.5);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: runFrameAfterHalfSecondTweenedInAtTenthOfSecond, looping: true });
    visual.animation.setState("idle");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter", frame: 0 });
    expect(characterInspection(spawned, character.id)).toMatchObject({ weaponType: { status: "resolved", weaponType: 1 },
      locomotion: { lastPlayed: { standingWait: { key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" }, run: { key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } } } });
  });

  it("RW13-5 looks up WalkAnimName[w] on its own locomotion once the model loads, unresolved for an unknown entity and before the model loads", async () => {
    wire();
    const character = spawnedCharacter("character-0-1", swordInRightHand);
    adapter.spawn(character);
    await settleWeaponTypeReads();
    expect(spawned.walkSequenceOf("character-9-1")).toEqual({ kind: "unresolved", reason: "character-9-1-has-no-spawned-pawn" });
    expect(spawned.walkSequenceOf(character.id)).toEqual({ kind: "unresolved", reason: "character-0-1-model-unloaded" });
    expect(runStarts.runStartOf(character.id)).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 });
    await createVisual(character);
    expect(spawned.walkSequenceOf(character.id)).toEqual({ kind: "found" });
    expect(characterInspection(spawned, character.id).namedGaps.map(gap => gap.name)).not.toContain("pawn-walk-sequence-lookup-unresolved");
  });

  it("waits on AtkWait_Hand between its own AutoAttackStart and AutoAttackStop, keeping a stance that arrived before its model loaded", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    adapter.emit({ type: "auto-attack-start", entityId: character.id });
    await settleWeaponTypeReads();
    const visual = await createVisual(character);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", looping: true });
    adapter.emit({ type: "auto-attack-stop", entityId: character.id });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", frame: 0 });
    adapter.emit({ type: "attack", attackerId: character.id, targetId: "local-player", flags: 0, soulshot: false });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", frame: 0 });
    expect(characterInspection(spawned, character.id).locomotion).toMatchObject({ combatStance: true,
      lastPlayed: { standingWait: { key: "AtkWaitAnimName[0]", clip: "AtkWait_Hand_MFighter" } } });
  });

  it("walks on Walk_Hand until its own chargrp row 0 limit 12 / 30 s, runs Run_Hand after it, and holds a row with no served walkanimframe", async () => {
    wire();
    const servedRow = spawnedCharacter("character-0-1"), unservedRow = { ...spawnedCharacter("character-15-1"), characterTemplateIndex: 15 };
    adapter.spawn(servedRow); adapter.spawn(unservedRow);
    await settleWeaponTypeReads();
    const servedVisual = await createVisual(servedRow), unservedVisual = await createVisual(unservedRow);
    for (const visual of [servedVisual, unservedVisual]) { visual.animation.update(0); visual.animation.setState("run"); }
    for (const tickSeconds of [.125, .125, .125]) { servedVisual.animation.update(tickSeconds); unservedVisual.animation.update(tickSeconds); }
    expect(servedVisual.animation.playback).toMatchObject({ activeClip: "Walk_Hand_MFighter" });
    expect(characterInspection(spawned, servedRow.id).locomotion).toMatchObject({ elapsedMoveSeconds: .375, lastPlayed: { run: null } });
    servedVisual.animation.update(.125); unservedVisual.animation.update(.125);
    expect(servedVisual.animation.playback).toMatchObject({ activeClip: "Run_Hand_MFighter" });
    expect(characterInspection(spawned, servedRow.id).locomotion).toMatchObject({ runStart: { kind: "walks-until-limit", walkAnimFrameInMove: 12 },
      lastPlayed: { walk: { key: "WalkAnimName[0]" }, run: { key: "RunAnimName[0]", clip: "Run_Hand_MFighter" } } });
    expect(unservedVisual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter" });
    const unservedInspection = characterInspection(spawned, unservedRow.id);
    expect(unservedInspection.locomotion).toMatchObject({ lastPlayed: { walk: null, run: null } });
    expect(unservedInspection.namedGaps.find(gap => gap.name === "chargrp-walk-anim-frame-unserved")?.detail).toMatch(/^chargrp-row-15-not-served: /);
    expect(characterInspection(spawned, servedRow.id).namedGaps.map(gap => gap.name)).not.toContain("chargrp-walk-anim-frame-unserved");
  });

  it("turns on TurnAnimName[w] while its yaw changes by more than 1 heading unit per millisecond", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    await settleWeaponTypeReads();
    const visual = await createVisual(character);
    visual.animation.update(.1);
    visual.root.rotation.y += .05;
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Walk_Hand_MFighter", frame: 0, looping: true });
    expect(characterInspection(spawned, character.id).locomotion?.turn).toEqual({ status: "play", key: "TurnAnimName[0]", clip: "Walk_Hand_MFighter" });
  });

  it("keeps two spawned characters with different weapons and stances apart", async () => {
    wire();
    const swordsman = spawnedCharacter("character-0-1", swordInRightHand), bareHanded = spawnedCharacter("character-0-2");
    adapter.spawn(swordsman); adapter.spawn(bareHanded);
    await settleWeaponTypeReads();
    const swordsmanVisual = await createVisual(swordsman), bareHandedVisual = await createVisual(bareHanded);
    adapter.emit({ type: "auto-attack-start", entityId: bareHanded.id });
    swordsmanVisual.animation.update(0); bareHandedVisual.animation.update(0);
    expect(swordsmanVisual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter" });
    expect(bareHandedVisual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter" });
    expect(characterInspection(spawned, swordsman.id)).toMatchObject({ weaponType: { weaponType: 1 }, locomotion: { combatStance: false } });
    expect(characterInspection(spawned, bareHanded.id)).toMatchObject({ weaponType: { weaponType: 0 }, locomotion: { combatStance: true } });
  });

  it("plays Run[w] and Walk[w] at the served RunAnimRate[w] and WalkAnimRate[w] of its own profile, and keeps the rate gaps for a profile without them", async () => {
    wire();
    const servedRates = spawnedCharacter("character-0-1"), unservedRates = spawnedCharacter("character-0-2");
    adapter.spawn(servedRates); adapter.spawn(unservedRates);
    await settleWeaponTypeReads();
    await createVisual(servedRates, syntheticSectionAnimationRates); await createVisual(unservedRates);
    for (const character of [servedRates, unservedRates]) adapter.emit({ type: "update", entity: { ...character, moveMultiplier: 1.25 } });
    expect(characterInspection(spawned, servedRates.id).locomotion?.rates).toMatchObject({ run: { status: "served", rate: 2 * Math.fround(1.25) },
      walk: { status: "served", rate: Math.fround(1.25) } });
    const servedGapNames = characterInspection(spawned, servedRates.id).namedGaps.map(gap => gap.name);
    for (const rateGap of ["pawn-run-anim-rate-unserved", "pawn-walk-anim-rate-unserved"]) expect(servedGapNames).not.toContain(rateGap);
    expect(characterInspection(spawned, unservedRates.id).namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-run-anim-rate-unserved",
      "pawn-walk-anim-rate-unserved"]));
  });

  it("follows its served moveMultiplier and names move-multiplier-unserved until one is served", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    await settleWeaponTypeReads();
    await createVisual(character);
    expect(characterInspection(spawned, character.id).locomotion).toMatchObject({ moveMultiplier: null });
    expect(characterInspection(spawned, character.id).namedGaps.map(gap => gap.name)).toContain("move-multiplier-unserved");
    adapter.emit({ type: "update", entity: { ...character, moveMultiplier: 1.5 } });
    expect(characterInspection(spawned, character.id).locomotion?.moveMultiplier).toBe(Math.fround(1.5));
    expect(() => adapter.emit({ type: "update", entity: { ...character, moveMultiplier: 0 } })).toThrow(RangeError);
  });

  it("holds the bind pose and keeps pawn-weapon-type-unread while its equipment read has not settled", async () => {
    wire(unsettledHandness);
    const character = spawnedCharacter("character-0-1", swordInRightHand);
    adapter.spawn(character);
    const visual = await createVisual(character);
    visual.animation.update(0);
    expect(visual.animation.playback?.activeClip).toBe("");
    const inspection = characterInspection(spawned, character.id);
    expect(inspection.weaponType).toBeNull();
    expect(inspection.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-weapon-type-unread", "pawn-construction-clip-untraced",
      "spawned-pawn-move-record-unserved"]));
    for (const retired of ["pawn-locomotion-spawned-pawns-unported", "pawn-charinfo-run-byte-untraced", "pawn-npc-speed-unserved"]) {
      expect(inspection.namedGaps.map(gap => gap.name)).not.toContain(retired);
    }
    expect(inspection.npcSpeed).toEqual({ status: "player-pawn" });
  });

  it("takes its gait from the spawn and change-move-type only, and keeps the clip under character-spawn-move-type-unserved without one", async () => {
    wire();
    const walker = { ...spawnedCharacter("character-0-1"), locomotion: "walk" as const };
    const { locomotion: _absent, ...unserved } = spawnedCharacter("character-0-2");
    adapter.spawn(walker); adapter.spawn(unserved);
    await settleWeaponTypeReads();
    const walkerVisual = await createVisual(walker), unservedVisual = await createVisual(unserved);
    for (const visual of [walkerVisual, unservedVisual]) { visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(.1); }
    expect(walkerVisual.animation.playback).toMatchObject({ activeClip: "Walk_Hand_MFighter", looping: true });
    expect(unservedVisual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter" });
    expect(characterInspection(spawned, unserved.id)).toMatchObject({ gait: null, locomotion: { lastPlayed: { run: null, walk: null } } });
    expect(characterInspection(spawned, unserved.id).namedGaps.map(gap => gap.name)).toContain("character-spawn-move-type-unserved");
    adapter.emit({ type: "update", entity: { ...walker, locomotion: "run" } });
    walkerVisual.setEntity({ ...walker, locomotion: "run" }); walkerVisual.animation.update(.1);
    expect([characterInspection(spawned, walker.id).gait, walkerVisual.animation.playback?.activeClip]).toEqual(["walk", "Walk_Hand_MFighter"]);
    adapter.emit({ type: "change-move-type", entityId: unserved.id, mode: "walk" });
    unservedVisual.animation.update(.1);
    expect(unservedVisual.animation.playback).toMatchObject({ activeClip: "Walk_Hand_MFighter", looping: true });
    expect(characterInspection(spawned, unserved.id).namedGaps.map(gap => gap.name)).not.toContain("character-spawn-move-type-unserved");
  });

  it("refuses a locomotion owner for a pawn that did not spawn through the adapter, and drops a despawned pawn", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    expect(() => spawned.locomotionOfPawn("character-0-9", () => "unread", undefined)).toThrow(/character-0-9 did not spawn through the adapter/);
    adapter.emit({ type: "despawn", entityId: character.id });
    expect(spawned.inspection()).toEqual([]);
  });

  it("applies a sit and a die that arrived before its model loaded, in order, and die clears the combat stance cached before the load", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    adapter.emit({ type: "auto-attack-start", entityId: character.id });
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "sit", position: sourcePosition });
    adapter.emit({ type: "die", entityId: character.id });
    await settleWeaponTypeReads();
    const visual = await createVisual(character);
    expect(characterInspection(spawned, character.id).locomotion).toMatchObject({ combatStance: false,
      waitPose: { waitType: 0, dead: true, lastTrigger: "die" } });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.die.clip, frame: 0, looping: false });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: waitPoseRw2.deathWait.clip, looping: true });
    adapter.emit({ type: "revive", entityId: character.id });
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "stand", position: sourcePosition });
    expect(characterInspection(spawned, character.id).locomotion?.waitPose).toMatchObject({ waitType: 1, dead: false, lastTrigger: "stand" });
    expect(characterInspection(spawned, character.id).namedGaps.map(gap => gap.name)).not.toContain("spawned-pawn-handler-stops-unported");
  });

  it("keeps a stance served after a die and revive that arrived before its model loaded, and waits on AtkWait_Hand after Rebirth", async () => {
    wire();
    const character = spawnedCharacter("character-0-1");
    adapter.spawn(character);
    adapter.emit({ type: "die", entityId: character.id });
    adapter.emit({ type: "revive", entityId: character.id });
    adapter.emit({ type: "auto-attack-start", entityId: character.id });
    await settleWeaponTypeReads();
    const visual = await createVisual(character);
    expect(characterInspection(spawned, character.id).locomotion).toMatchObject({ combatStance: true, waitPose: { dead: false } });
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Rebirth_MFighter" });
    visual.animation.update(secondsPastTweenedFixtureClip);
    expect(visual.animation.playback).toMatchObject({ activeClip: "AtkWait_Hand_MFighter", looping: true });
  });

  it("sets a loaded character's combat stance off on its own die and leaves another pawn's stance alone", async () => {
    wire();
    const dying = spawnedCharacter("character-0-1"), fighting = spawnedCharacter("character-0-2");
    adapter.spawn(dying); adapter.spawn(fighting);
    await settleWeaponTypeReads();
    await createVisual(dying); await createVisual(fighting);
    for (const character of [dying, fighting]) adapter.emit({ type: "auto-attack-start", entityId: character.id });
    adapter.emit({ type: "die", entityId: dying.id });
    expect(characterInspection(spawned, dying.id).locomotion).toMatchObject({ combatStance: false, waitPose: { dead: true } });
    expect(characterInspection(spawned, fighting.id).locomotion).toMatchObject({ combatStance: true, waitPose: { dead: false } });
  });

  it("RW16-4 drops a play-animation that arrived before its model loaded and plays its own kind 0 clip once the model is loaded, not another pawn's", async () => {
    wire();
    const played = spawnedCharacter("character-0-1"), other = spawnedCharacter("character-0-2");
    adapter.spawn(played); adapter.spawn(other);
    adapter.emit({ type: "play-animation", entityId: played.id, kind: 0, clip: "Social_nod_MFighter" });
    await settleWeaponTypeReads();
    const visual = await createVisual(played), otherVisual = await createVisual(other);
    visual.animation.update(0); otherVisual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter", looping: true });
    adapter.emit({ type: "play-animation", entityId: played.id, kind: 0, clip: "Social_nod_MFighter" });
    visual.animation.update(0); otherVisual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Social_nod_MFighter", looping: false });
    expect(otherVisual.animation.playback).toMatchObject({ activeClip: "Wait_Hand_MFighter" });
    expect(characterInspection(spawned, played.id).locomotion?.waitPose.updateMovementAnimType).toBe(2);
    expect(characterInspection(spawned, played.id).namedGaps.map(gap => gap.name)).toContain("pawn-play-animation-unresolved-cases");
  });

  it("RW16-4 with RW16-1 plays a kind 0 clip over a store pawn frozen on SitWait, keeps its store action 9, and freezes the SitWait its AnimEnd plays again", async () => {
    wire();
    const vendor = spawnedCharacter("character-0-1");
    adapter.spawn(vendor);
    await settleWeaponTypeReads();
    const visual = await createVisual(vendor);
    visual.animation.update(0);
    adapter.emit({ type: "change-wait-type", entityId: vendor.id, waitType: "sit", position: sourcePosition });
    adapter.emit({ type: "update", entity: { ...vendor, privateStoreType: 1 } });
    const storeAction = { process: "private-store", action: 9, targetHeld: true };
    const frozenOnSitWait = () => {
      for (const deltaSeconds of [0, secondsPastTweenedFixtureClip, .1, .1]) visual.animation.update(deltaSeconds);
      const frozen = visual.animation.playback;
      visual.animation.update(.1);
      expect(visual.animation.playback).toEqual(frozen);
      expect(frozen).toMatchObject({ activeClip: waitPoseRw2.sitWait.clip, looping: true });
      expect(characterInspection(spawned, vendor.id).locomotion?.sameAnim).toEqual({ samePoseStat: 2, sameAnim: true });
    };
    frozenOnSitWait();
    adapter.emit({ type: "play-animation", entityId: vendor.id, kind: 0, clip: "Social_nod_MFighter" });
    visual.animation.update(exPlayAnimationTweenSeconds + .1);
    const played = visual.animation.playback;
    expect(characterInspection(spawned, vendor.id).locomotion?.sameAnim).toEqual({ samePoseStat: 0, sameAnim: false });
    visual.animation.update(.1);
    expect(played).toMatchObject({ activeClip: "Social_nod_MFighter", looping: false, playing: true });
    expect(visual.animation.playback?.frame).toBeGreaterThan(played!.frame);
    expect(spawned.meleeAttackActionOf(vendor.id)).toEqual(storeAction);
    frozenOnSitWait();
    expect(spawned.meleeAttackActionOf(vendor.id)).toEqual(storeAction);
  });
});
