import type { MeleeAttackActionState } from "../animation/meleeAttackAction";
import type { NativeActorClock } from "../assets/native/nativeActorChannelZero";
import type { ActorClipEvent } from "../assets/native/actorClipEvents";
import { attackNotifiesByClip, attackShotNotifyType, type AttackNotify } from "../assets/native/nativeClipNotifies";
import { sortedEquippedBodyPartItemIds } from "../assets/native/equippedBodyPartItemIds";
import { sortedEquippedHandSlotItemIds } from "../assets/native/nativeWeaponAnimType";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";
import { createFiredNotifyCueReader, type FiredNotifyCueReader } from "./firedNotifyCueReader";
import type { NativeCombatAudioBundle, NativeCombatSoundSet } from "./loadNativeCombatAudio";
import type { NativePawnSoundLedger } from "./nativePawnSounds";
import { distanceUnitsBetween, nativePlaySoundGain, playSoundVolumeArgument } from "./nativePlaySoundGain";
import {
  agentTriggerShotActionAttackRoute, appRandPercentRange, attackHitBranch, attackItemOutsideSwordOrBowActionRoute, attackShotOutsideSwordActionRoute, attackItemSoundSettings, attackMissNoImpactSoundRoute, attackVoiceSoundSettings, damageSoundSettings,
  defenseSoundSettings, isNoneSoundName, isNpcPawn, npcAttackItemNoneNameReason, percentGatePasses, roleSoundSet, skillCastDroppedAttackRoute,
  spawnedActorCombatNamedGaps, spawnedActorCombatVerifiedSilentRoutes, type AttackHitBranch, type CombatNamedRoute, type CombatPlaySoundSettings, type CombatSettingsRead,
} from "./spawnedActorCombatRoutes";
import { nativeAppRandSource } from "./nativeAppRand";
import { triggerShotActionAttackOf } from "./triggerShotActionAttack";
import type { WorldAudioMixer, WorldAudioVector } from "./WorldAudioMixer";

export type AttackEvent = Extract<WorldEvent, { readonly type: "attack" }>;
export type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;
export type CombatSoundRole = "attack" | "attackItem" | "attackVoice" | "miss" | "shield" | "critical" | "soulshot" | "defense" | "damage";
export type CombatSoundOutcome = "played" | "dropped" | "skipped" | "listed";

export interface CombatActorBundle {
  readonly bundleId: string;
  readonly bundle: NativeCombatAudioBundle | null;
  readonly reason: string | null;
}

export interface SpawnedActorCombatActor {
  readonly entity: WorldEntity;
  readonly sounds: CombatActorBundle | null;
  readonly attackVoice: CombatActorBundle | null;
  readonly weaponType: WeaponAnimTypeRead | null;
  readonly meleeAttackAction: MeleeAttackActionState | null;
}

export interface SpawnedActorCombatSoundRecord {
  readonly sequence: number;
  readonly attackerId: string;
  readonly targetId: string;
  readonly notify: string;
  readonly role: CombatSoundRole;
  readonly pawnId: string;
  readonly outcome: CombatSoundOutcome;
  readonly detail: string;
  readonly object: string | null;
  readonly playSoundVolume: number | null;
  readonly gain: number | null;
  readonly radiusUnits: number | null;
  readonly distanceUnits: number | null;
}

export interface SpawnedActorCombatSoundsInspection {
  readonly policy: "spawned-actor-combat-sounds";
  readonly played: number;
  readonly dropped: number;
  readonly pendingAttackers: readonly string[];
  readonly recent: readonly SpawnedActorCombatSoundRecord[];
  readonly namedGaps: readonly CombatNamedRoute[];
  readonly verifiedSilentRoutes: readonly CombatNamedRoute[];
  readonly triggerShotActionAttackRoute: CombatNamedRoute;
  readonly randomSource: string;
}

export interface SpawnedActorCombatSounds {
  recordAttack(attack: AttackEvent): void;
  recordSkillCast(cast: SkillCastEvent): void;
  triggerShotActionAttack(cast: SkillCastEvent): void;
  update(): void;
  release(entityId: string): void;
  inspection(): SpawnedActorCombatSoundsInspection;
  dispose(): void;
}

export interface SpawnedActorCombatSoundsOptions {
  readonly mixer: Pick<WorldAudioMixer, "startVoice" | "stopOwner">;
  readonly pawnSounds: NativePawnSoundLedger;
  readonly appRand: () => number;
  readonly actor: (entityId: string) => SpawnedActorCombatActor | null;
  readonly clipEvents: (entityId: string) => readonly ActorClipEvent[] | null;
  readonly clipClock: (entityId: string) => NativeActorClock | null;
  readonly location: (entityId: string) => WorldAudioVector | null;
  readonly listener: () => WorldAudioVector | null;
}

interface PendingAttack {
  readonly attack: AttackEvent;
  readonly animationSequence: number;
  readonly reader: FiredNotifyCueReader<AttackNotify>;
  notifiesByClip: ReadonlyMap<string, readonly AttackNotify[]> | null;
}

interface CombatSoundAttempt {
  readonly attackerId: string;
  readonly targetId: string;
  readonly notify: string;
}

function attackAttempt(attack: AttackEvent, notify: string): CombatSoundAttempt {
  return { attackerId: attack.attackerId, targetId: attack.targetId, notify };
}

type RecordFields = Pick<SpawnedActorCombatSoundRecord, "role" | "pawnId" | "outcome" | "detail">
  & Partial<Pick<SpawnedActorCombatSoundRecord, "object" | "playSoundVolume" | "gain" | "radiusUnits" | "distanceUnits">>;

const recentRecordLimit = 32;
const triggerShotNotify = "TriggerShot";
const triggerShotActionAttackBranch: AttackHitBranch = "critical";
const combatOwnerPrefix = "spawned-actor-combat:";

function loadedBundleOrReason(sounds: CombatActorBundle | null, missingReason: string): NativeCombatAudioBundle | { readonly reason: string } {
  if (!sounds) return { reason: missingReason };
  if (sounds.bundle) return sounds.bundle;
  return { reason: sounds.reason ?? `${sounds.bundleId} loading` };
}

function settingsDetail(settings: CombatPlaySoundSettings): string {
  return `${settings.source}: Vol ${settings.volume}, Radius ${settings.radiusUnits}`;
}

function attackShotReachesActionAttack(action: MeleeAttackActionState | null): boolean {
  return action?.process === "SwordAttackProcess" && action.attackState === 3 && action.attackShotCount !== 0;
}

function attackItemNotifyPlays(action: MeleeAttackActionState | null): boolean {
  return action !== null && action.process !== "untraced" && (action.action === 1 || action.action === 2);
}

function meleeAttackActionReadText(action: MeleeAttackActionState | null): string {
  if (action === null) return "no melee action read";
  return action.process === "untraced" ? `action untraced (${action.reason})` : `${action.process} action ${action.action}`;
}

function attackItemWeaponDetail(weaponType: WeaponAnimTypeRead | null, handSlotItemIds: readonly number[]): string {
  if (weaponType === null) return `attack-item-weapon-type-unread:${handSlotItemIds.join(",")}`;
  if (weaponType.status === "unresolved") return `attack-item-weapon-type-unresolved:${handSlotItemIds.join(",")}:${weaponType.reason}`;
  return "equipped-item-bundles-not-built:weapongrp/attackItem";
}

export function createSpawnedActorCombatSounds(options: SpawnedActorCombatSoundsOptions): SpawnedActorCombatSounds {
  const { mixer, pawnSounds, appRand } = options;
  const pendingByAttacker = new Map<string, PendingAttack>(), soundingPawnIds = new Set<string>(), recent: SpawnedActorCombatSoundRecord[] = [];
  let sequence = 0, played = 0, dropped = 0, disposed = false;

  const remember = (attempt: CombatSoundAttempt, fields: RecordFields) => {
    recent.push({ sequence: ++sequence, attackerId: attempt.attackerId, targetId: attempt.targetId, notify: attempt.notify,
      object: null, playSoundVolume: null, gain: null, radiusUnits: null, distanceUnits: null, ...fields });
    if (recent.length > recentRecordLimit) recent.shift();
  };

  const playSlot = (attempt: CombatSoundAttempt, role: CombatSoundRole, pawnId: string, soundSet: NativeCombatSoundSet,
    settings: CombatPlaySoundSettings, skipWhilePlaying: boolean, noneNameReason: string | null = null) => {
    const count = soundSet.slots.length + soundSet.unadmitted.length;
    if (count === 0) { remember(attempt, { role, pawnId, outcome: "listed", detail: `${soundSet.table}.${soundSet.field} is empty` }); return; }
    const index = appRand() % count, slot = soundSet.slots.find(candidate => candidate.index === index);
    const where = `${soundSet.table}.${soundSet.field}[${index + 1}/${count}]`;
    if (!slot) {
      const unadmitted = soundSet.unadmitted.find(entry => entry.index === index);
      if (noneNameReason !== null && unadmitted && isNoneSoundName(unadmitted.reference)) {
        remember(attempt, { role, pawnId, outcome: "skipped", detail: `${noneNameReason}: ${where} names no sound, so the getter returns null` }); return;
      }
      remember(attempt, { role, pawnId, outcome: "listed", detail: `${where} is an unadmitted original slot` }); return;
    }
    if (skipWhilePlaying && pawnSounds.playing(pawnId, slot.object)) {
      remember(attempt, { role, pawnId, outcome: "skipped", detail: `${where} IsPlaying: ${slot.object} still playing on ${pawnId}`, object: slot.object }); return;
    }
    const position = options.location(pawnId), distanceUnits = distanceUnitsBetween(position, options.listener());
    const gain = nativePlaySoundGain(settings.volume, settings.radiusUnits, distanceUnits).gain, owner = combatOwnerPrefix + pawnId;
    const voice = mixer.startVoice(slot.key, { bus: "effects", owner, gain,
      ...(distanceUnits === null || position === null ? {} : { position }) });
    if (voice) {
      played += 1;
      soundingPawnIds.add(pawnId);
      pawnSounds.started(pawnId, slot.object, owner, voice.startedAt + voice.durationSeconds, () => voice.active());
    } else dropped += 1;
    remember(attempt, { role, pawnId, outcome: voice ? "played" : "dropped", detail: `${where} ${slot.reference}; ${settingsDetail(settings)}`,
      object: slot.object, playSoundVolume: playSoundVolumeArgument(settings.volume), gain, radiusUnits: settings.radiusUnits, distanceUnits });
  };

  const settingsOrList = <Settings extends CombatPlaySoundSettings>(attempt: CombatSoundAttempt, role: CombatSoundRole, pawnId: string,
    read: CombatSettingsRead<Settings>): Settings | null => {
    if ("reason" in read) { remember(attempt, { role, pawnId, outcome: "listed", detail: read.reason }); return null; }
    return read;
  };

  const attackItemSound = (attempt: CombatSoundAttempt, attacker: SpawnedActorCombatActor) => {
    const pawnId = attacker.entity.id, { targetId } = attempt;
    if (!attackItemNotifyPlays(attacker.meleeAttackAction)) {
      remember(attempt, { role: "attackItem", pawnId, outcome: "skipped",
        detail: `${attackItemOutsideSwordOrBowActionRoute.name}: ${meleeAttackActionReadText(attacker.meleeAttackAction)}` });
      return;
    }
    if (options.actor(targetId) === null) {
      remember(attempt, { role: "attackItem", pawnId, outcome: "skipped", detail: `${attackItemOutsideSwordOrBowActionRoute.name}: target ${targetId} absent` }); return;
    }
    const handSlotItemIds = sortedEquippedHandSlotItemIds(attacker.entity.equipment);
    if (handSlotItemIds.length > 0) {
      remember(attempt, { role: "attackItem", pawnId, outcome: "listed", detail: attackItemWeaponDetail(attacker.weaponType, handSlotItemIds) }); return;
    }
    const bundle = loadedBundleOrReason(attacker.sounds, `actor-sounds-key-absent:${pawnId}`);
    if ("reason" in bundle) { remember(attempt, { role: "attackItem", pawnId, outcome: "listed", detail: bundle.reason }); return; }
    const soundSet = roleSoundSet(bundle, "attackItem");
    if ("reason" in soundSet) { remember(attempt, { role: "attackItem", pawnId, outcome: "listed", detail: soundSet.reason }); return; }
    const settings = settingsOrList(attempt, "attackItem", pawnId, attackItemSoundSettings(attacker.entity, bundle));
    if (settings) playSlot(attempt, "attackItem", pawnId, soundSet, settings, true, isNpcPawn(attacker.entity) ? npcAttackItemNoneNameReason(soundSet) : null);
  };

  const attackVoiceSound = (attempt: CombatSoundAttempt, attacker: SpawnedActorCombatActor, notify: AttackNotify) => {
    const pawnId = attacker.entity.id;
    if (isNpcPawn(attacker.entity)) { remember(attempt, { role: "attackVoice", pawnId, outcome: "skipped", detail: "attack-voice-npc-attacker-rejected" }); return; }
    const settings = settingsOrList(attempt, "attackVoice", pawnId, attackVoiceSoundSettings(notify));
    if (!settings) return;
    const voiceBundle = loadedBundleOrReason(attacker.attackVoice, `attack-voice-group-absent:${pawnId}`);
    if ("reason" in voiceBundle) { remember(attempt, { role: "attackVoice", pawnId, outcome: "listed", detail: voiceBundle.reason }); return; }
    const soundSet = roleSoundSet(voiceBundle, "attackVoice");
    if ("reason" in soundSet) { remember(attempt, { role: "attackVoice", pawnId, outcome: "listed", detail: soundSet.reason }); return; }
    const draw = appRand();
    if (!percentGatePasses(draw, settings.chancePercent)) {
      remember(attempt, { role: "attackVoice", pawnId, outcome: "skipped",
        detail: `appRand() % ${appRandPercentRange} = ${draw % appRandPercentRange} > notify threshold ${settings.chancePercent}` });
      return;
    }
    playSlot(attempt, "attackVoice", pawnId, soundSet, settings, true);
  };

  const damageSound = (attempt: CombatSoundAttempt, target: WorldEntity, targetBundle: NativeCombatAudioBundle) => {
    const soundSet = roleSoundSet(targetBundle, "damage");
    if ("reason" in soundSet) { remember(attempt, { role: "damage", pawnId: target.id, outcome: "listed", detail: soundSet.reason }); return; }
    const settings = settingsOrList(attempt, "damage", target.id, damageSoundSettings(target, targetBundle));
    if (!settings) return;
    const draw = appRand();
    if (!percentGatePasses(draw, settings.chancePercent)) {
      remember(attempt, { role: "damage", pawnId: target.id, outcome: "skipped",
        detail: `appRand() % ${appRandPercentRange} = ${draw % appRandPercentRange} > Random ${settings.chancePercent} (${settings.source})` });
      return;
    }
    playSlot(attempt, "damage", target.id, soundSet, settings, false);
  };

  const defenseSound = (attempt: CombatSoundAttempt, target: WorldEntity, targetBundle: NativeCombatAudioBundle) => {
    const bodyPartItemIds = sortedEquippedBodyPartItemIds(target.equipment);
    if (bodyPartItemIds.length > 0) {
      remember(attempt, { role: "defense", pawnId: target.id, outcome: "listed", detail: `defense-armor-slot-undecoded:${bodyPartItemIds.join(",")}` }); return;
    }
    const soundSet = roleSoundSet(targetBundle, "defense");
    if ("reason" in soundSet) { remember(attempt, { role: "defense", pawnId: target.id, outcome: "listed", detail: soundSet.reason }); return; }
    const settings = settingsOrList(attempt, "defense", target.id, defenseSoundSettings(target, targetBundle));
    if (settings) playSlot(attempt, "defense", target.id, soundSet, settings, false);
  };

  const hitSounds = (attempt: CombatSoundAttempt, branch: AttackHitBranch) => {
    const targetActor = options.actor(attempt.targetId);
    if (!targetActor) { remember(attempt, { role: "defense", pawnId: attempt.targetId, outcome: "listed", detail: `attack-target-absent:${attempt.targetId}` }); return; }
    const target = targetActor.entity;
    if (branch === "miss") { remember(attempt, { role: "miss", pawnId: target.id, outcome: "skipped", detail: attackMissNoImpactSoundRoute.name }); return; }
    const targetBundle = loadedBundleOrReason(targetActor.sounds, `actor-sounds-key-absent:${target.id}`);
    if (branch === "shield") remember(attempt, { role: "shield", pawnId: target.id, outcome: "listed", detail: "shield-defense-fallback" });
    else if (branch === "critical") remember(attempt, { role: "critical", pawnId: target.id, outcome: "listed", detail: "equipped-item-bundles-not-built:[EtcSound] CriticalSound" });
    else if (branch === "soulshot") remember(attempt, { role: "soulshot", pawnId: target.id, outcome: "listed", detail: "equipped-item-bundles-not-built:[EtcSound] SoulShotSound" });
    if ("reason" in targetBundle) { remember(attempt, { role: branch === "defense" ? "defense" : "damage", pawnId: target.id, outcome: "listed", detail: targetBundle.reason }); return; }
    if (branch === "defense") defenseSound(attempt, target, targetBundle);
    damageSound(attempt, target, targetBundle);
  };

  const attackShotSounds = (attempt: CombatSoundAttempt, attacker: SpawnedActorCombatActor, attack: AttackEvent) => {
    if (attackShotReachesActionAttack(attacker.meleeAttackAction)) { hitSounds(attempt, attackHitBranch(attack.flags, attack.soulshot)); return; }
    remember(attempt, { role: "attack", pawnId: attacker.entity.id, outcome: "skipped",
      detail: `${attackShotOutsideSwordActionRoute.name}: ${meleeAttackActionReadText(attacker.meleeAttackAction)}` });
  };

  const fire = (pending: PendingAttack, attacker: SpawnedActorCombatActor, notify: AttackNotify) => {
    const attempt = attackAttempt(pending.attack, notify.notify);
    if (notify.type === "AnimNotify_AttackItem") attackItemSound(attempt, attacker);
    else if (notify.type === "AnimNotify_AttackVoice") attackVoiceSound(attempt, attacker, notify);
    else if (notify.type === attackShotNotifyType) attackShotSounds(attempt, attacker, pending.attack);
  };

  const release = (entityId: string) => {
    pendingByAttacker.delete(entityId);
    if (!soundingPawnIds.delete(entityId)) return;
    mixer.stopOwner(combatOwnerPrefix + entityId);
    pawnSounds.release(combatOwnerPrefix + entityId);
  };

  return {
    recordAttack(attack) {
      if (disposed) return;
      const animationSequence = options.actor(attack.attackerId)?.entity.animationSequence ?? 0;
      const pending: PendingAttack = { attack, animationSequence, notifiesByClip: null,
        reader: createFiredNotifyCueReader(clip => pending.notifiesByClip?.get(clip) ?? [], options.clipClock(attack.attackerId)) };
      pendingByAttacker.set(attack.attackerId, pending);
    },
    recordSkillCast(cast) {
      const pending = pendingByAttacker.get(cast.casterId);
      if (disposed || !pending) return;
      pendingByAttacker.delete(cast.casterId);
      const route = skillCastDroppedAttackRoute(cast);
      remember(attackAttempt(pending.attack, "no notify"),
        { role: "attack", pawnId: cast.casterId, outcome: route.verifiedSilent ? "skipped" : "listed", detail: route.detail });
    },
    triggerShotActionAttack(cast) {
      if (disposed) return;
      const read = triggerShotActionAttackOf(cast, targetId => options.actor(targetId) !== null);
      if (read.status === "skipped") {
        remember({ attackerId: cast.casterId, targetId: cast.targetId ?? "none", notify: triggerShotNotify },
          { role: "attack", pawnId: cast.casterId, outcome: "skipped", detail: read.reason });
        return;
      }
      hitSounds({ attackerId: cast.casterId, targetId: read.primaryTargetId, notify: triggerShotNotify }, triggerShotActionAttackBranch);
    },
    update() {
      if (disposed) return;
      for (const [attackerId, pending] of [...pendingByAttacker]) {
        const attacker = options.actor(attackerId);
        if (!attacker) {
          pendingByAttacker.delete(attackerId);
          remember(attackAttempt(pending.attack, "no notify"),
            { role: "attack", pawnId: attackerId, outcome: "listed", detail: `attack-attacker-absent:${attackerId}` });
          continue;
        }
        if ((attacker.entity.animationSequence ?? 0) !== pending.animationSequence) { pendingByAttacker.delete(attackerId); continue; }
        if (pending.notifiesByClip === null) {
          const clipEvents = options.clipEvents(attackerId);
          if (clipEvents === null) continue;
          pending.notifiesByClip = attackNotifiesByClip(clipEvents);
        }
        for (const fired of pending.reader.firedCues(options.clipClock(attackerId))) fire(pending, attacker, fired.cue);
      }
    },
    release,
    inspection: () => ({ policy: "spawned-actor-combat-sounds", played, dropped, pendingAttackers: [...pendingByAttacker.keys()],
      recent: recent.map(record => ({ ...record })), namedGaps: spawnedActorCombatNamedGaps,
      verifiedSilentRoutes: spawnedActorCombatVerifiedSilentRoutes, triggerShotActionAttackRoute: agentTriggerShotActionAttackRoute,
      randomSource: nativeAppRandSource }),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entityId of new Set([...pendingByAttacker.keys(), ...soundingPawnIds])) release(entityId);
    },
  };
}
