import type { AssetPackage } from "../assets/package/readAssetPackage";
import { WorldAudioMixer } from "../audio/WorldAudioMixer";
import { createNativeActionCuePreview, type NativeActionCuePreview, type NativeActionCueProfile } from "../audio/nativeActionCuePreview";
import { loadNativeWorldAudio, readNativeWorldAudioRecords } from "../assets/native/loadNativeWorldAudio";
import { createWorldAmbience, type WorldAmbience } from "../audio/worldAmbience";
import { createWorldMusic, type WorldMusic } from "../audio/worldMusic";
import { createNativeFootstepPlacementSounds, type NativeFootstepPlacementSounds } from "../audio/nativeFootstepPlacementSounds";
import { failureText, settle, type Settled } from "./settledTasks";

export interface NativeSliceAudioLoads {
  worldAudio: Promise<Settled<Awaited<ReturnType<typeof loadNativeWorldAudio>>>>;
}

export function beginNativeSliceAudioLoads(signal: AbortSignal): NativeSliceAudioLoads {
  return {
    worldAudio: settle(readNativeWorldAudioRecords(signal).then(records => loadNativeWorldAudio(records, signal))),
  };
}

export interface NativeSliceWorldAudioState {
  ambience: WorldAmbience | null;
  music: WorldMusic | null;
  footstepPlacementSounds: NativeFootstepPlacementSounds | null;
  failure: string | null;
  loading: boolean;
  onChange: (() => void) | null;
}

export interface NativeSliceAudio {
  mixer: WorldAudioMixer;
  actionCues: NativeActionCuePreview;
  worldAudio: NativeSliceWorldAudioState;
  listenerFollowsLocalPawn: () => boolean;
}

export interface NativeSliceAudioInputs {
  assets: ReadonlyMap<string, AssetPackage>;
  activeProfiles: readonly NativeActionCueProfile[];
  hasWorldSection: boolean;
  signal: AbortSignal;
  validateLifetime: () => void;
  isRuntimeStopped: () => boolean;
  addRelease: (release: () => void) => void;
}

function watchWorldAudio(load: NativeSliceAudioLoads["worldAudio"], mixer: WorldAudioMixer, state: NativeSliceWorldAudioState, inputs: NativeSliceAudioInputs): void {
  void load.then(result => {
    if (inputs.isRuntimeStopped()) return;
    state.loading = false;
    if (result.ok) {
      try {
        const { ambience: ambienceBundle, music: musicBundle, placementAudio } = result.value;
        if (ambienceBundle) { const created = createWorldAmbience(ambienceBundle, mixer); state.ambience = created; inputs.addRelease(() => created.dispose()); }
        if (musicBundle) { const created = createWorldMusic(musicBundle, mixer); state.music = created; inputs.addRelease(() => created.dispose()); }
        if (placementAudio) {
          const created = createNativeFootstepPlacementSounds(placementAudio, mixer);
          state.footstepPlacementSounds = created; inputs.addRelease(() => created.dispose());
        }
      } catch (error) { state.failure = failureText(error, "Map music and ambience could not be prepared."); }
    } else state.failure = failureText(result.error, "Map music and ambience could not be verified.");
    state.onChange?.();
  });
}

export async function loadNativeSliceAudio(loads: NativeSliceAudioLoads, inputs: NativeSliceAudioInputs): Promise<NativeSliceAudio> {
  const mixer = new WorldAudioMixer();
  inputs.addRelease(() => mixer.dispose());
  inputs.addRelease(mixer.attachGestureUnlock(window));
  const actionCues = await createNativeActionCuePreview(inputs.assets, mixer, {
    activeProfiles: inputs.activeProfiles, includeHumanSpecialAttackCues: true,
  });
  inputs.addRelease(() => actionCues.dispose());
  const worldAudio: NativeSliceWorldAudioState = { ambience: null, music: null, footstepPlacementSounds: null, failure: null, loading: inputs.hasWorldSection, onChange: null };
  if (inputs.hasWorldSection) watchWorldAudio(loads.worldAudio, mixer, worldAudio, inputs);
  inputs.validateLifetime();
  return { mixer, actionCues, worldAudio, listenerFollowsLocalPawn: () => worldAudio.ambience !== null || worldAudio.music !== null };
}
