import { nativeAudioSubsystemSoundVolume } from "./nativeAudioSubsystemSoundVolume";
import { nativeAmbientRules } from "./worldAmbience";

export const skillSoundAttenuation = {
  volumeByteDivisor: 255,
  outerRadiusMultiplier: 50,
  minimumReferenceDistance: 1,
  openAlUnitsPerSourceUnit: 0.04,
  rolloff: nativeAmbientRules.rolloff,
  source: "PlaySkillSound 0x104ee5a0 volume / 255.0 (0x10853b38); ALAudio PlaySound gain clamp((50r - d) * vol / 50r, 0, 1) times OpenAL inverse clamped "
    + "with reference max(r, 1), rolloff 0.5 and positions at 0.04 AL units per UU (rea-in/20261129-power-strike-cast-pc1-verify Q7)",
} as const;

export interface SkillSoundGainInputs {
  readonly volumeByte: number;
  readonly radiusUnits: number;
  readonly distanceUnits: number | null;
  readonly volume: number;
  readonly linear: number;
  readonly openAlDistance: number | null;
  readonly referenceDistance: number;
  readonly inverse: number;
  readonly soundVolume: number;
  readonly gain: number;
}

function clampToUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function skillSoundGain(volumeByte: number, radiusUnits: number, distanceUnits: number | null): SkillSoundGainInputs {
  if (!(volumeByte >= 0) || !(radiusUnits > 0) || (distanceUnits !== null && !(distanceUnits >= 0))) {
    throw new RangeError("Skill sound gain needs a volume of at least 0, a positive radius and a distance of at least 0.");
  }
  const volume = volumeByte / skillSoundAttenuation.volumeByteDivisor, outerRadius = radiusUnits * skillSoundAttenuation.outerRadiusMultiplier;
  const referenceDistance = Math.max(radiusUnits, skillSoundAttenuation.minimumReferenceDistance);
  const soundVolume = nativeAudioSubsystemSoundVolume.value;
  const linear = distanceUnits === null ? clampToUnit(volume) : clampToUnit((outerRadius - distanceUnits) * volume / outerRadius);
  const openAlDistance = distanceUnits === null ? null : distanceUnits * skillSoundAttenuation.openAlUnitsPerSourceUnit;
  const inverse = openAlDistance === null || openAlDistance <= referenceDistance ? 1
    : referenceDistance / (referenceDistance + skillSoundAttenuation.rolloff * (openAlDistance - referenceDistance));
  return { volumeByte, radiusUnits, distanceUnits, volume, linear, openAlDistance, referenceDistance, inverse, soundVolume, gain: linear * inverse * soundVolume };
}
