import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { NativeNpcProfile } from "../../src/assets/native/loadNativeNpcProfiles";
import type { NativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { animationFamilyKeyAbsentReason, npcAnimationFamiliesUnservedGap, type NativeNpcAnimationFamilies } from "../../src/assets/native/nativeNpcAnimationFamilies";
import { parseNativeNpcAnimationFamilyClips } from "../../src/assets/native/nativeNpcAnimationFamilyClips";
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
import { musverenProfile } from "../support/nativeCatalogIndexFixtures";
import { servedMFighterWeaponTypes } from "./support/nativeAnimationFamiliesFixture";
import { fakeSpawnedPawnAdapter, settleWeaponTypeReads, spawnedPawnInspection } from "./support/spawnedPawnLocomotionHarness";

const synthetic = { swordWait: "Synthetic_Npc_Wait_1HS", deathWait: "Synthetic_Npc_DeathWait", profileAttack: "atk01" } as const;
const servedSlots: Readonly<Record<string, readonly { readonly index: number; readonly clip: string | null }[]>> = {
  WaitAnimName: [{ index: 0, clip: nativeVisualClips.idle }, { index: 1, clip: synthetic.swordWait }],
  RunAnimName: [{ index: 0, clip: nativeVisualClips.run }],
  DeathAnimName: [{ index: 0, clip: nativeVisualClips.death }, { index: 1, clip: null }],
  DeathWaitAnimName: [{ index: 0, clip: synthetic.deathWait }],
};
const keyAbsentFamilies = ["WalkAnimName", "TurnAnimName", "AtkWaitAnimName", "DeathStandAnimName"];
const swordItemId = 7826;
const swordHandness: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === swordItemId
  ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });

function servedNpcFamilies(): NativeAnimationFamilyClips {
  let line = 0;
  const slots = Object.entries(servedSlots).map(([family, rows]) => [family, rows.map(row => ({ ...row, line: line += 1 }))] as const);
  const families: NativeNpcAnimationFamilies = { source: { path: "system/LineageMonster.int", sha256: "c".repeat(64) }, section: "synthetic_npc",
    families: Object.fromEntries(slots.map(([family, rows]) => [family, rows.map(({ index, clip, line: slotLine }) => ({ index, value: clip ?? "absent", line: slotLine }))])),
    gaps: keyAbsentFamilies.map(family => ({ family, reason: animationFamilyKeyAbsentReason })), unreadRows: [] };
  const references = slots.flatMap(([family, rows]) => rows.map(({ index, clip, line: slotLine }) => ({ key: `${family}[${index}]`, reference: clip ?? "absent",
    line: slotLine, selectionPath: "synthetic-getter 0x0", status: clip === null ? "missing" : "exact", matchingExportedClips: clip === null ? [] : [{ index: 0, name: clip }] })));
  return parseNativeNpcAnimationFamilyClips({ schemaVersion: 1, section: "synthetic_npc", weaponTypes: servedMFighterWeaponTypes,
    clipResolution: { schemaVersion: 1, clipCount: 6, referenceCount: references.length, counts: {}, references, policy: "synthetic", limitations: [] } },
  "LineageMonster.synthetic_npc", families);
}

const spawnedNpc = (id: string, fields: Partial<WorldEntity> = {}): WorldEntity => ({ id, kind: "monster", npcId: 21622, displayName: id, appearanceId: "npc",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", ...fields });

describe("spawned NPC UpdateMovementAnimation through the one pawn locomotion owner", () => {
  let engine: NullEngine, scene: Scene, npcPackage: AssetPackage, adapter: ReturnType<typeof fakeSpawnedPawnAdapter>;
  let runStarts: PawnRunStarts, spawned: SpawnedPawnLocomotion;
  const visuals: CharacterVisual[] = [];
  const createVisual = async (entity: WorldEntity, animationFamilyClips: NativeAnimationFamilyClips | null = servedNpcFamilies()) => {
    const npcProfile = { ...musverenProfile, drawScale: 1, ...(animationFamilyClips ? { animationFamilyClips } : {}) } as unknown as NativeNpcProfile;
    const visual = nativeCharacterFactory(new Map([["npc", nativeNpcCharacterProfile(npcProfile, npcPackage)]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, undefined, spawned)(scene, entity);
    visuals.push(visual);
    await visual.ready;
    return visual;
  };
  const spawn = async (entity: WorldEntity) => { adapter.spawn(entity); await settleWeaponTypeReads(); };
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); adapter = fakeSpawnedPawnAdapter();
    npcPackage = await nativeVisualFixture({ additionalClipNames: [synthetic.swordWait, synthetic.deathWait, synthetic.profileAttack] });
    runStarts = followPawnRunStarts({ adapter, initialSpawns: [], walkAnimFrameOfRow: () => ({ status: "unserved", reason: "npc-has-no-chargrp-row" }), rules: pawnRules });
    spawned = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: swordHandness, runStartOf: runStarts.runStartOf });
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

  it("spawns walking and changes gait without a served Walk[w] and never throws, naming the key-absent family", async () => {
    const walker = spawnedNpc("npc-21622-1", { animation: "run", locomotion: "walk" });
    await spawn(walker);
    const visual = await createVisual(walker);
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe("");
    expect(spawnedPawnInspection(spawned, walker.id).locomotion?.walk)
      .toEqual({ status: "gap", reason: `walk-anim-clip-unresolved:WalkAnimName[0]:${animationFamilyKeyAbsentReason}` });
    visual.setEntity({ ...walker, locomotion: "run" }); visual.animation.update(.1);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.run, looping: true });
    expect(() => visual.setEntity(walker)).not.toThrow();
    visual.animation.update(.1);
    expect(visual.animation.playback?.activeClip).toBe(nativeVisualClips.run);
  });

  it("holds the bind pose and names npc-animation-families-unserved for a profile without served family clips, without throwing", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc, null);
    visual.animation.update(0); visual.animation.setState("run"); visual.animation.update(ordinaryGroundWaitTweenSeconds);
    expect(visual.hasNativeModel).toBe(true);
    expect(visual.animation.playback?.activeClip).toBe("");
    const gapNames = spawnedPawnInspection(spawned, npc.id).namedGaps.map(gap => gap.name);
    expect(gapNames).toEqual(expect.arrayContaining([npcAnimationFamiliesUnservedGap, "run-anim-families-unavailable", "wait-anim-families-unavailable",
      "npc-move-while-dead-untraced", "spawned-pawn-move-record-unserved", "spawned-pawn-handler-stops-unported"]));
    expect(gapNames).not.toContain("pawn-locomotion-spawned-pawns-unported");
    expect(spawnedPawnInspection(spawned, npc.id).namedGaps.find(gap => gap.name === "run-anim-families-unavailable")?.detail)
      .toMatch(new RegExp(`^${npcAnimationFamiliesUnservedGap} `));
  });

  it("plays its profile attack clip on set-animation attack and hands channel 0 back to its wait", async () => {
    const npc = spawnedNpc("npc-21622-1");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.update(0); visual.animation.setState("attack");
    expect(visual.animation.playback).toMatchObject({ activeClip: synthetic.profileAttack, looping: false });
    visual.animation.setState("idle"); visual.animation.update(3); visual.animation.update(0);
    expect(visual.animation.playback).toMatchObject({ activeClip: nativeVisualClips.idle, looping: true });
  });
});
