import type { ActorClipListing } from "../animation/actorClipPlayback";
import type { NativeActorClock } from "../assets/native/NativeActor";
import type { ActorClipEvent } from "../assets/native/actorClipEvents";
import {
  actorSoundsCatalogKey, characterAttackVoiceCatalogKey, characterCatalogKey, npcCatalogKey, type NativeCatalogIndex,
} from "../assets/native/nativeCatalogIndex";
import { sortedEquippedBodyPartItemIds } from "../assets/native/nativeEquippedBodyPartItems";
import { resolveEquippedWeaponAnimType } from "../assets/native/nativeWeaponAnimType";
import type { WeaponAnimTypeRead } from "../assets/native/skillAnimationSelection";
import type { WeaponHandnessOfItem } from "../assets/native/weapongrpHandness";
import type { NativeCombatAudioBundle } from "../audio/loadNativeCombatAudio";
import { nativePawnSoundLedger } from "../audio/nativePawnSounds";
import {
  createSpawnedActorCombatSounds, type CombatActorBundle, type SpawnedActorCombatActor, type SpawnedActorCombatSoundsInspection,
} from "../audio/spawnedActorCombatSounds";
import { bindSpawnedActorSoundCues, loadSpawnedActorSounds, type SpawnedActorSoundCueBinding } from "../audio/spawnedActorSoundCues";
import type { WorldAudioMixer, WorldAudioVector } from "../audio/WorldAudioMixer";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";
import { failureText } from "./settledTasks";

export interface SpawnedActorSoundsEntry {
  readonly entityId: string;
  readonly text: string;
  readonly tone: "info" | "warning";
}

export interface SpawnedActorSounds {
  entries(): readonly SpawnedActorSoundsEntry[];
  combatInspection(): SpawnedActorCombatSoundsInspection;
  subscribe(listener: () => void): () => void;
  update(): void;
  dispose(): void;
}

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export interface SpawnedActorSoundsOptions {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly initialSpawns: readonly SpawnEvent[];
  readonly catalogIndex: Pick<NativeCatalogIndex, "lookup">;
  readonly mixer: Pick<WorldAudioMixer, "register" | "release" | "play" | "startVoice" | "stopOwner">;
  readonly actionCueClips: (entityId: string) => ReadonlySet<string>;
  readonly appRand: () => number;
  readonly handnessOfItem: WeaponHandnessOfItem;
  readonly clipEvents: (entityId: string) => readonly ActorClipEvent[] | null;
  readonly clipClock: (entityId: string) => NativeActorClock | null;
  readonly location: (entityId: string) => WorldAudioVector | null;
  readonly listener: () => WorldAudioVector | null;
  readonly signal: AbortSignal;
}

interface PlayedCue { readonly object: string; readonly clip: string }

interface LoadedActorBundle extends CombatActorBundle {
  readonly catalogKey: string;
  readonly controller: AbortController;
  bundle: NativeCombatAudioBundle | null;
  reason: string | null;
}

interface EntityActorSounds {
  readonly entityId: string;
  readonly sounds: LoadedActorBundle;
  actionCueClips: readonly string[];
  requestedHandSlotItemIds: string | null;
  weaponType: WeaponAnimTypeRead | null;
  attackVoice: LoadedActorBundle | null;
  binding: SpawnedActorSoundCueBinding | null;
  played: number;
  dropped: number;
  lastPlayed: PlayedCue | null;
}

export function actorClipListingEvents(listing: ActorClipListing | null): readonly ActorClipEvent[] | null {
  return listing ? [...listing.clips.flatMap(clip => clip.events), ...listing.eventsWithoutClip] : null;
}

function entityCatalogKey(entity: WorldEntity): string | null {
  if (entity.npcId !== undefined) return npcCatalogKey(entity.npcId);
  if (entity.characterTemplateIndex !== undefined) return characterCatalogKey(entity.characterTemplateIndex);
  return null;
}

const attackVoiceGroupResolvingReason = "attack-voice-group-resolving";

function pendingActorBundleLoad(catalogKey: string): LoadedActorBundle {
  return { catalogKey, bundleId: actorSoundsCatalogKey(catalogKey), controller: new AbortController(), bundle: null, reason: null };
}

function bundleStateText(loaded: LoadedActorBundle): string {
  if (loaded.reason !== null) return loaded.reason;
  return `${loaded.bundleId} ${loaded.bundle ? "loaded" : "loading"}`;
}

function attackVoiceText(sounds: EntityActorSounds): string {
  if (sounds.requestedHandSlotItemIds === null) return "";
  const weaponType = sounds.weaponType;
  if (weaponType === null) return `; attack voice ${attackVoiceGroupResolvingReason}`;
  if (weaponType.status === "unresolved") return `; attack voice ${weaponType.reason}`;
  return `; attack voice group ${weaponType.weaponType}: ${sounds.attackVoice ? bundleStateText(sounds.attackVoice) : "not loaded"}`;
}

function combatAttackVoiceOf(sounds: EntityActorSounds): CombatActorBundle | null {
  if (sounds.requestedHandSlotItemIds === null) return null;
  const weaponType = sounds.weaponType;
  if (weaponType?.status === "resolved") return sounds.attackVoice;
  return { bundleId: "attack-voice", bundle: null, reason: weaponType?.reason ?? attackVoiceGroupResolvingReason };
}

function actionCueClipsText(sounds: EntityActorSounds): string {
  return sounds.actionCueClips.length ? `; action cue preview owns the notify cues in ${[...sounds.actionCueClips].sort().join(", ")}` : "";
}

function notifyCueText(sounds: EntityActorSounds): string {
  const binding = sounds.binding;
  if (!sounds.sounds.bundle) return `${sounds.sounds.bundleId} loading`;
  if (!binding) return `${sounds.sounds.bundleId} loaded, waiting for the native model clip list`;
  const clips = [...new Set(binding.coverage.bound.map(cue => cue.clip))].sort();
  const last = sounds.lastPlayed ? `, last ${sounds.lastPlayed.object} in ${sounds.lastPlayed.clip}` : "";
  return `${sounds.sounds.bundleId} bound ${binding.coverage.bound.length} notify cues${clips.length ? ` in ${clips.join(", ")}` : ""}, ` +
    `${binding.coverage.unbound.length} unbound; played ${sounds.played}, dropped ${sounds.dropped}${last}${actionCueClipsText(sounds)}`;
}

function entryOf(sounds: EntityActorSounds): SpawnedActorSoundsEntry {
  const prefix = `${sounds.entityId}: `;
  if (sounds.sounds.reason !== null) return { entityId: sounds.entityId, text: prefix + sounds.sounds.reason + attackVoiceText(sounds), tone: "warning" };
  const bound = sounds.binding?.coverage.bound.length ?? 0;
  const tone = sounds.binding && bound === 0 && sounds.actionCueClips.length === 0 ? "warning" : "info";
  return { entityId: sounds.entityId, text: prefix + notifyCueText(sounds) + attackVoiceText(sounds), tone };
}

export function wireSpawnedActorSounds(options: SpawnedActorSoundsOptions): SpawnedActorSounds {
  const { catalogIndex, mixer, signal } = options;
  const pawnSounds = nativePawnSoundLedger(mixer);
  const entities = new Map<string, WorldEntity>(), soundsByEntity = new Map<string, EntityActorSounds>(), listeners = new Set<() => void>();
  let disposed = false;
  const notify = () => { for (const listener of [...listeners]) listener(); };

  const combatActor = (entityId: string): SpawnedActorCombatActor | null => {
    const entity = entities.get(entityId);
    if (!entity) return null;
    const sounds = soundsByEntity.get(entityId);
    if (!sounds) return { entity, sounds: null, attackVoice: null, weaponType: null };
    return { entity, sounds: sounds.sounds, attackVoice: combatAttackVoiceOf(sounds), weaponType: sounds.weaponType };
  };
  const combat = createSpawnedActorCombatSounds({ mixer, pawnSounds, appRand: options.appRand, actor: combatActor,
    clipEvents: options.clipEvents, clipClock: options.clipClock, location: options.location, listener: options.listener });

  const load = async (loaded: LoadedActorBundle, isCurrent: () => boolean) => {
    try {
      const outcome = await loadSpawnedActorSounds(loaded.catalogKey, catalogIndex, loaded.controller.signal);
      if (!isCurrent()) return;
      for (const sound of outcome.bundle?.sounds ?? []) mixer.register(sound.key, sound.bytes);
      loaded.bundle = outcome.bundle;
      loaded.reason = outcome.reason;
    } catch (error) {
      if (!isCurrent()) return;
      loaded.reason = `${loaded.bundleId} failed: ${failureText(error, "the actor sounds could not be loaded")}`;
    }
    notify();
  };

  const releaseActorBundle = (loaded: LoadedActorBundle) => {
    loaded.controller.abort();
    for (const sound of loaded.bundle?.sounds ?? []) mixer.release(sound.key);
    loaded.bundle = null;
  };

  const release = (entityId: string) => {
    entities.delete(entityId);
    combat.release(entityId);
    const sounds = soundsByEntity.get(entityId);
    if (!sounds) return;
    soundsByEntity.delete(entityId);
    sounds.binding?.dispose();
    releaseActorBundle(sounds.sounds);
    if (sounds.attackVoice) releaseActorBundle(sounds.attackVoice);
    notify();
  };

  const applyWeaponType = (sounds: EntityActorSounds, characterTemplateIndex: number, weaponType: WeaponAnimTypeRead) => {
    sounds.weaponType = weaponType;
    const catalogKey = weaponType.status === "resolved" ? characterAttackVoiceCatalogKey(characterTemplateIndex, weaponType.weaponType) : null;
    if (sounds.attackVoice?.catalogKey !== catalogKey) {
      if (sounds.attackVoice) releaseActorBundle(sounds.attackVoice);
      const attackVoice = catalogKey === null ? null : pendingActorBundleLoad(catalogKey);
      sounds.attackVoice = attackVoice;
      if (attackVoice) void load(attackVoice, () => soundsByEntity.get(sounds.entityId) === sounds && sounds.attackVoice === attackVoice);
    }
    notify();
  };

  const followAttackVoiceGroup = (sounds: EntityActorSounds, entity: WorldEntity) => {
    const characterTemplateIndex = entity.characterTemplateIndex;
    if (characterTemplateIndex === undefined) return;
    const handSlotItemIds = sortedEquippedBodyPartItemIds(entity.equipment).join(",");
    if (sounds.requestedHandSlotItemIds === handSlotItemIds) return;
    sounds.requestedHandSlotItemIds = handSlotItemIds;
    sounds.weaponType = null;
    const isCurrent = () => soundsByEntity.get(sounds.entityId) === sounds && sounds.requestedHandSlotItemIds === handSlotItemIds;
    void resolveEquippedWeaponAnimType(entity.equipment, options.handnessOfItem).then(
      weaponType => { if (isCurrent()) applyWeaponType(sounds, characterTemplateIndex, weaponType); },
      (error: unknown) => {
        if (isCurrent()) applyWeaponType(sounds, characterTemplateIndex,
          { status: "unresolved", reason: `attack-voice-group-failed: ${failureText(error, "the weapon type could not be read")}` });
      });
    notify();
  };

  const spawn = (entity: WorldEntity) => {
    release(entity.id);
    entities.set(entity.id, entity);
    const catalogKey = entityCatalogKey(entity);
    if (catalogKey === null) return;
    const sounds: EntityActorSounds = { entityId: entity.id, sounds: pendingActorBundleLoad(catalogKey), actionCueClips: [],
      requestedHandSlotItemIds: null, weaponType: null, attackVoice: null, binding: null, played: 0, dropped: 0, lastPlayed: null };
    soundsByEntity.set(entity.id, sounds);
    void load(sounds.sounds, () => soundsByEntity.get(sounds.entityId) === sounds);
    followAttackVoiceGroup(sounds, entity);
    notify();
  };

  const updateEntity = (entity: WorldEntity) => {
    if (!entities.has(entity.id)) return;
    entities.set(entity.id, entity);
    const sounds = soundsByEntity.get(entity.id);
    if (sounds) followAttackVoiceGroup(sounds, entity);
  };

  const countingMixer = (sounds: EntityActorSounds): Pick<WorldAudioMixer, "register" | "release" | "play" | "stopOwner"> => ({
    register: (key, bytes) => mixer.register(key, bytes),
    release: key => mixer.release(key),
    stopOwner: owner => mixer.stopOwner(owner),
    play: (key, owner, offsetSeconds) => {
      const receipt = mixer.play(key, owner, offsetSeconds);
      const clip = options.clipClock(sounds.entityId)?.clip ?? "no clip";
      const cue = sounds.binding?.coverage.bound.find(bound => bound.key === key && bound.clip === clip);
      if (receipt) { sounds.played += 1; sounds.lastPlayed = { object: cue?.object ?? key, clip }; } else sounds.dropped += 1;
      notify();
      return receipt;
    },
  });

  const bindNotifyCues = (sounds: EntityActorSounds) => {
    const bundle = sounds.sounds.bundle;
    if (sounds.binding || !bundle || sounds.sounds.reason !== null) return;
    const clipEvents = options.clipEvents(sounds.entityId);
    if (clipEvents === null) return;
    const actionCueClips = options.actionCueClips(sounds.entityId);
    sounds.actionCueClips = [...actionCueClips];
    const binderClipEvents = clipEvents.filter(event => !actionCueClips.has(event.clip));
    try {
      sounds.binding = bindSpawnedActorSoundCues({ entityId: sounds.entityId, clipEvents: binderClipEvents, bundle, mixer: countingMixer(sounds), pawnSounds,
        clipClock: () => options.clipClock(sounds.entityId) });
    } catch (error) {
      sounds.sounds.reason = `${sounds.sounds.bundleId} could not bind: ${failureText(error, "the clip cues could not be bound")}`;
    }
    notify();
  };

  const unsubscribe = options.adapter.subscribe(event => {
    if (event.type === "spawn") spawn(event.entity);
    else if (event.type === "update") updateEntity(event.entity);
    else if (event.type === "despawn") release(event.entityId);
    else if (event.type === "attack") combat.recordAttack(event);
  });
  for (const initialSpawn of options.initialSpawns) spawn(initialSpawn.entity);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    signal.removeEventListener("abort", dispose);
    for (const entityId of [...entities.keys()]) release(entityId);
    combat.dispose();
    listeners.clear();
  };
  signal.addEventListener("abort", dispose, { once: true });
  if (signal.aborted) dispose();

  return {
    entries: () => [...soundsByEntity.values()].map(entryOf),
    combatInspection: () => combat.inspection(),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    update() {
      if (disposed) return;
      for (const sounds of soundsByEntity.values()) {
        bindNotifyCues(sounds);
        sounds.binding?.update();
      }
      combat.update();
    },
    dispose,
  };
}
