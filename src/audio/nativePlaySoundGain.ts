import { nativeAudioSubsystemSoundVolume } from "./nativeAudioSubsystemSoundVolume";

export const nativePlaySoundAttenuation = {
  volumeByteDivisor: 255,
  outerRadiusMultiplier: 50,
  minimumReferenceDistance: 1,
  rolloff: 0.5,
  source: "PlaySkillSound 0x104ee5a0 volume / 255.0 (0x10853b38); ALAudio PlaySound gain clamp(volume x SoundVolume, 0, 1) x max(0, 1 - d / 50r) "
    + "x OpenAL inverse clamped with reference max(r, 1) and l2.ini RollOff 0.5, distance in UU as the Q7 gainCurve fixture computes it "
    + "(rea-in/20261129-power-strike-cast-pc1 q7.json, pc1-verify Q7; native-sound-answers-20261107 REPORT.md Q3)",
} as const;

export const nativePlaySoundReferenceScaleGap = "play-sound-openal-reference-scale-unverified:Q7-0.04-AL-units-per-UU";

export interface NativePlaySoundGain {
  readonly volumeByte: number;
  readonly radiusUnits: number;
  readonly outerRadiusUnits: number;
  readonly distanceUnits: number | null;
  readonly soundVolume: number;
  readonly base: number;
  readonly linear: number;
  readonly referenceDistance: number;
  readonly inverse: number;
  readonly gain: number;
}

function clampToUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function inverseClampedTerm(referenceDistance: number, distanceUnits: number | null): number {
  if (distanceUnits === null || distanceUnits <= referenceDistance) return 1;
  return referenceDistance / (referenceDistance + nativePlaySoundAttenuation.rolloff * (distanceUnits - referenceDistance));
}

function assertDistanceUnits(distanceUnits: number | null) {
  if (distanceUnits !== null && !(distanceUnits >= 0)) throw new RangeError("Native PlaySound gain needs a distance of at least 0.");
}

export function nativePlaySoundBase(volumeByte: number): number {
  return clampToUnit(volumeByte / nativePlaySoundAttenuation.volumeByteDivisor * nativeAudioSubsystemSoundVolume.value);
}

export function nativePlaySoundGain(volumeByte: number, radiusUnits: number, distanceUnits: number | null,
  outerRadiusMultiplier: number = nativePlaySoundAttenuation.outerRadiusMultiplier): NativePlaySoundGain {
  if (!(radiusUnits > 0) || !(outerRadiusMultiplier > 0)) throw new RangeError("Native PlaySound gain needs a positive radius and radius multiplier.");
  assertDistanceUnits(distanceUnits);
  const outerRadiusUnits = radiusUnits * outerRadiusMultiplier, base = nativePlaySoundBase(volumeByte);
  const referenceDistance = Math.max(radiusUnits, nativePlaySoundAttenuation.minimumReferenceDistance);
  const linear = distanceUnits === null ? 1 : clampToUnit((outerRadiusUnits - distanceUnits) / outerRadiusUnits);
  const inverse = inverseClampedTerm(referenceDistance, distanceUnits);
  return { volumeByte, radiusUnits, outerRadiusUnits, distanceUnits, soundVolume: nativeAudioSubsystemSoundVolume.value, base, linear, referenceDistance, inverse,
    gain: base * linear * inverse };
}

export function detachedNativePlaySoundGain(attached: NativePlaySoundGain, distanceUnits: number | null): NativePlaySoundGain {
  assertDistanceUnits(distanceUnits);
  const inverse = inverseClampedTerm(attached.referenceDistance, distanceUnits);
  return { ...attached, distanceUnits, inverse, gain: attached.base * attached.linear * inverse };
}
