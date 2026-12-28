import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import { animationFamiliesFile } from "../../src/assets/native/nativeAnimationFamilyClips";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion, type SpawnedPawnLocomotionInspection } from "../../src/runtime/spawnedPawnLocomotion";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const servedLocomotionClips = ["Run_Hand_MFighter", "Wait_Hand_MFighter", "Run_1HS_MFighter", "Wait_1HS_MFighter", "AtkWait_Hand_MFighter", "Walk_Hand_MFighter"];
const servedFamiliesBytes = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences])).files.get(animationFamiliesFile)!;
const servedHandnessOneItemId = 7826;
const handnessOneWeapon: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === servedHandnessOneItemId
  ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });
const unsettledHandness: WeaponHandnessOfItem = () => new Promise(() => undefined);
const swordInRightHand: WorldEntity["equipment"] = { "body-part:7": servedHandnessOneItemId };
const spawnedCharacter = (id: string, equipment?: WorldEntity["equipment"]): WorldEntity => ({ id, kind: "remote-player", displayName: id,
  appearanceId: "fixture", characterTemplateIndex: 0, health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0,
  animation: "idle", ...(equipment ? { equipment } : {}) });
const spawnedNpc: WorldEntity = { ...spawnedCharacter("npc-20101-1"), kind: "monster", npcId: 20101 };
const settleWeaponTypeReads = () => new Promise(resolve => setTimeout(resolve, 0));

function fakeAdapter() {
  const listeners = new Set<(event: WorldEvent) => void>();
  return {
    subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit(event: WorldEvent) { for (const listener of [...listeners]) listener(event); },
    spawn(entity: WorldEntity) { this.emit({ type: "spawn", entity, collision: null }); },
  };
}

function characterInspection(spawned: SpawnedPawnLocomotion, entityId: string): Extract<SpawnedPawnLocomotionInspection, { pawn: "character" }> {
  const inspection = spawned.inspection().find(row => row.entityId === entityId);
  if (inspection?.pawn !== "character") throw new Error(`${entityId} has no spawned character inspection`);
  return inspection;
}

describe("spawned character UpdateMovementAnimation through the local player's locomotion owner", () => {
  let engine: NullEngine, scene: Scene, characterPackage: AssetPackage, adapter: ReturnType<typeof fakeAdapter>, spawned: SpawnedPawnLocomotion;
  const visuals: CharacterVisual[] = [];
  const wire = (handnessOfItem: WeaponHandnessOfItem = handnessOneWeapon) => {
    spawned = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem });
  };
  const createVisual = async (entity: WorldEntity) => {
    const visual = nativeCharacterFactory(new Map([["fixture", { asset: characterPackage, clips: nativeVisualClips }]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, undefined, spawned.locomotionOfPawn)(scene, entity);
    visuals.push(visual);
    await visual.ready;
    return visual;
  };
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); adapter = fakeAdapter();
    const visualPackage = await nativeVisualFixture({ additionalClipNames: servedLocomotionClips });
    characterPackage = { manifest: visualPackage.manifest, files: new Map([...visualPackage.files, [animationFamiliesFile, servedFamiliesBytes]]) };
  });
  afterEach(() => { for (const visual of visuals.splice(0)) visual.dispose(); spawned.dispose(); scene.dispose(); engine.dispose(); });

  it("waits on Wait_1HS for its own sword, runs Run_1HS while moving, and forces Wait_1HS on the first stationary tick", async () => {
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
    expect(visual.animation.playback).toMatchObject({ activeClip: "Run_1HS_MFighter", frame: 30, looping: true });
    visual.animation.setState("idle");
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: "Wait_1HS_MFighter", frame: 0 });
    expect(characterInspection(spawned, character.id)).toMatchObject({ weaponType: { status: "resolved", weaponType: 1 },
      locomotion: { lastPlayed: { standingWait: { key: "WaitAnimName[1]", clip: "Wait_1HS_MFighter" }, run: { key: "RunAnimName[1]", clip: "Run_1HS_MFighter" } } } });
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

  it("keeps pawn-weapon-type-unread and the construction clip while its equipment read has not settled", async () => {
    wire(unsettledHandness);
    const character = spawnedCharacter("character-0-1", swordInRightHand);
    adapter.spawn(character);
    const visual = await createVisual(character);
    visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle });
    const inspection = characterInspection(spawned, character.id);
    expect(inspection.weaponType).toBeNull();
    expect(inspection.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["pawn-weapon-type-unread",
      "pawn-walk-run-start-threshold-unresolved", "pawn-charinfo-run-byte-untraced"]));
    expect(inspection.namedGaps.map(gap => gap.name)).not.toContain("pawn-locomotion-spawned-pawns-unported");
  });

  it("leaves a spawned NPC on its profile clips with pawn-locomotion-spawned-pawns-unported, and drops a despawned pawn", async () => {
    wire();
    adapter.spawn(spawnedNpc);
    const visual = await createVisual(spawnedNpc);
    visual.animation.setState("run");
    visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run });
    expect(spawned.inspection()).toEqual([{ entityId: spawnedNpc.id, pawn: "npc", namedGaps: [expect.objectContaining({ name: "pawn-locomotion-spawned-pawns-unported" })] }]);
    expect(() => spawned.locomotionOfPawn(spawnedNpc.id, characterPackage)).toThrow(/did not spawn through the adapter as a character/);
    adapter.emit({ type: "despawn", entityId: spawnedNpc.id });
    expect(spawned.inspection()).toEqual([]);
  });
});
