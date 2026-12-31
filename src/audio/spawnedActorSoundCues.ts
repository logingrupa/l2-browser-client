import type { NativeActorClock } from "../assets/native/nativeActorChannelZero";
import type { ActorClipEvent } from "../assets/native/actorClipEvents";
import { actorSoundsCatalogKey, describeNativeCatalogLookup, type NativeCatalogIndex } from "../assets/native/nativeCatalogIndex";
import { createFiredNotifyCueReader } from "./firedNotifyCueReader";
import { generatedActorSoundBundlePrefix } from "./generatedActorSoundBundlePrefix";
import { groupLessReferenceAgreesWithAdmittedExport, loadNativeCombatAudio, type NativeCombatAudioBundle } from "./loadNativeCombatAudio";
import type { NativePawnSoundLedger } from "./nativePawnSounds";
import type { WorldAudioMixer } from "./WorldAudioMixer";

export type SpawnedActorSoundsOutcome =
  | { readonly bundle: NativeCombatAudioBundle; readonly reason: null }
  | { readonly bundle: null; readonly reason: string };

export interface SpawnedActorBoundNotify {
  readonly eventOrdinal: number;
  readonly clip: string;
  readonly notify: string | null;
  readonly sound: string;
  readonly timeSeconds: number;
  readonly object: string;
  readonly key: string;
}
export interface SpawnedActorUnboundNotify {
  readonly clip: string;
  readonly notify: string | null;
  readonly sound: string;
  readonly timeSeconds: number;
  readonly reason: "notify-sound-has-no-bundle-slot" | "notify-sound-matches-several-bundle-sounds";
}
export interface SpawnedActorSoundCoverage {
  readonly bundleId: string;
  readonly bound: readonly SpawnedActorBoundNotify[];
  readonly unbound: readonly SpawnedActorUnboundNotify[];
}
export interface SpawnedActorSoundCueBinding {
  readonly coverage: SpawnedActorSoundCoverage;
  update(): void;
  dispose(): void;
}
export interface SpawnedActorSoundCueOptions {
  readonly entityId: string;
  readonly clipEvents: readonly ActorClipEvent[];
  readonly bundle: NativeCombatAudioBundle;
  readonly mixer: Pick<WorldAudioMixer, "register" | "release" | "play" | "stopOwner">;
  readonly pawnSounds: NativePawnSoundLedger;
  readonly clipClock: () => NativeActorClock | null;
  readonly cuePlayed: (cue: SpawnedActorBoundNotify, accepted: boolean) => void;
}

let nextBindingNumber = 0;

export async function loadSpawnedActorSounds(catalogKey: string, catalogIndex: Pick<NativeCatalogIndex, "lookup">,
  signal: AbortSignal): Promise<SpawnedActorSoundsOutcome> {
  const bundleId = actorSoundsCatalogKey(catalogKey), lookup = catalogIndex.lookup(bundleId);
  if (lookup.status !== "converted") return { bundle: null, reason: describeNativeCatalogLookup(lookup) };
  const bundle = await loadNativeCombatAudio(signal, { id: bundleId });
  if (!bundle) return { bundle: null, reason: `${bundleId} is in the catalog index but not in the served catalog` };
  return { bundle, reason: null };
}

function bundleSoundObjects(bundle: NativeCombatAudioBundle): ReadonlyMap<string, string> {
  const objectsByKey = new Map<string, string>();
  for (const selection of bundle.selections) {
    for (const soundSet of Object.values(selection.roles)) for (const slot of soundSet.slots) objectsByKey.set(slot.key, slot.object);
  }
  return objectsByKey;
}

function soundCoverage(bundle: NativeCombatAudioBundle, clipEvents: readonly ActorClipEvent[]): SpawnedActorSoundCoverage {
  const objectsByKey = bundleSoundObjects(bundle), bound: SpawnedActorBoundNotify[] = [], unbound: SpawnedActorUnboundNotify[] = [];
  for (const event of clipEvents) {
    if (event.sound === null) continue;
    const sound = event.sound;
    const notify = { clip: event.clip, notify: event.notifyObject, sound, timeSeconds: event.timeSeconds };
    const matches = [...objectsByKey].filter(([, object]) => groupLessReferenceAgreesWithAdmittedExport(sound, object));
    if (matches.length === 1) bound.push({ ...notify, eventOrdinal: event.ordinal, object: matches[0]![1], key: matches[0]![0] });
    else unbound.push({ ...notify, reason: matches.length ? "notify-sound-matches-several-bundle-sounds" : "notify-sound-has-no-bundle-slot" });
  }
  return { bundleId: bundle.id, bound, unbound };
}

export function bindSpawnedActorSoundCues(options: SpawnedActorSoundCueOptions): SpawnedActorSoundCueBinding {
  const { entityId, bundle, mixer, pawnSounds, clipClock } = options;
  if (!entityId) throw new TypeError("Spawned actor sound cues need an entity id.");
  if (!bundle.id.startsWith(generatedActorSoundBundlePrefix)) {
    throw new Error(`Spawned actor sound cues bind only ${generatedActorSoundBundlePrefix} bundles, not ${bundle.id}.`);
  }
  const coverage = soundCoverage(bundle, options.clipEvents);
  const owner = `spawned-actor-sounds:${++nextBindingNumber}:${entityId}`;
  const bytesByKey = new Map(bundle.sounds.map(sound => [sound.key, sound.bytes]));
  const cuesByClip = new Map<string, SpawnedActorBoundNotify[]>(), boundBytesByKey = new Map<string, Uint8Array>();
  for (const cue of coverage.bound) {
    const bytes = bytesByKey.get(cue.key);
    if (!bytes) throw new Error(`Bundle ${bundle.id} has no loaded bytes for ${cue.object}.`);
    boundBytesByKey.set(cue.key, bytes);
    cuesByClip.set(cue.clip, [...cuesByClip.get(cue.clip) ?? [], cue]);
  }
  for (const [key, bytes] of boundBytesByKey) mixer.register(key, bytes);
  const reader = createFiredNotifyCueReader(clip => cuesByClip.get(clip) ?? [], clipClock());
  let released = false;
  const play = (cue: SpawnedActorBoundNotify) => {
    const playback = mixer.play(cue.key, owner);
    if (playback) pawnSounds.started(entityId, cue.object, owner, playback.contextTime + playback.durationSeconds);
    options.cuePlayed(cue, playback !== null);
  };
  return {
    coverage,
    update() {
      if (released) return;
      for (const fired of reader.firedCues(clipClock())) play(fired.cue);
    },
    dispose() {
      if (released) return;
      released = true;
      mixer.stopOwner(owner);
      pawnSounds.release(owner);
      for (const key of boundBytesByKey.keys()) mixer.release(key);
    },
  };
}
