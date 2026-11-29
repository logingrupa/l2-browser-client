import { describe, expect, it } from "vitest";
import { nativeAudioSubsystemSoundVolume } from "../../src/audio/nativeAudioSubsystemSoundVolume";
import { skillSoundGain } from "../../src/audio/skillSoundGain";
import { servedPowerStrikeRadiusUnits, servedPowerStrikeVolumeByte } from "./support/servedPowerStrikeSkillSoundRowFixture";

const optionIniSoundVolume = Math.fround(0.2);
const outerRadiusUnits = 50 * servedPowerStrikeRadiusUnits;
const powerStrikeVolume = servedPowerStrikeVolumeByte / 255;

describe("skill sound gain", () => {
  it("uses the Option.ini SoundVolume 0.2 the audio subsystem reads at Init", () => {
    expect(nativeAudioSubsystemSoundVolume.value).toBe(optionIniSoundVolume);
  });

  it("plays 250/255 times SoundVolume at the source", () => {
    expect(skillSoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 0)).toMatchObject({
      volume: powerStrikeVolume, linear: powerStrikeVolume, openAlDistance: 0, referenceDistance: 40, inverse: 1, soundVolume: optionIniSoundVolume,
      gain: powerStrikeVolume * optionIniSoundVolume });
  });

  it("halves the linear term at half of 50r, where 0.04 AL units per UU land on the reference distance max(r, 1)", () => {
    const gain = skillSoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, outerRadiusUnits / 2);
    expect(gain).toMatchObject({ openAlDistance: 40, inverse: 1 });
    expect(gain.linear).toBeCloseTo(powerStrikeVolume / 2, 12);
    expect(gain.gain).toBeCloseTo(powerStrikeVolume / 2 * optionIniSoundVolume, 12);
  });

  it("applies the OpenAL inverse clamped rolloff 0.5 past the reference distance", () => {
    const gain = skillSoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, 1500);
    expect(gain.openAlDistance).toBeCloseTo(60, 12);
    expect(gain.inverse).toBeCloseTo(40 / (40 + 0.5 * 20), 12);
    expect(gain.gain).toBeCloseTo((outerRadiusUnits - 1500) * powerStrikeVolume / outerRadiusUnits * 0.8 * optionIniSoundVolume, 12);
  });

  it.each([outerRadiusUnits, outerRadiusUnits + 1, 10 * outerRadiusUnits])("is silent at and beyond 50r (d = %d)", distanceUnits => {
    expect(skillSoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, distanceUnits)).toMatchObject({ linear: 0, gain: 0 });
  });

  it("takes the reference distance as at least 1 and clamps the volume term to 1", () => {
    expect(skillSoundGain(255 * 3, 0.5, 0)).toMatchObject({ referenceDistance: 1, linear: 1 });
  });

  it("keeps the volume term without a listener and refuses unusable inputs", () => {
    expect(skillSoundGain(servedPowerStrikeVolumeByte, servedPowerStrikeRadiusUnits, null)).toMatchObject({ distanceUnits: null, openAlDistance: null,
      linear: powerStrikeVolume, inverse: 1 });
    expect(() => skillSoundGain(-1, 40, 0)).toThrow(RangeError);
    expect(() => skillSoundGain(250, 0, 0)).toThrow(RangeError);
    expect(() => skillSoundGain(250, 40, Number.NaN)).toThrow(RangeError);
  });
});
