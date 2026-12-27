import { worldDistanceToSource } from "../world/sourceFrame";
import { nativeAudioSubsystemSoundVolume } from "./nativeAudioSubsystemSoundVolume";
import type { WorldAudioVector } from "./WorldAudioMixer";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const nativePlaySoundAttenuation = {
  volumeByteDivisor: 255,
  outerRadiusMultiplier: 50,
  zeroRadiusLinearUnits: 10,
  minimumReferenceDistance: 1,
  openAlUnitsPerUnrealUnitAtReference: 0.03999999910593033,
  openAlUnitsPerUnrealUnit: 0.04,
  rolloff: 0.5,
  maximumDistanceOpenAlUnits: 1000000,
  source: "PlaySkillSound 0x104ee5a0 volume / 255.0 (0x10853b38); ALAudio PlaySound manual gain clamp((50 rUU - dUU) x vol / 50 rUU, 0, 1) with rUU 10 when r is 0, "
    + "x OpenAL inverse clamped ref / (ref + 0.5 (clamp(dAL, ref, 1000000) - ref)) with ref f32(max(r, 1) x 0.03999999910593033), dAL dUU x 0.04, l2.ini RollOff 0.5 "
    + "and AL_MAX_DISTANCE never set (default 1000000) (rea-in/20261130-skill-cast-pc3-verify Q3 al-distance; pc1-verify Q7); playback start takes dUU to the local "
    + "pawn, each update to the camera ViewOrigin where the OpenAL listener sits (ALAudio 1a589f91 0x1000aac0, 0x1000e1dc; DefOpenAL32 96ec36c0 0x100072b8; "
    + "rea-in/20261204-footstep-fs3 q8 8c30284a); confirmed for a CharInfo remote pawn "
    + `${liveOfflineViewerCaptures} (fs3-q8 025d5475): start gain SoundVolume x Volume/255 x (1 - player distance / 1500) at 0 to 1200 UU, every later `
    + "update the same with the camera distance, reference distance 1.2 and rolloff 0.5, largest error 1.1e-08; the level after the OpenAL distance model "
    + "was not recorded",
} as const;

export interface NativePlaySoundGain {
  readonly volumeByte: number;
  readonly radiusUnits: number;
  readonly outerRadiusUnits: number;
  readonly distanceUnits: number | null;
  readonly soundVolume: number;
  readonly base: number;
  readonly linear: number;
  readonly referenceDistanceOpenAlUnits: number;
  readonly inverse: number;
  readonly gain: number;
}

function clampToUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function openAlReferenceDistance(radiusUnits: number): number {
  return Math.fround(Math.max(radiusUnits, nativePlaySoundAttenuation.minimumReferenceDistance) * nativePlaySoundAttenuation.openAlUnitsPerUnrealUnitAtReference);
}

function inverseClampedTerm(referenceDistanceOpenAlUnits: number, distanceUnits: number | null): number {
  if (distanceUnits === null) return 1;
  const clampedDistanceOpenAlUnits = Math.min(Math.max(distanceUnits * nativePlaySoundAttenuation.openAlUnitsPerUnrealUnit, referenceDistanceOpenAlUnits),
    nativePlaySoundAttenuation.maximumDistanceOpenAlUnits);
  return referenceDistanceOpenAlUnits / (referenceDistanceOpenAlUnits + nativePlaySoundAttenuation.rolloff * (clampedDistanceOpenAlUnits - referenceDistanceOpenAlUnits));
}

function assertDistanceUnits(distanceUnits: number | null) {
  if (distanceUnits !== null && !(distanceUnits >= 0)) throw new RangeError("Native PlaySound gain needs a distance of at least 0.");
}

export function playSoundVolumeArgument(volumeByte: number): number {
  return Math.fround(volumeByte / nativePlaySoundAttenuation.volumeByteDivisor);
}

export function nativePlaySoundBase(volumeByte: number): number {
  return clampToUnit(volumeByte / nativePlaySoundAttenuation.volumeByteDivisor * nativeAudioSubsystemSoundVolume.value);
}

export function nativePlaySoundGain(volumeByte: number, radiusUnits: number, distanceUnits: number | null,
  outerRadiusMultiplier: number = nativePlaySoundAttenuation.outerRadiusMultiplier): NativePlaySoundGain {
  if (!(radiusUnits >= 0) || !(outerRadiusMultiplier > 0)) throw new RangeError("Native PlaySound gain needs a radius of at least 0 and a positive radius multiplier.");
  assertDistanceUnits(distanceUnits);
  const linearRadiusUnits = radiusUnits === 0 ? nativePlaySoundAttenuation.zeroRadiusLinearUnits : radiusUnits;
  const outerRadiusUnits = linearRadiusUnits * outerRadiusMultiplier, base = nativePlaySoundBase(volumeByte);
  const referenceDistanceOpenAlUnits = openAlReferenceDistance(radiusUnits);
  const linear = distanceUnits === null ? 1 : clampToUnit((outerRadiusUnits - distanceUnits) / outerRadiusUnits);
  const inverse = inverseClampedTerm(referenceDistanceOpenAlUnits, distanceUnits);
  return { volumeByte, radiusUnits, outerRadiusUnits, distanceUnits, soundVolume: nativeAudioSubsystemSoundVolume.value, base, linear, referenceDistanceOpenAlUnits,
    inverse, gain: base * linear * inverse };
}

export function detachedNativePlaySoundGain(attached: NativePlaySoundGain, distanceUnits: number | null): NativePlaySoundGain {
  assertDistanceUnits(distanceUnits);
  const inverse = inverseClampedTerm(attached.referenceDistanceOpenAlUnits, distanceUnits);
  return { ...attached, distanceUnits, inverse, gain: attached.base * attached.linear * inverse };
}

export function distanceUnitsBetween(source: WorldAudioVector | null, listener: WorldAudioVector | null): number | null {
  if (source === null || listener === null) return null;
  return worldDistanceToSource(Math.hypot(source[0] - listener[0], source[1] - listener[1], source[2] - listener[2]));
}
