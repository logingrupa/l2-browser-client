import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { CharacterVisual } from "../../src/assets/CharacterVisual";
import { nativeCharacterFactory } from "../../src/assets/native/NativeCharacterVisual";
import type { NativeNpcProfile } from "../../src/assets/native/loadNativeNpcProfiles";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { followPawnRunStarts, type PawnRunStarts } from "../../src/runtime/pawnRunStarts";
import { nativeNpcCharacterProfile } from "../../src/runtime/sandboxNpcAppearances";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import { spawnedPawnVariables } from "../../src/runtime/spawnedPawnLocomotionVariables";
import { sourcedNpcAttackSpeedRate } from "../../src/world/acisAttackSpeedRates";
import type { WorldEntity } from "../../src/world/worldTypes";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { itemlessEquippedItemSource } from "../fixtures/nativeEquippedItemSourceFixture";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { nativeVisualClips, nativeVisualFixture } from "../fixtures/nativeVisualFixture";
import { musverenProfile } from "../support/nativeCatalogIndexFixtures";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads, spawnedPawnInspection } from "./support/spawnedPawnLocomotionHarness";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClipNames, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";

const synthetic = { atk01: "Synthetic_Npc_Atk01", atk02: "Synthetic_Npc_Atk02", atk03: "Synthetic_Npc_Atk03" } as const;
const servedSlots = {
  WaitAnimName: [nativeVisualClips.idle], RunAnimName: [nativeVisualClips.run], DeathAnimName: [nativeVisualClips.death],
  Atk01AnimName: [synthetic.atk01], Atk02AnimName: [synthetic.atk02], Atk03AnimName: [synthetic.atk03],
};
const unlistedHandness: WeaponHandnessOfItem = () => Promise.resolve({ status: "unlisted" });
const servedNpcAttackSpeedRate = sourcedNpcAttackSpeedRate(21622)!.attackSpeedRate;
const meleePlayRateScale = Math.fround(1.1), meleeTweenSecondsTimesRate = Math.fround(0.1);

const spawnedPawn = (id: string, fields: Partial<WorldEntity> = {}): WorldEntity => ({ id, kind: "monster", npcId: 21622, displayName: id, appearanceId: "npc",
  health: 100, maximumHealth: 100, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle", locomotion: "run", ...fields });

describe("spawned pawns run the local player's OnAttack owner", () => {
  let engine: NullEngine, scene: Scene, npcPackage: AssetPackage, adapter: ReturnType<typeof fakeSpawnedPawnAdapter>;
  let runStarts: PawnRunStarts, spawned: SpawnedPawnLocomotion, appRandDraws: number[];
  const visuals: CharacterVisual[] = [];
  const createVisual = async (entity: WorldEntity) => {
    const npcProfile = { ...musverenProfile, drawScale: 1, animationRates: everyRateRowAbsentAnimationRates,
      animationFamilyClips: syntheticNpcFamilyClips(servedSlots, []) } as unknown as NativeNpcProfile;
    const visual = nativeCharacterFactory(new Map([["npc", nativeNpcCharacterProfile(npcProfile, npcPackage)]]), itemlessEquippedItemSource,
      unlistedActorMaterialPrograms, undefined, undefined, undefined, spawned)(scene, entity);
    visuals.push(visual);
    await visual.ready;
    visual.animation.update(0);
    return visual;
  };
  const spawn = async (entity: WorldEntity) => { adapter.spawn(entity); await settleWeaponTypeReads(); };
  const attackAndFirstUpdate = (visual: CharacterVisual) => { visual.animation.setState("attack", true); visual.animation.update(0); };
  const meleeOf = (entityId: string) => spawnedPawnInspection(spawned, entityId).meleeAttack!;
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene); adapter = fakeSpawnedPawnAdapter(); appRandDraws = [];
    npcPackage = await nativeVisualFixture({ additionalClipNames: syntheticNpcFamilyClipNames(servedSlots).filter(name => !Object.values(nativeVisualClips)
      .includes(name as never)) });
    runStarts = followPawnRunStarts({ adapter, initialSpawns: [], walkAnimFrameOfRow: () => ({ status: "unserved", reason: "npc-has-no-chargrp-row" }), rules: pawnRules,
      walkSequenceOf: entityId => spawned.walkSequenceOf(entityId) });
    spawned = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: unlistedHandness, npcSpeedOfNpc: npcSpeedOfNoNpc,
      runStartOf: runStarts.runStartOf, appRand: () => {
        const draw = appRandDraws.shift();
        if (draw === undefined) throw new Error("appRand drawn more often than the test supplied");
        return draw;
      } });
  });
  afterEach(() => { for (const visual of visuals.splice(0)) visual.dispose(); spawned.dispose(); runStarts.release(); scene.dispose(); engine.dispose(); });

  it("draws Atk01 to Atk03 of an NPC from the session appRand and plays the served 1.2092798 at r x 1.1 with tween 0.1 / r", async () => {
    expect(servedNpcAttackSpeedRate).toBe(1.2092797756195068);
    const npc = spawnedPawn("npc-21622-1", { attackSpeedRate: servedNpcAttackSpeedRate });
    await spawn(npc);
    const visual = await createVisual(npc);
    appRandDraws.push(2, 0, 4);
    const drawn = [0, 1, 2].map(() => { attackAndFirstUpdate(visual); return visual.animation.playback?.activeClip; });
    expect(drawn).toEqual([synthetic.atk03, synthetic.atk01, synthetic.atk02]);
    const attackRate = Math.fround(servedNpcAttackSpeedRate);
    expect(meleeOf(npc.id)).toMatchObject({ attacks: 3, attackSpeedRate: attackRate, last: { key: "Atk02AnimName[0]", appRandDraw: 4 },
      lastPlayAnim: { clip: synthetic.atk02, pacing: { status: "served", attackRate, rate: Math.fround(attackRate * meleePlayRateScale),
        tweenSeconds: Math.fround(meleeTweenSecondsTimesRate / attackRate) } } });
    const gapNames = spawnedPawnInspection(spawned, npc.id).namedGaps.map(gap => gap.name);
    for (const retired of ["npc-attack-process-unported", "melee-attack-spawned-pawns-unported", "attack-speed-rate-unserved"]) expect(gapNames).not.toContain(retired);
  });

  it("names attack-speed-rate-unserved and plays the drawn clip at its source rate for an NPC the sandbox serves no rate", async () => {
    const npc = spawnedPawn("npc-20100-1", { npcId: 20100 });
    await spawn(npc);
    const visual = await createVisual(npc);
    appRandDraws.push(1);
    attackAndFirstUpdate(visual);
    expect(meleeOf(npc.id).lastPlayAnim).toEqual({ clip: synthetic.atk02, pacing: { status: "unserved", missingInputs: ["attack-speed-rate-unserved"] } });
    expect(spawnedPawnInspection(spawned, npc.id).namedGaps.map(gap => gap.name)).toContain("attack-speed-rate-unserved");
    adapter.emit({ type: "update", entity: { ...npc, attackSpeedRate: servedNpcAttackSpeedRate } });
    expect(meleeOf(npc.id).attackSpeedRate).toBe(Math.fround(servedNpcAttackSpeedRate));
  });

  it("stops the attack through NActionStop on die and on a handled wait type change, so its first update draws nothing", async () => {
    const npc = spawnedPawn("npc-21622-2");
    await spawn(npc);
    const visual = await createVisual(npc);
    visual.animation.setState("attack");
    expect(meleeOf(npc.id).action).toEqual({ process: "SwordAttackProcess", action: 1, attackState: 1, targetHeld: true });
    adapter.emit({ type: "die", entityId: npc.id });
    expect(meleeOf(npc.id).action).toEqual({ process: "none", action: 0, targetHeld: false });
    visual.animation.update(0);
    adapter.emit({ type: "revive", entityId: npc.id });
    visual.animation.update(0);
    visual.animation.setState("idle"); visual.animation.setState("attack");
    adapter.emit({ type: "change-wait-type", entityId: npc.id, waitType: "sit", position: { x: 0, y: 0, z: 0 } });
    expect(meleeOf(npc.id).action).toEqual({ process: "none", action: 0, targetHeld: false });
    visual.animation.update(0);
    expect(meleeOf(npc.id)).toMatchObject({ attacks: 2, last: null, lastPlayAnim: null });
  });

  it("ends a running attack when a new model replaces the pawn's, keeping its served attack speed rate", async () => {
    const npc = spawnedPawn("npc-21622-3", { attackSpeedRate: servedNpcAttackSpeedRate });
    await spawn(npc);
    const first = await createVisual(npc);
    appRandDraws.push(0);
    attackAndFirstUpdate(first);
    expect(meleeOf(npc.id).action).toMatchObject({ process: "SwordAttackProcess", attackState: 3, clip: synthetic.atk01 });
    await createVisual(npc);
    expect(meleeOf(npc.id)).toMatchObject({ attacks: 0, action: { process: "none", action: 0, targetHeld: false },
      attackSpeedRate: Math.fround(servedNpcAttackSpeedRate) });
  });

  it("runs a remote character's attack through the same owner, with no profile attack clip", async () => {
    const { npcId: _npcPawnOnly, ...pawn } = spawnedPawn("character-0-1", { kind: "remote-player", characterTemplateIndex: 0 });
    const character: WorldEntity = pawn;
    await spawn(character);
    const visual = await createVisual(character);
    appRandDraws.push(0, 2, 1);
    const drawn = [0, 1, 2].map(() => { attackAndFirstUpdate(visual); return visual.animation.playback?.activeClip; });
    expect(drawn).toEqual([synthetic.atk01, synthetic.atk03, synthetic.atk02]);
    expect(spawnedPawnInspection(spawned, character.id)).toMatchObject({ pawn: "character", meleeAttack: { attacks: 3 } });
  });

  it("reads <id>.attack from the owner's last choice and its PlayAnim pacing", async () => {
    const npc = spawnedPawn("npc-21622-4", { attackSpeedRate: servedNpcAttackSpeedRate });
    await spawn(npc);
    const readAttack = () => spawnedPawnVariables(spawned, npc.id, "npc").find(variable => variable.name === `${npc.id}.attack`)!;
    expect(readAttack().value()).toBe("model loading");
    const visual = await createVisual(npc);
    expect(readAttack().value()).toBe("no attack yet");
    appRandDraws.push(1);
    attackAndFirstUpdate(visual);
    const attackRate = Math.fround(servedNpcAttackSpeedRate);
    expect(readAttack().value()).toBe(`${synthetic.atk02} (Atk02AnimName[0], appRand 1) at rate ${Math.fround(attackRate * meleePlayRateScale)}, `
      + `tween ${Math.fround(meleeTweenSecondsTimesRate / attackRate)}`);
    expect(readAttack()).toMatchObject({ status: "native", source: expect.stringContaining("no bNpc or remote attacker test") as unknown });
  });
});
