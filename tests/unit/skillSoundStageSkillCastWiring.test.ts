import { describe, expect, it, vi } from "vitest";
import type { ActorClipListing } from "../../src/animation/actorClipPlayback";
import type { NativeActorClock } from "../../src/assets/native/nativeActorChannelZero";
import { onceClipUpdatesToStoredPositions } from "./support/castClipClock";
import { wireSkillCastAnimation } from "../../src/animation/skillCastAnimationWiring";
import { readSkillSoundRowCatalog } from "../../src/audio/skillSoundRowSelection";
import { wireSkillCast } from "../../src/runtime/skillCastWiring";
import type { WorldEvent } from "../../src/world/worldTypes";
import type { SkillEffectDispatchPath } from "../../src/effects/castSkillIndex";
import { animationFamiliesDocument, packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import {
  powerStrikeRowJoin, servedPowerStrikeCastSoundKey, servedPowerStrikeRowBundle, servedPowerStrikeRowEntityKey, servedPowerStrikeShotSoundKey,
  skillSoundRowCatalogIndex,
} from "./support/servedPowerStrikeSkillSoundRowFixture";
import { servedAttackShot167Record, servedPowerStrikeMagicType, servedSpecialAttackClip } from "./support/servedSpecialAttackClipFixture";
import { frameSeconds } from "./support/skillCastAnimationWiringHarness";
import { sandboxCasterContext, servedSkillWithoutHitOffsetAgent } from "./support/skillCastCasterFixture";
import {
  agentDispatchPath, fakeMixer, legacyDispatchPath, localPlayerId, powerStrikeCast, reviewedFighterMeshClass, settle, spawnedInitEffectActorAtCaster, untargetedPowerStrikeCast,
} from "./support/skillSoundStagesHarness";

const typeZeroLevel = 9;

describe("skill sound stages", () => {
  function wireCastWithSounds(magicType: number, effectDispatchPath: SkillEffectDispatchPath = legacyDispatchPath, servedRowKeys: readonly string[] = [servedPowerStrikeRowEntityKey]) {
    const { mixer, voices } = fakeMixer();
    const order: string[] = [], actionAttackCasts: WorldEvent[] = [];
    const castStyleAtLevel = (level: number) => ({ status: "resolved" as const, magicType: level === typeZeroLevel ? 0 : magicType });
    const listeners: ((event: WorldEvent) => void)[] = [];
    const clockState: { clock: NativeActorClock | null } = { clock: null };
    const play = vi.fn((): string | null => null);
    const listing: ActorClipListing = { clips: [servedSpecialAttackClip(), { name: "Wait_1HS_MFighter", durationSeconds: 1, events: [] }], eventsWithoutClip: [] };
    const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } };
    const animation = wireSkillCastAnimation({
      casterId: localPlayerId, casterPackage: packageWithAnimationFamilies(animationFamiliesDocument()), casterEquipment: () => ({ "body-part:7": 7826 }),
      tables: { animationTokenOfSkill: () => Promise.resolve({ status: "resolved", token: "S" }), magicTypeOfSkill: (_skillId, level) => Promise.resolve(castStyleAtLevel(level)),
        loadedMagicTypeOfSkill: (_skillId, level) => castStyleAtLevel(level),
        hitOffsetAgentOfSkill: servedSkillWithoutHitOffsetAgent, handnessOfItem: () => Promise.resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }) },
      clips: { play, actorClipListing: () => listing, previewClock: () => clockState.clock, releaseChannelZeroToMovementUpdate: () => undefined }, ...sandboxCasterContext() });
    const wiring = wireSkillCast({ adapter, casterId: localPlayerId, animation,
      presentation: { prepare: vi.fn(), present: vi.fn(() => new Promise<never>(() => undefined)), advance: vi.fn(),
        observeStage: notice => { if ("transition" in notice) order.push(`effects ${notice.transition.kind}`); },
        initEffectActorFollower: () => () => spawnedInitEffectActorAtCaster, effectDispatchPath: () => effectDispatchPath,
        effectsInspection: () => ({ casts: 0, liveActors: 0, supersededCastsAwaitingTheirEnd: 0, preparedActorPlaybacks: [], playbackPreparationFailures: [], bundlePreloadFailures: [], lastCast: null }) },
      presentationFailure: null, packetKeepsRunningCast: event => event.level === typeZeroLevel,
      sound: { rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex(servedRowKeys.map(entityCatalogKey => ({ entityCatalogKey, join: powerStrikeRowJoin })))),
        loadRowBundle: () => Promise.resolve({ bundle: servedPowerStrikeRowBundle(), reason: null }),
        mixer: { ...mixer, startVoice: (key, options) => { order.push(`voice ${key}`); return mixer.startVoice(key, options); } },
        casterLocation: () => ({ x: 1, y: 2, z: 3 }), casterMeshClass: reviewedFighterMeshClass, listener: () => [1, 2, 3], nowSeconds: () => 0 },
      triggerShotActionAttack: cast => { order.push(`action attack ${cast.skillId}`); actionAttackCasts.push(cast); },
    });
    const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
    const updateCasterClipTo = onceClipUpdatesToStoredPositions();
    const showClip = (elapsedSeconds: number) => {
      clockState.clock = updateCasterClipTo(listing.clips[0]!, elapsedSeconds);
      wiring.update(0);
    };
    const passLastAniDues = () => {
      const schedule = wiring.animation.inspection().schedule;
      if (schedule?.status !== "scheduled") throw new Error("no scheduled cast");
      wiring.update(schedule.aniDuesSeconds.at(-1)! + frameSeconds);
      wiring.update(frameSeconds);
    };
    const runFirstMagicProcessTick = () => { wiring.update(frameSeconds); };
    return { wiring, voices, listeners, play, emit, showClip, passLastAniDues, runFirstMagicProcessTick, order, actionAttackCasts };
  }

  it("plays the cast sound at cast start and the shot sound when the caster clip crosses AttackShot167 through the skill cast wiring", async () => {
    const { wiring, voices, listeners, emit, showClip, runFirstMagicProcessTick } = wireCastWithSounds(servedPowerStrikeMagicType);
    emit(powerStrikeCast);
    await settle();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    runFirstMagicProcessTick();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    showClip(servedAttackShot167Record.timeSeconds - .01);
    expect(voices).toHaveLength(1);
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey]);
    expect(wiring.sound.inspection().lastCast?.stages.map(fired => fired.trigger)).toEqual(["cast-start", "attack-shot-notify"]);
    wiring.release();
    wiring.animation.release();
    expect(listeners).toHaveLength(0);
  });

  it("starts no clip, no stage and no sound for an untargeted Power Strike, which InitSkillProcess refuses while MagicType is not 11", async () => {
    const { wiring, voices, play, emit, showClip } = wireCastWithSounds(servedPowerStrikeMagicType);
    emit(untargetedPowerStrikeCast);
    await settle();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30);
    expect(play).not.toHaveBeenCalled();
    expect(voices).toEqual([]);
    expect(wiring.animation.inspection()).toMatchObject({ played: 0, schedule: { status: "gap", reason: "skill-cast-init-refused:target-null" } });
    expect(wiring.sound.inspection().lastCast).toMatchObject({ status: "gap", firedStages: [], stages: [],
      gaps: ["skill-sound-cast-not-started:skill-cast-init-refused:target-null"] });
  });

  it("plays only the stage 1 sound for an untargeted MagicType 11 cast: its AttackShot keeps LastShotName, so no shot follows", async () => {
    const { wiring, voices, play, emit, showClip, passLastAniDues, runFirstMagicProcessTick } = wireCastWithSounds(11);
    emit(untargetedPowerStrikeCast);
    await settle();
    runFirstMagicProcessTick();
    showClip(servedAttackShot167Record.timeSeconds);
    showClip(47 / 30);
    passLastAniDues();
    expect(play).toHaveBeenCalledOnce();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    const schedule = wiring.animation.inspection().schedule;
    expect(schedule?.status === "scheduled" && schedule.transitions.map(transition => transition.kind)).toEqual(["init", "slice", "ended"]);
  });

  it("runs the agent TriggerShot Action_Attack after the effect shot and before the stage 2 sounds, and also when the skill has no served sound row", async () => {
    for (const [servedRowKeys, expectedOrder] of [
      [[servedPowerStrikeRowEntityKey], ["effects shot", "action attack 3", `voice ${servedPowerStrikeShotSoundKey}`]],
      [[], ["effects shot", "action attack 3"]],
    ] as const) {
      const { emit, showClip, runFirstMagicProcessTick, order } = wireCastWithSounds(servedPowerStrikeMagicType, agentDispatchPath, servedRowKeys);
      emit(powerStrikeCast);
      await settle();
      runFirstMagicProcessTick();
      showClip(servedAttackShot167Record.timeSeconds);
      showClip(47 / 30);
      expect(order.slice(order.indexOf("effects shot")).filter(entry => !entry.startsWith("voice ChrSound")), servedRowKeys.join()).toEqual(expectedOrder);
    }
  });

  it("runs the TriggerShot Action_Attack for a cast a type 0 packet keeps, and never for a cast an accepted packet stopped at receipt (RW-11 q1, RW12-1)", async () => {
    const kept = wireCastWithSounds(servedPowerStrikeMagicType, agentDispatchPath);
    kept.emit(powerStrikeCast);
    await settle();
    kept.runFirstMagicProcessTick();
    kept.emit({ ...powerStrikeCast, level: typeZeroLevel } as WorldEvent);
    await settle();
    kept.showClip(servedAttackShot167Record.timeSeconds);
    kept.showClip(47 / 30);
    expect(kept.actionAttackCasts).toEqual([powerStrikeCast]);
    const stopped = wireCastWithSounds(servedPowerStrikeMagicType, agentDispatchPath);
    stopped.emit(powerStrikeCast);
    await settle();
    stopped.runFirstMagicProcessTick();
    const replacingCast = { ...powerStrikeCast, level: 2 } as WorldEvent;
    stopped.emit(replacingCast);
    await settle();
    stopped.runFirstMagicProcessTick();
    stopped.showClip(servedAttackShot167Record.timeSeconds);
    stopped.showClip(47 / 30);
    expect(stopped.actionAttackCasts).toEqual([replacingCast]);
  });
});
