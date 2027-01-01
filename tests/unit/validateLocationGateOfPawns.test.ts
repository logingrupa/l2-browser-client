import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { idleMeleeAttackAction, type MeleeAttackActionState } from "../../src/animation/meleeAttackAction";
import { sittingWaitType, standingWaitType } from "../../src/assets/native/pawnLocomotionAnimationSelection";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import { validateLocationGateOfPawns } from "../../src/runtime/validateLocationGateOfPawns";
import type { WorldEntity } from "../../src/world/worldTypes";
import { baseEntity } from "./support/spawnedActorCombatScene";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads } from "./support/spawnedPawnLocomotionHarness";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";

const localPlayerId = "local-player";
const swordAction: MeleeAttackActionState = { process: "SwordAttackProcess", action: 1, attackState: 1, targetHeld: true };

describe("OnValidateLocation 0x1048f050 gate inputs of the local player and the spawned pawns (RW13-7 q7.json 683efb84)", () => {
  let adapter: ReturnType<typeof fakeSpawnedPawnAdapter>, spawnedPawnLocomotion: SpawnedPawnLocomotion;
  beforeEach(() => {
    adapter = fakeSpawnedPawnAdapter();
    spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: () => Promise.resolve({ status: "unlisted" }),
      npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: () => ({ kind: "npc-runs-from-first-tick" }), appRand: () => 0 });
  });
  afterEach(() => spawnedPawnLocomotion.dispose());

  it("reads WaitType 1 from the wait pose owner, leaves a pawn whose model has not loaded unknown, and reads the pawn action from the attack owner", async () => {
    const gremlin: WorldEntity = baseEntity("npc-20001-1", { kind: "monster", npcId: 20001 });
    adapter.spawn(gremlin);
    await settleWeaponTypeReads();
    let localWaitType: 0 | 1 = standingWaitType;
    const actions = new Map<string, MeleeAttackActionState>();
    const gateOf = validateLocationGateOfPawns({ localPlayerId, spawnedPawnLocomotion,
      localPlayerLocomotion: { currentWaitPose: () => ({ waitType: localWaitType, dead: false }) },
      meleeAttackActionOf: entityId => actions.get(entityId) ?? null });
    expect(gateOf(localPlayerId)).toEqual({ waitTypeIsStanding: true, holdsNativeAction: false });
    localWaitType = sittingWaitType;
    expect(gateOf(localPlayerId)).toEqual({ waitTypeIsStanding: false, holdsNativeAction: false });
    expect(gateOf(gremlin.id)).toEqual({ waitTypeIsStanding: null, holdsNativeAction: false });
    spawnedPawnLocomotion.locomotionOfPawn(gremlin.id, () => syntheticNpcFamilyClips({}, []), everyRateRowAbsentAnimationRates);
    actions.set(gremlin.id, swordAction);
    expect(gateOf(gremlin.id)).toEqual({ waitTypeIsStanding: true, holdsNativeAction: true });
    actions.set(gremlin.id, idleMeleeAttackAction);
    expect(gateOf(gremlin.id)).toEqual({ waitTypeIsStanding: true, holdsNativeAction: false });
    expect(spawnedPawnLocomotion.waitPoseOf("no-such-pawn")).toBeNull();
  });
});
