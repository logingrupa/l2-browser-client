import { nativeSkillEffectActorEnds, type SkillEffectActorLocation } from "../effects/skillDispatchEffectActor";
import type { WorldPosition } from "../world/sourceFrame";
import { detachedNativePlaySoundGain, distanceUnitsBetween, nativePlaySoundGain, type NativePlaySoundGain } from "./nativePlaySoundGain";
import type { WorldAudioVector, WorldAudioVoice } from "./WorldAudioMixer";

export type FollowedLocation = SkillEffectActorLocation | { readonly status: "caster-gone" };

export type FollowedVoiceActor = "caster" | "init-effect-actor";

export interface FollowedVoiceStart {
  readonly voice: WorldAudioVoice;
  readonly actor: FollowedVoiceActor;
  readonly follow: () => FollowedLocation;
  readonly castGaps: string[];
  readonly gain: NativePlaySoundGain;
  readonly startLocation: WorldAudioVector | null;
}

export interface SkillSoundFollowedVoices {
  add(start: FollowedVoiceStart): void;
  stopCasterVoicesOfKeys(keys: ReadonlySet<string>): void;
  update(listener: WorldAudioVector | null): void;
  clear(): void;
}

interface FollowedVoice {
  readonly voice: WorldAudioVoice;
  readonly actor: FollowedVoiceActor;
  readonly follow: () => FollowedLocation;
  readonly castGaps: string[];
  gain: NativePlaySoundGain;
  lastLocation: WorldAudioVector | null;
  detached: boolean;
}

const voiceKeptAfterPortSideActorEndGap = "skill-sound-voice-kept-after-port-side-actor-end:no-ClearL2Game-StopSound-0x1052fb5c-equivalent";

export function addGapOnce(gaps: string[], gap: string): void {
  if (!gaps.includes(gap)) gaps.push(gap);
}

export function worldAudioVectorOf(position: WorldPosition | null): WorldAudioVector | null {
  return position === null ? null : [position.x, position.y, position.z];
}

export function createSkillSoundFollowedVoices(): SkillSoundFollowedVoices {
  const followedVoices = new Set<FollowedVoice>();
  return {
    add(start) {
      followedVoices.add({ voice: start.voice, actor: start.actor, follow: start.follow, castGaps: start.castGaps, gain: start.gain,
        lastLocation: start.startLocation, detached: false });
    },
    stopCasterVoicesOfKeys(keys) {
      for (const followed of [...followedVoices]) {
        if (followed.actor !== "caster" || !keys.has(followed.voice.key)) continue;
        followed.voice.stop();
        followedVoices.delete(followed);
      }
    },
    update(listener) {
      for (const followed of [...followedVoices]) {
        if (!followed.voice.active()) { followedVoices.delete(followed); continue; }
        const followedActor = followed.follow();
        if (followedActor.status === "gone" && nativeSkillEffectActorEnds.has(followedActor.end)) { followed.voice.stop(); followedVoices.delete(followed); continue; }
        if (followedActor.status === "gone") addGapOnce(followed.castGaps, `${voiceKeptAfterPortSideActorEndGap}:${followedActor.end}`);
        if (followedActor.status === "gone" || followedActor.status === "caster-gone") followed.detached = true;
        if (!followed.detached && followedActor.status === "following") followed.lastLocation = worldAudioVectorOf(followedActor.location);
        const distanceUnits = distanceUnitsBetween(followed.lastLocation, listener);
        followed.gain = followed.detached ? detachedNativePlaySoundGain(followed.gain, distanceUnits)
          : nativePlaySoundGain(followed.gain.volumeByte, followed.gain.radiusUnits, distanceUnits);
        followed.voice.setGain(followed.gain.gain);
        if (followed.lastLocation !== null) followed.voice.setPosition(followed.lastLocation);
      }
    },
    clear() { followedVoices.clear(); },
  };
}
