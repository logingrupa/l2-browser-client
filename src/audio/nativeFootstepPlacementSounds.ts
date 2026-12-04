import type { NativePlacementAudio } from "../assets/native/loadNativeWorldAudio";
import type { WorldAudioMixer } from "./WorldAudioMixer";
import type { FootstepMeshStepSounds } from "./nativeFootstepNotifyRule";

const meshStepSoundProperties = ["StepSound_1", "StepSound_2", "StepSound_3"] as const;

export interface NativeFootstepPlacementSoundsInspection {
  readonly manifestSha256: string;
  readonly placements: number;
  readonly sounds: number;
  readonly registered: number;
  readonly failed: Readonly<Record<string, string>>;
}

export interface NativeFootstepPlacementSounds {
  meshStepSounds(placementId: string): FootstepMeshStepSounds | null;
  registeredKeyOf(soundName: string): string | null;
  inspection(): NativeFootstepPlacementSoundsInspection;
  dispose(): void;
}

const footstepMixerKey = (soundKey: string) => `footstep:${soundKey}`;

export function createNativeFootstepPlacementSounds(placementAudio: NativePlacementAudio, mixer: Pick<WorldAudioMixer, "register" | "release">): NativeFootstepPlacementSounds {
  if (placementAudio.properties.length !== meshStepSoundProperties.length || placementAudio.properties.some((property, index) => property !== meshStepSoundProperties[index])) {
    throw new Error(`Placement audio ${placementAudio.manifestSha256} lists ${placementAudio.properties.join(", ")}, not StepSound_1, StepSound_2, StepSound_3.`);
  }
  const objectNameOfKey = new Map([...placementAudio.sounds.values()].map(sound => [sound.key, sound.object]));
  const objectNameOrNull = (key: string | null | undefined) => key === null || key === undefined ? null : objectNameOfKey.get(key) ?? null;
  const stepSoundsByPlacement = new Map(placementAudio.placements.map((placement): [string, FootstepMeshStepSounds] => [placement.placementId,
    [objectNameOrNull(placement.sounds[0]), objectNameOrNull(placement.sounds[1]), objectNameOrNull(placement.sounds[2])]]));
  const soundKeyByObjectName = new Map([...placementAudio.sounds.values()].map(sound => [sound.object.toLowerCase(), sound.key]));
  const registered = new Set<string>(), failed = new Map<string, string>();
  const lifetime = new AbortController();
  for (const key of placementAudio.sounds.keys()) {
    placementAudio.fetchSound(key, lifetime.signal).then(bytes => {
      if (lifetime.signal.aborted) return;
      mixer.register(footstepMixerKey(key), bytes);
      registered.add(key);
    }).catch((reason: unknown) => { if (!lifetime.signal.aborted) failed.set(key, reason instanceof Error ? reason.message : String(reason)); });
  }
  return {
    meshStepSounds: placementId => stepSoundsByPlacement.get(placementId) ?? null,
    registeredKeyOf(soundName) {
      const key = soundKeyByObjectName.get(soundName.toLowerCase());
      return key !== undefined && registered.has(key) ? footstepMixerKey(key) : null;
    },
    inspection: () => ({ manifestSha256: placementAudio.manifestSha256, placements: stepSoundsByPlacement.size, sounds: placementAudio.sounds.size,
      registered: registered.size, failed: Object.fromEntries(failed) }),
    dispose() {
      lifetime.abort();
      for (const key of registered) mixer.release(footstepMixerKey(key));
      registered.clear();
    },
  };
}
