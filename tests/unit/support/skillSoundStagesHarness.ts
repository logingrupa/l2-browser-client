import { vi } from "vitest";
import type { SkillCastStageNotice } from "../../../src/animation/skillCastAnimationWiring";
import type { SkillCastStageTransition } from "../../../src/animation/skillCastStageRunner";
import type { SkillEffectDispatchPath } from "../../../src/effects/castSkillIndex";
import type { SkillCastEvent } from "../../../src/effects/skillCastPresentation";
import type { SkillEffectActorLocation } from "../../../src/effects/skillDispatchEffectActor";
import type { SpawnedActorSoundsOutcome } from "../../../src/audio/spawnedActorSoundCues";
import { readSkillSoundRowCatalog } from "../../../src/audio/skillSoundRowSelection";
import { wireSkillSoundStages, type SkillSoundStagesContext } from "../../../src/audio/skillSoundStages";
import type { WorldAudioVector, WorldAudioVoice, WorldAudioVoiceOptions } from "../../../src/audio/WorldAudioMixer";
import type { WorldPosition } from "../../../src/world/sourceFrame";
import type { WorldEvent } from "../../../src/world/worldTypes";
import { powerStrikeRowJoin, servedPowerStrikeRowBundle, servedPowerStrikeRowEntityKey, skillSoundRowCatalogIndex } from "./servedPowerStrikeSkillSoundRowFixture";
import { servedAttackShot167Record, servedPowerStrikeMagicType } from "./servedSpecialAttackClipFixture";

export const localPlayerId = "local-player";
export const untargetedPowerStrikeCast: SkillCastEvent = { type: "skill-cast", casterId: localPlayerId, skillId: 3, level: 1, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [] };
export const powerStrikeCast: SkillCastEvent = { ...untargetedPowerStrikeCast, targetId: "native-musveren" };
export const initTransition: SkillCastStageTransition = { kind: "init", atSeconds: 0, shotTimeSeconds: Math.fround(1.08), magicType: servedPowerStrikeMagicType };
export const shotTransition: Extract<SkillCastStageTransition, { kind: "shot" }> = { kind: "shot", atSeconds: 1.08,
  clipSeconds: servedAttackShot167Record.timeSeconds, notifyClipSeconds: servedAttackShot167Record.timeSeconds, pending: 2 };
export const reviewedFighterMeshClass = "LineageWarrior.MFighter";
export const legacyDispatchPath: SkillEffectDispatchPath = { status: "legacy", evidence: "fixture legacy SkillEffectInit route" };
export const agentDispatchPath: SkillEffectDispatchPath = { status: "agent", evidence: "fixture Agent TriggerCasting route" };
export const spawnedInitEffectActorAtCaster: SkillEffectActorLocation = { status: "following", location: { x: 1, y: 2, z: 3 } };
export const powerStrikeGain = 250 / 255 * Math.fround(0.2);

export interface FakeVoice extends WorldAudioVoice {
  readonly options: WorldAudioVoiceOptions;
  readonly positions: WorldAudioVector[];
  readonly gains: number[];
  live: boolean;
}

export async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

export function deferredRowBundleOutcome() {
  let resolve: (outcome: SpawnedActorSoundsOutcome) => void = () => undefined;
  const promise = new Promise<SpawnedActorSoundsOutcome>(settleOutcome => { resolve = settleOutcome; });
  return { promise, resolve };
}

export const fakeDecodedSoundLengthSeconds = 1;

export function fakeMixer() {
  const voices: FakeVoice[] = [];
  const mixer = {
    decodedDurationSeconds: vi.fn((_key: string): number | null => fakeDecodedSoundLengthSeconds),
    register: vi.fn(),
    release: vi.fn(),
    prepare: vi.fn(() => Promise.resolve(true)),
    stopOwner: vi.fn((owner: string) => { for (const voice of voices) if (voice.owner === owner) voice.live = false; }),
    startVoice: vi.fn((key: string, options: WorldAudioVoiceOptions): WorldAudioVoice | null => {
      const voice: FakeVoice = { id: voices.length + 1, key, owner: options.owner, bus: options.bus, loop: false, durationSeconds: fakeDecodedSoundLengthSeconds, startedAt: 0,
        options, positions: [], gains: [], live: true,
        active: () => voice.live, setGain: value => { voice.gains.push(value); }, setPosition: position => { voice.positions.push(position); },
        stop: () => { voice.live = false; } };
      voices.push(voice);
      return voice;
    }),
  };
  return { mixer, voices };
}

export function wireSounds(patch: Partial<SkillSoundStagesContext> = {}) {
  const castListeners: ((event: WorldEvent) => void)[] = [], stageListeners: ((notice: SkillCastStageNotice) => void)[] = [];
  const { mixer, voices } = fakeMixer();
  const state = { caster: { x: 1, y: 2, z: 3 } as WorldPosition | null, listener: [1, 2, 3] as WorldAudioVector | null, now: 10,
    initEffectActor: spawnedInitEffectActorAtCaster };
  const loadRowBundle = vi.fn((_entityCatalogKey: string) => Promise.resolve<SpawnedActorSoundsOutcome>({ bundle: servedPowerStrikeRowBundle(), reason: null }));
  const sounds = wireSkillSoundStages({
    adapter: { subscribe: listener => { castListeners.push(listener); return () => { castListeners.splice(castListeners.indexOf(listener), 1); }; } },
    casterId: localPlayerId, packetKeepsRunningCast: () => false,
    stageTransitions: { subscribeStages: listener => { stageListeners.push(listener); return () => { stageListeners.splice(stageListeners.indexOf(listener), 1); }; } },
    rows: readSkillSoundRowCatalog(skillSoundRowCatalogIndex([{ entityCatalogKey: servedPowerStrikeRowEntityKey, join: powerStrikeRowJoin }])),
    loadRowBundle, mixer, casterLocation: () => state.caster, initEffectActorFollower: () => () => state.initEffectActor,
    effectDispatchPath: () => legacyDispatchPath, casterMeshClass: reviewedFighterMeshClass,
    listener: () => state.listener, nowSeconds: () => state.now,
    ...patch,
  });
  const cast = (event: SkillCastEvent = powerStrikeCast) => { for (const listener of [...castListeners]) listener(event); };
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = powerStrikeCast) => {
    for (const listener of [...stageListeners]) listener({ event, transition });
  };
  return { sounds, mixer, voices, state, loadRowBundle, cast, stage, castListeners, stageListeners };
}
