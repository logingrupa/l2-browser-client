import type { AssetPackage } from "../assets/package/readAssetPackage";
import { readActorModelProvenanceMetadata } from "../assets/native/actorModelProvenanceMetadata";
import { isPlainRecord } from "../scene/world/nativeManifestRecordGuards";
import type { WorldAudioMixer } from "./WorldAudioMixer";
import type { NativeFootstepDefinition } from "./nativeFootstepPreview";

export interface NativeFootstepExplicitSounds {
  registeredKeyOf(soundName: string): string | null;
  release(): void;
}

const explicitSoundKeyPrefix = "native-footstep-explicit:";
const servedWaveMime = "audio/wav";

function servedEventAudioFile(asset: AssetPackage, eventAudio: Readonly<Record<string, unknown>>, sound: string) {
  const origin = eventAudio[sound];
  if (!isPlainRecord(origin) || typeof origin.file !== "string" || !isPlainRecord(origin.audio) || origin.audio.encodedAudioUnchanged !== true) return null;
  const entry = asset.manifest.files.find(file => file.path === origin.file);
  const bytes = entry === undefined ? undefined : asset.files.get(entry.path);
  if (entry === undefined || bytes === undefined || entry.mime !== servedWaveMime || entry.sha256 !== origin.audio.outputSha256) return null;
  return { sha256: entry.sha256, bytes };
}

export function registerNativeFootstepExplicitSounds(definitions: readonly NativeFootstepDefinition[],
  mixer: Pick<WorldAudioMixer, "register" | "release">): NativeFootstepExplicitSounds {
  const keyBySoundName = new Map<string, string>(), registeredKeys = new Set<string>();
  for (const definition of definitions) {
    const sounds = new Set(definition.events.flatMap(event => event.notifyRow.sound === null ? [] : [event.notifyRow.sound]));
    if (sounds.size === 0) continue;
    const eventAudio = readActorModelProvenanceMetadata(definition.asset)?.eventAudio;
    if (!isPlainRecord(eventAudio)) continue;
    for (const sound of sounds) {
      const file = servedEventAudioFile(definition.asset, eventAudio, sound);
      if (file === null) continue;
      const key = `${explicitSoundKeyPrefix}${file.sha256}`;
      if (!registeredKeys.has(key)) { mixer.register(key, file.bytes); registeredKeys.add(key); }
      keyBySoundName.set(sound.toLowerCase(), key);
    }
  }
  return {
    registeredKeyOf: soundName => keyBySoundName.get(soundName.toLowerCase()) ?? null,
    release() {
      for (const key of registeredKeys) mixer.release(key);
      registeredKeys.clear(); keyBySoundName.clear();
    },
  };
}
