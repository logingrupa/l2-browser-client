import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMeleeAttackAnimation } from "../../src/animation/meleeAttackAnimation";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { nativePawnSoundLedger } from "../../src/audio/nativePawnSounds";
import { createSpawnedActorCombatSounds, type SpawnedActorCombatActor } from "../../src/audio/spawnedActorCombatSounds";
import type { WorldAudioVoice, WorldAudioVoiceOptions } from "../../src/audio/WorldAudioMixer";
import { meleeAttackActionOfPawns } from "../../src/runtime/meleeAttackActionOfPawns";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import type { WorldEntity } from "../../src/world/worldTypes";
import { nativeActorClockOf } from "./support/nativeActorClockFixture";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc, settleWeaponTypeReads } from "./support/spawnedPawnLocomotionHarness";
import {
  actorBundle, attackClip, baseEntity, fighterAttackEvents, fighterBundle, gremlinBundleId, gremlinRoles, gremlinRowNumbers, oneShotNotifiesFiredInOneUpdate,
} from "./support/spawnedActorCombatScene";
import { everyRateRowAbsentAnimationRates, syntheticNpcFamilyClips } from "./support/syntheticNpcAnimationFamilies";
import { currentWaitAnimationUnreadInTest } from "./support/nativeVisualPawnLocomotionFixture";

const localPlayerId = "local-player";
const bareHandWeaponType = 0;
const swordFamilies = syntheticNpcFamilyClips({ Atk01AnimName: [attackClip], Atk02AnimName: [attackClip], Atk03AnimName: [attackClip] }, []);
const gremlinBundle = actorBundle(gremlinBundleId, "npcgrp", gremlinRoles, new Map(), gremlinRowNumbers);
const channelZeroOnWait = { clip: "wait", replacedSinceAttackEvent: false, isLoadedClip: () => true, attackShotCountOfClip: () => 1 };

describe("melee attack action reader of the local player and the spawned pawns", () => {
  let adapter: ReturnType<typeof fakeSpawnedPawnAdapter>, spawnedPawnLocomotion: SpawnedPawnLocomotion;
  beforeEach(() => {
    adapter = fakeSpawnedPawnAdapter();
    spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter, initialSpawns: [], handnessOfItem: () => Promise.resolve({ status: "unlisted" }),
      npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: () => ({ kind: "npc-runs-from-first-tick" }), appRand: () => 0 });
  });
  afterEach(() => spawnedPawnLocomotion.dispose());

  it("lets a local player and a spawned NPC sword AttackShot reach the target defense and damage sounds through their real melee owners", async () => {
    const localPlayer = baseEntity(localPlayerId, { kind: "local-player", characterTemplateIndex: 0, animation: "attack", animationSequence: 1 });
    const gremlin: WorldEntity = baseEntity("npc-20001-1", { kind: "monster", npcId: 20001, animation: "attack", animationSequence: 1 });
    adapter.spawn(gremlin);
    await settleWeaponTypeReads();
    const localPlayerMeleeAttack = createMeleeAttackAnimation({ currentWaitAnimation: currentWaitAnimationUnreadInTest, families: () => swordFamilies, appRand: () => 0, animationRates: everyRateRowAbsentAnimationRates,
      weaponType: () => ({ status: "resolved", weaponType: bareHandWeaponType }) });
    const gremlinMeleeAttack = spawnedPawnLocomotion.locomotionOfPawn(gremlin.id, () => swordFamilies, everyRateRowAbsentAnimationRates).meleeAttack;
    const meleeAttackActionOf = meleeAttackActionOfPawns({ localPlayerId, localPlayerMeleeAttack, spawnedPawnLocomotion });
    const actors = new Map<string, Omit<SpawnedActorCombatActor, "meleeAttackAction">>([
      [localPlayer.id, { entity: localPlayer, sounds: { bundleId: fighterBundle.id, bundle: fighterBundle, reason: null }, attackVoice: null, weaponType: null }],
      [gremlin.id, { entity: gremlin, sounds: { bundleId: gremlinBundle.id, bundle: gremlinBundle, reason: null }, attackVoice: null, weaponType: null }]]);
    const startVoice = (key: string, voiceOptions: WorldAudioVoiceOptions): WorldAudioVoice => ({ id: 1, key, owner: voiceOptions.owner, bus: voiceOptions.bus,
      loop: false, durationSeconds: 0, startedAt: 0, active: () => false, setGain() {}, setPosition() {}, stop() {} });
    const clocks = new Map<string, NativeActorClock>();
    const combat = createSpawnedActorCombatSounds({ mixer: { startVoice, stopOwner() {} }, pawnSounds: nativePawnSoundLedger({ stopOwner() {} }), appRand: () => 0,
      actor: entityId => { const actor = actors.get(entityId); return actor ? { ...actor, meleeAttackAction: meleeAttackActionOf(entityId) } : null; },
      clipEvents: () => fighterAttackEvents, location: () => null, listener: () => null,
      clipClock: entityId => clocks.get(entityId) ?? null });
    for (const [attacker, target, meleeAttack] of [[localPlayer, gremlin, localPlayerMeleeAttack], [gremlin, localPlayer, gremlinMeleeAttack]] as const) {
      combat.recordAttack({ type: "attack", attackerId: attacker.id, targetId: target.id, flags: 0, soulshot: false });
      meleeAttack.runOnAttack();
      expect(meleeAttack.tickNativeActionProcess(channelZeroOnWait).clipToPlay?.clip).toBe(attackClip);
      expect(meleeAttackActionOf(attacker.id)).toMatchObject({ process: "SwordAttackProcess", action: 1, attackState: 3, attackShotCount: 1 });
      clocks.set(attacker.id, nativeActorClockOf(attackClip, 0, 43 / 30)); combat.update();
      clocks.set(attacker.id, nativeActorClockOf(attackClip, .5, 43 / 30, "once", oneShotNotifiesFiredInOneUpdate(fighterAttackEvents, attackClip, 0, .5)));
      combat.update();
      clocks.delete(attacker.id);
    }
    const hitRecords = combat.inspection().recent.filter(record => record.role === "defense" || record.role === "damage")
      .map(record => [record.attackerId, record.role, record.pawnId, record.outcome]);
    expect(hitRecords).toEqual([[localPlayer.id, "defense", gremlin.id, "played"], [localPlayer.id, "damage", gremlin.id, "played"],
      [gremlin.id, "defense", localPlayer.id, "played"], [gremlin.id, "damage", localPlayer.id, "played"]]);
  });
});
