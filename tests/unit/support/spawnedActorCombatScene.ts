import type { MeleeAttackActionState } from "../../../src/animation/meleeAttackAction";
import type { NativeActorClock, NativeActorFiredNotify } from "../../../src/assets/native/nativeActorChannelZero";
import { nativeClipNotifiesOfClip, parseActorClipEvents, type ActorClipEvent } from "../../../src/assets/native/actorClipEvents";
import type { WeaponAnimTypeRead } from "../../../src/assets/native/skillAnimationSelection";
import type { NativeCombatAudioBundle, NativeCombatRole, NativeCombatSoundSet } from "../../../src/audio/loadNativeCombatAudio";
import { nativeCombatConfigNumberName } from "../../../src/audio/nativeCombatConfigNumbers";
import { nativePawnSoundLedger } from "../../../src/audio/nativePawnSounds";
import { createSpawnedActorCombatSounds, type SpawnedActorCombatActor } from "../../../src/audio/spawnedActorCombatSounds";
import type { WorldAudioVector, WorldAudioVoice, WorldAudioVoiceOptions } from "../../../src/audio/WorldAudioMixer";
import type { WorldEntity } from "../../../src/world/worldTypes";
import { nativeClipClockStepper, type NativeClipClockStepper } from "./nativeActorClockFixture";

const servedCharacterSoundConfig = new Map([[nativeCombatConfigNumberName("CharSound", "Random"), 50],
  [nativeCombatConfigNumberName("CharSound", "Vol"), 250], [nativeCombatConfigNumberName("CharSound", "Radius"), 30]]);

export function soundSet(selection: string, table: string, field: string, objects: readonly string[], unadmittedCount = 0): NativeCombatSoundSet {
  return { selection, table, field,
    slots: objects.map((object, index) => ({ index, reference: object, object, status: "exact-identity" as const, sourcePointer: `/data/${field}/${index}`, key: `key:${object}` })),
    unadmitted: Array.from({ length: unadmittedCount }, (_, offset) => ({ index: objects.length + offset, reference: "", status: "empty" })) };
}

export function actorBundle(id: string, table: string, roles: Partial<Record<NativeCombatRole, NativeCombatSoundSet>>,
  configNumbers: ReadonlyMap<string, number> = new Map(), numeric: Readonly<Record<string, number>> = {}): NativeCombatAudioBundle {
  return { id, manifestSha256: "f".repeat(64), configNumbers, sounds: [],
    selections: [{ id: `${id}-selection`, kind: "actor", label: id, table, rowOrdinal: 0, numeric, roles }] };
}

export const fighterBundle = actorBundle("actor-sounds:character:0", "chargrp", {
  attackItem: soundSet("fighter", "chargrp", "attack_sound", ["ItemSound.fist_1", "ItemSound.fist_2", "ItemSound.fist_3"]),
  defense: soundSet("fighter", "chargrp", "defense_sound", ["ItemSound.armor_underwear_1"]),
  damage: soundSet("fighter", "chargrp", "damage_sound", ["ChrSound.MHFighter_Dmg_1"]),
}, servedCharacterSoundConfig);
const fighterVoiceBundle = actorBundle("actor-sounds:character:0:attack-voice:0", "chargrp", {
  attackVoice: soundSet("fighter-voice", "chargrp", "voice_snd_hand", ["ChrSound.MHFighter_Atk_1", "ChrSound.MHFighter_Atk_2"]),
});
export const gremlinBundleId = "actor-sounds:npc:20001";
export const gremlinRoles = {
  attackItem: soundSet("gremlin", "npcgrp", "attack_sound1", ["MonSound.gremlin_atk_1"]),
  defense: soundSet("gremlin", "npcgrp", "defense_sound1", ["MonSound.Hit_Normal_3"]),
  damage: soundSet("gremlin", "npcgrp", "damage_sound", ["MonSound.gremlin_dmg_1"]),
};
export const gremlinRowNumbers = { soundRadius: 50, soundVolume: 250, soundRandom: 70 };
const gremlinBundle = actorBundle(gremlinBundleId, "npcgrp", gremlinRoles, new Map(), gremlinRowNumbers);

export const baseEntity = (id: string, patch: Partial<WorldEntity>): WorldEntity => ({ id, kind: "remote-player", displayName: id, position: { x: 0, y: 0, z: 0 },
  orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle", ...patch });

export const attackClip = "Atk01_Hand_MFighter";
const notifyEvent = (type: string, object: string, timeSeconds: number, properties: Record<string, unknown> = {}, clip = attackClip, sourceFrames = 43) =>
  ({ animationSet: "Fighter.MFighter_anim", clip, normalizedTime: timeSeconds, timeSeconds, type, object, function: "None", sound: null,
    properties, sourceFrames, sourceRate: 30, timingBasis: "source-frames" });
export const fighterAttackEventsWithVoice = (voiceProperties: Record<string, unknown>) => parseActorClipEvents([
  notifyEvent("AnimNotify_AttackShot", "Fighter.AnimNotify_AttackShot145", .42),
  notifyEvent("AnimNotify_AttackVoice", "Fighter.AnimNotify_AttackVoice64", .31, voiceProperties),
  notifyEvent("AnimNotify_AttackItem", "Fighter.AnimNotify_AttackItem118", .3666),
]);
export const servedOneHandedAttackClip = "Atk02_1HS_MFighter";
export const servedOneHandedAttackVoiceSeconds = .630000005165736;
export const servedOneHandedAttackEvents = parseActorClipEvents([
  notifyEvent("AnimNotify_AttackVoice", "Fighter.AnimNotify_AttackVoice70", servedOneHandedAttackVoiceSeconds, { Radius: 30, Random: 50, Volume: 250 }, servedOneHandedAttackClip, 46),
  notifyEvent("AnimNotify_AttackItem", "Fighter.AnimNotify_AttackItem146", .6766666332880656, {}, servedOneHandedAttackClip, 46),
  notifyEvent("AnimNotify_AttackShot", "Fighter.AnimNotify_AttackShot179", .7166666785875957, {}, servedOneHandedAttackClip, 46),
]);
export const fighterAttackEvents = fighterAttackEventsWithVoice({ Random: 50, Volume: 250, Radius: 30 });

export const swordAttackPlayingClip = (clip: string): MeleeAttackActionState =>
  ({ process: "SwordAttackProcess", action: 1, attackState: 3, clip, attackShotCount: 1, targetHeld: true });

export function oneShotNotifiesFiredInOneUpdate(events: readonly ActorClipEvent[], clip: string, previousElapsedSeconds: number,
  elapsedSeconds: number): readonly NativeActorFiredNotify[] {
  return events.filter(event => event.clip === clip && previousElapsedSeconds < event.timeSeconds && event.timeSeconds <= elapsedSeconds)
    .map(event => ({ clip, eventOrdinal: event.ordinal, elapsedSeconds: event.timeSeconds }));
}

function oneShotSteppedClipOfEvents(events: readonly ActorClipEvent[], clip: string) {
  const clipEvents = events.filter(event => event.clip === clip), timingEvent = clipEvents[0];
  if (timingEvent === undefined) throw new Error(`No clip event of ${clip} gives its source frames and rate.`);
  const durationSeconds = timingEvent.sourceFrames / timingEvent.sourceRate;
  const notifies = nativeClipNotifiesOfClip(clipEvents, clip).map(notify => ({ ...notify,
    normalizedTime: clipEvents.find(event => event.ordinal === notify.eventOrdinal)!.timeSeconds / durationSeconds }));
  return { clip, durationSeconds, frameCount: timingEvent.sourceFrames, mode: "once" as const, notifies };
}

export function oneShotClipClockAdvancedToSeconds(events: () => readonly ActorClipEvent[]) {
  let stepper: NativeClipClockStepper | null = null;
  return (clip: string, elapsedSeconds: number): NativeActorClock => {
    if (stepper === null || stepper.clock.clip !== clip || elapsedSeconds < stepper.clock.elapsedSeconds) {
      stepper = nativeClipClockStepper(oneShotSteppedClipOfEvents(events(), clip));
    }
    return stepper.advance(Math.max(0, elapsedSeconds - stepper.clock.elapsedSeconds));
  };
}

interface CombatSceneOptions {
  readonly draws?: number[];
  readonly fighter?: Partial<WorldEntity>;
  readonly fighterWeaponType?: WeaponAnimTypeRead;
  readonly fighterMeleeAttackAction?: MeleeAttackActionState;
  readonly target?: WorldEntity;
  readonly npcAttacker?: boolean;
  readonly attackerBundle?: NativeCombatAudioBundle;
  readonly targetBundle?: NativeCombatAudioBundle;
  readonly clipEvents?: readonly ActorClipEvent[];
  readonly playingClip?: string;
  readonly locations?: ReadonlyMap<string, WorldAudioVector>;
  readonly listener?: WorldAudioVector;
}

export function combatScene(options: CombatSceneOptions = {}) {
  const draws = [...options.draws ?? []];
  const voices: { key: string; options: WorldAudioVoiceOptions }[] = [], stoppedOwners: string[] = [];
  const mixer = {
    contextTime: () => 0,
    startVoice(key: string, voiceOptions: WorldAudioVoiceOptions): WorldAudioVoice {
      voices.push({ key, options: voiceOptions });
      return { id: voices.length, key, owner: voiceOptions.owner, bus: voiceOptions.bus, loop: false, durationSeconds: 2, startedAt: 0, active: () => true,
        setGain() {}, setPosition() {}, stop() {} };
    },
    stopOwner(owner: string) { stoppedOwners.push(owner); },
  };
  const pawnSounds = nativePawnSoundLedger(mixer);
  const pawnIdentity: Partial<WorldEntity> = options.npcAttacker ? { kind: "monster", npcId: 20001 } : { kind: "local-player", characterTemplateIndex: 0 };
  const fighter = baseEntity("local-player", { ...pawnIdentity, animation: "attack", animationSequence: 1, ...options.fighter });
  const target = options.target ?? baseEntity("npc-20001-1", { kind: "monster", npcId: 20001 });
  const attackerBundle = options.attackerBundle ?? (options.npcAttacker ? gremlinBundle : fighterBundle);
  const targetBundle = options.targetBundle ?? (target.npcId === undefined ? fighterBundle : gremlinBundle);
  const bundles = new Map<string, Omit<SpawnedActorCombatActor, "entity">>([
    [fighter.id, { sounds: { bundleId: attackerBundle.id, bundle: attackerBundle, reason: null },
      attackVoice: { bundleId: fighterVoiceBundle.id, bundle: fighterVoiceBundle, reason: null }, weaponType: options.fighterWeaponType ?? null,
      meleeAttackAction: options.fighterMeleeAttackAction ?? swordAttackPlayingClip(options.playingClip ?? attackClip) }],
    [target.id, { sounds: { bundleId: targetBundle.id, bundle: targetBundle, reason: null }, attackVoice: null, weaponType: null, meleeAttackAction: null }],
  ]);
  const entities = new Map([[fighter.id, fighter], [target.id, target]]);
  let clock: NativeActorClock | null = null;
  const combat = createSpawnedActorCombatSounds({ mixer, pawnSounds, appRand: () => { const draw = draws.shift(); if (draw === undefined) throw new Error("appRand drawn more often than expected"); return draw; },
    actor: entityId => { const entity = entities.get(entityId); return entity ? { entity, ...bundles.get(entityId)! } : null; },
    clipEvents: () => options.clipEvents ?? fighterAttackEvents, clipClock: entityId => entityId === fighter.id ? clock : null,
    location: entityId => options.locations?.get(entityId) ?? null, listener: () => options.listener ?? null });
  const clockAdvancedTo = oneShotClipClockAdvancedToSeconds(() => options.clipEvents ?? fighterAttackEvents);
  const advanceTo = (elapsedSeconds: number, clip = options.playingClip ?? attackClip) => {
    clock = clockAdvancedTo(clip, elapsedSeconds);
    combat.update();
  };
  const attack = (flags: number, soulshot = false) => {
    combat.recordAttack({ type: "attack", attackerId: fighter.id, targetId: target.id, flags, soulshot });
    advanceTo(0);
  };
  const records = () => combat.inspection().recent.map(record => [record.role, record.outcome, record.detail]);
  return { combat, voices, stoppedOwners, pawnSounds, entities, fighter, target, advanceTo, attack, records, draws };
}
