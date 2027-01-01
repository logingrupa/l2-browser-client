import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import type { PrivateStoreType } from "../../src/world/worldTypes";
import { baseEntity } from "./support/spawnedActorCombatScene";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads } from "./support/spawnedPawnLocomotionHarness";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";

const sitWaitFamilies = syntheticNpcFamilyClips({ SitAnimName: ["Sit_MFighter"], SitWaitAnimName: ["SitWait_MFighter"], WaitAnimName: ["Wait_Hand_MFighter"] }, []);
const sourcePosition = { x: 0, y: 0, z: 0 };
const character = baseEntity("character-0-1", { kind: "remote-player", characterTemplateIndex: 0 });

describe("private store action of spawned characters (RW16-1 q1.json 21044deb)", () => {
  let adapter: ReturnType<typeof fakeSpawnedPawnAdapter>, spawnedPawnLocomotion: SpawnedPawnLocomotion;
  beforeEach(() => {
    adapter = fakeSpawnedPawnAdapter();
    spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: () => Promise.resolve({ status: "unlisted" }),
      npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: () => ({ kind: "npc-runs-from-first-tick" }), appRand: () => 0 });
  });
  afterEach(() => spawnedPawnLocomotion.dispose());

  const loadModel = () => spawnedPawnLocomotion.locomotionOfPawn(character.id, () => sitWaitFamilies, everyRateRowAbsentAnimationRates);
  const serveStoreType = (privateStoreType: PrivateStoreType) => adapter.emit({ type: "update", entity: { ...character, privateStoreType } });

  it("keeps the store type of the CharInfo spawn and later store types until the model loads, and applies them with the handler NActionStops in order", async () => {
    adapter.spawn({ ...character, privateStoreType: 7 });
    await settleWeaponTypeReads();
    expect(spawnedPawnLocomotion.meleeAttackActionOf(character.id)).toBeNull();
    loadModel();
    expect(spawnedPawnLocomotion.meleeAttackActionOf(character.id)).toEqual({ process: "private-store", action: 10, targetHeld: true });
    const stoodBeforeLoad = baseEntity("character-0-2", { kind: "remote-player", characterTemplateIndex: 0 });
    adapter.spawn({ ...stoodBeforeLoad, privateStoreType: 1 });
    adapter.emit({ type: "die", entityId: stoodBeforeLoad.id });
    await settleWeaponTypeReads();
    spawnedPawnLocomotion.locomotionOfPawn(stoodBeforeLoad.id, () => sitWaitFamilies, everyRateRowAbsentAnimationRates);
    expect(spawnedPawnLocomotion.meleeAttackActionOf(stoodBeforeLoad.id)).toEqual({ process: "none", action: 0, targetHeld: false });
  });

  it("carries the store action and the sitting wait pose across a model replacement, and the stand packet's NActionStop ends it", async () => {
    adapter.spawn(character);
    await settleWeaponTypeReads();
    loadModel();
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "sit", position: sourcePosition });
    serveStoreType(1);
    serveStoreType(7);
    const replaced = loadModel();
    expect(replaced.meleeAttack.action()).toEqual({ process: "private-store", action: 10, targetHeld: true });
    expect(spawnedPawnLocomotion.waitPoseOf(character.id)).toEqual({ waitType: 0, dead: false });
    serveStoreType(0);
    expect(replaced.meleeAttack.action()).toEqual({ process: "private-store", action: 10, targetHeld: true });
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "stand", position: sourcePosition });
    expect(replaced.meleeAttack.action()).toEqual({ process: "none", action: 0, targetHeld: false });
  });

  it("holds an equip through the store action 9 and applies it at the stand call's NActionStop, as RW15-1 case d3 did on SitWait", async () => {
    adapter.spawn(character);
    await settleWeaponTypeReads();
    const { equipmentApply } = loadModel();
    const applies: string[] = [];
    equipmentApply.subscribeSetPawnResource(() => { applies.push("SetPawnResource"); });
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "sit", position: sourcePosition });
    serveStoreType(1);
    equipmentApply.onEquipItem();
    equipmentApply.updateWaitingChange();
    expect(applies).toEqual([]);
    adapter.emit({ type: "change-wait-type", entityId: character.id, waitType: "stand", position: sourcePosition });
    expect(applies).toEqual(["SetPawnResource"]);
  });
});
